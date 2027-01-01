// 배치 시안과 공개. 시안은 손님 화면에 나오지 않고, 공개하면 다음 손님부터 쓴다
import { storeActor, type Actor, type StaffActor } from '../auth/actor'
import type { Env } from '../env'
import type { Catalog, Layout, LayoutDraft } from '../generated/schema'
import { fail } from '../lib/errors'
import { iso } from '../lib/time'
import type { Answer, WorkerHandler } from './handler'
import { announce } from './hub'
import { layoutProblems } from './menu-check'

interface Draft {
  revision: number
  layout: Layout
  baseVersion: number
  restoredFrom: number | null
  updatedAt: number
  updatedByName: string | null
  /** 지금 공개된 것 */
  live: { layoutVersion: number; catalogVersion: number; catalog: Catalog }
  /** 지금까지 낸 배치 가운데 가장 큰 번호 */
  newest: number
}
interface Row {
  layout_version: number; catalog_version: number; layout: string; published_at: number; catalog: string; newest: number
  draft_revision: number | null; base_version: number; restored_from: number | null; body: string; updated_at: number; updated_by: string | null
}
async function readDraft(env: Env, storeId: string): Promise<Draft> {
  const r = await env.DB.prepare(
    `SELECT s.layout_version, s.catalog_version, l.body AS layout, l.published_at, c.body AS catalog, (SELECT MAX(version) FROM layout_versions WHERE store_id = s.store_id) AS newest,
       d.draft_revision, d.base_version, d.restored_from, d.body, d.updated_at, d.updated_by
     FROM stores s JOIN layout_versions l ON l.store_id = s.store_id AND l.version = s.layout_version
     JOIN catalog_versions c ON c.store_id = s.store_id AND c.version = s.catalog_version LEFT JOIN layout_drafts d ON d.store_id = s.store_id WHERE s.store_id = ?`,
  ).bind(storeId).first<Row>() ?? fail('NOT_FOUND')
  const live = { layoutVersion: r.layout_version, catalogVersion: r.catalog_version, catalog: JSON.parse(r.catalog) as Catalog }, { newest } = r
  return r.draft_revision === null
    ? { revision: 1, layout: JSON.parse(r.layout) as Layout, baseVersion: r.layout_version, restoredFrom: null, updatedAt: r.published_at, updatedByName: null, live, newest }
    : { revision: r.draft_revision, layout: JSON.parse(r.body) as Layout, baseVersion: r.base_version, restoredFrom: r.restored_from, updatedAt: r.updated_at, updatedByName: r.updated_by, live, newest }
}

/** 응답의 ETag 가 draftRevision 이다 */
async function answer(env: Env, storeId: string): Promise<Answer> {
  const d = await readDraft(env, storeId)
  const body: LayoutDraft = {
    storeId, draftRevision: d.revision, baseLayoutVersion: d.baseVersion, layout: d.layout, problems: layoutProblems(d.layout, d.live.catalog), updatedAt: iso(d.updatedAt), updatedByName: d.updatedByName,
  }
  return { status: 200, body, headers: { etag: `"${d.revision}"` } }
}
const nameOf = (a: Actor | null) => (storeActor(a) as StaffActor).name

/** 읽은 뒤에 다른 사람이 먼저 고쳤으면 덮어쓰지 않는다 */
async function write(env: Env, storeId: string, by: string, expected: number, layout: Layout, restoredFrom: number | null, now: number): Promise<void> {
  const d = await readDraft(env, storeId)
  if (d.revision !== expected) fail('DRAFT_CHANGED', { currentRevision: d.revision })
  const saved = await env.DB.prepare(
    `INSERT INTO layout_drafts (store_id, draft_revision, base_version, restored_from, body, updated_at, updated_by) VALUES (?1, ?2 + 1, ?3, ?4, ?5, ?6, ?7)
     ON CONFLICT (store_id) DO UPDATE SET draft_revision = excluded.draft_revision, base_version = excluded.base_version, restored_from = excluded.restored_from,
       body = excluded.body, updated_at = excluded.updated_at, updated_by = excluded.updated_by WHERE layout_drafts.draft_revision = ?2`,
  ).bind(storeId, expected, d.live.layoutVersion, restoredFrom, JSON.stringify(layout), now, by).run()
  if (!saved.meta.changes) fail('DRAFT_CHANGED', { currentRevision: (await readDraft(env, storeId)).revision })
}

