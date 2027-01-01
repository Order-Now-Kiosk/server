import type { Env } from '../env'

/** 이 지점을 맡은 StoreHub. 지점 이름이 같으면 늘 같은 것이 나온다 */
export const hubOf = (env: Env, storeId: string) => env.STORE_HUB.get(env.STORE_HUB.idFromName(storeId))
