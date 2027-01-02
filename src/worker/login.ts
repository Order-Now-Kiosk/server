// 비회원으로 시작하거나 휴대폰 번호로 로그인하고, 토큰을 새로 받는다
import { LEAVING_MS } from '../auth/actor'
import { hashCode, hashInstallation, hashPhone, keyedHash, sameText } from '../auth/hash'
import { readToken, signToken } from '../auth/token'
import { isOn, type Env } from '../env'
import type { Me, StaffRole, Tokens } from '../generated/schema'
import { fail } from '../lib/errors'
import { newId, sha256, toBase64Url } from '../lib/ids'
import { DAY, HOUR, iso, MINUTE, SECOND } from '../lib/time'
import { newCode, sendCode } from '../providers/sms'
import type { WorkerHandler } from './handler'
import { countOrFail } from './limit'

const CODE_MS = 3 * MINUTE, CODE_TRIES = 5
/** 답을 못 받은 화면이 같은 refreshToken 을 다시 보낼 수 있는 시간 */
const REUSE_MS = 60 * SECOND

interface User { user_id: string; phone_hash: string | null; /** 있으면 비회원이다 */ installation_hash: string | null; /** 회원이 된 비회원이면 그 회원 */ merged_into: string | null; screen_level: number | null; login_epoch: number }

/* ── 문자로 번호 받기 ── */
export const startPhoneLogin: WorkerHandler = async ({ env, body, key, ip, now }) => {
  const phoneHash = await hashPhone(env.PIN_SECRET, (body as { phone: string }).phone)
  /* 답을 못 받아 같은 요청을 다시 보냈다. 문자를 또 보내지 않는다 */
  const old = await env.DB.prepare('SELECT challenge_id, phone_hash, expires_at FROM auth_challenges WHERE start_key = ?').bind(key)
    .first<{ challenge_id: string; phone_hash: string; expires_at: number }>()
  if (old) {
    if (old.phone_hash !== phoneHash) fail('KEY_REUSED')
    return { status: 202, body: { challengeId: old.challenge_id, expiresAt: iso(old.expires_at) } }
  }

  /* 체험용 번호는 여럿이 함께 쓰고 문자도 나가지 않으므로 넉넉하게 둔다 */
  const demo = isOn(env.DEMO)
  await countOrFail(env, `sms:${phoneHash}`, demo ? 300 : 5, HOUR, now)
  await countOrFail(env, `sms-ip:${await keyedHash(env.PIN_SECRET, `ip:${ip}`)}`, demo ? 300 : 30, HOUR, now)

  const challengeId = newId('chl', now), code = newCode(env), expiresAt = now + CODE_MS
  await env.DB.batch([
    env.DB.prepare('DELETE FROM auth_challenges WHERE expires_at <= ?').bind(now - DAY),
    env.DB.prepare('DELETE FROM refresh_tokens WHERE expires_at <= ?').bind(now),
    env.DB.prepare('INSERT INTO auth_challenges (challenge_id, phone_hash, code_hash, start_key, expires_at) VALUES (?, ?, ?, ?, ?)')
      .bind(challengeId, phoneHash, await hashCode(env.PIN_SECRET, challengeId, code), key, expiresAt),
  ])
  try {
    await sendCode(env, (body as { phone: string }).phone, code)
  } catch (e) {
    /* 문자가 안 나갔다. 같은 요청을 다시 보내면 처음부터 한다 */
    await env.DB.prepare('DELETE FROM auth_challenges WHERE challenge_id = ?').bind(challengeId).run()
    throw e
  }
  return { status: 202, body: { challengeId, expiresAt: iso(expiresAt) } }
}

