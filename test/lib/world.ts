// 시험용 도구. 기기를 등록하고 API 를 부른다. 오는 답과 알림마다 계약(openapi.yaml, events.json)의 모양인지 확인한다
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test'
import { env, exports } from 'cloudflare:workers'
import { expect, vi } from 'vitest'
import type { Cart, CartCommand, Catalog, ErrorBody, HelpRequest, Order, PaymentAttempt, Session, Tokens } from '../../src/generated/schema'
import { contract, type JsonSchema } from '../../src/lib/contract'
import { newId, toBase64Url } from '../../src/lib/ids'
import { check } from '../../src/lib/validate'
import raw from '../generated/answers.json'

const { answers, events } = raw as unknown as { answers: Record<string, Record<string, JsonSchema | null>>; events: Record<string, JsonSchema> }
const ALWAYS = ['INVALID_REQUEST', 'NOT_FOUND', 'UNAUTHENTICATED', 'INTERNAL']
/** 시험이 한 번이라도 성공시킨 API */
export const used = new Set<string>()

const operationOf = (method: string, path: string) => {
  const parts = path.split('?')[0]!.split('/')
  return contract.operations.find(o => o.method === method && o.path.split('/').length === parts.length
    && o.path.split('/').every((p, i) => p.startsWith('{') || p === parts[i])) ?? expect.fail(`계약에 없는 주소 ${method} ${path}`)
}

export interface Reply<T> { status: number; body: T; headers: Headers }
interface Options { key?: string; headers?: Record<string, string> }

/** 부르는 사람 하나 */
export class Caller {
  constructor(public token: string | null, readonly client = 'kiosk/1.0.0') {}

  async raw<T = unknown>(method: string, path: string, body?: unknown, { key = crypto.randomUUID(), headers = {} }: Options = {}): Promise<Reply<T>> {
    const op = operationOf(method, path)
    const r = await exports.default.fetch(`https://api.test${path}`, {
      method, body: body === undefined ? undefined : headers['content-type'] === 'text/csv' ? body as string : JSON.stringify(body),
      headers: {
        'x-client': this.client, 'idempotency-key': key, ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(this.token ? { authorization: `Bearer ${this.token}` } : {}), ...headers,
      },
    })
    const text = await r.text(), answer = text ? JSON.parse(text) as unknown : null
    if (r.status < 400) {
      used.add(op.id)
      if (r.status !== 304) {
        expect(Object.keys(answers[op.id]!), `${op.id} 가 계약에 없는 ${r.status} 를 냈다`).toContain(String(r.status))
        const schema = answers[op.id]![r.status]
        if (schema) expect(check(schema, answer, contract.schemas), `${op.id} 의 답: ${text.slice(0, 500)}`).toEqual([])
        else expect(answer).toBeNull()
      }
    } else {
      expect(check({ $ref: '#/components/schemas/Error' }, answer, contract.schemas), text).toEqual([])
      const { code } = answer as ErrorBody
      expect([...op.errors, ...ALWAYS], `${op.id} 가 x-errors 에 없는 ${code} 를 냈다`).toContain(code)
      expect(r.status).toBe(contract.errors[code as keyof typeof contract.errors].http)
    }
    return { status: r.status, body: answer as T, headers: r.headers }
  }
  /** 성공해야 하는 요청 */
  async call<T = unknown>(method: string, path: string, body?: unknown, o?: Options): Promise<T> {
    const r = await this.raw<T>(method, path, body, o)
    expect(r.status, `${method} ${path} → ${JSON.stringify(r.body)}`).toBeLessThan(400)
    return r.body
  }
  /** 이 오류가 나야 하는 요청 */
  async fails(code: string, method: string, path: string, body?: unknown, o?: Options): Promise<ErrorBody> {
    const r = await this.raw<ErrorBody>(method, path, body, o)
    expect(r.body?.code, `${method} ${path} → ${r.status} ${JSON.stringify(r.body)}`).toBe(code)
    return r.body
  }
  /** 실시간 알림을 듣는다 */
  async listen(storeId: string, after?: number): Promise<Listener> {
    const r = await exports.default.fetch(`https://api.test/v1/stores/${storeId}/events${after === undefined ? '' : `?after=${after}`}`, {
      headers: { upgrade: 'websocket', 'sec-websocket-protocol': `ordernow.v1, bearer.${this.token}` },
    })
    expect(r.status).toBe(101)
    expect(r.headers.get('sec-websocket-protocol')).toBe('ordernow.v1')
    return new Listener(r.webSocket!)
  }
}

