// 토큰을 보고 "부른 사람"을 알아낸다
import { ApiError, fail } from '../lib/errors'
import type { Operation } from '../lib/contract'
import type { Env } from '../env'
import { SECOND } from '../lib/time'
import { storeOfRef } from '../worker/app-refs'
import { hubOf } from '../worker/hub'
import { readToken, type Claims, type DeviceKind } from './token'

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
/** 직원. 직원 화면에서 PIN 을 눌렀거나, 매장 관리에 휴대폰 번호로 로그인했다 */
export interface StaffActor {
  kind: 'STAFF'
  id: string
  storeId: string
  role: 'STAFF' | 'MANAGER' | 'OWNER'
  name: string
  exp: number
}
/** 지점에 매이지 않은 사람. 휴대폰 번호로 로그인했거나(MEMBER) 앱을 로그인 없이 쓴다(GUEST). 직원이면 지점의 일을 할 때 그 지점의 StaffActor 가 된다 */
export interface AppActor {
  kind: 'MEMBER' | 'GUEST'
  id: string
  /** 이 가운데 하나가 주인이면 내 것이다: 나와, 내가 비회원일 때 쓰던 아이디. StoreHub 로 보낼 때만 채운다 (src/worker/app-refs.ts) */
  owners?: string[]
  exp: number
}
/** 지점이 정해진 사람과 기기 */
export type StoreActor = DeviceActor | StaffActor
export type Actor = StoreActor | AppActor

/** 탈퇴를 시작하고 이만큼은 그 손님의 다른 요청을 받지 않는다 */
export const LEAVING_MS = 30 * SECOND

export const isApp = (a: Actor): a is AppActor => a.kind === 'MEMBER' || a.kind === 'GUEST'
export const storeActor = (a: Actor | null): StoreActor => (a && !isApp(a) ? a : fail('FORBIDDEN'))

interface DeviceRow { store_id: string; kind: DeviceKind; label: string; terminal_id: string | null; paused: number; revoked_at: number | null }

/** 토큰은 15분 살아 있으므로, 그 사이 끊긴 기기나 그만둔 직원인지 데이터베이스에서 다시 본다 */
async function actorOf(env: Env, op: Operation, token: string | undefined, params: Record<string, string>, now: number): Promise<Actor | null> {
  const claims = await readToken(env.TOKEN_SECRET, token, now)
  if (!claims) return null
  const exp = claims.exp * 1000
  if ('epoch' in claims) return memberOf(env, op, claims, params, now)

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

/* ── 휴대폰 번호로 로그인한 사람과 비회원 ── */
/** 이 요청이 어느 지점의 일인지. 주소에 지점이 없으면 가리키는 것에서 찾는다 */
async function storeOf(env: Env, params: Record<string, string>, mine: string[]): Promise<string | null> {
  if (params.storeId) return params.storeId
  const ask = (table: string, column: string, id: string) => env.DB.prepare(`SELECT store_id FROM ${table} WHERE ${column} = ?`).bind(id).first<string>('store_id')
  if (params.deviceId) return ask('devices', 'device_id', params.deviceId)
  if (params.staffId) return ask('staff_members', 'staff_id', params.staffId)
  if (params.photoId) return ask('photos', 'photo_id', params.photoId)
  /* 주문처럼 StoreHub 에만 있는 것. 일하는 지점이 여럿이면 지점마다 물어본다 */
  if (mine.length <= 1) return mine[0] ?? null
  const found = await Promise.all(mine.map(storeId => hubOf(env, storeId).owns(params)))
  return mine[found.indexOf(true)] ?? null
}

/** 로그인은 한 번 하고 여러 지점을 오간다. 그 지점의 직원이면 그 지점에서의 역할로 바꿔 준다 */
async function memberOf(env: Env, op: Operation, claims: Extract<Claims, { epoch: number }>, params: Record<string, string>, now: number): Promise<Actor | null> {
  const { results } = await env.DB.prepare(
    `SELECT u.login_epoch, u.leaving_at, m.store_id, m.staff_id, m.role, m.display_name FROM users u
     LEFT JOIN staff_members m ON m.phone_hash = u.phone_hash AND m.active = 1 WHERE u.user_id = ? AND u.merged_into IS NULL`,
  ).bind(claims.sub).all<{ login_epoch: number; leaving_at: number | null; store_id: string | null; staff_id: string; role: StaffActor['role']; display_name: string }>()
  if (results[0]?.login_epoch !== claims.epoch) return null
  if (op.id !== 'deleteMe' && (results[0].leaving_at ?? 0) > now - LEAVING_MS) return null

  const member: AppActor = { kind: claims.kind, id: claims.sub, exp: claims.exp * 1000 }
  if (!op.roles.some(role => role in RANK)) return member
  const jobs = results.flatMap(r => (r.store_id === null ? [] : [{ ...r, store_id: r.store_id }]))
  /* 직원도 손님으로 주문한다. 내가 앱에서 한 주문이면 어느 지점의 것이든 손님으로 본다 */
  if (jobs.length && params.orderId && op.roles.includes('MEMBER') && await storeOfRef(env, claims.sub, params.orderId)) return member
  const storeId = await storeOf(env, params, jobs.map(j => j.store_id)), job = jobs.find(j => j.store_id === storeId)
  if (job) return { kind: 'STAFF', id: job.staff_id, storeId: job.store_id, role: job.role, name: job.display_name, exp: member.exp }
  /* 번호가 가리키는 것이 내가 일하는 지점에 없다. 다른 지점에 있는지는 알려 주지 않는다 */
  return params.storeId === undefined && jobs.length ? fail('NOT_FOUND') : member
}

const RANK = { STAFF: 1, MANAGER: 2, OWNER: 3 }
const DEVICE_ROLE = { KIOSK: 'DEVICE_KIOSK', STAFF_TABLET: 'DEVICE_STAFF', DISPLAY: 'DEVICE_DISPLAY' }

/** 이 일을 해도 되는 역할인지. 점장은 직원이 하는 일도 할 수 있다 */
function hasRole(actor: Actor, role: string): boolean {
  if (actor.kind === 'DEVICE') return DEVICE_ROLE[actor.deviceKind] === role
  if (isApp(actor)) return role === actor.kind
  return role in RANK && RANK[actor.role] >= RANK[role as keyof typeof RANK]
}

/** 부를 수 있는 사람인지 본다. 누구인지 모르면 401, 역할이나 지점이 다르면 403 */
export async function authorize(env: Env, op: Operation, token: string | undefined, params: Record<string, string>, now: number): Promise<Actor | null> {
  if (op.roles.includes('PUBLIC')) return null
  let actor: Actor | null = null
  try {
    actor = await actorOf(env, op, token, params, now)
  } catch (e) {
    /* "끊긴 기기"라고 답하기로 계약한 API 에서만 그렇게 말한다. 다른 데서는 401 → 토큰을 다시 달라고 하다가 알게 된다 */
    if (!(e instanceof ApiError) || e.code !== 'DEVICE_REVOKED' || op.errors.includes(e.code)) throw e
  }
  if (!actor) throw new ApiError('UNAUTHENTICATED')
  if (!op.roles.some(role => hasRole(actor, role))) throw new ApiError('FORBIDDEN')
  if (params.storeId === undefined) return actor
  if (!isApp(actor)) return params.storeId === actor.storeId ? actor : fail('FORBIDDEN')
  /* 손님은 어느 지점이든 볼 수 있다. 없는 지점만 막는다 */
  if (!await env.DB.prepare('SELECT 1 FROM stores WHERE store_id = ?').bind(params.storeId).first()) throw new ApiError('NOT_FOUND')
  return actor
}
