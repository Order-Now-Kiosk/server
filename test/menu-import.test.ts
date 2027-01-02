// 여러 메뉴를 CSV 로 한꺼번에 넣기
import { expect, it } from 'vitest'
import type { Catalog } from '../src/generated/schema'
import { parseCsv } from '../src/lib/csv'
import { type Caller, type CatalogDraft, ifMatch, kiosk, member, openDraft, staff, tablet } from './lib/world'

interface Result { added: number; changed: number; problems: { line: number; field: string; message: string }[] }
const path = (dryRun: boolean, storeId = 'coffee') => `/v1/stores/${storeId}/items/import?dryRun=${dryRun}`, CSV = { headers: { 'content-type': 'text/csv' } }
const load = (who: Caller, text: string, dryRun = false, o = {}) => who.call<Result>('POST', path(dryRun), text, { ...CSV, ...o })
const refuse = async (who: Caller, text: string) => (await who.fails('INVALID_REQUEST', 'POST', path(false), text, CSV)).errors!.map(e => [e.field, e.message])
const itemOf = (d: CatalogDraft, id: string) => d.items.find(e => e.value.itemId === id)
const where = (r: Result) => r.problems.map(p => [p.line, p.field])

it('CSV 를 칸으로 나눈다: 따옴표, 쉼표, 칸 안의 줄바꿈, 빈 줄, 엑셀의 BOM', () => {
  expect(parseCsv('\uFEFFa,b\r\n\r\n"쉼표, 있음"," 그는 ""네"" "\r\n"두\n줄",x\n끝,')).toEqual({
    rows: [{ line: 1, cells: ['a', 'b'] }, { line: 3, cells: ['쉼표, 있음', '그는 "네"'] }, { line: 4, cells: ['두\n줄', 'x'] }, { line: 6, cells: ['끝', ''] }], unclosed: null,
  })
  expect(parseCsv('a\n"b\nc').unclosed).toBe(2)
})

it('새 메뉴를 넣고 있던 메뉴를 고친다. 공개하기 전에는 손님에게 안 보인다', async () => {
  const manager = await member('MANAGER'), before = await openDraft(manager), latte = itemOf(before, 'latte')!, first = before.categories.value[0]!
  const text = `itemId,name,easyName,priceWon,unit,category,groupIds,aliases\nlatte,${latte.value.name},,4700,,,${latte.value.groupIds.join('|')},\nmocha,카페모카,초코 커피,5000,잔,${first.categoryId},temp|size,모카|초코커피\n`
  expect(await load(manager, text, true)).toEqual({ added: 1, changed: 1, problems: [] })
  expect(await openDraft(manager)).toEqual(before)

  expect(await load(manager, text)).toEqual({ added: 1, changed: 1, problems: [] })
  const after = await openDraft(manager)
  /* 빈칸인 쉬운 이름, 세는 말, 다른 이름은 그대로다 */
  expect(itemOf(after, 'latte')).toEqual({ revision: latte.revision + 1, value: { ...latte.value, priceWon: 4700 } })
  expect(itemOf(after, 'mocha')).toMatchObject({ revision: 1, value: { easyName: '초코 커피', groupIds: ['temp', 'size'], aliases: ['모카', '초코커피'], active: true } })
  expect(after.categories).toEqual({ revision: before.categories.revision + 1, value: before.categories.value.map((c, i) => (i ? c : { ...c, itemIds: [...c.itemIds, 'mocha'] })) })
  expect(after.problems).toEqual([])
  expect((await (await kiosk()).call<Catalog>('GET', '/v1/stores/coffee/catalog')).items.some(i => i.itemId === 'mocha')).toBe(false)

  /* 같은 파일을 다시 넣으면 바뀌는 것이 없다 */
  expect(await load(manager, text)).toEqual({ added: 0, changed: 0, problems: [] })
  expect(await openDraft(manager)).toEqual(after)
})

it('첫 줄에 없는 칸은 고치지 않고, 선택 묶음 칸이 비었으면 비운다', async () => {
  const manager = await member('MANAGER'), { value } = itemOf(await openDraft(manager), 'ame')!
  await load(manager, ['itemId,name,priceWon', `ame,${value.name},4100`].join('\n'))
  expect(itemOf(await openDraft(manager), 'ame')!.value).toEqual({ ...value, priceWon: 4100 })
  await load(manager, ['itemId,name,priceWon,groupIds', `ame,${value.name},4100,`].join('\n'))
  expect(itemOf(await openDraft(manager), 'ame')!.value.groupIds).toEqual([])
  const now = itemOf(await openDraft(manager), 'ame')!
  await manager.call('PUT', '/v1/stores/coffee/items/ame', value, ifMatch(now.revision))
})

it('다른 이름 칸에 나누는 표시만 있으면 빈칸으로 보고, 너무 큰 값은 한 번만 알린다', async () => {
  const manager = await member('MANAGER'), before = await openDraft(manager), { value } = before.items.find(e => e.value.aliases.length)!
  expect(await load(manager, `itemId,name,priceWon,aliases\n${value.itemId},${value.name},${value.priceWon}, | `)).toEqual({ added: 0, changed: 0, problems: [] })
  expect(await openDraft(manager)).toEqual(before)
  const over = await load(manager, `itemId,name,priceWon\n${value.itemId},${value.name},1000000000`, true)
  expect(over.problems).toEqual([{ line: 2, field: 'priceWon', message: expect.stringContaining('1,000만 원') as unknown as string }])
})

