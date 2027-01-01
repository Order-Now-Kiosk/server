// 요청 하나를 다루는 동안 쓰는 것을 한데 묶는다: 데이터베이스, 지금 시각, 부른 사람, 매장 설정
import type { Actor, DeviceActor } from '../auth/actor'
import type { DeviceKind } from '../auth/token'
import type { Capabilities, Catalog } from '../generated/schema'
import { contract, type Machine } from '../lib/contract'
import { fail } from '../lib/errors'
import { newId } from '../lib/ids'
import { businessDate } from '../lib/time'
import type { Sql } from './sql'

export interface StoreSettings {
  /** 영업일이 바뀌는 시각. '05:00' */
  businessDayStart: string
  /** 요일마다 [여는 때, 닫는 때] 여러 개 */
  hours: Record<string, [string, string][]>
  /** 따로 정한 쉬는 날. 'YYYY-MM-DD' */
  closedDates: string[]
  /** 번호를 부를 때 알려 주는 받을 곳 */
  pickupLabel: string
  baseLevel: number
  paused: boolean
  capabilities: Omit<Capabilities, 'handoffWays'>
}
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
}

/** 메뉴판의 그 판이 아직 메모리에 없다. StoreHub 가 D1 에서 읽어 온 뒤 처음부터 다시 한다 */
export class NeedCatalog extends Error {
  constructor(readonly version: number) { super(`catalog ${version}`) }
}

/** 알림을 받을 쪽. staff 는 직원 화면 모두, kiosk:dev_… 와 staff:dev_… 는 그 기기 하나 */
export type Audience = 'staff' | 'display' | 'kiosk' | `kiosk:${string}` | `staff:${string}`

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
    return `${this.store.name} ${this.store.branch}`
  }
  get businessDate(): string {
    return businessDate(this.now, this.store.settings.businessDayStart)
  }
  get capabilities(): Capabilities {
    /* 휴대폰에서 이어 받기(handoff)는 다음 단계라서 방법이 없다 */
    return { ...this.store.settings.capabilities, handoffWays: [] }
  }

  /** 키오스크는 자기 것만, 직원은 우리 지점 것을 본다. 남의 것이면 있는지도 알려 주지 않는다 */
  mine<T extends { device_id: string | null }>(row: T | null): T {
    if (!row) return fail('NOT_FOUND')
    const a = this.actor
    if (a.kind === 'DEVICE' && a.deviceKind === 'KIOSK' && row.device_id !== a.id) return fail('NOT_FOUND')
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
}
export type HubAnswer = [status: number, body?: unknown]
export type HubHandler = (x: HubContext, r: HubRequest) => HubAnswer
