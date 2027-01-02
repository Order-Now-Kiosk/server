// 되돌릴 수 없게 바꿔 적기. 데이터베이스가 새어 나가도 비밀 값(PIN_SECRET)이 없으면 PIN 이나 전화번호를 맞혀 볼 수 없다
import { bytes } from '../lib/ids'

export async function keyedHash(secret: string, text: string): Promise<string> {
  if (!secret) throw new Error('PIN_SECRET 이 없습니다. npm run setup 을 해 주세요')
  const key = await crypto.subtle.importKey('raw', bytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mark = new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes(text)))
  return [...mark].map(b => b.toString(16).padStart(2, '0')).join('')
}
/* 앞에 붙는 이름이 달라서 서로 다른 것끼리 같은 값이 나오지 않는다 */
export const hashPin = (secret: string, staffId: string, pin: string) => keyedHash(secret, `${staffId}:${pin}`)
export const hashPhone = (secret: string, phone: string) => keyedHash(secret, `phone:${phone}`)
export const hashInstallation = (secret: string, installationId: string) => keyedHash(secret, `installation:${installationId}`)
export const hashCode = (secret: string, challengeId: string, code: string) => keyedHash(secret, `${challengeId}:${code}`)

/** 걸린 시간으로 몇 글자가 맞았는지 짐작하지 못하게 끝까지 비교한다 */
export function sameText(a: string, b: string): boolean {
  const x = bytes(a), y = bytes(b)
  return x.byteLength === y.byteLength && crypto.subtle.timingSafeEqual(x, y)
}
