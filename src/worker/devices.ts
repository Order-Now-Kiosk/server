// 기기 등록, 기기 토큰, 직원 PIN. 데이터베이스(D1)만 쓰고 StoreHub 는 부르지 않는다
import { storeActor } from '../auth/actor'
import { hashPhone, hashPin, keyedHash, sameText } from '../auth/hash'
import { signToken, type DeviceKind } from '../auth/token'
import { isOn, type Env } from '../env'
import { OFFLINE_MS, type DeviceStateRow } from '../hub/device'
import { fail, invalid } from '../lib/errors'
import { bytes, fromBase64Url, newId, sha256, stableJson } from '../lib/ids'
import { iso, MINUTE } from '../lib/time'
import type { Device, StaffRole } from '../generated/schema'
import type { WorkerHandler } from './handler'
import { announce, hubOf, tellHub } from './hub'
import { countOrFail, uncount } from './limit'

interface DeviceRow {
  device_id: string; store_id: string; kind: DeviceKind; label: string; place: string | null; terminal_id: string | null
  app_version: string | null; paused: number; registered_at: number; register_mark: string; public_key: string
}
/** state 는 기기가 StoreHub 에 마지막으로 알려 온 상태. 아직 없으면 등록한 때를 본다 */
function deviceView(d: DeviceRow, state: DeviceStateRow | undefined, now: number): Device {
  const quiet = now - d.registered_at >= OFFLINE_MS
  return {
    deviceId: d.device_id, storeId: d.store_id, kind: d.kind, label: d.label, place: d.place, terminalId: d.terminal_id,
    appVersion: state?.app_version ?? d.app_version, lastSeenAt: iso(state?.last_seen_at ?? d.registered_at), problem: state?.problem ?? (quiet ? 'OFFLINE' : 'NONE'), paused: !!d.paused,
  }
}

/* ── 등록 ── */
const CODE_MS = 10 * MINUTE

/** 기기를 등록할 번호를 만든다. 창을 닫았다 다시 열어 같은 내용으로 부르면 아직 안 쓴 그 번호를 다시 준다 */
export const createDeviceCode: WorkerHandler = async ({ env, actor, body, now }) => {
  const { storeId } = storeActor(actor), b = body as { kind: DeviceKind; label: string; place?: string; terminalId?: string }
  const label = b.label.trim() || invalid('label', '이름을 적어 주세요'), place = b.place?.trim() || null, terminalId = b.terminalId?.trim() || null
  await checkLabel(env, storeId, label)

  const open = 'store_id = ? AND label = ? AND reusable = 0 AND used_at IS NULL'
  const old = await env.DB.prepare(`SELECT code, kind, place, terminal_id, expires_at FROM device_codes WHERE ${open} AND expires_at > ?`).bind(storeId, label, now)
    .first<{ code: string; kind: DeviceKind; place: string | null; terminal_id: string | null; expires_at: number }>()
  if (old && old.kind === b.kind && old.place === place && old.terminal_id === terminalId) return { status: 201, body: { code: old.code, expiresAt: iso(old.expires_at) } }

  const expiresAt = now + CODE_MS
  for (;;) {
    const code = [...crypto.getRandomValues(new Uint32Array(8))].map(n => n % 10).join('')
    const [, , made] = await env.DB.batch([
      env.DB.prepare('DELETE FROM device_codes WHERE reusable = 0 AND expires_at <= ?').bind(now),
      /* 내용을 고쳐 다시 만들었다. 같은 이름의 앞 번호는 닫는다 */
      env.DB.prepare(`DELETE FROM device_codes WHERE ${open}`).bind(storeId, label),
      env.DB.prepare('INSERT INTO device_codes (code, store_id, kind, label, place, terminal_id, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
        .bind(code, storeId, b.kind, label, place, terminalId, expiresAt),
    ])
    if (made!.meta.changes) return { status: 201, body: { code, expiresAt: iso(expiresAt) } }
  }
}

const P256 = { name: 'ECDSA', namedCurve: 'P-256' }
const importPublicKey = (x: string, y: string) => crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x, y }, P256, false, ['verify'])

