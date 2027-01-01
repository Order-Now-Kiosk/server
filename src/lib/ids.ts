// 아이디와 글자 바꾸기
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** 접두어_ULID. 앞 10자는 만든 시각, 뒤 16자는 난수라서 만든 순서대로 줄을 세울 수 있다. 예: ord_01KDT4QZ8M… */
export function newId(prefix: string, now: number): string {
  let time = now, head = ''
  for (let i = 0; i < 10; i++) {
    head = CROCKFORD[time % 32]! + head
    time = Math.floor(time / 32)
  }
  const tail = [...crypto.getRandomValues(new Uint8Array(16))].map(b => CROCKFORD[b % 32]!).join('')
  return `${prefix}_${head}${tail}`
}

const utf8 = new TextEncoder()
export const bytes = (text: string) => utf8.encode(text)
export const toBase64Url = (data: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(data))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
export const fromBase64Url = (text: string) =>
  Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0))

/** 칸의 순서가 달라도 내용이 같으면 같은 글이 된다. 같은 요청인지 비교할 때 쓴다 */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join()}]`
  if (v && typeof v === 'object') {
    return `{${Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${JSON.stringify(k)}:${stableJson(x)}`).join()}}`
  }
  return JSON.stringify(v) ?? 'null'
}
export async function sha256(text: string): Promise<string> {
  return toBase64Url(await crypto.subtle.digest('SHA-256', bytes(text)))
}
