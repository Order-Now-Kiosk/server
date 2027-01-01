// 토큰을 보고 "부른 사람"을 알아낸다
import { ApiError } from '../lib/errors'
import type { Operation } from '../lib/contract'
import type { Env } from '../env'
import { readToken, type DeviceKind } from './token'

/** 기기 */
export interface DeviceActor {
  kind: 'DEVICE'
  id: string
  storeId: string
  deviceKind: DeviceKind
  label: string
  terminalId: string | null
  paused: boolean
  /** 토큰이 끝나는 때 */
  exp: number
}
/** PIN 을 누른 직원 */
export interface StaffActor {
  kind: 'STAFF'
  id: string
  storeId: string
  role: 'STAFF' | 'MANAGER' | 'OWNER'
  name: string
  exp: number
}
export type Actor = DeviceActor | StaffActor

interface DeviceRow { store_id: string; kind: DeviceKind; label: string; terminal_id: string | null; paused: number; revoked_at: number | null }

/** 토큰은 15분 살아 있으므로, 그 사이 끊긴 기기나 그만둔 직원인지 데이터베이스에서 다시 본다 */
export async function actorOf(env: Env, token: string | undefined, now: number): Promise<Actor | null> {
  const claims = await readToken(env.TOKEN_SECRET, token, now)
  if (!claims) return null
  const exp = claims.exp * 1000

  if (claims.kind === 'DEVICE') {
    const d = await env.DB.prepare('SELECT store_id, kind, label, terminal_id, paused, revoked_at FROM devices WHERE device_id = ?').bind(claims.sub).first<DeviceRow>()
    if (!d) return null
    if (d.revoked_at !== null) throw new ApiError('DEVICE_REVOKED')
    return { kind: 'DEVICE', id: claims.sub, storeId: d.store_id, deviceKind: d.kind, label: d.label, terminalId: d.terminal_id, paused: !!d.paused, exp }
  }
  const s = await env.DB.prepare(
    `SELECT s.store_id, s.role, s.display_name FROM staff_members s
     JOIN devices d ON d.device_id = ? AND d.store_id = s.store_id AND d.revoked_at IS NULL
     WHERE s.staff_id = ? AND s.active = 1`,
  ).bind(claims.deviceId, claims.sub).first<{ store_id: string; role: StaffActor['role']; display_name: string }>()
  return s && { kind: 'STAFF', id: claims.sub, storeId: s.store_id, role: s.role, name: s.display_name, exp }
}

const RANK = { STAFF: 1, MANAGER: 2, OWNER: 3 }
const DEVICE_ROLE = { KIOSK: 'DEVICE_KIOSK', STAFF_TABLET: 'DEVICE_STAFF', DISPLAY: 'DEVICE_DISPLAY' }

/** 이 일을 해도 되는 역할인지. 점장은 직원이 하는 일도 할 수 있다 */
function hasRole(actor: Actor, role: string): boolean {
  if (actor.kind === 'DEVICE') return DEVICE_ROLE[actor.deviceKind] === role
  return role in RANK && RANK[actor.role] >= RANK[role as keyof typeof RANK]
}

/** 부를 수 있는 사람인지 본다. 누구인지 모르면 401, 역할이나 지점이 다르면 403 */
export async function authorize(env: Env, op: Operation, token: string | undefined, storeId: string | undefined, now: number): Promise<Actor | null> {
  if (op.roles.includes('PUBLIC')) return null
  let actor: Actor | null = null
  try {
    actor = await actorOf(env, token, now)
  } catch (e) {
    /* "끊긴 기기"라고 답하기로 계약한 API 에서만 그렇게 말한다. 다른 데서는 401 → 토큰을 다시 달라고 하다가 알게 된다 */
    if (!(e instanceof ApiError) || op.errors.includes(e.code)) throw e
  }
  if (!actor) throw new ApiError('UNAUTHENTICATED')
  if (!op.roles.some(role => hasRole(actor, role))) throw new ApiError('FORBIDDEN')
  if (storeId !== undefined && storeId !== actor.storeId) throw new ApiError('FORBIDDEN')
  return actor
}
