// 메뉴판과 배치. 공개본은 데이터베이스(D1)에서 읽고, 지금 품절인 것만 StoreHub 에 묻는다
import type { Env } from '../env'
import { fail } from '../lib/errors'
import type { Catalog } from '../generated/schema'
import { hubOf } from './hub'
import type { WorkerHandler } from './handler'

async function published(env: Env, kind: 'catalog' | 'layout', storeId: string, version: unknown) {
  return await env.DB.prepare(
    `SELECT v.version, v.body FROM ${kind}_versions v JOIN stores s ON s.store_id = v.store_id
     WHERE v.store_id = ?1 AND v.version = COALESCE(?2, s.${kind}_version)`,
  ).bind(storeId, version ?? null).first<{ version: number; body: string }>() ?? fail('NOT_FOUND')
}
/* 판 번호가 붙은 메뉴판은 바뀌지 않는다. 기기가 가진 것과 같으면 304 로 짧게 답한다 */
const etag = (version: number) => ({ etag: `"${version}"` })

export const getCatalog: WorkerHandler = async ({ env, params, query }) => {
  const storeId = params.storeId!, row = await published(env, 'catalog', storeId, query.version)
  const catalog = JSON.parse(row.body) as Catalog
  const at = (url: string) => (/^https?:/.test(url) ? url : env.PHOTO_BASE_URL + url)
  const body = {
    ...catalog,
    photos: catalog.photos.map(p => ({ ...p, url400: at(p.url400), url1200: at(p.url1200) })),
    stock: await hubOf(env, storeId).soldOut(storeId),
  }
  return { status: 200, body, headers: etag(row.version) }
}

export const getLayout: WorkerHandler = async ({ env, params, query }) => {
  const row = await published(env, 'layout', params.storeId!, query.version)
  return { status: 200, body: JSON.parse(row.body), headers: etag(row.version) }
}
