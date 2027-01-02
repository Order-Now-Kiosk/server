// 메뉴판과 배치. 공개본은 데이터베이스(D1)에서 읽고, 지금 품절인 것만 StoreHub 에 묻는다
import type { Env } from '../env'
import { fail } from '../lib/errors'
import type { Catalog } from '../generated/schema'
import { hubOf } from './hub'
import type { WorkerHandler } from './handler'
import { photoUrl } from './photos'

async function published(env: Env, kind: 'catalog' | 'layout', storeId: string, version: unknown) {
  return await env.DB.prepare(
    `SELECT v.version, v.body, s.name, s.branch, s.profile_revision FROM ${kind}_versions v JOIN stores s ON s.store_id = v.store_id
     WHERE v.store_id = ?1 AND v.version = COALESCE(?2, s.${kind}_version)`,
  ).bind(storeId, version ?? null).first<{ version: number; body: string; name: string; branch: string; profile_revision: number }>() ?? fail('NOT_FOUND')
}
/* 판 번호가 붙은 메뉴판은 바뀌지 않는다. 기기가 가진 것과 같으면 304 로 짧게 답한다 */
const etag = (version: number | string) => ({ etag: `"${version}"` })

export const getCatalog: WorkerHandler = async ({ env, params, query, origin }) => {
  const storeId = params.storeId!, row = await published(env, 'catalog', storeId, query.version)
  const catalog = JSON.parse(row.body) as Catalog
  const body = {
    ...catalog,
    /* 매장 이름은 메뉴판을 다시 공개하지 않아도 바뀐다 (store-profile.ts). 그래서 etag 에도 그 버전을 넣는다 */
    name: row.name, branch: row.branch,
    photos: catalog.photos.map(p => ({ ...p, url400: photoUrl(env, origin, p.url400), url1200: photoUrl(env, origin, p.url1200) })),
    stock: await hubOf(env, storeId).soldOut(storeId),
  }
  return { status: 200, body, headers: etag(`${row.version}.${row.profile_revision}`) }
}

export const getLayout: WorkerHandler = async ({ env, params, query }) => {
  const row = await published(env, 'layout', params.storeId!, query.version)
  return { status: 200, body: JSON.parse(row.body), headers: etag(row.version) }
}