/* ── 토큰 만들기 ── */
/** 이 사람이 일하는 지점들 */
async function membershipsOf(env: Env, user: User): Promise<Me['memberships']> {
  const { results } = await env.DB.prepare(
    `SELECT s.store_id AS storeId, trim(s.name || ' ' || s.branch) AS storeLabel, m.staff_id AS staffId, m.role
     FROM staff_members m JOIN stores s ON s.store_id = m.store_id WHERE m.phone_hash = ? AND m.active = 1 ORDER BY s.rowid`,
  ).bind(user.phone_hash).all<{ storeId: string; storeLabel: string; staffId: string; role: StaffRole }>()
  return results
}
const isGuest = (user: User) => user.installation_hash !== null
const meView = (user: User, memberships: Me['memberships']): Me =>
  ({ userId: isGuest(user) ? null : user.user_id, guest: isGuest(user), screenLevel: user.screen_level, memberships })

/** 점주와 직원의 로그인은 30일, 손님은 90일. 쓸 때마다 다시 센다 */
const daysFor = (memberships: Me['memberships']) => (memberships.length ? 30 : 90)
const newRefreshToken = () => toBase64Url(crypto.getRandomValues(new Uint8Array(32)))
const accessToken = (env: Env, u: User, now: number): Promise<Tokens> => signToken(env.TOKEN_SECRET, { kind: isGuest(u) ? 'GUEST' : 'MEMBER', sub: u.user_id, epoch: u.login_epoch }, now)

const userById = (env: Env, userId: string) => env.DB.prepare('SELECT * FROM users WHERE user_id = ?').bind(userId).first<User>()

/* ── 비회원으로 시작 ── */
/** 같은 앱이 다시 부르면 그 비회원을 준다. 토큰을 잃어버려도 하던 주문을 다시 본다. 로그인한 뒤에는 새 비회원이 된다 */
export const startGuest: WorkerHandler = async ({ env, body, key, ip, now }) => {
  await countOrFail(env, `guest-ip:${await keyedHash(env.PIN_SECRET, `ip:${ip}`)}`, isOn(env.DEMO) ? 300 : 60, HOUR, now)
  const installation = await hashInstallation(env.PIN_SECRET, (body as { installationId: string }).installationId)
  const refreshToken = newRefreshToken(), family = `guest:${await sha256(key!)}`, guest = 'installation_hash = ?1 AND merged_into IS NULL'
  /* 한 묶음으로 한다. 사이에 로그인이 끼어들어 이미 회원이 된 비회원에게 새 토큰을 주는 일이 없다 */
  const [, , made, found] = await env.DB.batch<User>([
    env.DB.prepare('INSERT INTO users (user_id, installation_hash, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').bind(newId('gst', now), installation, now),
    /* 답을 못 받아 같은 요청을 다시 보냈다. 받지 못한 토큰은 버린다 */
    env.DB.prepare(`DELETE FROM refresh_tokens WHERE family = ?2 AND user_id = (SELECT user_id FROM users WHERE ${guest})`).bind(installation, family),
    env.DB.prepare(
      `INSERT INTO refresh_tokens (token_hash, user_id, family, expires_at)
       SELECT ?2, user_id, ?3, ?4 FROM users WHERE ${guest} AND NOT EXISTS (SELECT 1 FROM refresh_tokens WHERE family = ?3)`,
    ).bind(installation, await sha256(refreshToken), family, now + daysFor([]) * DAY),
    env.DB.prepare(`SELECT * FROM users WHERE ${guest}`).bind(installation),
  ])
  /* 같은 키로 다른 앱의 것을 보냈다 */
  if (!made!.meta.changes) fail('KEY_REUSED')
  return { status: 201, body: { ...await accessToken(env, found!.results[0]!, now), refreshToken } }
}
/** 로그인하면서 함께 보낸 비회원 토큰의 주인. 비회원이 아니거나 이미 회원으로 옮겼으면 null */
async function guestOf(env: Env, token: string | undefined, now: number): Promise<User | null> {
  /* 끝난 토큰도 읽어 본다. 모른 척 로그인시키면 하던 주문이 회원에게 넘어가지 않으므로, 새로 받아 다시 보내게 한다 */
  const claims = await readToken(env.TOKEN_SECRET, token, 0)
  if (!claims || !('epoch' in claims) || claims.kind !== 'GUEST') return null
  const guest = await userById(env, claims.sub)
  if (!guest || guest.merged_into) return null
  return guest.login_epoch === claims.epoch && claims.exp * 1000 > now ? guest : fail('UNAUTHENTICATED')
}

