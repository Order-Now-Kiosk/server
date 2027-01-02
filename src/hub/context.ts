// 요청 하나를 다루는 동안 쓰는 것을 한데 묶는다: 데이터베이스, 지금 시각, 부른 사람, 매장 설정
import { isApp, type Actor, type DeviceActor } from '../auth/actor'
import type { DeviceKind } from '../auth/token'
import type { Capabilities, Catalog, StoreSettings as Settings } from '../generated/schema'
import { contract, type Machine } from '../lib/contract'
import { fail } from '../lib/errors'
import { newId } from '../lib/ids'
import { businessDate, MINUTE } from '../lib/time'
import type { Sql } from './sql'

/** 점주가 정한 것. 계약의 StoreSettings 그대로다 */
export type StoreSettings = Omit<Settings, 'revision'>
/** 지금 쓰는 기기. 끊은 것은 없다 */
export interface StoreDevice { deviceId: string; kind: DeviceKind; label: string; paused: boolean }
export interface StoreConfig {
  storeId: string
  name: string
  branch: string
  businessNo: string
  settings: StoreSettings
  catalogVersion: number
  layoutVersion: number
  devices: StoreDevice[]
  /** 앱에 등록한 카드로 낼 길이 있다. 지금은 모의 결제뿐이다 */
  appCards: boolean
}
/** 앱에 등록한 카드. 앞에서 주인을 확인하고 넘긴다 */
export interface AppCard { cardName: string; last4: string }

/** 앱 손님의 것으로 적어 둘 번호들 */
export interface AppRefs { ownerId: string; ids: string[] }

/** 메뉴판의 그 판이 아직 메모리에 없다. StoreHub 가 D1 에서 읽어 온 뒤 처음부터 다시 한다 */
export class NeedCatalog extends Error {
  constructor(readonly version: number) { super(`catalog ${version}`) }
}

/** 알림을 받을 쪽. staff 는 직원 화면 모두, kiosk:dev_… 와 staff:dev_… 는 그 기기 하나 */
export type Audience = 'staff' | 'display' | 'kiosk' | `kiosk:${string}` | `staff:${string}` | 'app' | `owner:${string}`

export class HubContext {
  constructor(
    readonly sql: Sql,
    readonly store: StoreConfig,
    private readonly catalogs: ReadonlyMap<number, Catalog>,
    /** 지금 시각. 밀린 일을 할 때는 그 일이 일어났어야 할 시각 */
    readonly now: number,
    private readonly caller: Actor | null,
    /** X-Client. 'kiosk/1.0.0' */
    readonly client: string,
  ) {}

  id(prefix: string): string {
    return newId(prefix, this.now)
  }
  get actor(): Actor {
    if (!this.caller) throw new Error('부른 사람이 없는 일입니다')
    return this.caller
  }
  /** 부른 키오스크 */
  get kiosk(): DeviceActor {
    const a = this.actor
    return a.kind === 'DEVICE' && a.deviceKind === 'KIOSK' ? a : fail('FORBIDDEN')
  }
  catalog(version = this.store.catalogVersion): Catalog {
    const c = this.catalogs.get(version)
    if (!c) throw new NeedCatalog(version)
    return c
  }
  get storeLabel(): string {
    return `${this.store.name} ${this.store.branch}`.trim()
  }
  get businessDate(): string {
    return businessDate(this.now, this.store.settings.businessDayStart)
  }
  /** 화면에 켜 줄 기능. 점주가 켰더라도 서버가 아직 못 하는 것은 꺼진 것으로 답한다. 눌러도 안 되는 단추가 보이지 않게 한다 */
  get capabilities(): Capabilities {
    const { flags, cashEnabled, appPaymentEnabled } = this.store.settings
    /* 말로 주문과 미리 주문은 다음 단계에서 만든다 */
    return { voice: false, handoff: flags.handoff, handoffWays: flags.handoff ? this.handoffWays() : [], camera: flags.camera, newLayout: flags.newLayout, preorder: false, appPayment: appPaymentEnabled && this.store.appCards, cash: cashEnabled }
  }