/** 등록 번호로 기기를 등록한다. 기기는 공개키만 보내고 개인키는 기기 밖으로 나오지 않는다 */
export const registerDevice: WorkerHandler = async ({ env, body, key, ip, now }) => {
  const { code, publicKeyJwk: jwk, appVersion } = body as { code: string; publicKeyJwk: { kty?: unknown; crv?: unknown; x?: unknown; y?: unknown }; appVersion: string }
  const { kty, crv, x, y } = jwk
  if (kty !== 'EC' || crv !== 'P-256' || typeof x !== 'string' || typeof y !== 'string') invalid('publicKeyJwk', 'P-256 공개키가 아니에요')
  await importPublicKey(x, y).catch(() => invalid('publicKeyJwk', 'P-256 공개키가 아니에요'))
  const publicKey = `${x}.${y}`, mark = await sha256(stableJson(body)), demo = isOn(env.DEMO) ? 1 : 0

  /* 여덟 자리를 마구 눌러 맞히지 못하게 한다. 한 곳에서 10분에 스무 번까지 틀릴 수 있다 */
  const tries = `register:${await keyedHash(env.PIN_SECRET, `ip:${ip}`)}`
  await countOrFail(env, tries, 20, 10 * MINUTE, now)

  /* 등록 번호를 확인하고, 기기를 적고, 번호를 닫는 일을 한 묶음으로 한다. 두 대가 같은 번호를 동시에 눌러도 한 대만 된다.
     답을 못 받아 같은 요청을 다시 보낸 기기는 이미 적혀 있으므로 INSERT 가 아무것도 하지 않는다 */
  const usable = 'code = ?1 AND used_at IS NULL AND (expires_at IS NULL OR expires_at > ?2) AND (reusable = 0 OR ?3 = 1)'
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO devices (device_id, store_id, kind, label, place, terminal_id, public_key, app_version, registered_at, register_key, register_mark)
       SELECT ?4, c.store_id, c.kind,
         COALESCE(c.label, (n.count + 1) || CASE c.kind WHEN 'KIOSK' THEN '번 키오스크' WHEN 'STAFF_TABLET' THEN '번 직원 태블릿' ELSE '번 번호판' END),
         c.place, COALESCE(c.terminal_id, CASE WHEN c.reusable = 1 AND c.kind = 'KIOSK' THEN 't' || (n.count + 1) END),
         ?5, ?6, ?2, ?7, ?8
       FROM device_codes c
       JOIN (SELECT COUNT(*) AS count FROM devices d JOIN device_codes k ON k.code = ?1 WHERE d.store_id = k.store_id AND d.kind = k.kind) n
       WHERE ${usable}
       ON CONFLICT DO NOTHING`,
    ).bind(code, now, demo, newId('dev', now), publicKey, appVersion, key, mark),
    env.DB.prepare(
      `UPDATE device_codes SET used_at = ?2 WHERE ${usable} AND reusable = 0 AND EXISTS (SELECT 1 FROM devices WHERE register_key = ?4)`,
    ).bind(code, now, demo, key),
  ])
  const sameKey = await env.DB.prepare('SELECT * FROM devices WHERE register_key = ?').bind(key).first<DeviceRow>()
  if (sameKey) {
    await uncount(env, tries)
    if (sameKey.register_mark !== mark) fail('KEY_REUSED')
    return { status: 201, body: deviceView(sameKey, undefined, now) }
  }
  /* 체험용 번호로 이미 등록한 기기가 새 키로 다시 등록했다. 있던 기기를 준다 */
  const known = await env.DB.prepare(
    `SELECT d.* FROM devices d JOIN device_codes c ON c.code = ?1 AND c.store_id = d.store_id AND c.kind = d.kind
     WHERE d.public_key = ?4 AND d.revoked_at IS NULL AND c.${usable}`,
  ).bind(code, now, demo, publicKey).first<DeviceRow>()
  if (!known) return fail('CODE_REJECTED')
  await uncount(env, tries)
  return { status: 201, body: deviceView(known, undefined, now) }
}

/** 기기가 개인키로 서명한 글을 보고 15분짜리 토큰을 준다 */
export const issueDeviceToken: WorkerHandler = async ({ env, params, body, now }) => {
  const deviceId = params.deviceId!, { signedAt, nonce, signature } = body as { signedAt: string; nonce: string; signature: string }
  const d = await env.DB.prepare('SELECT store_id, kind, public_key, revoked_at FROM devices WHERE device_id = ?').bind(deviceId)
    .first<{ store_id: string; kind: DeviceKind; public_key: string; revoked_at: number | null }>()
  if (!d || d.revoked_at !== null) return fail('DEVICE_REVOKED')
  if (Math.abs(Date.parse(signedAt) - now) > MINUTE) fail('UNAUTHENTICATED')

  const [x, y] = d.public_key.split('.') as [string, string]
  const message = bytes(`${deviceId}.${signedAt}.${nonce}`)
  const ok = await importPublicKey(x, y)
    .then(k => crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k, fromBase64Url(signature), message))
    .catch(() => false)
  if (!ok) fail('UNAUTHENTICATED')

  /* 서명을 엿본 사람이 그대로 다시 보내지 못하게 한 번 쓴 값을 적어 둔다 */
  const [, used] = await env.DB.batch([
    env.DB.prepare('DELETE FROM device_nonces WHERE device_id = ? AND expires_at < ?').bind(deviceId, now),
    env.DB.prepare('INSERT INTO device_nonces (device_id, nonce, expires_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').bind(deviceId, nonce, now + 3 * MINUTE),
  ])
  if (!used!.meta.changes) fail('UNAUTHENTICATED')
  return { status: 200, body: await signToken(env.TOKEN_SECRET, { kind: 'DEVICE', sub: deviceId, storeId: d.store_id, role: d.kind }, now) }
}

/* ── 매장 관리에서 보고 고치기 ── */
async function checkLabel(env: Env, storeId: string, label: string, except = ''): Promise<void> {
  const taken = await env.DB.prepare('SELECT 1 FROM devices WHERE store_id = ? AND label = ? AND revoked_at IS NULL AND device_id <> ?').bind(storeId, label, except).first()
  if (taken) invalid('label', '같은 이름의 기기가 있어요')
}
/** 우리 지점에서 지금 쓰는 기기. 아니면 NOT_FOUND */
const myDevice = async (env: Env, storeId: string, deviceId: string) =>
  await env.DB.prepare('SELECT * FROM devices WHERE device_id = ? AND store_id = ? AND revoked_at IS NULL').bind(deviceId, storeId).first<DeviceRow>() ?? fail('NOT_FOUND')

export const listDevices: WorkerHandler = async ({ env, actor, now }) => {
  const { storeId } = storeActor(actor), states = await hubOf(env, storeId).deviceStates(storeId)
  const { results } = await env.DB.prepare('SELECT * FROM devices WHERE store_id = ? AND revoked_at IS NULL ORDER BY registered_at, device_id').bind(storeId).all<DeviceRow>()
  return { status: 200, body: { devices: results.map(d => deviceView(d, states.find(s => s.device_id === d.device_id), now)) } }
}

/** 보낸 칸만 바꾼다. 점장은 키오스크를 멈추고 켜기만 한다 */
export const updateDevice: WorkerHandler = async ({ env, actor, params, body, now }) => {
  const me = storeActor(actor), { storeId } = me, d = await myDevice(env, storeId, params.deviceId!)
  const { paused, ...names } = body as { label?: string; place?: string | null; terminalId?: string | null; paused?: boolean }
  if (Object.keys(names).length && !(me.kind === 'STAFF' && me.role === 'OWNER')) fail('FORBIDDEN')
  if (paused !== undefined && d.kind !== 'KIOSK') invalid('paused', '키오스크만 멈출 수 있어요')

  const change: Record<string, string | number | null> = {}
  if (names.label !== undefined) {
    change.label = names.label.trim() || invalid('label', '이름을 적어 주세요')
    await checkLabel(env, storeId, change.label, d.device_id)
  }
  if (names.place !== undefined) change.place = names.place?.trim() || null
  if (names.terminalId !== undefined) change.terminal_id = names.terminalId?.trim() || null
  if (paused !== undefined) change.paused = Number(paused)
  /* 보낸 칸만 적는다. 점주가 이름을 고치는 사이 점장이 멈춰도 서로 지우지 않는다 */
  const columns = Object.keys(change)
  if (columns.length) {
    await env.DB.prepare(`UPDATE devices SET ${columns.map(c => `${c} = ?`).join(', ')} WHERE device_id = ?`).bind(...Object.values(change), d.device_id).run()
    await announce(env, me)
  }
  const states = await hubOf(env, storeId).deviceStates(storeId)
  return { status: 200, body: deviceView(await myDevice(env, storeId, d.device_id), states.find(s => s.device_id === d.device_id), now) }
}

/** 잃어버린 기기를 끊는다. 토큰은 데이터베이스에서 막히고, 열려 있던 연결은 StoreHub 가 닫는다 */
export const revokeDevice: WorkerHandler = async ({ env, actor, params, now }) => {
  const me = storeActor(actor), d = await myDevice(env, me.storeId, params.deviceId!)
  await env.DB.prepare('UPDATE devices SET revoked_at = ? WHERE device_id = ?').bind(now, d.device_id).run()
  await announce(env, me)
  return { status: 204 }
}

/** 번호표를 다시 뽑거나 화면 프로그램을 다시 켠다 */
export const commandDevice: WorkerHandler = async ({ env, actor, params, body }) => {
  const me = storeActor(actor), d = await myDevice(env, me.storeId, params.deviceId!), { type, orderId } = body as { type: 'REPRINT' | 'RESTART'; orderId?: string }
  if (d.kind !== 'KIOSK') invalid('type', '키오스크에만 시킬 수 있어요')
  if (type === 'REPRINT' && !orderId) invalid('orderId', '다시 뽑을 주문을 적어 주세요')
  await tellHub(env, me, 'sendCommand', { deviceId: d.device_id, type, orderId: orderId ?? null })
  return { status: 202 }
}

/* ── 직원 ── */
export const listStaff: WorkerHandler = async ({ env, params }) => {
  const { results } = await env.DB.prepare('SELECT staff_id AS staffId, display_name AS displayName, role FROM staff_members WHERE store_id = ? AND active = 1 ORDER BY staff_id')
    .bind(params.storeId!).all<{ staffId: string; displayName: string; role: StaffRole }>()
  return { status: 200, body: { staff: results } }
}

const PIN_TRIES = 5, PIN_LOCK = 10 * MINUTE

/** PIN 이 맞는지 본다. 5번 틀리면 10분 막는다 */
export async function checkPin(env: Env, storeId: string, staffId: string, pin: string, now: number): Promise<{ display_name: string; role: StaffRole }> {
  /* 맞는지 보기 전에 시도 횟수부터 올린다. 한꺼번에 여러 번 보내도 다섯 번을 넘길 수 없다 */
  const s = await env.DB.prepare(
    `UPDATE staff_members SET
       locked_until = CASE WHEN pin_fails + 1 >= ?4 THEN ?3 + ?5 ELSE 0 END,
       pin_fails = CASE WHEN pin_fails + 1 >= ?4 THEN 0 ELSE pin_fails + 1 END
     WHERE staff_id = ?1 AND store_id = ?2 AND active = 1 AND locked_until <= ?3
     RETURNING pin_hash, display_name, role, locked_until`,
  ).bind(staffId, storeId, now, PIN_TRIES, PIN_LOCK).first<{ pin_hash: string; display_name: string; role: StaffRole; locked_until: number }>()
  if (!s) {
    const locked = await env.DB.prepare('SELECT locked_until FROM staff_members WHERE staff_id = ? AND store_id = ? AND active = 1').bind(staffId, storeId).first<{ locked_until: number }>()
    return fail('PIN_REJECTED', locked && locked.locked_until > now ? { retryAfterSec: Math.ceil((locked.locked_until - now) / 1000) } : {})
  }
  if (!sameText(s.pin_hash, await hashPin(env.PIN_SECRET, staffId, pin))) fail('PIN_REJECTED', s.locked_until > now ? { retryAfterSec: PIN_LOCK / 1000 } : {})
  await env.DB.prepare('UPDATE staff_members SET pin_fails = 0, locked_until = 0 WHERE staff_id = ?').bind(staffId).run()
  return s
}

/** PIN 으로 직원 화면을 연다 */
export const unlockStaff: WorkerHandler = async ({ env, actor, body, now }) => {
  const { staffId, pin } = body as { staffId: string; pin: string }, tablet = storeActor(actor), { storeId } = tablet
  const s = await checkPin(env, storeId, staffId, pin, now)
  const tokens = await signToken(env.TOKEN_SECRET, { kind: 'STAFF', sub: staffId, storeId, role: s.role, deviceId: tablet.id }, now)
  return { status: 200, body: { tokens, displayName: s.display_name, role: s.role } }
}

/** 20자까지. 직원 화면에서 이 이름을 고르고 PIN 을 누른다 */
function staffName(text: string): string {
  const name = text.trim() || invalid('displayName', '이름을 적어 주세요')
  return name.length <= 20 ? name : invalid('displayName', '이름은 20자까지예요')
}

/** 직원을 더한다. 전화번호를 적은 사람만 매장 관리 웹에 로그인할 수 있다 */
export const addStaff: WorkerHandler = async ({ env, actor, body, now }) => {
  const { storeId } = storeActor(actor), b = body as { displayName: string; role: StaffRole; pin: string; phone?: string }
  const name = staffName(b.displayName), phone = b.phone?.replace(/[\s-]/g, '') || null
  if (phone && !/^01[0-9]{8,9}$/.test(phone)) invalid('phone', '휴대폰 번호를 다시 봐 주세요')
  const phoneHash = phone && await hashPhone(env.PIN_SECRET, phone), staffId = newId('stf', now)
  const [, made] = await env.DB.batch([
    /* 그만둔 사람이 쓰던 번호는 다시 쓸 수 있게 뗀다 */
    env.DB.prepare('UPDATE staff_members SET phone_hash = NULL WHERE store_id = ? AND phone_hash = ? AND active = 0').bind(storeId, phoneHash),
    env.DB.prepare('INSERT INTO staff_members (staff_id, store_id, display_name, role, pin_hash, phone_hash) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
      .bind(staffId, storeId, name, b.role, await hashPin(env.PIN_SECRET, staffId, b.pin), phoneHash),
  ])
  if (!made!.meta.changes) invalid('phone', '이미 등록된 번호예요')
  return { status: 201, body: { staffId } }
}

/** 보낸 칸만 바꾼다. active 를 끄면 내보낸 것이고, 남은 토큰도 바로 막힌다 (src/auth/actor.ts) */
export const updateStaff: WorkerHandler = async ({ env, actor, params, body }) => {
  const { storeId } = storeActor(actor), staffId = params.staffId!, b = body as { displayName?: string; role?: StaffRole; pin?: string; active?: boolean }
  const found = await env.DB.prepare('SELECT 1 FROM staff_members WHERE staff_id = ? AND store_id = ?').bind(staffId, storeId).first()
  if (!found) fail('NOT_FOUND')

  const change: Record<string, string | number> = {}
  if (b.displayName !== undefined) change.display_name = staffName(b.displayName)
  if (b.role !== undefined) change.role = b.role
  if (b.active !== undefined) change.active = Number(b.active)
  /* PIN 을 새로 정하면 틀려서 막힌 것도 푼다 */
  if (b.pin !== undefined) Object.assign(change, { pin_hash: await hashPin(env.PIN_SECRET, staffId, b.pin), pin_fails: 0, locked_until: 0 })
  const columns = Object.keys(change)
  if (!columns.length) return { status: 204 }

  /* 로그인할 수 있는 점주가 한 명은 남아야 한다. 확인과 바꾸기를 한 번에 해서, 점주 둘이 서로를 동시에 내보내도 한 명은 남는다 */
  const leaves = (b.role !== undefined && b.role !== 'OWNER') || b.active === false
  const keepOwner = leaves
    ? ` AND (role <> 'OWNER' OR active = 0 OR phone_hash IS NULL OR EXISTS (
         SELECT 1 FROM staff_members o WHERE o.store_id = staff_members.store_id AND o.staff_id <> staff_members.staff_id AND o.role = 'OWNER' AND o.active = 1 AND o.phone_hash IS NOT NULL))`
    : ''
  const done = await env.DB.prepare(`UPDATE staff_members SET ${columns.map(c => `${c} = ?`).join(', ')} WHERE staff_id = ? AND store_id = ?${keepOwner}`)
    .bind(...Object.values(change), staffId, storeId).run()
  if (!done.meta.changes) invalid(b.active === false ? 'active' : 'role', '로그인할 수 있는 점주가 한 명은 있어야 해요')
  return { status: 204 }
}
