// 메뉴 편집본과 공개. 고친 것은 편집본에만 있다가, 공개하면 한 벌로 굳혀 새 판이 된다
import { storeActor, type StoreActor } from '../auth/actor'
import type { Env } from '../env'
import type { Alternative, Catalog, Category, Item, Layout, OptionGroup } from '../generated/schema'
import { cleanGroup, cleanItem } from '../lib/alias'
import { fail, invalid } from '../lib/errors'
import { stableJson } from '../lib/ids'
import { iso } from '../lib/time'
import type { FieldError } from '../lib/validate'
import type { WorkerHandler, WorkerRequest } from './handler'
import { announce } from './hub'
import { categoriesErrors, groupErrors, itemErrors, layoutMenuProblems, menuProblems, photosIn } from './menu-check'

interface Entry<T> { revision: number; value: T }
export interface Draft {
  /** 지금 손님이 보는 것 */
  live: Catalog
  layout: Layout
  layoutVersion: number
  /** 지금까지 낸 판 가운데 가장 큰 번호 */
  newest: number
  /** 편집본을 고친 횟수 */
  edits: number
  categories: Entry<Category[]>
  groups: Entry<OptionGroup>[]
  items: Entry<Item>[]
  alternatives: Entry<Alternative[]>
  /** 쓸 수 있는 사진. 지금 메뉴판의 것과 다듬기가 끝난 것 */
  photos: Map<string, Catalog['photos'][number]>
}
export type Part = 'item' | 'group' | 'categories' | 'alternatives'

/* ── 읽기 ── */
export async function readDraft(env: Env, storeId: string): Promise<Draft> {
  const [stores, rows, ready] = await env.DB.batch<unknown>([
    env.DB.prepare(
      `SELECT c.body AS catalog, l.body AS layout, s.layout_version, s.menu_edits, (SELECT MAX(version) FROM catalog_versions WHERE store_id = s.store_id) AS newest
       FROM stores s JOIN catalog_versions c ON c.store_id = s.store_id AND c.version = s.catalog_version
       JOIN layout_versions l ON l.store_id = s.store_id AND l.version = s.layout_version WHERE s.store_id = ?`,
    ).bind(storeId),
    env.DB.prepare('SELECT part, part_id, revision, body FROM menu_drafts WHERE store_id = ? ORDER BY rowid').bind(storeId),
    env.DB.prepare("SELECT photo_id AS photoId, path_400 AS url400, path_1200 AS url1200, cup_height_mm AS cupHeightMm FROM photos WHERE store_id = ? AND status = 'READY'").bind(storeId),
  ])
  const s = stores!.results[0] as { catalog: string; layout: string; layout_version: number; menu_edits: number; newest: number } | undefined ?? fail('NOT_FOUND')
  const live = JSON.parse(s.catalog) as Catalog, edited = rows!.results as { part: Part; part_id: string; revision: number; body: string }[]

  const ofPart = <T>(part: Part) => new Map(edited.filter(r => r.part === part).map(r => [r.part_id, { revision: r.revision, value: JSON.parse(r.body) as T }]))
  const one = <T>(part: Part, value: T): Entry<T> => ofPart<T>(part).get('') ?? { revision: 1, value }
  /* 공개본의 순서를 지키고, 새로 만든 것은 만든 차례대로 뒤에 붙인다 */
  const many = <T>(part: Part, list: T[], id: (v: T) => string): Entry<T>[] => {
    const mine = ofPart<T>(part), known = new Set(list.map(id))
    return [...list.map(value => mine.get(id(value)) ?? { revision: 1, value }), ...[...mine].filter(([key]) => !known.has(key)).map(([, e]) => e)]
  }
  return {
    live, layout: JSON.parse(s.layout) as Layout, layoutVersion: s.layout_version, newest: s.newest, edits: s.menu_edits,
    categories: one('categories', live.categories), alternatives: one('alternatives', live.alternatives),
    groups: many('group', live.groups, g => g.groupId), items: many('item', live.items, i => i.itemId),
    photos: new Map([...ready!.results as Catalog['photos'], ...live.photos].map(p => [p.photoId, p])),
  }
}
const menuOf = (d: Draft) => ({ categories: d.categories.value, groups: d.groups.map(e => e.value), items: d.items.map(e => e.value), alternatives: d.alternatives.value })

