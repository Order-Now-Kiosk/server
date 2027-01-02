// StoreHub: 지점마다 하나씩 있는 작은 서버(Durable Object). 진행 중인 주문의 상태는 여기서만 바꾼다.
// 요청을 한 번에 하나씩 처리하므로 두 사람이 동시에 눌러도 순서가 생긴다
import { DurableObject } from 'cloudflare:workers'
import { authorize, isApp, LEAVING_MS, type Actor, type AppActor, type DeviceActor } from '../auth/actor'
import { readToken, type DeviceKind } from '../auth/token'
import { isOn, type Env } from '../env'
import type { Catalog, Order, Selection, Stock, Usual } from '../generated/schema'
import { contract } from '../lib/contract'
import { ApiError, httpStatus } from '../lib/errors'
import { SECOND } from '../lib/time'
import { mockPaymentJobs } from '../providers/mock-payment'
import { mockStaffJobs } from '../providers/mock-staff'
import { planAccepting } from './accepting'
import { HubContext, NeedCatalog, type HubHandler, type HubRequest, type StoreConfig, type StoreSettings } from './context'
import type { DeviceStateRow } from './device'
import { forget, isBusy } from './forget'
import { hubHandlers } from './handlers'
import { nextJob } from './jobs'
import { ordersOf, sharedLines, shareLines, type MyOrdersQuery, type PastLine } from './mine'
import { noticeHandlers, tellFlags, tellVersions } from './notice'
import { recall, remember, type HubReply, type RequestKey } from './receipts'
import { broadcast, noteOf, welcome } from './sockets'
import { Sql } from './sql'
import { soldOutList } from './stock'
import { MIGRATIONS } from './tables'

export interface HubCommand extends HubRequest {
  storeId: string
  op: string
  actor: Actor
  client: string
  /** 상태를 바꾸는 요청이면 있다 */
  idempotency: Omit<RequestKey, 'op'> | null
  /** D1 을 막 바꿨다. 기억해 둔 매장 정보를 버리고 새로 읽는다 */
  fresh?: boolean
}

interface StoreRow { store_id: string; name: string; branch: string; business_no: string; settings: string; catalog_version: number; layout_version: number }
interface DeviceRow { device_id: string; kind: DeviceKind; label: string; paused: number }

/** 매장 설정을 D1 에서 다시 읽기까지 */
const CONFIG_MS = 10 * SECOND
/** 한 번에 처리할 밀린 일의 수 */
const MAX_JOBS = 200
/** 주소에 오는 번호와, 그것이 있는 표 */
const OWNED = [['orderId', 'orders', 'order_id'], ['helpId', 'help_requests', 'help_id'], ['conflictId', 'payment_conflicts', 'conflict_id'], ['refundId', 'refunds', 'refund_id']] as const
const CLOSE_EXPIRED = 4401
const MY_EVENTS = contract.operations.find(o => o.id === 'openMyEvents')!
/** 밀린 일을 하다 오류가 났거나 D1 이 답하지 않으면 이만큼 뒤에 다시 한다 */
const RETRY_MS = 30 * SECOND

