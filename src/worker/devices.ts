// 기기 등록, 기기 토큰, 직원 PIN. 데이터베이스(D1)만 쓰고 StoreHub 는 부르지 않는다
import { storeActor } from '../auth/actor'
import { hashPin, sameText } from '../auth/hash'
import { signToken, type DeviceKind } from '../auth/token'
import { isOn } from '../env'
import { fail, invalid } from '../lib/errors'
import { bytes, fromBase64Url, newId, sha256, stableJson } from '../lib/ids'
import { iso, MINUTE } from '../lib/time'
import type { Device, StaffRole } from '../generated/schema'
import type { WorkerHandler } from './handler'

interface DeviceRow {
  device_id: string; store_id: string; kind: DeviceKind; label: string; place: string | null; terminal_id: string | null
  app_version: string | null; paused: number; registered_at: number; register_mark: string; public_key: string
}
const deviceView = (d: DeviceRow): Device => ({
  deviceId: d.device_id, storeId: d.store_id, kind: d.kind, label: d.label, place: d.place, terminalId: d.terminal_id,
  appVersion: d.app_version, lastSeenAt: iso(d.registered_at), problem: 'NONE', paused: !!d.paused,
})

const P256 = { name: 'ECDSA', namedCurve: 'P-256' }
const importPublicKey = (x: string, y: string) => crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x, y }, P256, false, ['verify'])

/** 등록 번호로 기기를 등록한다. 기기는 공개키만 보내고 개인키는 기기 밖으로 나오지 않는다 */
export const registerDevice: WorkerHandler = async ({ env, body, key, now }) => {
  const { code, publicKeyJwk: jwk, appVersion } = body as { code: string; publicKeyJwk: { kty?: unknown; crv?: unknown; x?: unknown; y?: unknown }; appVersion: string }
  const { kty, crv, x, y } = jwk
  if (kty !== 'EC' || crv !== 'P-256' || typeof x !== 'string' || typeof y !== 'string') invalid('publicKeyJwk', 'P-256 공개키가 아니에요')
  await importPublicKey(x, y).catch(() => invalid('publicKeyJwk', 'P-256 공개키가 아니에요'))
  const publicKey = `${x}.${y}`, mark = await sha256(stableJson(body)), demo = isOn(env.DEMO) ? 1 : 0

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
    if (sameKey.register_mark !== mark) fail('KEY_REUSED')
    return { status: 201, body: deviceView(sameKey) }
  }
  /* 체험용 번호로 이미 등록한 기기가 새 키로 다시 등록했다. 있던 기기를 준다 */
  const known = await env.DB.prepare(
    `SELECT d.* FROM devices d JOIN device_codes c ON c.code = ?1 AND c.store_id = d.store_id AND c.kind = d.kind
     WHERE d.public_key = ?4 AND d.revoked_at IS NULL AND c.${usable}`,
  ).bind(code, now, demo, publicKey).first<DeviceRow>()
  return known ? { status: 201, body: deviceView(known) } : fail('CODE_REJECTED')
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

/* ── 직원 ── */
export const listStaff: WorkerHandler = async ({ env, params }) => {
  const { results } = await env.DB.prepare('SELECT staff_id AS staffId, display_name AS displayName, role FROM staff_members WHERE store_id = ? AND active = 1 ORDER BY staff_id')
    .bind(params.storeId!).all<{ staffId: string; displayName: string; role: StaffRole }>()
  return { status: 200, body: { staff: results } }
}

const PIN_TRIES = 5, PIN_LOCK = 10 * MINUTE

/** PIN 으로 직원 화면을 연다. 5번 틀리면 10분 막는다 */
export const unlockStaff: WorkerHandler = async ({ env, actor, body, now }) => {
  const { staffId, pin } = body as { staffId: string; pin: string }, tablet = storeActor(actor), { storeId } = tablet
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
  const tokens = await signToken(env.TOKEN_SECRET, { kind: 'STAFF', sub: staffId, storeId, role: s.role, deviceId: tablet.id }, now)
  return { status: 200, body: { tokens, displayName: s.display_name, role: s.role } }
}
