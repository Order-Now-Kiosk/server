// 탈퇴. 지점마다 있는 주문에서 이름표를 떼고, D1 에서 전화번호와 카드를 지운다
import { LEAVING_MS, type AppActor } from '../auth/actor'
import { fail } from '../lib/errors'
import { ownersOf, visitedStores } from './app-refs'
import type { WorkerHandler } from './handler'
import { hubOf } from './hub'

export const deleteMe: WorkerHandler = async ({ env, actor, now }) => {
  const { id } = actor as AppActor
  /* 먼저 문을 닫는다. 이 뒤로는 이 손님의 다른 요청을 받지 않는다 (auth/actor.ts, app-refs.ts 의 locate) */
  const locked = await env.DB.prepare('UPDATE users SET leaving_at = ?2 WHERE user_id = ?1 AND (leaving_at IS NULL OR leaving_at <= ?3)').bind(id, now, now - LEAVING_MS).run()
  /* 다른 요청이 지우는 중이다. 조금 뒤에 다시 보내게 한다 */
  if (!locked.meta.changes) fail('INTERNAL')

  const [owners, stores] = await Promise.all([ownersOf(env, id), visitedStores(env, id)])
  /* 한 지점이 오류를 내도 모두 끝날 때까지 기다린다. 늦게 끝난 check 가 풀어 준 문을 다시 닫지 않게 한다 */
  const all = async (step: 'check' | 'forget' | 'release') => {
    const done = await Promise.allSettled(stores.map(storeId => hubOf(env, storeId).forget(storeId, owners, step)))
    return done.map(r => { if (r.status === 'rejected') throw r.reason; return r.value })
  }
  try {
    /* 모든 지점에 먼저 물어본다. 하나라도 안 되면 아무것도 지우지 않는다. 된다고 답한 지점은 잊으라는 말을 거절하지 않는다 */
    if ((await all('check')).includes(false)) fail('ORDER_STATE')
    await all('forget')
  } catch (e) {
    /* 도중에 멈췄으면 문을 다시 연다. 앱이 다시 보내면 남은 것을 이어서 지운다 */
    await env.DB.prepare('UPDATE users SET leaving_at = NULL WHERE user_id = ? AND leaving_at = ?').bind(id, now).run()
    await all('release').catch(() => { /* 30초 뒤에 저절로 풀린다 */ })
    throw e
  }

  const ids = JSON.stringify(owners), mine = 'IN (SELECT value FROM json_each(?1))'
  await env.DB.batch([
    /* 방금 쓴 로그인 번호를 다시 보내 되살아나지 않게 한다 */
    env.DB.prepare('DELETE FROM auth_challenges WHERE phone_hash = (SELECT phone_hash FROM users WHERE user_id = ?)').bind(id),
    env.DB.prepare(`DELETE FROM refresh_tokens WHERE user_id ${mine}`).bind(ids),
    env.DB.prepare(`DELETE FROM cards WHERE user_id ${mine}`).bind(ids),
    env.DB.prepare(`DELETE FROM card_registrations WHERE user_id ${mine}`).bind(ids),
    env.DB.prepare(`DELETE FROM app_refs WHERE owner_id ${mine}`).bind(ids),
    env.DB.prepare(`DELETE FROM app_visits WHERE owner_id ${mine}`).bind(ids),
    /* 지금 하는 이 요청의 것은 남겨야 동시에 두 번 온 쪽도 답을 받는다. 하루 뒤에 지워진다 */
    env.DB.prepare(`DELETE FROM write_receipts WHERE actor_id ${mine} AND op <> 'deleteMe'`).bind(ids),
    /* 비회원일 때의 것이 회원을 가리키므로 먼저 지운다. 직원 명단은 매장의 것이라 그대로 둔다 */
    env.DB.prepare('DELETE FROM users WHERE merged_into = ?').bind(id),
    env.DB.prepare('DELETE FROM users WHERE user_id = ?').bind(id),
  ])
  return { status: 204 }
}