export const getLayoutDraft: WorkerHandler = ({ env, params }) => answer(env, params.storeId!)

export const saveLayoutDraft: WorkerHandler = async ({ env, actor, params, body, revision, now }) => {
  await write(env, params.storeId!, nameOf(actor), revision!, (body as { layout: Layout }).layout, null, now)
  return answer(env, params.storeId!)
}

/** 이전 배치를 시안으로 가져온다. 바로 공개하지 않고, 지금 메뉴판으로 다시 검사한 것을 보여 준다 */
export const restoreLayout: WorkerHandler = async ({ env, actor, params, revision, now }) => {
  const storeId = params.storeId!, version = Number(params.layoutVersion)
  const old = await env.DB.prepare('SELECT body FROM layout_versions WHERE store_id = ? AND version = ?').bind(storeId, version).first<string>('body') ?? fail('NOT_FOUND')
  await write(env, storeId, nameOf(actor), revision!, JSON.parse(old) as Layout, version, now)
  return answer(env, storeId)
}

export const listLayouts: WorkerHandler = async ({ env, params }) => {
  const { results } = await env.DB.prepare(
    `SELECT l.version, l.published_at, l.published_by, l.restored_from, l.version = s.layout_version AS current
     FROM layout_versions l JOIN stores s ON s.store_id = l.store_id WHERE l.store_id = ? ORDER BY l.version DESC LIMIT 20`,
  ).bind(params.storeId).all<{ version: number; published_at: number; published_by: string | null; restored_from: number | null; current: number }>()
  return {
    status: 200,
    body: { layouts: results.map(l => ({ layoutVersion: l.version, publishedAt: iso(l.published_at), publishedByName: l.published_by ?? '기본 배치', restoredFrom: l.restored_from, current: !!l.current })) },
  }
}

export const publishLayout: WorkerHandler = async ({ env, actor, params, body, now }) => {
  const storeId = params.storeId!, { draftRevision, expectedLayoutVersion, catalogVersion } = body as { draftRevision: number; expectedLayoutVersion: number; catalogVersion: number }
  const check = async () => {
    const d = await readDraft(env, storeId)
    if (d.live.layoutVersion !== expectedLayoutVersion) fail('LAYOUT_CHANGED')
    if (d.revision !== draftRevision) fail('DRAFT_CHANGED', { currentRevision: d.revision })
    if (d.live.catalogVersion !== catalogVersion) fail('MENU_CHANGED')
    return d
  }
  const d = await check(), errors = layoutProblems(d.layout, d.live.catalog)
  if (errors.length) fail(errors.some(e => e.code === 'PROTECTED_AREA') ? 'PROTECTED_AREA' : 'LAYOUT_INVALID', { errors: errors.slice(0, 20) })

  /* 검사한 뒤에 시안, 배치, 메뉴판 가운데 하나라도 바뀌었으면 하지 않는다 */
  const layoutVersion = d.newest + 1, layout = JSON.stringify({ ...d.layout, layoutVersion })
  const same = `store_id = ? AND layout_version = ? AND catalog_version = ? AND COALESCE((SELECT draft_revision FROM layout_drafts d WHERE d.store_id = stores.store_id), 1) = ?`
  const read = [storeId, expectedLayoutVersion, catalogVersion, draftRevision] as const
  const [added] = await env.DB.batch([
    env.DB.prepare(`INSERT INTO layout_versions (store_id, version, body, published_at, published_by, restored_from) SELECT store_id, ?, ?, ?, ?, ? FROM stores WHERE ${same}`)
      .bind(layoutVersion, layout, now, nameOf(actor), d.restoredFrom, ...read),
    env.DB.prepare(`UPDATE stores SET layout_version = ? WHERE ${same}`).bind(layoutVersion, ...read),
    env.DB.prepare('UPDATE layout_drafts SET base_version = ?1, restored_from = NULL, body = ?2 WHERE store_id = ?3 AND draft_revision = ?4 AND EXISTS (SELECT 1 FROM stores WHERE store_id = ?3 AND layout_version = ?1)')
      .bind(layoutVersion, layout, storeId, draftRevision),
  ])
  if (!added!.meta.changes) {
    await check()
    fail('LAYOUT_CHANGED')
  }
  await announce(env, storeActor(actor))
  return { status: 201, body: { layoutVersion, publishedAt: iso(now) } }
}