export interface Event { seq: number; type: string; entityId: string; revision: number | null; at: string; data: any }
export class Listener {
  readonly events: Event[] = []
  readonly texts: string[] = []
  closed: { code: number; reason: string } | null = null
  constructor(readonly socket: WebSocket) {
    socket.addEventListener('message', m => {
      const text = m.data as string
      if (text === 'pong') return void this.texts.push(text)
      const e = JSON.parse(text) as Event, schema = events[e.type]
      this.events.push(e)
      if (!schema) throw new Error(`events.json 에 없는 ${e.type}`)
      this.problems.push(...check(schema, e.data, contract.schemas).map(p => `${e.type} ${p.field}: ${p.message}`))
    })
    socket.addEventListener('close', c => { this.closed = { code: c.code, reason: c.reason } })
    socket.accept()
  }
  private readonly problems: string[] = []
  /** 이 알림이 올 때까지 기다린다 */
  async waitFor(type: string, match: (e: Event) => boolean = () => true): Promise<Event> {
    const found = await vi.waitFor(() => this.events.find(e => e.type === type && match(e)) ?? expect.fail(`${type} 이 안 왔다. 온 것: ${this.events.map(e => e.type).join()}`))
    expect(this.problems).toEqual([])
    return found
  }
  of(type: string) { return this.events.filter(e => e.type === type) }
}

export const CODES: Record<string, string> = { coffee: '11111111', burger: '22222222', korean: '33333333' }
export const P256 = { name: 'ECDSA', namedCurve: 'P-256' }

/** 등록하고 토큰까지 받은 기기 */
export class DeviceCaller extends Caller {
  constructor(client: string, readonly id: string, readonly label: string, readonly storeId: string, readonly terminalId: string | null, private readonly key: CryptoKey) {
    super(null, client)
  }
  async signed(signedAt = new Date().toISOString(), nonce = crypto.randomUUID()) {
    const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, this.key, new TextEncoder().encode(`${this.id}.${signedAt}.${nonce}`))
    return { signedAt, nonce, signature: toBase64Url(signature) }
  }
  async login(): Promise<this> {
    this.token = null
    const { accessToken } = await this.call<{ accessToken: string }>('POST', `/v1/devices/${this.id}/token`, await this.signed())
    this.token = accessToken
    return this
  }
}
async function device(client: string, code: string): Promise<DeviceCaller> {
  const pair = await crypto.subtle.generateKey(P256, false, ['sign', 'verify']) as CryptoKeyPair
  const d = await new Caller(null, client).call<{ deviceId: string; label: string; storeId: string; terminalId: string | null }>('POST', '/v1/devices',
    { code, publicKeyJwk: await crypto.subtle.exportKey('jwk', pair.publicKey), appVersion: '1.0.0' })
  return await new DeviceCaller(client, d.deviceId, d.label, d.storeId, d.terminalId, pair.privateKey).login()
}
export const kiosk = (storeId = 'coffee') => device('kiosk/1.0.0', CODES[storeId]!)
export const tablet = (storeId = 'coffee') => device('manager/1.0.0', `${CODES[storeId]!.slice(0, 7)}8`)
export const display = (storeId = 'coffee') => device('display/1.0.0', `${CODES[storeId]!.slice(0, 7)}9`)

/** 태블릿에서 PIN 을 누른 직원 */
export async function staff(on: DeviceCaller, role = 'STAFF', pin = '000000'): Promise<Caller> {
  const { staff } = await on.call<{ staff: { staffId: string; role: string }[] }>('GET', `/v1/stores/${on.storeId}/staff`)
  const { tokens } = await on.call<{ tokens: { accessToken: string } }>('POST', '/v1/staff/unlock', { staffId: staff.find(s => s.role === role)!.staffId, pin })
  return new Caller(tokens.accessToken, 'manager/1.0.0')
}

export const PHONES = { OWNER: '01000000000', MANAGER: '01000000001', STAFF: '01000000002' }
export const SMS_CODE = '123456'
/** 매장 관리에 휴대폰 번호로 로그인한 사람. 체험 매장 세 곳에서 모두 같은 역할이다 */
export async function member(role: keyof typeof PHONES = 'OWNER', phone = PHONES[role]): Promise<Caller> {
  const web = new Caller(null, 'manager/1.0.0')
  const { challengeId } = await web.call<{ challengeId: string }>('POST', '/v1/auth/phone', { phone })
  const { tokens } = await web.call<{ tokens: Tokens }>('POST', '/v1/auth/phone/verify', { challengeId, code: SMS_CODE })
  return new Caller(tokens.accessToken, 'manager/1.0.0')
}

/* ── 손님이 하는 일 ── */
export const AMERICANO = { itemId: 'ame', options: { temp: ['ice'], size: ['l'] }, quantity: 1 }
type Command = CartCommand extends infer C ? (C extends CartCommand ? Omit<C, 'actionId' | 'expectedRevision' | 'source'> : never) : never