/* ── 번호 확인하고 로그인 ── */
export const finishPhoneLogin: WorkerHandler = async ({ env, body, token, key, now }) => {
  const { challengeId, code } = body as { challengeId: string; code: string }, guest = await guestOf(env, token, now)
  /* 맞는지 보기 전에 시도 횟수부터 올린다. 답을 못 받아 같은 요청을 다시 보낸 화면(verify_key)은 이미 쓴 번호라도 받는다 */
  const mine = 'challenge_id = ?1 AND (used_at IS NULL OR verify_key = ?2)'
  const c = await env.DB.prepare(`UPDATE auth_challenges SET tries = tries + 1 WHERE ${mine} AND expires_at > ?3 AND tries < ?4 RETURNING phone_hash, code_hash`)
    .bind(challengeId, key, now, CODE_TRIES).first<{ phone_hash: string; code_hash: string }>()
  if (!c || !sameText(c.code_hash, await hashCode(env.PIN_SECRET, challengeId, code))) return fail('CODE_REJECTED')

  /* 이 번호의 회원이 탈퇴하는 중이면 받지 않는다. 번호를 쓴 것으로 치지 않고, 비회원도 옮기지 않는다 */
  const staying = now - LEAVING_MS, leaving = 'SELECT 1 FROM users u WHERE u.phone_hash = auth_challenges.phone_hash AND u.leaving_at > ?4'
  const [used] = await env.DB.batch([
    env.DB.prepare(`UPDATE auth_challenges SET used_at = ?3, verify_key = ?2 WHERE ${mine} AND NOT EXISTS (${leaving})`).bind(challengeId, key, now, staying),
    env.DB.prepare('INSERT INTO users (user_id, phone_hash, created_at) VALUES (?, ?, ?) ON CONFLICT (phone_hash) DO NOTHING').bind(newId('usr', now), c.phone_hash, now),
  ])
  /* 두 곳에서 같은 번호를 동시에 눌렀다. 먼저 온 하나만 된다 */
  if (!used!.meta.changes) fail('CODE_REJECTED')

  /* 비회원일 때의 이력을 회원으로 옮긴다. 비회원의 토큰은 모두 끝난다. 화면 단계는 회원이 정해 둔 것이 먼저다 */
  if (guest) {
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE users SET merged_into = m.user_id, login_epoch = users.login_epoch + 1 FROM (SELECT user_id FROM users WHERE phone_hash = ?1 AND (leaving_at IS NULL OR leaving_at <= ?3)) m
         WHERE users.user_id = ?2 AND users.merged_into IS NULL`,
      ).bind(c.phone_hash, guest.user_id, staying),
      /* 한 비회원으로 두 번호에 동시에 로그인해도, 이어진 회원 한 명에게만 옮긴다 */
      env.DB.prepare(
        `UPDATE users SET screen_level = COALESCE(screen_level, (SELECT screen_level FROM users WHERE user_id = ?1))
         WHERE phone_hash = ?2 AND user_id = (SELECT merged_into FROM users WHERE user_id = ?1)`,
      ).bind(guest.user_id, c.phone_hash),
      env.DB.prepare('DELETE FROM refresh_tokens WHERE user_id = (SELECT user_id FROM users WHERE user_id = ? AND merged_into IS NOT NULL)').bind(guest.user_id),
    ])
  }
  /* 번호를 확인하는 사이에 탈퇴를 시작했다 */
  const user = await env.DB.prepare('SELECT * FROM users WHERE phone_hash = ? AND (leaving_at IS NULL OR leaving_at <= ?)').bind(c.phone_hash, staying).first<User>() ?? fail('CODE_REJECTED')
  const memberships = await membershipsOf(env, user), refreshToken = newRefreshToken()
  await env.DB.batch([
    /* 받지 못한 답에 들어 있던 토큰은 버린다 */
    env.DB.prepare('DELETE FROM refresh_tokens WHERE family = ?').bind(challengeId),
    env.DB.prepare('INSERT INTO refresh_tokens (token_hash, user_id, family, expires_at) VALUES (?, ?, ?, ?)')
      .bind(await sha256(refreshToken), user.user_id, challengeId, now + daysFor(memberships) * DAY),
  ])
  return { status: 200, body: { tokens: { ...await accessToken(env, user, now), refreshToken }, me: meView(user, memberships) } }
}

/* ── 토큰 새로 받기 ── */
export const refreshTokens: WorkerHandler = async ({ env, body, now }) => {
  const hash = await sha256((body as { refreshToken: string }).refreshToken)
  const old = await env.DB.prepare('SELECT user_id, family FROM refresh_tokens WHERE token_hash = ? AND expires_at > ?').bind(hash, now)
    .first<{ user_id: string; family: string }>()
  const user = old && await userById(env, old.user_id)
  if (!old || !user || user.merged_into) return fail('UNAUTHENTICATED')

  const refreshToken = newRefreshToken(), nextHash = await sha256(refreshToken), expiresAt = now + daysFor(await membershipsOf(env, user)) * DAY
  /* 처음 쓰는 토큰이거나, 쓴 지 60초 안이고 그때 준 새 토큰을 아직 쓰지 않았을 때만 바꿔 준다.
     둘이 동시에 와도 차례로 하므로 살아 있는 새 토큰은 늘 하나다 */
  const [, swapped] = await env.DB.batch([
    /* 앞서 준 새 토큰을 아직 쓰지 않았으면 버리고 */
    env.DB.prepare('DELETE FROM refresh_tokens WHERE used_at IS NULL AND token_hash = (SELECT next_hash FROM refresh_tokens WHERE token_hash = ?1 AND used_at >= ?2)')
      .bind(hash, now - REUSE_MS),
    /* 이번에 줄 것으로 바꿔 적는다. 앞서 준 것이 남아 있으면 이미 쓴 것이므로 바뀌지 않는다 */
    env.DB.prepare(
      `UPDATE refresh_tokens SET used_at = COALESCE(used_at, ?3), next_hash = ?2
       WHERE token_hash = ?1 AND (used_at IS NULL OR (used_at >= ?4 AND NOT EXISTS (SELECT 1 FROM refresh_tokens n WHERE n.token_hash = refresh_tokens.next_hash)))`,
    ).bind(hash, nextHash, now, now - REUSE_MS),
    env.DB.prepare('INSERT INTO refresh_tokens (token_hash, user_id, family, expires_at) SELECT ?2, user_id, family, ?3 FROM refresh_tokens WHERE token_hash = ?1 AND next_hash = ?2')
      .bind(hash, nextHash, expiresAt),
  ])
  if (!swapped!.meta.changes) {
    /* 이미 쓴 토큰이 또 왔다. 누가 훔쳐 갔을 수 있으므로 그 로그인을 모두 끊는다 */
    await env.DB.batch([
      env.DB.prepare('DELETE FROM refresh_tokens WHERE family = ?').bind(old.family),
      env.DB.prepare('UPDATE users SET login_epoch = login_epoch + 1 WHERE user_id = ?').bind(user.user_id),
    ])
    fail('UNAUTHENTICATED')
  }
  return { status: 200, body: { ...await accessToken(env, user, now), refreshToken } }
}

export const getMe: WorkerHandler = async ({ env, actor }) => {
  const user = await userById(env, actor!.id) ?? fail('UNAUTHENTICATED')
  return { status: 200, body: meView(user, await membershipsOf(env, user)) }
}

/** 글자 크기 단계를 저장한다. null 이면 매장이 정한 단계를 쓴다 */
export const updateMe: WorkerHandler = async ({ env, actor, body }) => {
  await env.DB.prepare('UPDATE users SET screen_level = ? WHERE user_id = ?').bind((body as { screenLevel: number | null }).screenLevel, actor!.id).run()
  const user = await userById(env, actor!.id) ?? fail('UNAUTHENTICATED')
  return { status: 200, body: meView(user, await membershipsOf(env, user)) }
}
