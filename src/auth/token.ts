// 토큰: "이 사람이 누구인지" 적고 서버가 서명한 글(JWT). 15분 동안 쓴다
import { bytes, fromBase64Url, toBase64Url } from '../lib/ids'
import { iso, MINUTE } from '../lib/time'
import type { StaffRole, Tokens } from '../generated/schema'

export const TOKEN_MS = 15 * MINUTE
export type DeviceKind = 'KIOSK' | 'STAFF_TABLET' | 'DISPLAY'

export type Claims =
  | { kind: 'DEVICE'; sub: string; storeId: string; role: DeviceKind; exp: number }
  | { kind: 'STAFF'; sub: string; storeId: string; role: StaffRole; /** 이 태블릿에서만 쓴다 */ deviceId: string; exp: number }
  | { kind: 'MEMBER' | 'GUEST'; sub: string; /** users.login_epoch. 달라졌으면 끊긴 로그인이다 */ epoch: number; exp: number }
type NewClaims = Claims extends infer C ? (C extends Claims ? Omit<C, 'exp'> : never) : never

const keys = new Map<string, Promise<CryptoKey>>()
function keyOf(secret: string): Promise<CryptoKey> {
  if (!secret) throw new Error('TOKEN_SECRET 이 없습니다. npm run setup 을 해 주세요')
  let key = keys.get(secret)
  if (!key) keys.set(secret, (key = crypto.subtle.importKey('raw', bytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])))
  return key
}
const pack = (v: unknown) => toBase64Url(bytes(JSON.stringify(v)))
const HEADER = pack({ alg: 'HS256', typ: 'JWT' })

export async function signToken(secret: string, claims: NewClaims, now: number): Promise<Tokens> {
  /* JWT 의 exp 는 초 단위다 */
  const exp = Math.floor((now + TOKEN_MS) / 1000), body = `${HEADER}.${pack({ ...claims, exp })}`
  const mark = await crypto.subtle.sign('HMAC', await keyOf(secret), bytes(body))
  return { accessToken: `${body}.${toBase64Url(mark)}`, expiresAt: iso(exp * 1000) }
}

/** 우리가 서명했고 아직 안 끝난 토큰이면 내용을, 아니면 null */
export async function readToken(secret: string, token: string | undefined, now: number): Promise<Claims | null> {
  const [header, body, mark, ...rest] = (token ?? '').split('.')
  if (header !== HEADER || !body || !mark || rest.length) return null
  try {
    const ours = await crypto.subtle.verify('HMAC', await keyOf(secret), fromBase64Url(mark), bytes(`${header}.${body}`))
    if (!ours) return null
    const claims = JSON.parse(new TextDecoder().decode(fromBase64Url(body))) as Claims
    return claims.exp * 1000 > now ? claims : null
  } catch (e) {
    if (e instanceof SyntaxError || (e as Error).name === 'InvalidCharacterError') return null
    throw e
  }
}