it('한 줄이라도 걸리면 아무것도 바꾸지 않고 몇 번째 줄인지 모두 알린다', async () => {
  const manager = await member('MANAGER'), before = await openDraft(manager)
  const rows = ['itemId,name,priceWon,category,groupIds,aliases', 'ok,괜찮은 메뉴,1000,,,', 'x1,유자차,1000,,,', '', 'x2,유자차,1000,,,', 'x1,생강차,1000,,,', 'X 3,,천원,nope,nope,', 'x4,대추차,1000,,,대추|주세요', 'x5,쑥차,99999999,,,', 'x6,감잎차,1000,,,,넘침']
  const r = await load(manager, rows.join('\n'))
  expect(where(r)).toEqual([[5, 'name'], [6, 'itemId'], [7, 'name'], [7, 'priceWon'], [7, 'category'], [7, 'groupIds'], [7, 'itemId'], [8, 'aliases[1]'], [9, 'priceWon'], [10, '']])
  expect(r.problems[0]!.message).toBe('3번째 줄과 같아요')
  expect(await openDraft(manager)).toEqual(before)
})

it('파일의 모양이 틀리면 까닭을 알린다', async () => {
  const manager = await member('MANAGER')
  expect(await refuse(manager, 'itemId,name\na,가')).toEqual([['priceWon', '첫 줄에 이 칸이 없어요']])
  expect(await refuse(manager, 'itemId,name,priceWon,alias,name\na,가,1,,')).toEqual([['alias', '모르는 칸이에요'], ['name', '첫 줄에 두 번 있어요']])
  expect(await refuse(manager, 'itemId,name,priceWon\n')).toEqual([['', '메뉴가 한 줄도 없어요']])
  expect((await refuse(manager, 'itemId,name,priceWon\na,"가,1'))[0]![1]).toMatch('2번째 줄')
  expect((await refuse(manager, 'itemId,name,priceWon\na,\uFFFD\uFFFD,1'))[0]![1]).toMatch('UTF-8')
  await manager.fails('INVALID_REQUEST', 'POST', path(false), '', CSV)
})

it('점장부터 할 수 있고, 같은 요청은 한 번만 하며, 동시에 다른 것을 넣어도 둘 다 남는다', async () => {
  const manager = await member('MANAGER'), worker = await staff(await tablet()), row = (id: string, name: string) => `itemId,name,priceWon\n${id},${name},1000`
  await worker.fails('FORBIDDEN', 'POST', path(false), row('t0', '둥굴레차'), CSV)
  const o = { key: 'menu-import-000001' }
  expect([await load(manager, row('t1', '보리차'), false, o), await load(manager, row('t1', '보리차'), false, o)]).toEqual([{ added: 1, changed: 0, problems: [] }, { added: 1, changed: 0, problems: [] }])
  await Promise.all([load(manager, row('t2', '옥수수차')), load(manager, row('t3', '메밀차')), load(manager, row('t4', '결명자차'))])
  const d = await openDraft(manager)
  expect(['t1', 't2', 't3', 't4'].map(id => itemOf(d, id)?.revision)).toEqual([1, 1, 1, 1])
})

it('수백 줄도 한 번에 넣는다', async () => {
  const manager = await member('MANAGER'), rows = Array.from({ length: 500 }, (_, i) => `many${i},시험 메뉴 ${i},${1000 + i}`)
  expect(await load(manager, ['itemId,name,priceWon', ...rows].join('\n'))).toEqual({ added: 500, changed: 0, problems: [] })
  expect((await openDraft(manager)).items.filter(e => e.value.itemId.startsWith('many')).map(e => e.value.itemId)).toEqual(rows.map((_, i) => `many${i}`))
})

it('물어본 뒤에 편집본이 바뀌었으면 하나도 저장하지 않는다', async () => {
  const manager = await member('MANAGER'), owner = await member(), seen = await openDraft(manager), file = ['itemId,name,priceWon', 'guard1,막는 차,2000'].join('\n')
  const at = (dryRun: boolean, editRevision: number | string) => `${path(dryRun)}&editRevision=${editRevision}`
  expect(await manager.call<Result>('POST', at(true, seen.editRevision), file, CSV)).toEqual({ added: 1, changed: 0, problems: [] })
  const ame = itemOf(seen, 'ame')!
  await owner.call('PUT', '/v1/stores/coffee/items/ame', { ...ame.value, note: '점주가 고침' }, ifMatch(ame.revision))
  const now = await openDraft(manager)
  for (const dryRun of [true, false]) expect(await manager.fails('DRAFT_CHANGED', 'POST', at(dryRun, seen.editRevision), file, CSV)).toMatchObject({ currentRevision: now.editRevision })
  expect(itemOf(await openDraft(manager), 'guard1')).toBeUndefined()
  await manager.fails('INVALID_REQUEST', 'POST', at(false, 'abc'), file, CSV)
  expect((await manager.call<Result>('POST', at(false, now.editRevision), file, CSV)).added).toBe(1)
  /* 저장한 뒤에는 편집본의 버전이 달라져 옛 값으로 또 넣을 수 없다 */
  await manager.fails('DRAFT_CHANGED', 'POST', at(false, now.editRevision), file, CSV)
})
