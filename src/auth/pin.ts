import { bytes } from '../lib/ids'

/** PIN 을 되돌릴 수 없게 바꾼다. 데이터베이스가 새어 나가도 비밀 값(PIN_SECRET)이 없으면 맞혀 볼 수 없다 */
export async function hashPin(secret: string, staffId: string, pin: string): Promise<string> {
  if (!secret) throw new Error('PIN_SECRET 이 없습니다. npm run setup 을 해 주세요')
  const key = await crypto.subtle.importKey('raw', bytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mark = new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes(`${staffId}:${pin}`)))
  return [...mark].map(b => b.toString(16).padStart(2, '0')).join('')
}

/** 걸린 시간으로 몇 글자가 맞았는지 짐작하지 못하게 끝까지 비교한다 */
export function sameText(a: string, b: string): boolean {
  const x = bytes(a), y = bytes(b)
  return x.byteLength === y.byteLength && crypto.subtle.timingSafeEqual(x, y)
}
