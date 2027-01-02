// 앱 손님의 요청이 어느 매장의 일인지 찾는다. 앱은 여러 매장을 오가고, 주소에는 번호만 적는다
import { LEAVING_MS, type AppActor } from '../auth/actor'
import type { Env } from '../env'
import type { AppRefs } from '../hub/context'
import { fail } from '../lib/errors'
import { DAY } from '../lib/time'

/** 세션, 장바구니, 인계. 30분 쉬면 끝나므로 이만큼이면 넉넉하다 */
const SESSION_REF_MS = 7 * DAY

/** 나와, 내가 비회원일 때 쓰던 아이디들 */
const MINE = 'SELECT ?1 UNION ALL SELECT user_id FROM users WHERE merged_into = ?1'
export const ownersOf = async (env: Env, userId: string) => (await env.DB.prepare(MINE).bind(userId).raw<[string]>()).map(([id]) => id)
/** 내가 담거나 주문한 적이 있는 지점 */
export const myStores = async (env: Env, userId: string) =>
  (await env.DB.prepare(`SELECT DISTINCT store_id FROM app_refs WHERE owner_id IN (${MINE})`).bind(userId).raw<[string]>()).map(([id]) => id)

/** 내가 한 번이라도 다녀간 지점. 탈퇴할 때 모두 찾아간다 */
export const visitedStores = async (env: Env, userId: string) =>
  (await env.DB.prepare(`SELECT DISTINCT store_id FROM app_visits WHERE owner_id IN (${MINE})`).bind(userId).raw<[string]>()).map(([id]) => id)
/** StoreHub 를 부르기 전에 적는다. 그사이 탈퇴를 시작했으면 적지 않고 거절하므로, 적히지 않은 지점에 기록이 남는 일이 없다 */
async function visit(env: Env, userId: string, storeId: string, now: number): Promise<void> {
  const here = 'FROM users WHERE user_id = ?1 AND (leaving_at IS NULL OR leaving_at <= ?2)'
  const [, found] = await env.DB.batch([
    env.DB.prepare(`INSERT INTO app_visits (owner_id, store_id) SELECT user_id, ?3 ${here} ON CONFLICT DO NOTHING`).bind(userId, now - LEAVING_MS, storeId),
    env.DB.prepare(`SELECT 1 ${here}`).bind(userId, now - LEAVING_MS),
  ])
  if (!found!.results.length) fail('UNAUTHENTICATED')
}

/** 이 번호가 내 것이면 그 매장. 아니면 null */
export const storeOfRef = (env: Env, userId: string, refId: string) =>
  env.DB.prepare(`SELECT store_id FROM app_refs WHERE ref_id = ?2 AND owner_id IN (${MINE})`).bind(userId, refId).first<string>('store_id')

/** 부를 StoreHub 와, 거기서 내 것을 알아볼 아이디들. 내 것이 아니면 있는지도 알려 주지 않는다 */
export async function locate(env: Env, actor: AppActor, op: string, params: Record<string, string>, body: unknown): Promise<{ storeId: string; actor: AppActor }> {
  const b = (body ?? {}) as { storeId?: string; sessionId?: string; cartId?: string }
  const refId = params.sessionId ?? params.cartId ?? params.orderId ?? params.handoffId ?? b.sessionId ?? b.cartId
  /* 주소에 적힌 지점은 authorize 가 있는 곳인지 이미 봤다 */
  const store = params.storeId ? params.storeId
    : op === 'startSession' ? await env.DB.prepare('SELECT store_id FROM stores WHERE store_id = ?').bind(b.storeId).first<string>('store_id')
    : refId ? await storeOfRef(env, actor.id, refId) : null
  if (!store) return fail('NOT_FOUND')
  await visit(env, actor.id, store, Date.now())
  return { storeId: store, actor: { ...actor, owners: await ownersOf(env, actor.id) } }
}

/** 새로 만든 것을 적어 둔다. 그사이 탈퇴한 손님의 것은 적지 않는다. 키오스크가 만들어도 앱 손님의 것이면 온다. 여기서 실패하면 오류로 답하고, 앱이나 키오스크가 같은 키로 다시 보내면 StoreHub 가 같은 답을 주므로 그때 적는다 */
export async function keepRefs(env: Env, storeId: string, refs: AppRefs[], now: number): Promise<void> {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM app_refs WHERE expires_at <= ?').bind(now),
    ...refs.flatMap(({ ownerId, ids }) => ids.map(id => env.DB.prepare('INSERT INTO app_refs (ref_id, store_id, owner_id, created_at, expires_at) SELECT ?, ?, user_id, ?, ? FROM users WHERE user_id = ? ON CONFLICT DO NOTHING')
      .bind(id, storeId, now, id.startsWith('ord_') ? null : now + SESSION_REF_MS, ownerId))),
  ])
}