  /** 이 지점의 키오스크가 휴대폰 주문을 받는 방법. 모두에서 되는 것이 앞이고, 둘 다 그러면 NFC, 어느 것도 아니면 QR 이 앞이다 */
  private handoffWays(): Capabilities['handoffWays'] {
    const kiosks = this.store.devices.filter(d => d.kind === 'KIOSK'), working = kiosks.filter(d => !d.paused)
    if (kiosks.length && !working.length) return []
    const told = this.sql.all<{ health: string; last_seen_at: number }>('SELECT health, last_seen_at FROM device_state WHERE device_id IN (SELECT value FROM json_each(?))', JSON.stringify(working.map(d => d.deviceId)))
    /* 켜져 있는 것만 본다. 모두 꺼졌으면 마지막으로 알려 온 것을 본다 */
    const on = told.filter(d => this.now - d.last_seen_at < 3 * MINUTE), health = (on.length ? on : told).map(d => JSON.parse(d.health) as { nfc?: string; qr?: string })
    if (!health.length) return ['QR', 'NFC']
    const ready = (way: 'nfc' | 'qr') => health.filter(h => h[way] === 'READY').length
    const ways: Capabilities['handoffWays'] = ready('nfc') === health.length ? ['NFC', 'QR'] : ['QR', 'NFC']
    return ways.filter(w => ready(w === 'NFC' ? 'nfc' : 'qr') > 0)
  }

  /** 이 답에 함께 적을 것 (src/worker/app-refs.ts) */
  readonly refs: AppRefs[] = []
  /** 앱이 번호만 보내도 어느 지점 것인지 찾게, 만든 것의 번호와 주인을 D1 에 적으라고 한다 */
  keepRefs(ownerId: string, ...ids: string[]): void {
    this.refs.push({ ownerId, ids })
  }

  /** 키오스크와 앱 손님은 자기 것만, 직원은 우리 지점 것을 본다. 남의 것이면 있는지도 알려 주지 않는다 */
  mine<T extends { device_id: string | null; owner_id?: string | null }>(row: T | null): T {
    if (!row) return fail('NOT_FOUND')
    const a = this.actor
    if (a.kind === 'DEVICE' && a.deviceKind === 'KIOSK' && row.device_id !== a.id) return fail('NOT_FOUND')
    if (isApp(a) && !(row.owner_id && a.owners?.includes(row.owner_id))) return fail('NOT_FOUND')
    return row
  }

  /** 상태를 바꾸기 전에 states.json 에 있는 변화인지 본다. 없는 변화는 서버의 잘못이므로 멈춘다 */
  next(machine: Machine, from: string, event: string, to: string): string {
    if (!contract.states[machine].some(t => t.event === event && t.to === to && t.from.includes(from))) {
      throw new Error(`states.json 에 없는 변화: ${machine} ${from} -${event}-> ${to}`)
    }
    return to
  }

  /** 화면에 알린다. 여기서는 적기만 하고, 모두 저장된 뒤에 StoreHub 가 보낸다 */
  emit(type: string, entityId: string, revision: number | null, audience: (Audience | null)[], data: unknown): void {
    this.sql.insert('events', {
      type, entity_id: entityId, revision, at: this.now,
      audience: JSON.stringify(audience.filter(a => a !== null)), data: JSON.stringify(data),
    })
  }
}

/** StoreHub 가 하는 일 하나. 상태와 본문을 돌려준다 */
export interface HubRequest {
  params: Record<string, string>
  query: Record<string, unknown>
  /** 계약의 모양인지는 이미 확인했다 */
  body: unknown
  /** startPayment 가 APP_CARD 일 때. 쓸 수 없는 카드면 null */
  card?: AppCard | null
}
export type HubAnswer = [status: number, body?: unknown]
export type HubHandler = (x: HubContext, r: HubRequest) => HubAnswer
