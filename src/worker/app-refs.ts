// 앱 손님의 요청이 어느 매장의 일인지 찾는다. 앱은 여러 매장을 오가고, 주소에는 번호만 적는다
import type { AppActor } from '../auth/actor'
import type { Env } from '../env'
import type { Order, Session } from '../generated/schema'
import type { HubReply } from '../hub/receipts'
import { fail } from '../lib/errors'
import { DAY } from '../lib/time'

/** 30분 쉬면 끝나는 세션이라 이만큼이면 넉넉하다 */
const SESSION_REF_MS = 7 * DAY

/** 나와, 내가 비회원일 때 쓰던 아이디들 */
const MINE = 'SELECT ?1 UNION ALL SELECT user_id FROM users WHERE merged_into = ?1'
export const ownersOf = async (env: Env, userId: string) => (await env.DB.prepare(MINE).bind(userId).raw<[string]>()).map(([id]) => id)
/** 내가 담거나 주문한 적이 있는 지점 */
export const myStores = async (env: Env, userId: string) =>
  (await env.DB.prepare(`SELECT DISTINCT store_id FROM app_refs WHERE owner_id IN (${MINE})`).bind(userId).raw<[string]>()).map(([id]) => id)

/** 이 번호가 내 것이면 그 매장. 아니면 null */
export const storeOfRef = (env: Env, userId: string, refId: string) =>
  env.DB.prepare(`SELECT store_id FROM app_refs WHERE ref_id = ?2 AND owner_id IN (${MINE})`).bind(userId, refId).first<string>('store_id')

/** 부를 StoreHub 와, 거기서 내 것을 알아볼 아이디들. 내 것이 아니면 있는지도 알려 주지 않는다 */
export async function locate(env: Env, actor: AppActor, op: string, params: Record<string, string>, body: unknown): Promise<{ storeId: string; actor: AppActor }> {
  const b = (body ?? {}) as { storeId?: string; sessionId?: string }, refId = params.sessionId ?? params.cartId ?? params.orderId ?? b.sessionId
  /* 주소에 적힌 지점은 authorize 가 있는 곳인지 이미 봤다 */
  const store = params.storeId ? params.storeId
    : op === 'startSession' ? await env.DB.prepare('SELECT store_id FROM stores WHERE store_id = ?').bind(b.storeId).first<string>('store_id')
    : refId ? await storeOfRef(env, actor.id, refId) : null
  if (!store) return fail('NOT_FOUND')
  return { storeId: store, actor: { ...actor, owners: await ownersOf(env, actor.id) } }
}

/** 새로 만든 것을 적어 둔다. 여기서 실패하면 오류로 답하고, 앱이 같은 키로 다시 보내면 StoreHub 가 같은 답을 주므로 그때 적는다 */
export async function keepRefs(env: Env, actor: AppActor, op: string, storeId: string, reply: HubReply, now: number): Promise<void> {
  if (!('body' in reply) || (op !== 'startSession' && op !== 'createOrder')) return
  const session = op === 'startSession', made = reply.body as Session & Order
  const ids = session ? [made.sessionId, made.cartId] : [made.orderId]
  await env.DB.batch([
    env.DB.prepare('DELETE FROM app_refs WHERE expires_at <= ?').bind(now),
    ...ids.map(id => env.DB.prepare('INSERT INTO app_refs (ref_id, store_id, owner_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
      .bind(id, storeId, actor.id, now, session ? now + SESSION_REF_MS : null)),
  ])
}
