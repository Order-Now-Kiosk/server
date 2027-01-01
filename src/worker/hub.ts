import type { StoreActor } from '../auth/actor'
import type { Env } from '../env'
import type { Notice } from '../hub/notice'
import { fail } from '../lib/errors'

/** 이 지점을 맡은 StoreHub. 지점 이름이 같으면 늘 같은 것이 나온다 */
export const hubOf = (env: Env, storeId: string) => env.STORE_HUB.get(env.STORE_HUB.idFromName(storeId))

/** D1 을 바꾼 뒤 그 지점의 StoreHub 에 알린다. StoreHub 는 매장 정보를 새로 읽고 화면들에 전한다 */
export async function tellHub(env: Env, actor: StoreActor, op: Notice, body: unknown = null): Promise<void> {
  const { storeId } = actor
  const reply = await hubOf(env, storeId).run({ storeId, op, actor, client: '', params: {}, query: {}, body, idempotency: null, fresh: true })
  if ('error' in reply) fail(reply.error, reply.extra)
}
