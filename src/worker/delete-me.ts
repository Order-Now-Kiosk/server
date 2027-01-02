// 탈퇴. 지점마다 있는 주문에서 이름표를 떼고, D1 에서 전화번호와 카드를 지운다
import type { AppActor } from '../auth/actor'
import { fail } from '../lib/errors'
import { myStores, ownersOf } from './app-refs'
import type { WorkerHandler } from './handler'
import { hubOf } from './hub'

/** 도중에 멈춰도 토큰은 마지막에 끝나므로, 앱이 다시 보내면 남은 것을 이어서 지운다 */
export const deleteMe: WorkerHandler = async ({ env, actor }) => {
  const { id } = actor as AppActor, [owners, stores] = await Promise.all([ownersOf(env, id), myStores(env, id)])
  /* 한 지점에서만 지우고 멈추는 일이 없게, 모든 지점에 먼저 물어본다 */
  for (const step of ['check', 'forget'] as const) {
    const done = await Promise.all(stores.map(storeId => hubOf(env, storeId).forget(storeId, owners, step)))
    if (done.includes(false)) fail('ORDER_STATE')
  }

  const ids = JSON.stringify(owners), mine = 'IN (SELECT value FROM json_each(?1))'
  await env.DB.batch([
    /* 방금 쓴 로그인 번호를 다시 보내 되살아나지 않게 한다 */
    env.DB.prepare(`DELETE FROM auth_challenges WHERE phone_hash = (SELECT phone_hash FROM users WHERE user_id = ?)`).bind(id),
    env.DB.prepare(`DELETE FROM refresh_tokens WHERE user_id ${mine}`).bind(ids),
    env.DB.prepare(`DELETE FROM cards WHERE user_id ${mine}`).bind(ids),
    env.DB.prepare(`DELETE FROM card_registrations WHERE user_id ${mine}`).bind(ids),
    env.DB.prepare(`DELETE FROM app_refs WHERE owner_id ${mine}`).bind(ids),
    /* 지금 하는 이 요청의 것은 남겨야 동시에 두 번 온 쪽도 답을 받는다. 하루 뒤에 지워진다 */
    env.DB.prepare(`DELETE FROM write_receipts WHERE actor_id ${mine} AND op <> 'deleteMe'`).bind(ids),
    /* 비회원일 때의 것이 회원을 가리키므로 먼저 지운다. 직원 명단은 매장의 것이라 그대로 둔다 */
    env.DB.prepare('DELETE FROM users WHERE merged_into = ?').bind(id),
    env.DB.prepare('DELETE FROM users WHERE user_id = ?').bind(id),
  ])
  return { status: 204 }
}