export const start = (k: Caller, storeId = 'coffee') => k.call<Session>('POST', '/v1/sessions', { storeId, channel: 'KIOSK', fulfillment: 'TAKEOUT' })
export const command = (c: Command, revision: number, actionId = newId('act', Date.now())) => ({ ...c, actionId, expectedRevision: revision, source: 'TOUCH' as const })
export function change(k: Caller, cart: { cartId: string; revision: number }, c: Command): Promise<Cart> {
  const body = command(c, cart.revision)
  return k.call('POST', `/v1/carts/${cart.cartId}/commands`, body, { key: body.actionId })
}
export function changeFails(k: Caller, code: string, cart: { cartId: string; revision: number }, c: Command): Promise<ErrorBody> {
  const body = command(c, cart.revision)
  return k.fails(code, 'POST', `/v1/carts/${cart.cartId}/commands`, body, { key: body.actionId })
}
export const orderBody = (s: Session, cart: Cart) =>
  ({ sessionId: s.sessionId, cartId: cart.cartId, expectedRevision: cart.revision, expectedTotalWon: cart.totalWon, fulfillment: 'TAKEOUT' as const })
/** 세션을 열고 아메리카노 한 잔을 담아 주문까지 만든다 */
export async function ordered(k: Caller, storeId = 'coffee', line: typeof AMERICANO | { itemId: string; options: Record<string, string[]>; quantity: number } = AMERICANO) {
  const session = await start(k, storeId)
  const cart = await change(k, { cartId: session.cartId, revision: session.cartRevision }, { op: 'ADD', lines: [line] })
  const order = await k.call<Order>('POST', '/v1/orders', orderBody(session, cart))
  return { session, cart, order }
}
export const pay = (k: Caller, order: Order, method: 'TERMINAL_CARD' | 'CASH' = 'TERMINAL_CARD') =>
  k.call<PaymentAttempt>('POST', `/v1/orders/${order.orderId}/payments`, { method, expectedAmountWon: order.totalWon })
export const approval = (a: PaymentAttempt, more: Record<string, unknown> = {}) => ({
  result: 'APPROVED', amountWon: a.amountWon, terminalId: a.terminalId ?? 't1', terminalTxId: crypto.randomUUID(), approvalNo: '12345678',
  approvedAt: new Date().toISOString(), cardName: '신한카드', maskedPan: '1234-56**-****-7890', ...more,
})
export const report = (k: Caller, a: PaymentAttempt, body: Record<string, unknown>) =>
  k.call<PaymentAttempt>('POST', `/v1/orders/${a.orderId}/payments/${a.attemptId}/result`, body)
/** 카드로 결제까지 마친 주문 */
export async function paid(k: Caller, storeId = 'coffee', line?: Parameters<typeof ordered>[2]) {
  const o = await ordered(k, storeId, line), attempt = await pay(k, o.order)
  await report(k, attempt, approval(attempt))
  return { ...o, attempt, order: await k.call<Order>('GET', `/v1/orders/${o.order.orderId}`) }
}
export const accept = (t: Caller, order: Order) => t.call<Order>('POST', `/v1/orders/${order.orderId}/acceptance`, { revision: order.revision })
export const move = (s: Caller, order: Order, to: string, more = {}) =>
  s.call<Order>('POST', `/v1/orders/${order.orderId}/transitions`, { to, expectedRevision: order.revision, ...more })
export const callStaff = (k: Caller, body: Record<string, unknown> = {}) => k.raw<HelpRequest>('POST', '/v1/help-requests', { kind: 'HELP', step: 'MENU', ...body })

/* ── 메뉴판 ── */
export interface Entry<T> { revision: number; value: T }
export interface CatalogDraft {
  publishedVersion: number; editRevision: number; changed: boolean; categories: Entry<Catalog['categories']>; groups: Entry<Catalog['groups'][number]>[]; items: Entry<Catalog['items'][number]>[]
  alternatives: Entry<Catalog['alternatives']>; problems: { field: string; code: string; message: string }[]
}
export const openDraft = (who: Caller, storeId = 'coffee') => who.call<CatalogDraft>('GET', `/v1/stores/${storeId}/catalog-draft`)
export const ifMatch = (revision: number) => ({ headers: { 'if-match': String(revision) } })
/** 점장이 메뉴 하나를 고쳐 메뉴판을 새 버전으로 낸다 */
export async function publish(storeId: string, itemId: string, edit: Partial<Catalog['items'][number]>): Promise<void> {
  const manager = await member('MANAGER'), draft = await openDraft(manager, storeId), { value, revision } = draft.items.find(e => e.value.itemId === itemId)!
  await manager.call('PUT', `/v1/stores/${storeId}/items/${itemId}`, { ...value, ...edit }, ifMatch(revision))
  await manager.call('POST', `/v1/stores/${storeId}/catalog/publish`, { expectedCatalogVersion: draft.publishedVersion })
}

/* ── 시계 ── */
export const hub = (storeId = 'coffee') => env.STORE_HUB.get(env.STORE_HUB.idFromName(storeId))
/** 시계를 앞으로 돌리고 알람을 울린다 */
export async function pass(ms: number, storeId = 'coffee'): Promise<void> {
  vi.setSystemTime(Date.now() + ms)
  await runDurableObjectAlarm(hub(storeId))
}
/** StoreHub 안의 표를 직접 본다 */
export const query = <T>(sql: string, storeId = 'coffee') =>
  runInDurableObject(hub(storeId), (_, state) => state.storage.sql.exec(sql).toArray() as unknown as T[])
