// 쉬운 이름. 메뉴, 음식 종류, 선택지의 easyName 만 모아서 보고 고친다. 메뉴 편집과 같은 편집본을 쓰므로 공개해야 손님에게 보인다
import type { Env } from '../env'
import type { Category, EasyLabel, Item, OptionGroup } from '../generated/schema'
import { cleanGroup, cleanItem } from '../lib/alias'
import { fail, invalid } from '../lib/errors'
import type { FieldError } from '../lib/validate'
import type { WorkerHandler } from './handler'
import { sameName } from './menu-check'
import { readDraft, save, type Draft, type Part } from './menu-draft'

interface Named { key: string; name: string; easyName: string; aliases: string[]; /** 이름이 겹치면 안 되는 것들끼리 견준다. 안 파는 메뉴와 조건이 있는 선택지는 견주지 않는다 (menu-check.ts 의 nameProblems) */ compared: boolean }
interface Shelf { /** AI 에 알려 주는 종류 */ kind: string; part: Part; id: string; revision: number; list: Named[] }

/** 메뉴 하나가 편집본의 한 조각이고, 종류는 모두가 한 조각, 선택지는 묶음마다 한 조각이다 */
const shelves = (d: Draft): Shelf[] => [
  ...d.items.map(({ revision, value: i }): Shelf => ({ kind: '메뉴', part: 'item', id: i.itemId, revision, list: [{ key: `item:${i.itemId}`, name: i.name, easyName: i.easyName, aliases: i.aliases, compared: i.active }] })),
  { kind: '음식 종류', part: 'categories', id: '', revision: d.categories.revision, list: d.categories.value.map(c => ({ key: `category:${c.categoryId}`, name: c.name, easyName: c.easyName, aliases: [], compared: true })) },
  ...d.groups.map(({ revision, value: g }): Shelf => ({
    kind: `선택지 (${g.name})`, part: 'group', id: g.groupId, revision, list: g.options.map(o => ({ key: `option:${g.groupId}:${o.optionId}`, name: o.name, easyName: o.easyName, aliases: o.aliases ?? [], compared: !o.visibleWhen })),
  })),
]
/** 서로 이름이 겹치면 안 되는 것들 */
const rivals = (all: Shelf[], shelf: Shelf) => (shelf.part === 'item' ? all.filter(s => s.part === 'item').flatMap(s => s.list) : shelf.list)
const clashes = (near: Named[], me: Named, easyName: string) => (me.compared ? near.filter(n => n.compared && n.key !== me.key && sameName(n.easyName, easyName)) : [])

interface Blank { proposed: string | null; proposedFor: string | null }
/** 비워 둔 곳과, AI 가 권한 이름 (suggest-easy-names.ts) */
const blanksOf = async (env: Env, storeId: string) => new Map(
  (await env.DB.prepare('SELECT source_key, proposed, proposed_for FROM easy_blanks WHERE store_id = ?').bind(storeId).raw<[string, string | null, string | null]>())
    .map(([key, proposed, proposedFor]): [string, Blank] => [key, { proposed, proposedFor }]))

function view(near: Named[], n: Named, revision: number, blanks: Map<string, Blank>): EasyLabel {
  /* 비워 둔 뒤에 메뉴 편집에서 쉬운 이름을 적었으면 이제 빈칸이 아니다 */
  const blank = n.easyName === n.name ? blanks.get(n.key) : undefined, proposedLabel = blank?.proposedFor === n.name ? blank.proposed : null, conflictsWith = clashes(near, n, n.easyName).map(c => c.key)
  return {
    sourceKey: n.key, sourceName: n.name, label: blank ? null : n.easyName, aliases: n.aliases, proposedLabel, origin: proposedLabel === null ? 'MANUAL' : 'AI',
    reviewStatus: conflictsWith.length ? 'CONFLICT' : blank ? 'NEEDS_REVIEW' : 'APPROVED', conflictsWith, revision,
  }
}

