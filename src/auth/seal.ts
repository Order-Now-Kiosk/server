// 다시 꺼내 써야 하는 비밀 값을 잠가 둔다. 데이터베이스가 새어 나가도 KEYS_SECRET 이 없으면 읽을 수 없다
import { bytes, fromBase64Url, toBase64Url } from '../lib/ids'

async function keyOf(secret: string): Promise<CryptoKey> {
  if (!secret) throw new Error('KEYS_SECRET 이 없습니다. .dev.vars 나 wrangler secret 에 넣어 주세요')
  return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', bytes(`seal:${secret}`)), 'AES-GCM', false, ['encrypt', 'decrypt'])
}

/** owner 는 누구의 것인지. 다른 매장의 줄로 옮겨 놓으면 열리지 않는다 */
export async function seal(secret: string, owner: string, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const locked = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bytes(owner) }, await keyOf(secret), bytes(text))
  return `${toBase64Url(iv)}.${toBase64Url(locked)}`
}
/** 비밀 값이 바뀌었거나 누가 고쳤으면 null */
export async function unseal(secret: string, owner: string, sealed: string): Promise<string | null> {
  const key = await keyOf(secret), [iv, locked] = sealed.split('.') as [string, string]
  try {
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64Url(iv), additionalData: bytes(owner) }, key, fromBase64Url(locked)))
  } catch {
    return null
  }
}
