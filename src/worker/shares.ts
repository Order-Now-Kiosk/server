// 가족에게 조합 보내기. 메뉴와 고른 것만 담고, 주문이나 결제는 생기지 않는다
import type { Env } from '../env'
import type { Selection } from '../generated/schema'
import type { PastLine } from '../hub/mine'
import { fail, invalid } from '../lib/errors'
import { DAY, iso } from '../lib/time'
import type { WorkerHandler } from './handler'
import { hubOf } from './hub'

/** 앱이 여는 주소의 앞부분. 진짜 주소를 정하면 앱의 appDomain, 인계의 LINK 와 함께 바꾼다 */
const LINK = 'https://ordernow.example/s'
/** 서로 헷갈리는 0 O 1 I L 과 U V 를 뺐다. 여덟 자리라 5천억 가지다 */
const LETTERS = '23456789ABCDEFGHJKMNPQRSTWXYZ'
/** 글자마다 고르게 나오도록, 나누어떨어지지 않는 큰 수는 버리고 다시 뽑는다 */
function newCode(): string {
  let code = ''
  while (code.length < 8) for (const b of crypto.getRandomValues(new Uint8Array(16))) if (code.length < 8 && b < 256 - (256 % LETTERS.length)) code += LETTERS[b % LETTERS.length]
  return code
}

const storeLabel = (env: Env, storeId: string) => env.DB.prepare("SELECT trim(name || ' ' || branch) AS label FROM stores WHERE store_id = ?").bind(storeId).first<string>('label')

export const createShare: WorkerHandler = async ({ env, body, now }) => {
  const { storeId, lines } = body as { storeId: string; lines: Selection[] }
  if (!await storeLabel(env, storeId)) invalid('storeId', '없는 매장이에요')
  const made = await hubOf(env, storeId).shareLines(storeId, lines)
  if ('errors' in made) return fail('INVALID_REQUEST', { errors: made.errors.slice(0, 20) })
  const code = newCode(), expiresAt = now + DAY
  await env.DB.batch([
    env.DB.prepare('DELETE FROM shares WHERE expires_at <= ?').bind(now),
    env.DB.prepare('INSERT INTO shares (code, store_id, lines, expires_at) VALUES (?, ?, ?, ?)').bind(code, storeId, JSON.stringify(made.lines), expiresAt),
  ])
  return { status: 201, body: { code, url: `${LINK}/${code}`, expiresAt: iso(expiresAt) } }
}

/** 지금의 값과 판매 여부로 보인다. 손으로 옮겨 적을 수 있으므로 작은 글자도 받는다 */
export const getShare: WorkerHandler = async ({ env, params, now }) => {
  const s = await env.DB.prepare('SELECT store_id, lines FROM shares WHERE code = ? AND expires_at > ?').bind(params.code!.toUpperCase(), now).first<{ store_id: string; lines: string }>()
  if (!s) return fail('NOT_FOUND')
  const [label, lines] = await Promise.all([storeLabel(env, s.store_id), hubOf(env, s.store_id).sharedLines(s.store_id, JSON.parse(s.lines) as PastLine[])])
  return { status: 200, body: { storeId: s.store_id, storeLabel: label, lines } }
}