/** near 는 이름이 겹치면 안 되는 것들이다. 자기도 들어 있다 */
export interface Label { key: string; name: string; kind: 'item' | 'categories' | 'option'; shelf: string; near: Named[]; /** 지금 이름으로 AI 에 부탁해 봤다. 마땅한 것이 없었으면 권한 이름은 비어 있다 */ tried: boolean; view: EasyLabel }
export async function readLabels(env: Env, storeId: string): Promise<Label[]> {
  const [d, blanks] = await Promise.all([readDraft(env, storeId), blanksOf(env, storeId)]), all = shelves(d)
  return all.flatMap(s => {
    const near = rivals(all, s)
    return s.list.map((n): Label => ({ key: n.key, name: n.name, kind: s.part === 'group' ? 'option' : s.part as 'item' | 'categories', shelf: s.part === 'group' ? `${s.kind}#${s.id}` : s.kind, near, tried: blanks.get(n.key)?.proposedFor === n.name, view: view(near, n, s.revision, blanks) }))
  })
}

export const listEasyNames: WorkerHandler = async ({ env, params }) => ({ status: 200, body: { labels: (await readLabels(env, params.storeId!)).map(l => l.view) } })

/** 그 조각에서 이름과 다른 이름만 바꾼 것 */
function rewrite(d: Draft, shelf: Shelf, key: string, easyName: string, aliases: string[] | undefined): { value: Item | OptionGroup | Category[]; aliases: string[]; errors: FieldError[] } {
  const more = aliases && { aliases }
  if (shelf.part === 'item') {
    const { value, errors } = cleanItem({ ...d.items.find(e => e.value.itemId === shelf.id)!.value, easyName, ...more })
    return { value, aliases: value.aliases, errors }
  }
  if (shelf.part === 'categories') {
    return { value: d.categories.value.map(c => (key === `category:${c.categoryId}` ? { ...c, easyName } : c)), aliases: [], errors: aliases ? [{ field: 'aliases', code: 'INVALID_REQUEST', message: '음식 종류에는 다른 이름을 넣을 수 없어요' }] : [] }
  }
  const group = d.groups.find(e => e.value.groupId === shelf.id)!.value, n = shelf.list.findIndex(o => o.key === key), at = `options[${n}].`
  const { value, errors } = cleanGroup({ ...group, options: group.options.map((o, i) => (i === n ? { ...o, easyName, ...more } : o)) })
  /* 보낸 다른 이름이 걸렸으면 그것만 알린다. 그 밖에 걸린 것은 쉬운 이름이 다른 선택지의 다른 이름과 겹친 것이다. 그대로 저장하면 그쪽의 이름이 빠진다 */
  const mine = errors.filter(e => e.field.startsWith(at)), other = mine.length ? undefined : errors[0], whose = other && group.options[Number(/\d+/.exec(other.field)![0])]!
  if (whose) fail('LABEL_CONFLICT', { errors: [{ field: 'label', code: 'LABEL_CONFLICT', message: `‘${whose.name}’의 다른 이름과 같아요` }] })
  return { value, aliases: value.options[n]!.aliases ?? [], errors: mine.map(e => ({ ...e, field: e.field.slice(at.length) })) }
}

export const saveEasyName: WorkerHandler = async r => {
  const storeId = r.params.storeId!, key = r.params.targetKey!, body = r.body as { label: string | null; aliases?: string[] }
  const [d, blanks] = await Promise.all([readDraft(r.env, storeId), blanksOf(r.env, storeId)]), all = shelves(d), shelf = all.find(s => s.list.some(n => n.key === key))
  if (!shelf) return fail('NOT_FOUND')
  if (shelf.revision !== r.revision) fail('DRAFT_CHANGED', { currentRevision: shelf.revision })
  const me = shelf.list.find(n => n.key === key)!, near = rivals(all, shelf), label = body.label?.replace(/\s+/g, ' ').trim()
  if (label === '') invalid('label', '이름을 적어 주세요. 원래 이름을 쓰려면 null 을 보내요')
  /* 비우는 것은 막지 않는다. 원래 이름이 겹치면 CONFLICT 로 보이고 공개할 때 막힌다 */
  const clash = label === undefined ? [] : clashes(near, me, label)
  if (clash.length) fail('LABEL_CONFLICT', { errors: clash.slice(0, 20).map(c => ({ field: 'label', code: 'LABEL_CONFLICT', message: `‘${c.name}’의 쉬운 이름과 같아요` })) })

  const easyName = label ?? me.name, next = rewrite(d, shelf, key, easyName, body.aliases)
  const revision = await save(r, shelf.part, shelf.id, next.value, next.errors, { key, blank: label === undefined })
  return { status: 200, body: view(near, { ...me, easyName, aliases: next.aliases }, revision, new Map(label === undefined ? [[key, blanks.get(key) ?? { proposed: null, proposedFor: null }]] : [])) }
}
