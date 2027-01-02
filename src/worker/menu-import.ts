// 여러 메뉴를 CSV 로 한꺼번에 넣기. 한 줄이라도 걸리면 아무것도 바꾸지 않는다
import { storeActor } from '../auth/actor'
import type { Category, Item } from '../generated/schema'
import { cleanItem } from '../lib/alias'
import { parseCsv, type CsvRow } from '../lib/csv'
import { fail, invalid } from '../lib/errors'
import { stableJson } from '../lib/ids'
import type { WorkerHandler } from './handler'
import { itemErrors } from './menu-check'
import { easyNamed, readDraft, sameDraft, unblank, type Draft } from './menu-draft'

const COLUMNS = ['itemId', 'name', 'easyName', 'priceWon', 'unit', 'category', 'groupIds', 'aliases'] as const
type Column = (typeof COLUMNS)[number]
const REQUIRED: Column[] = ['itemId', 'name', 'priceWon']
const NEW_ITEM = {
  aliases: [], unit: '개', serving: null, note: null, tag: null, hideQuantity: false, maxQuantity: 20, photoId: null, photoWhen: [], groupIds: [],
  facts: { hot: null, rice: null, coffee: null }, active: true,
} satisfies Partial<Item>

interface Problem { line: number; field: string; message: string }
interface Plan { added: number; changed: number; problems: Problem[]; /** 저장할 조각 */ parts: { part: 'item' | 'categories'; id: string; revision: number; body: string }[] }

/** 파일의 모양. 여기서 틀리면 몇 번째 줄이라고 말할 수 없으므로 오류로 답한다 */
function readFile(text: string): { head: Column[]; rows: CsvRow[] } {
  if (text.includes('\uFFFD')) invalid('', '글자가 깨졌어요. 엑셀에서 ‘CSV UTF-8’로 저장해 주세요')
  const { rows: [first, ...rows], unclosed } = parseCsv(text)
  if (unclosed !== null) invalid('', `${unclosed}번째 줄에서 따옴표(")가 닫히지 않았어요`)
  const head = first?.cells ?? [], no = (field: string, message: string) => ({ field, code: 'INVALID_REQUEST', message })
  const errors = [
    ...REQUIRED.filter(c => !head.includes(c)).map(c => no(c, '첫 줄에 이 칸이 없어요')),
    /* 잘못 적은 칸을 모른 척하면 점주는 들어간 줄 안다 */
    ...head.filter(c => !(COLUMNS as readonly string[]).includes(c)).map(c => no(c, '모르는 칸이에요')),
    ...head.filter((c, i) => head.indexOf(c) < i).map(c => no(c, '첫 줄에 두 번 있어요')),
  ]
  if (!errors.length && !rows.length) errors.push(no('', '메뉴가 한 줄도 없어요'))
  if (errors.length) fail('INVALID_REQUEST', { errors: errors.slice(0, 20) })
  return { head: head as Column[], rows }
}