export class StoreHub extends DurableObject<Env> {
  private readonly sql: Sql
  private readonly catalogs = new Map<number, Catalog>()
  private config: { value: StoreConfig; readAt: number } | null = null
  /** 매장 정보를 읽기 시작한 차례와, 지금 기억하는 것의 차례 */
  private reads = 0
  private kept = 0
  /** 맞춰 둔 알람. 없으면 null */
  private alarmAt: number | null = null
  /** 밀린 일에서 오류가 났다. 이때까지 쉰다 */
  private jobsRestUntil = 0
  /** 탈퇴하는 중인 손님과, 언제까지 막을지. 막기 전에 떠난 요청이 늦게 닿아도 받지 않는다 */
  private readonly leaving = new Map<string, number>()

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.sql = new Sql(ctx.storage.sql)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
    void ctx.blockConcurrencyWhile(async () => {
      this.createTables()
      this.alarmAt = await ctx.storage.getAlarm()
    })
  }

  /* ── 밖에서 부르는 것 ── */
  /** API 하나를 한다 */
  async run(c: HubCommand): Promise<HubReply> {
    const store = await this.open(c.storeId, c.fresh)
    if (c.fresh) this.closeRevoked(store)
    return this.withCatalogs(() => {
      if (this.isLeaving(c.actor)) return { error: 'UNAUTHENTICATED', extra: {} }
      this.doOverdueJobs(store)
      try {
        return this.execute(store, c)
      } finally {
        this.afterChange()
      }
    })
  }
  /** 이 지점의 것인지. 주소에 지점이 없는 요청이 어느 지점 것인지 찾을 때 쓴다 */
  owns(params: Record<string, string>): boolean {
    return OWNED.some(([name, table, column]) => params[name] !== undefined && this.sql.one(`SELECT 1 FROM ${table} WHERE ${column} = ?`, params[name]) !== null)
  }
  /** 기기들이 마지막으로 알려 온 상태 */
  async deviceStates(storeId: string): Promise<DeviceStateRow[]> {
    this.doOverdueJobs(await this.open(storeId))
    this.afterChange()
    return this.sql.all<DeviceStateRow>('SELECT * FROM device_state')
  }
  /** 이 손님이 여기서 한 주문 */
  async ordersOf(storeId: string, owners: string[], query: MyOrdersQuery): Promise<Order[]> {
    return this.look(storeId, x => ordersOf(x, owners, query))
  }
  /** 손님의 탈퇴. check 는 끝나지 않은 주문이 있으면 false 이고, 없으면 그 손님의 요청을 잠시 막는다. 그 뒤의 forget 은 늘 된다.
      그사이 키오스크에서 이어서 결제를 시작했어도 주인만 지우고 주문은 그대로 이어 간다 */
  async forget(storeId: string, owners: string[], step: 'check' | 'forget' | 'release'): Promise<boolean> {
    if (step === 'release') {
      for (const id of owners) this.leaving.delete(id)
      return true
    }
    const store = await this.open(storeId)
    return this.withCatalogs(() => {
      this.doOverdueJobs(store)
      const now = Date.now(), x = new HubContext(this.sql, store, this.catalogs, now, null, '')
      try {
        if (step === 'check' && isBusy(x, owners)) return false
        for (const [id, until] of this.leaving) if (until <= now) this.leaving.delete(id)
        for (const id of owners) this.leaving.set(id, now + LEAVING_MS)
        if (step === 'check') return true
        this.ctx.storage.transactionSync(() => forget(x, owners))
        for (const ws of this.ctx.getWebSockets()) {
          const note = noteOf(ws)
          if (ws.readyState === WebSocket.OPEN && 'userId' in note && owners.includes(note.userId)) ws.close(CLOSE_EXPIRED, 'UNAUTHENTICATED')
        }
        return true
      } finally {
        this.afterChange()
      }
    })
  }
  private isLeaving(actor: Actor): boolean {
    return isApp(actor) && (this.leaving.get(actor.id) ?? 0) > Date.now()
  }
  /** 가족에게 보낼 조합과, 받은 조합의 지금 모습 */
  shareLines(storeId: string, lines: Selection[]): Promise<ReturnType<typeof shareLines>> {
    return this.look(storeId, x => shareLines(x, lines))
  }
  sharedLines(storeId: string, lines: PastLine[]): Promise<Usual[]> {
    return this.look(storeId, x => sharedLines(x, lines))
  }
  /** 밀린 일부터 하고, 바꾸는 것 없이 보기만 한다 */
  private async look<T>(storeId: string, see: (x: HubContext) => T): Promise<T> {
    const store = await this.open(storeId)
    return this.withCatalogs(() => {
      this.doOverdueJobs(store)
      this.afterChange()
      return see(new HubContext(this.sql, store, this.catalogs, Date.now(), null, ''))
    })
  }
  /** 지금 품절인 것 */
  async soldOut(storeId: string): Promise<Stock[]> {
    this.doOverdueJobs(await this.open(storeId))
    this.afterChange()
    return soldOutList(this.sql)
  }

  /* ── 요청 하나 ── */
  private execute(store: StoreConfig, c: HubCommand): HubReply {
    const x = new HubContext(this.sql, store, this.catalogs, Date.now(), c.actor, c.client)
    const request = c.idempotency && { op: c.op, ...c.idempotency }
    try {
      /* 여기 안에서 바꾼 것은 모두 저장되거나 모두 없던 일이 된다 */
      return this.ctx.storage.transactionSync(() => {
        const old = request && recall(x, request)
        if (old) return old
        const reply = this.handle(x, c)
        if (request) remember(x, request, reply)
        return reply
      })
    } catch (e) {
      if (!(e instanceof ApiError)) throw e
      const reply: HubReply = { error: e.code, extra: e.extra }
      if (request && e.code !== 'KEY_REUSED' && httpStatus(e.code) < 500) remember(x, request, reply)
      return reply
    }
  }
  private handle(x: HubContext, c: HubCommand): HubReply {
    try {
      const handler = hubHandlers[c.op] ?? (noticeHandlers as Record<string, HubHandler>)[c.op]!, [status, body] = handler(x, c)
      return { status, body, ...(x.refs.length && { refs: x.refs }) }
    } catch (e) {
      /* 오류로 답하지만 바꾼 것은 남긴다. 예: 값이 올라서 장바구니를 새 값으로 다시 매겼다 */
      if (e instanceof ApiError && e.keep) return { error: e.code, extra: e.extra }
      throw e
    }
  }
  /** 필요한 메뉴판이 메모리에 없으면 읽어 오고 처음부터 다시 한다. 바꾸던 것은 이미 없던 일이 됐다 */
  private async withCatalogs<T>(work: () => T): Promise<T> {
    for (;;) {
      try {
        return work()
      } catch (e) {
        if (!(e instanceof NeedCatalog)) throw e
        await this.loadCatalog(e.version)
      }
    }
  }

  /* ── 시간이 지나면 하는 일 ── */
  private nextJob() {
    return nextJob(this.sql, [...(isOn(this.env.MOCK_PAYMENT) ? mockPaymentJobs : []), ...(isOn(this.env.MOCK_STAFF) ? mockStaffJobs : [])])
  }
  private doOverdueJobs(store: StoreConfig): void {
    if (Date.now() < this.jobsRestUntil) return
    try {
      for (let i = 0; i < MAX_JOBS; i++) {
        const job = this.nextJob()
        if (!job || job.at > Date.now()) return
        this.ctx.storage.transactionSync(() => job.run(new HubContext(this.sql, store, this.catalogs, job.at, null, '')))
      }
    } catch (e) {
      /* 밀린 일 하나가 잘못됐다고 매장 전체가 주문을 못 받으면 안 된다. 적어 두고 조금 뒤에 다시 한다 */
      console.error(JSON.stringify({ storeId: store.storeId, error: 'job failed', detail: e instanceof Error ? e.stack : String(e) }))
      this.jobsRestUntil = Date.now() + RETRY_MS
    }
  }
  override async alarm(): Promise<void> {
    this.alarmAt = null
    const storeId = this.sql.meta('storeId')
    if (!storeId) return
    try {
      this.doOverdueJobs(await this.open(storeId))
    } catch (e) {
      console.error(JSON.stringify({ storeId, error: 'alarm failed', detail: String(e) }))
      this.jobsRestUntil = Date.now() + RETRY_MS
    }
    this.afterChange()
  }
  /** 저장한 뒤에 한다: 화면에 알리고, 끝난 연결을 닫고, 다음 알람을 맞춘다 */
  private afterChange(): void {
    const now = Date.now(), sockets = this.ctx.getWebSockets().filter(ws => ws.readyState === WebSocket.OPEN), due: number[] = []
    broadcast(this.sql, sockets)
    for (const ws of sockets) {
      const { exp } = noteOf(ws)
      if (exp <= now) ws.close(CLOSE_EXPIRED, 'UNAUTHENTICATED')
      else due.push(exp)
    }
    const job = this.nextJob()
    if (job) due.push(Math.max(job.at, this.jobsRestUntil))
    if (!due.length) return
    const next = Math.max(Math.min(...due), now)
    if (this.alarmAt === null || next < this.alarmAt) {
      this.alarmAt = next
      void this.ctx.storage.setAlarm(next)
    }
  }

  /* ── 실시간 연결 ── */
  /** 끊은 기기의 연결을 닫는다 */
  private closeRevoked(store: StoreConfig): void {
    for (const ws of this.ctx.getWebSockets()) {
      const note = noteOf(ws)
      if (ws.readyState === WebSocket.OPEN && 'deviceId' in note && !store.devices.some(d => d.deviceId === note.deviceId)) ws.close(CLOSE_EXPIRED, 'DEVICE_REVOKED')
    }
  }
  /** 우리 Worker 가 토큰을 확인하고 넘긴 WebSocket 연결만 온다 */
  override async fetch(request: Request): Promise<Response> {
    const { actor, storeId, after } = JSON.parse(decodeURIComponent(request.headers.get(SOCKET_HEADER)!)) as SocketRequest
    const store = await this.open(storeId), { 0: client, 1: server } = new WebSocketPair()
    this.doOverdueJobs(store)
    this.ctx.acceptWebSocket(server)
    welcome(new HubContext(this.sql, store, this.catalogs, Date.now(), actor, ''), server, actor, after)
    if (this.isLeaving(actor)) server.close(CLOSE_EXPIRED, 'UNAUTHENTICATED')
    this.afterChange()
    return new Response(null, { status: 101, webSocket: client, headers: { 'sec-websocket-protocol': 'ordernow.v1' } })
  }
  /** 화면은 {type:'auth'} 로 새 토큰을 보내 연결을 이어 간다. ping 에는 자동으로 pong 이 간다 */
  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string' || message.length > 4096) return
    let m: unknown
    try {
      m = JSON.parse(message)
    } catch {
      return
    }
    if (!m || typeof m !== 'object' || !('type' in m) || m.type !== 'auth') return
    const token = 'accessToken' in m ? String(m.accessToken) : ''
    if ('userId' in noteOf(ws)) return this.renewApp(ws, token)
    const claims = await readToken(this.env.TOKEN_SECRET, token, Date.now()), note = noteOf(ws)
    if (claims?.kind === 'DEVICE' && 'deviceId' in note && claims.sub === note.deviceId) ws.serializeAttachment({ ...note, exp: claims.exp * 1000 })
    else ws.close(CLOSE_EXPIRED, 'UNAUTHENTICATED')
  }
  /** 앱의 새 토큰. 그사이 로그인해 회원이 됐거나 모두 로그아웃됐으면 아직 안 끝난 토큰도 받지 않는다 */
  private async renewApp(ws: WebSocket, token: string): Promise<void> {
    let actor: Actor | null = null
    try {
      actor = await authorize(this.env, MY_EVENTS, token, {}, Date.now())
    } catch (e) {
      /* D1 이 잠깐 안 되는 것이면 지금 토큰이 끝날 때까지 그대로 둔다 */
      if (!(e instanceof ApiError)) return console.error(JSON.stringify({ error: 'socket renew failed', detail: String(e) }))
    }
    const note = noteOf(ws)
    if (actor && 'userId' in note && actor.id === note.userId) ws.serializeAttachment({ ...note, exp: actor.exp })
    else ws.close(CLOSE_EXPIRED, 'UNAUTHENTICATED')
  }
  /** 화면이 끊겠다고 하면 알겠다고 답한다. 답하지 않으면 화면 쪽 연결이 한참 동안 안 닫힌다 */
  override webSocketClose(ws: WebSocket): void {
    try {
      ws.close(1000)
    } catch {
      /* 이미 닫혔다 */
    }
  }
  override webSocketError(): void {
    /* 끊긴 연결이다. 화면이 스스로 다시 붙는다 */
  }

  /* ── 준비 ── */
  private createTables(): void {
    this.ctx.storage.transactionSync(() => {
      this.sql.run('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
      const done = Number(this.sql.meta('tables') ?? 0)
      for (const tables of MIGRATIONS.slice(done)) this.sql.run(tables)
      if (done < MIGRATIONS.length) this.sql.setMeta('tables', String(MIGRATIONS.length))
    })
  }
  /** 매장 설정을 읽는다 */
  private async open(storeId: string, fresh = false): Promise<StoreConfig> {
    if (!fresh && this.config && Date.now() - this.config.readAt < CONFIG_MS) return this.config.value
    const old = this.config?.value, turn = ++this.reads
    const [s, devices] = await this.env.DB.batch<unknown>([
      this.env.DB.prepare('SELECT * FROM stores WHERE store_id = ?').bind(storeId),
      this.env.DB.prepare('SELECT device_id, kind, label, paused FROM devices WHERE store_id = ? AND revoked_at IS NULL ORDER BY registered_at, device_id').bind(storeId),
    ]).then(([a, b]) => [a!.results[0] as StoreRow | undefined, b!.results as DeviceRow[]] as const, (e: unknown) => {
      /* 진행 중인 주문은 D1 이 잠깐 안 돼도 이어 간다 */
      if (old) return [undefined, []] as const
      throw e
    })
    if (!s && old) return old
    if (!s) throw new Error(`없는 매장입니다: ${storeId}`)
    if (this.sql.meta('storeId') !== storeId) this.sql.setMeta('storeId', storeId)
    const value: StoreConfig = {
      storeId, name: s.name, branch: s.branch, businessNo: s.business_no, settings: JSON.parse(s.settings) as StoreSettings,
      catalogVersion: s.catalog_version, layoutVersion: s.layout_version,
      devices: devices.map(d => ({ deviceId: d.device_id, kind: d.kind, label: d.label, paused: !!d.paused })),
      appCards: isOn(this.env.MOCK_PAYMENT),
    }
    /* 나중에 읽기 시작한 쪽이 새것이다. 늦게 끝난 옛것으로 덮어쓰지 않는다 */
    if (turn > this.kept) {
      this.kept = turn
      this.config = { value, readAt: Date.now() }
    }
    /* 처음 켜졌다. 지금 모습을 적어 두고, 이것과 달라지면 알린다 */
    if (this.sql.meta('acceptingAt') === null) {
      const now = Date.now(), x = new HubContext(this.sql, value, this.catalogs, now, null, '')
      planAccepting(this.sql, value.settings, now)
      tellFlags(x)
      tellVersions(x)
    }
    return value
  }
  private async loadCatalog(version: number): Promise<void> {
    const storeId = this.sql.meta('storeId')
    const row = await this.env.DB.prepare('SELECT body FROM catalog_versions WHERE store_id = ? AND version = ?').bind(storeId, version).first<{ body: string }>()
    if (!row) throw new Error(`없는 메뉴판입니다: ${storeId} ${version}`)
    /* 오래된 판은 메모리에서 내린다. 필요하면 다시 읽는다 */
    if (this.catalogs.size >= 4) this.catalogs.clear()
    this.catalogs.set(version, JSON.parse(row.body) as Catalog)
  }
}

export interface SocketRequest { actor: DeviceActor | AppActor; storeId: string; after: number | null }
export const SOCKET_HEADER = 'x-ordernow-socket'