export const getCatalogDraft: WorkerHandler = async ({ env, params }) => {
  const d = await readDraft(env, params.storeId!), menu = menuOf(d), { categories, groups, items, alternatives } = d.live
  return {
    status: 200,
    body: {
      publishedVersion: d.live.catalogVersion, editRevision: d.edits, changed: stableJson(menu) !== stableJson({ categories, groups, items, alternatives }),
      categories: d.categories, groups: d.groups, items: d.items, alternatives: d.alternatives, problems: menuProblems(menu, d.photos),
    },
  }
}

/** 화면이 보던 편집본과 다르면 멈춘다. 보내지 않았으면 보지 않는다 */
export function sameDraft(d: Draft, seen: number | undefined): void {
  if (seen !== undefined && seen !== d.edits) fail('DRAFT_CHANGED', { currentRevision: d.edits })
}

/* ── 저장 ── */
/** 새로 만드는 것이면 지금 버전은 0 이다 */
const revisionOf = (d: Draft, part: Part, id: string): number =>
  (part === 'item' ? d.items.find(e => e.value.itemId === id) : part === 'group' ? d.groups.find(e => e.value.groupId === id) : d[part])?.revision ?? 0

/** 쉬운 이름을 원래 이름과 다르게 적은 곳. 이제 비워 둔 것이 아니다 (easy-names.ts) */
export function easyNamed(part: Part, value: unknown): string[] {
  const named = <T extends { name: string; easyName: string }>(list: T[], key: (v: T) => string) => list.filter(v => v.easyName !== v.name).map(key)
  if (part === 'item') return named([value as Item], i => `item:${i.itemId}`)
  if (part === 'categories') return named(value as Category[], c => `category:${c.categoryId}`)
  return part === 'group' ? named((value as OptionGroup).options, o => `option:${(value as OptionGroup).groupId}:${o.optionId}`) : []
}
/** 바로 앞의 문장이 저장했을 때만 빈칸 표시를 지운다 */
export const unblank = (env: Env, storeId: string, keys: string[]) =>
  env.DB.prepare('DELETE FROM easy_blanks WHERE changes() > 0 AND store_id = ? AND source_key IN (SELECT value FROM json_each(?))').bind(storeId, JSON.stringify(keys))

/** 읽은 뒤에 다른 사람이 먼저 고쳤으면 덮어쓰지 않는다. 새 버전을 돌려준다. easy 는 쉬운 이름 하나만 정하거나(blank: false) 비울 때 */
export async function save({ env, actor, params, revision, now }: WorkerRequest, part: Part, id: string, value: unknown, errors: FieldError[], easy?: { key: string; blank: boolean }): Promise<number> {
  if (errors.length) fail('INVALID_REQUEST', { errors: errors.slice(0, 20) })
  const storeId = params.storeId!, read = async () => revisionOf(await readDraft(env, storeId), part, id)
  const changed = async () => fail('DRAFT_CHANGED', { currentRevision: await read() })
  if (await read() !== revision) await changed()
  /* 둘이 동시에 저장하면 WHERE 에 맞는 것이 하나뿐이라 먼저 온 쪽만 된다 */
  const [, saved] = await env.DB.batch([
    env.DB.prepare('UPDATE stores SET menu_edits = menu_edits + 1 WHERE store_id = ?').bind(storeId),
    env.DB.prepare(
      `INSERT INTO menu_drafts (store_id, part, part_id, revision, body, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4 + 1, ?5, ?6, ?7)
       ON CONFLICT (store_id, part, part_id) DO UPDATE SET revision = excluded.revision, body = excluded.body, updated_at = excluded.updated_at, updated_by = excluded.updated_by
       WHERE menu_drafts.revision = ?4`,
    ).bind(storeId, part, id, revision, JSON.stringify(value), now, storeActor(actor).id),
    easy?.blank
      ? env.DB.prepare('INSERT INTO easy_blanks (store_id, source_key) SELECT ?, ? WHERE changes() > 0 ON CONFLICT DO NOTHING').bind(storeId, easy.key)
      : unblank(env, storeId, [...easyNamed(part, value), ...(easy ? [easy.key] : [])]),
  ])
  if (!saved!.meta.changes) await changed()
  return revision! + 1
}