function plan(d: Draft, head: Column[], rows: CsvRow[]): Plan {
  const problems: Problem[] = [], parts: Plan['parts'] = [], groups = new Set(d.groups.map(e => e.value.groupId)), old = new Map(d.items.map(e => [e.value.itemId, e]))
  const categories = structuredClone(d.categories.value) as Category[], seen = { itemId: new Map<string, number>(), name: new Map<string, number>() }
  let added = 0, changed = 0, moved = false
  for (const { line, cells } of rows) {
    const bad = (field: string, message: string) => void problems.push({ line, field, message }), before = problems.length
    const v = Object.fromEntries(head.map((c, n) => [c, cells[n] ?? ''])) as Partial<Record<Column, string>>, itemId = v.itemId!, name = v.name!, was = old.get(itemId)
    if (cells.length > head.length) bad('', '칸이 첫 줄보다 많아요. 쉼표가 든 글은 따옴표(")로 감싸 주세요')
    if (!name) bad('name', '이름이 비었어요')
    const priceWon = /^\d+$/.test(v.priceWon!) ? Number(v.priceWon) : NaN
    if (Number.isNaN(priceWon)) bad('priceWon', '숫자만 적어 주세요')
    for (const c of ['itemId', 'name'] as const) {
      const first = v[c] && seen[c].get(v[c])
      if (first) bad(c, `${first}번째 줄과 같아요`)
      else if (v[c]) seen[c].set(v[c], line)
    }
    const category = v.category ? categories.find(c => c.categoryId === v.category) : undefined
    if (v.category && !category) bad('category', `없는 음식 종류예요 (${v.category})`)
    const split = (text: string) => text.split('|').map(t => t.trim()).filter(Boolean)
    for (const id of split(v.groupIds ?? '')) if (!groups.has(id)) bad('groupIds', `없는 선택 묶음이에요 (${id})`)
    const aliases = split(v.aliases ?? '')

    /* 첫 줄에 없는 칸은 그대로 둔다. 빈칸이면 쉬운 이름, 세는 말, 다른 이름은 그대로 두고 선택 묶음은 비운다 */
    const { value, errors } = cleanItem({
      ...NEW_ITEM, ...was?.value, itemId, name, easyName: v.easyName || was?.value.easyName || name, priceWon, unit: v.unit || was?.value.unit || NEW_ITEM.unit,
      ...(v.groupIds !== undefined && { groupIds: split(v.groupIds) }), ...(aliases.length && { aliases }),
    })
    for (const e of [...itemErrors(value), ...errors]) if (!(e.field === 'priceWon' && Number.isNaN(value.priceWon))) bad(e.field, e.message)
    if (problems.length > before) continue

    const joins = !!category && !category.itemIds.includes(itemId), edited = !was || stableJson(was.value) !== stableJson(value)
    if (joins) {
      category.itemIds.push(itemId)
      moved = true
    }
    if (edited) parts.push({ part: 'item', id: itemId, revision: (was?.revision ?? 0) + 1, body: JSON.stringify(value) })
    if (!was) added++
    else if (edited || joins) changed++
  }
  if (moved) parts.push({ part: 'categories', id: '', revision: d.categories.revision + 1, body: JSON.stringify(categories) })
  return { added, changed, problems, parts }
}

const TRIES = 5
export const importItems: WorkerHandler = async ({ env, actor, params, query, body, now }) => {
  const storeId = params.storeId!, { head, rows } = readFile(body as string)
  for (let i = 0; i < TRIES; i++) {
    const d = await readDraft(env, storeId)
    sameDraft(d, query.editRevision as number | undefined)
    const { added, changed, problems, parts } = plan(d, head, rows), reply = { status: 200, body: { added, changed, problems } }
    if (query.dryRun || problems.length || !parts.length) return reply
    /* 읽은 뒤에 누가 메뉴를 고쳤으면 하나도 저장하지 않고 처음부터 다시 본다 */
    const [saved] = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO menu_drafts (store_id, part, part_id, revision, body, updated_at, updated_by)
         SELECT s.store_id, p.value ->> 'part', p.value ->> 'id', p.value ->> 'revision', p.value ->> 'body', ?3, ?4 FROM stores s, json_each(?5) p WHERE s.store_id = ?1 AND s.menu_edits = ?2 ORDER BY p.key
         ON CONFLICT (store_id, part, part_id) DO UPDATE SET revision = excluded.revision, body = excluded.body, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      ).bind(storeId, d.edits, now, storeActor(actor).id, JSON.stringify(parts)),
      unblank(env, storeId, parts.flatMap(p => easyNamed(p.part, JSON.parse(p.body)))),
      env.DB.prepare('UPDATE stores SET menu_edits = menu_edits + 1 WHERE store_id = ? AND menu_edits = ?').bind(storeId, d.edits),
    ])
    if (saved!.meta.changes) return reply
  }
  return fail('INTERNAL')
}
