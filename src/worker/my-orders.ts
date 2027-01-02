// 앱의 내 주문. 원본은 지점마다 따로 있으므로 내가 갔던 지점의 StoreHub 에 물어 한데 모은다
import type { AppActor } from '../auth/actor'
import { invalid } from '../lib/errors'
import { myStores, ownersOf } from './app-refs'
import type { WorkerHandler } from './handler'
import { hubOf } from './hub'

const PAGE = 20

/** 최근 것부터. 주문 번호는 만든 시각 순서라서 마지막 번호가 곧 다음 쪽의 자리다 */
export const listMyOrders: WorkerHandler = async ({ env, actor, query }) => {
  const { active = false, cursor, limit = PAGE } = query as { active?: boolean; cursor?: string; limit?: number }
  if (cursor !== undefined && !/^ord_[0-9A-HJKMNP-TV-Z]{26}$/.test(cursor)) invalid('cursor', '받은 nextCursor 를 그대로 보내 주세요')
  const me = actor as AppActor, [owners, stores] = await Promise.all([ownersOf(env, me.id), myStores(env, me.id)])
  const found = await Promise.all(stores.map(async storeId => hubOf(env, storeId).ordersOf(storeId, owners, { active, before: cursor ?? null, limit: limit + 1 })))
  const all = found.flat().sort((a, b) => (a.orderId < b.orderId ? 1 : -1)), orders = all.slice(0, limit)
  return { status: 200, body: { orders, nextCursor: all.length > limit ? orders.at(-1)!.orderId : null } }
}