export const saveItem: WorkerHandler = async r => {
  const item = r.body as Item
  if (item.itemId !== r.params.itemId) invalid('itemId', '주소와 달라요')
  const { value, errors } = cleanItem(item)
  return { status: 200, body: { item: value, revision: await save(r, 'item', item.itemId, value, [...itemErrors(item), ...errors]) } }
}
export const saveOptionGroup: WorkerHandler = async r => {
  const group = r.body as OptionGroup
  if (group.groupId !== r.params.groupId) invalid('groupId', '주소와 달라요')
  const { value, errors } = cleanGroup(group)
  return { status: 200, body: { revision: await save(r, 'group', group.groupId, value, [...groupErrors(group), ...errors]) } }
}
export const saveCategories: WorkerHandler = async r => {
  const { categories } = r.body as { categories: Category[] }
  return { status: 200, body: { revision: await save(r, 'categories', '', categories, categoriesErrors(categories)) } }
}
export const saveAlternatives: WorkerHandler = async r => {
  const { alternatives } = r.body as { alternatives: Alternative[] }
  return { status: 200, body: { revision: await save(r, 'alternatives', '', alternatives, []) } }
}

/* ── 공개 ── */
/** 편집본을 한 벌로 굳힌다. 걸리는 것이 있으면 하지 않는다 */
function freeze(d: Draft, version: number): Catalog {
  const menu = menuOf(d), problems = menuProblems(menu, d.photos), clash = problems.filter(p => p.code === 'LABEL_CONFLICT')
  if (clash.length) fail('LABEL_CONFLICT', { errors: clash.slice(0, 20) })
  if (problems.length) fail('INVALID_REQUEST', { errors: problems.slice(0, 20) })
  const gone = layoutMenuProblems(d.layout, menu)
  if (gone.length) fail('LAYOUT_INVALID', { errors: gone.slice(0, 20) })

  const photos = [...photosIn(menu)].map(id => d.photos.get(id)!), exists = (key: string) => menu.groups.some(g => g.options.some(o => key === `option:${g.groupId}:${o.optionId}`))
  /* 지운 선택지는 함께 품절되는 목록에서도 뺀다 */
  const stockLinks = d.live.stockLinks?.map(l => ({ ...l, targetKeys: l.targetKeys.filter(exists) })).filter(l => l.targetKeys.length)
  return { ...d.live, ...menu, catalogVersion: version, photos, ...(stockLinks && { stockLinks }) }
}

const PUBLISH_TRIES = 5
async function publish(env: Env, me: StoreActor, expected: number, seen: number | undefined, now: number): Promise<number> {
  for (let i = 0; i < PUBLISH_TRIES; i++) {
    const d = await readDraft(env, me.storeId), version = d.newest + 1
    if (d.live.catalogVersion !== expected) fail('LAYOUT_CHANGED')
    sameDraft(d, seen)
    const body = JSON.stringify(freeze(d, version))
    /* 검사한 뒤에 편집본이나 배치가 바뀌었으면 아무것도 하지 않고 처음부터 다시 본다 */
    const same = 'store_id = ? AND catalog_version = ? AND layout_version = ? AND menu_edits = ?', read = [me.storeId, expected, d.layoutVersion, d.edits] as const
    const [added] = await env.DB.batch([
      env.DB.prepare(`INSERT INTO catalog_versions (store_id, version, body, published_at, published_by) SELECT store_id, ?, ?, ?, ? FROM stores WHERE ${same}`).bind(version, body, now, me.id, ...read),
      env.DB.prepare(`UPDATE stores SET catalog_version = ? WHERE ${same}`).bind(version, ...read),
    ])
    if (added!.meta.changes) return version
  }
  return fail('LAYOUT_CHANGED')
}

export const publishCatalog: WorkerHandler = async ({ env, actor, body, now }) => {
  const me = storeActor(actor), { expectedCatalogVersion, editRevision } = body as { expectedCatalogVersion: number; editRevision?: number }
  const version = await publish(env, me, expectedCatalogVersion, editRevision, now)
  await announce(env, me)
  return { status: 201, body: { catalogVersion: version, publishedAt: iso(now) } }
}
