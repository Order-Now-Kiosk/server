// 메뉴 편집: 초안은 손님에게 안 보이고, 공개하면 새 메뉴판이 된다
import { describe, expect, it } from 'vitest'
import { checkAlias } from '../contracts/alias.mjs'
import aliasCases from '../contracts/alias-cases.json'
import coffeeSeed from '../contracts/seed/coffee.json'
import hints from '../contracts/voice-hints.json'
import type { Catalog, Session } from '../src/generated/schema'
import { cleanGroup, cleanItem } from '../src/lib/alias'
import { type CatalogDraft, type Caller, change, changeFails, ifMatch, kiosk, member, openDraft, orderBody, query, staff, start, tablet } from './lib/world'

type Item = Catalog['items'][number]
type Group = Catalog['groups'][number]
const coffee = coffeeSeed as unknown as Catalog
const live = (who: Caller, storeId = 'coffee') => who.call<Catalog>('GET', `/v1/stores/${storeId}/catalog`)
const itemOf = (d: CatalogDraft, id: string) => d.items.find(e => e.value.itemId === id)!
const groupOf = (d: CatalogDraft, id: string) => d.groups.find(e => e.value.groupId === id)!
const saveItem = (who: Caller, value: Item, revision: number, storeId = 'coffee') =>
  who.call<{ item: Item; revision: number }>('PUT', `/v1/stores/${storeId}/items/${value.itemId}`, value, ifMatch(revision))
const saveGroup = (who: Caller, value: Group, revision: number, storeId = 'coffee') =>
  who.call<{ revision: number }>('PUT', `/v1/stores/${storeId}/option-groups/${value.groupId}`, value, ifMatch(revision))
const release = (who: Caller, version: number, storeId = 'coffee') =>
  who.call<{ catalogVersion: number }>('POST', `/v1/stores/${storeId}/catalog/publish`, { expectedCatalogVersion: version })
const stuck = (who: Caller, code: string, version: number, storeId = 'coffee') =>
  who.fails(code, 'POST', `/v1/stores/${storeId}/catalog/publish`, { expectedCatalogVersion: version })

const PLAIN: Omit<Item, 'itemId' | 'name' | 'easyName'> = {
  aliases: [], priceWon: 3000, unit: '개', serving: null, note: null, tag: null, hideQuantity: false, maxQuantity: 20, photoId: null, photoWhen: [], groupIds: [],
  facts: { hot: null, rice: null, coffee: null }, active: true,
}
const option = (optionId: string, name: string, priceDeltaWon = 0): Group['options'][number] => ({ optionId, name, easyName: name, priceDeltaWon, note: null, photoId: null })
const group = (groupId: string, options: Group['options'], more: Partial<Group> = {}): Group =>
  ({ groupId, name: groupId, easyName: groupId, question: null, min: 0, max: 1, defaultOptionId: null, options, ...more })

it('체험 매장 세 곳의 메뉴판에는 걸리는 것이 없다', async () => {
  const manager = await member('MANAGER')
  for (const storeId of ['coffee', 'burger', 'korean']) {
    const d = await openDraft(manager, storeId), c = await live(manager, storeId)
    expect(d).toMatchObject({ publishedVersion: c.catalogVersion, changed: false, problems: [], categories: { revision: 1, value: c.categories } })
    expect([d.items.map(e => e.value), d.groups.map(e => e.value)]).toEqual([c.items, c.groups])
  }
})

describe('초안', () => {
  it('저장해도 손님에게 안 보이고, 공개하면 키오스크에 알리고 다음 손님부터 보인다', async () => {
    const k = await kiosk(), manager = await member('MANAGER'), heard = await k.listen('coffee'), before = await openDraft(manager), ame = itemOf(before, 'ame')
    expect(await saveItem(manager, { ...ame.value, priceWon: 3900 }, ame.revision)).toMatchObject({ revision: ame.revision + 1, item: { priceWon: 3900 } })
    const draft = await openDraft(manager)
    expect([draft.changed, itemOf(draft, 'ame').value.priceWon]).toEqual([true, 3900])
    expect((await live(k)).items.find(i => i.itemId === 'ame')!.priceWon).toBe(ame.value.priceWon)

    const old = await start(k), { catalogVersion } = await release(manager, before.publishedVersion)
    expect((await heard.waitFor('catalog.published')).data).toEqual({ catalogVersion })
    expect(await openDraft(manager)).toMatchObject({ publishedVersion: catalogVersion, changed: false })
    /* 고르던 손님의 메뉴판은 그대로 읽을 수 있다 */
    expect((await k.call<Catalog>('GET', old.catalogUrl)).catalogVersion).toBe(before.publishedVersion)
    await k.call('DELETE', `/v1/sessions/${old.sessionId}?reason=DONE`)
    const next = await start(k)
    expect(next.catalogVersion).toBe(catalogVersion)
    expect((await k.call<Catalog>('GET', next.catalogUrl)).items.find(i => i.itemId === 'ame')!.priceWon).toBe(3900)
  })

  it('다른 사람이 먼저 고쳤으면 덮어쓰지 않는다. 조각마다 버전이 따로다', async () => {
    const owner = await member(), manager = await member('MANAGER'), d = await openDraft(owner), a = itemOf(d, 'ame'), b = itemOf(d, 'latte')
    await saveItem(owner, { ...a.value, note: '점주가 고침' }, a.revision)
    expect(await manager.fails('DRAFT_CHANGED', 'PUT', '/v1/stores/coffee/items/ame', a.value, ifMatch(a.revision))).toMatchObject({ currentRevision: a.revision + 1 })
    await saveItem(manager, { ...b.value, note: '점장이 고침' }, b.revision)
    const replies = await Promise.all(Array.from({ length: 6 }, (_, i) => owner.raw('PUT', '/v1/stores/coffee/items/latte', { ...b.value, note: `${i}` }, ifMatch(b.revision + 1))))
    expect(replies.map(r => r.status).sort()).toEqual([200, 412, 412, 412, 412, 412])
  })

  it('같은 요청을 다시 보내면 한 번만 저장한다', async () => {
    const manager = await member('MANAGER'), { value, revision } = groupOf(await openDraft(manager), 'size'), o = { key: 'save-group-0000001', ...ifMatch(revision) }
    const send = () => manager.call<{ revision: number }>('PUT', '/v1/stores/coffee/option-groups/size', value, o)
    expect([await send(), await send()]).toEqual([{ revision: revision + 1 }, { revision: revision + 1 }])
  })

  it('직원과 다른 지점 사람은 못 고치고, 주소와 본문의 번호가 다르면 거절한다', async () => {
    const worker = await staff(await tablet()), manager = await member('MANAGER'), burgerManager = await staff(await tablet('burger'), 'MANAGER'), { value, revision } = itemOf(await openDraft(manager), 'ame')
    await worker.fails('FORBIDDEN', 'GET', '/v1/stores/coffee/catalog-draft')
    await worker.fails('FORBIDDEN', 'PUT', '/v1/stores/coffee/items/ame', value, ifMatch(revision))
    await burgerManager.fails('FORBIDDEN', 'PUT', '/v1/stores/coffee/items/ame', value, ifMatch(revision))
    await manager.fails('INVALID_REQUEST', 'PUT', '/v1/stores/coffee/items/latte', value, ifMatch(revision))
    await manager.fails('INVALID_REQUEST', 'PUT', '/v1/stores/coffee/items/ame', value)
    /* 품절 번호에 쓸 수 없는 글자, 너무 큰 값, 두 번 적은 것 */
    await manager.fails('INVALID_REQUEST', 'PUT', '/v1/stores/coffee/items/a%3Ab', { ...value, itemId: 'a:b' }, ifMatch(0))
    await manager.fails('INVALID_REQUEST', 'PUT', '/v1/stores/coffee/items/ame', { ...value, priceWon: 10_000_001 }, ifMatch(revision))
    await manager.fails('INVALID_REQUEST', 'PUT', '/v1/stores/coffee/option-groups/g1', group('g1', [option('a', '가'), option('a', '나')]), ifMatch(0))
  })
})

describe('말로 부르는 다른 이름', () => {
  it('다듬어 저장하고, 겹친 것은 하나만 남긴다. 다른 메뉴와 같은 이름도 된다', async () => {
    const manager = await member('MANAGER'), d = await openDraft(manager), cookie = itemOf(d, 'cookie'), size = groupOf(d, 'size')
    const saved = await saveItem(manager, { ...cookie.value, aliases: ['  초코   과자 ', '초코과자', '케이크'] }, cookie.revision)
    expect(saved.item.aliases).toEqual(['초코 과자', '케이크'])
    expect(itemOf(await openDraft(manager), 'cookie').value.aliases).toEqual(['초코 과자', '케이크'])
    const options = size.value.options.map(o => (o.optionId === 'l' ? { ...o, aliases: [' 벤티 ', '벤티', '왕'] } : o)), { revision } = await saveGroup(manager, { ...size.value, options }, size.revision)
    expect(groupOf(await openDraft(manager), 'size').value.options.find(o => o.optionId === 'l')!.aliases).toEqual(['벤티', '왕'])
    await saveItem(manager, cookie.value, saved.revision)
    await saveGroup(manager, size.value, revision)
  })

  it('주문할 때 늘 쓰는 말은 어디가 걸렸는지 알리고, 아무것도 저장하지 않는다', async () => {
    const manager = await member('MANAGER'), d = await openDraft(manager), cookie = itemOf(d, 'cookie'), size = groupOf(d, 'size')
    const e = await manager.fails('INVALID_REQUEST', 'PUT', '/v1/stores/coffee/items/cookie', { ...cookie.value, note: '바뀌면 안 됨', aliases: ['초코칩', '주세요', '카드', '톡'] }, ifMatch(cookie.revision))
    expect(e.errors!.map(x => [x.field, x.code])).toEqual([['aliases[1]', 'ALIAS_RESERVED'], ['aliases[2]', 'ALIAS_RESERVED'], ['aliases[3]', 'ALIAS_TOO_SHORT']])
    const at = size.value.options.findIndex(o => o.optionId === 'l'), options = size.value.options.map((o, n) => (n === at ? { ...o, aliases: ['벤티', '톨', '취소'] } : o))
    const g = await manager.fails('INVALID_REQUEST', 'PUT', '/v1/stores/coffee/option-groups/size', { ...size.value, options }, ifMatch(size.revision))
    /* ‘톨’은 중간 컵에 이미 있다. 양쪽을 다 알린다 */
    const tall = size.value.options.findIndex(o => o.aliases?.includes('톨')), n = size.value.options[tall]!.aliases!.indexOf('톨')
    expect(g.errors!.map(x => [x.field, x.code])).toEqual([[`options[${tall}].aliases[${n}]`, 'ALIAS_TAKEN'], [`options[${at}].aliases[1]`, 'ALIAS_TAKEN'], [`options[${at}].aliases[2]`, 'ALIAS_RESERVED']])
    const after = await openDraft(manager)
    expect([itemOf(after, 'cookie'), groupOf(after, 'size')]).toEqual([cookie, size])
  })

  it('한 이름은 16자, 한 메뉴에 10개까지다', async () => {
    const manager = await member('MANAGER'), { value, revision } = itemOf(await openDraft(manager), 'cookie'), put = (aliases: string[]) => manager.fails('INVALID_REQUEST', 'PUT', '/v1/stores/coffee/items/cookie', { ...value, aliases }, ifMatch(revision))
    expect((await put(['가나다라마바사아자차카타파하거너더'])).errors![0]!.field).toBe('aliases[0]')
    expect((await put(Array.from({ length: 11 }, (_, n) => `쿠키${'가나다라마바사아자차카'[n]}`))).errors![0]!.field).toBe('aliases')
  })

  it('체험 매장 세 곳의 지금 이름은 그대로 다시 저장된다', async () => {
    const manager = await member('MANAGER')
    for (const storeId of ['coffee', 'burger', 'korean']) {
      const d = await openDraft(manager, storeId)
      for (const { value } of d.items) expect(cleanItem(value), value.name).toEqual({ value, errors: [] })
      for (const { value } of d.groups) expect(cleanGroup(value), value.name).toEqual({ value, errors: [] })
    }
  })

  it.each(aliasCases.cases)('$to 에 ‘$word’ → $code', ({ to, word, code }) => {
    const [id, optionId] = to.split('.'), group = coffee.groups.find(g => g.groupId === id)
    const target = optionId ? { groupId: id, option: group!.options.find(o => o.optionId === optionId) } : { item: coffee.items.find(i => i.itemId === id) }
    const r = (checkAlias as unknown as (w: string, t: unknown, c: unknown, h: unknown) => { problem: { code: string } | null; notice: { code: string } | null })(word, target, coffee, hints)
    expect((r.problem ?? r.notice)?.code ?? null).toBe(code)
  })
})

describe('새 메뉴와 선택 묶음', () => {
  it('만들어 이어 붙이고 공개하면 손님이 담을 수 있고, 추가 금액은 서버가 셈한다', async () => {
    const k = await kiosk('burger'), manager = await member('MANAGER'), d = await openDraft(manager, 'burger')
    const sauce = group('sauce', [option('mild', '순한맛'), option('hot', '매운맛', 300)], { min: 1, defaultOptionId: 'mild' })
    const dip = group('dip', [option('cheese', '치즈', 700)], { visibleWhen: [{ groupId: 'sauce', optionIds: ['hot'] }] })
    await saveGroup(manager, sauce, 0, 'burger')
    await saveGroup(manager, dip, 0, 'burger')
    expect((await saveItem(manager, { ...PLAIN, itemId: 'nugget', name: '너겟', easyName: '너겟', groupIds: ['sauce', 'dip'] }, 0, 'burger')).revision).toBe(1)
    const categories = d.categories.value.map((c, i) => (i ? c : { ...c, itemIds: [...c.itemIds, 'nugget'] }))
    await manager.call('PUT', '/v1/stores/burger/categories', { categories }, ifMatch(d.categories.revision))
    const { catalogVersion } = await release(manager, d.publishedVersion, 'burger')

    const session = await start(k, 'burger'), cart = { cartId: session.cartId, revision: 1 }, add = (options: Record<string, string[]>) => ({ op: 'ADD' as const, lines: [{ itemId: 'nugget', options, quantity: 2 }] })
    expect(session.catalogVersion).toBe(catalogVersion)
    await changeFails(k, 'OPTION_REQUIRED', cart, add({}))
    const hot = await change(k, cart, add({ sauce: ['hot'], dip: ['cheese'] }))
    expect(hot.totalWon).toBe((3000 + 300 + 700) * 2)
    /* 조건이 안 맞으면 숨은 묶음의 값은 버린다 */
    expect((await change(k, hot, add({ sauce: ['mild'], dip: ['cheese'] }))).totalWon).toBe(8000 + 6000)
  })

  it('필수 묶음의 선택지가 모두 품절이면 담을 수 없다', async () => {
    const k = await kiosk('burger'), s = await staff(await tablet('burger')), { groups } = await live(k, 'burger'), pack = groups.find(g => g.groupId === 'pack')!
    for (const o of pack.options) await s.call('PUT', `/v1/stores/burger/stock/option%3Apack%3A${o.optionId}`, { soldOut: true, until: null })
    const session = await start(k, 'burger'), cart = { cartId: session.cartId, revision: 1 }
    for (const o of pack.options) await changeFails(k, 'SOLD_OUT', cart, { op: 'ADD', lines: [{ itemId: 'bul', options: { pack: [o.optionId], ...(o.optionId === 'one' ? {} : { drink: ['cider'] }) }, quantity: 1 }] })
    await changeFails(k, 'OPTION_REQUIRED', cart, { op: 'ADD', lines: [{ itemId: 'bul', options: {}, quantity: 1 }] })
    for (const o of pack.options) await s.call('PUT', `/v1/stores/burger/stock/option%3Apack%3A${o.optionId}`, { soldOut: false })
  })

  it('0원짜리만 담으면 주문을 만들지 않는다', async () => {
    const k = await kiosk('korean'), manager = await member('MANAGER'), d = await openDraft(manager, 'korean')
    await saveItem(manager, { ...PLAIN, itemId: 'water', name: '물', easyName: '물', priceWon: 0 }, 0, 'korean')
    await release(manager, d.publishedVersion, 'korean')
    const session = await start(k, 'korean'), cart = await change(k, { cartId: session.cartId, revision: 1 }, { op: 'ADD', lines: [{ itemId: 'water', options: {}, quantity: 1 }] })
    await k.fails('INVALID_REQUEST', 'POST', '/v1/orders', orderBody(session, cart))
  })
})

describe('걸리는 것이 있으면 저장은 되고 공개는 안 된다', () => {
  const fields = (d: CatalogDraft) => d.problems.map(p => [p.field, p.code])
  /** 고쳐 보고, 어디에 걸리는지 보고, 되돌려 놓는다 */
  async function trying(storeId: string, edit: (d: CatalogDraft, who: Caller) => Promise<() => Promise<unknown>>, code: string, expected: string[][]) {
    const manager = await member('MANAGER'), d = await openDraft(manager, storeId), undo = await edit(d, manager)
    expect(fields(await openDraft(manager, storeId))).toEqual(expect.arrayContaining(expected))
    const e = await stuck(manager, code, d.publishedVersion, storeId)
    expect(e.errors!.length).toBeGreaterThan(0)
    await undo()
    expect((await openDraft(manager, storeId)).problems).toEqual([])
  }
  const editGroup = (storeId: string, id: string, change: (g: Group) => Group) => async (d: CatalogDraft, who: Caller) => {
    const { value, revision } = groupOf(d, id), saved = await saveGroup(who, change(value), revision, storeId)
    return () => saveGroup(who, value, saved.revision, storeId)
  }
  const editItem = (storeId: string, id: string, change: (i: Item) => Item) => async (d: CatalogDraft, who: Caller) => {
    const { value, revision } = itemOf(d, id), saved = await saveItem(who, change(value), revision, storeId)
    return () => saveItem(who, value, saved.revision, storeId)
  }

  it('선택지를 지웠는데 기본 선택지이거나 다른 묶음의 조건이다', () => trying('coffee',
    editGroup('coffee', 'temp', g => ({ ...g, defaultOptionId: 'ice', options: g.options.filter(o => o.optionId !== 'ice') })), 'INVALID_REQUEST',
    [['groups.temp.defaultOptionId', 'NOT_FOUND'], ['groups.ice.visibleWhen[0].optionIds', 'NOT_FOUND']]))
  it('없는 묶음을 잇고, 없는 사진을 붙였다', () => trying('coffee',
    editItem('coffee', 'latte', i => ({ ...i, groupIds: [...i.groupIds, 'nope'], photoId: 'nope' })), 'INVALID_REQUEST',
    [['items.latte.groupIds', 'NOT_FOUND'], ['items.latte.photoId', 'NOT_FOUND']]))
  it('쉬운 이름이 다른 메뉴와 같다. 판매하지 않는 메뉴와는 같아도 된다', () => trying('coffee',
    editItem('coffee', 'latte', i => ({ ...i, easyName: '아메리카노' })), 'LABEL_CONFLICT', [[expect.stringMatching(/^items\.(ame|latte)\.easyName$/) as unknown as string, 'LABEL_CONFLICT']]))
  it('고를 수 있는 것보다 많이 고르게 했다', () => trying('coffee',
    editGroup('coffee', 'size', g => ({ ...g, min: 9, max: 9 })), 'INVALID_REQUEST', [['groups.size.min', 'INVALID_REQUEST']]))
  it('보이는 조건이 서로 물려 있다', () => trying('burger',
    editGroup('burger', 'pack', g => ({ ...g, visibleWhen: [{ groupId: 'drink', optionIds: ['cola'] }] })), 'INVALID_REQUEST',
    [['groups.pack.visibleWhen', 'INVALID_REQUEST'], ['groups.drink.visibleWhen', 'INVALID_REQUEST']]))
  it('종류에 없는 메뉴가 들어 있다', () => trying('coffee', async (d, who) => {
    const { value, revision } = d.categories, save = (categories: Catalog['categories'], r: number) => who.call<{ revision: number }>('PUT', '/v1/stores/coffee/categories', { categories }, ifMatch(r))
    const saved = await save([{ ...value[0]!, itemIds: ['nope'] }, ...value.slice(1)], revision)
    return () => save(value, saved.revision)
  }, 'INVALID_REQUEST', [['categories[0].itemIds', 'NOT_FOUND']]))
  it('대신 권하는 메뉴가 메뉴판에 없다', () => trying('coffee', async (d, who) => {
    const { value, revision } = d.alternatives, save = (alternatives: Catalog['alternatives'], r: number) => who.call<{ revision: number }>('PUT', '/v1/stores/coffee/alternatives', { alternatives }, ifMatch(r))
    const saved = await save([{ names: ['녹차 라떼'], itemId: 'nope', title: '없음', note: '' }], revision)
    return () => save(value, saved.revision)
  }, 'INVALID_REQUEST', [['alternatives[0].itemId', 'NOT_FOUND']]))

  it('첫 화면 광고에 걸린 메뉴를 내리면 배치부터 고치게 한다', async () => {
    const manager = await member('MANAGER'), d = await openDraft(manager), berry = itemOf(d, 'berry'), saved = await saveItem(manager, { ...berry.value, active: false }, berry.revision)
    expect((await stuck(manager, 'LAYOUT_INVALID', d.publishedVersion)).errors).toContainEqual({ field: 'poster.itemId', code: 'NOT_FOUND', message: '메뉴판에 없는 메뉴예요' })
    await saveItem(manager, berry.value, saved.revision)
  })
})

describe('공개', () => {
  it('동시에 눌러도 하나만 되고, 그 사이 다른 사람이 공개했으면 거절한다', async () => {
    const owner = await member(), manager = await member('MANAGER'), { publishedVersion } = await openDraft(owner)
    const replies = await Promise.all(Array.from({ length: 6 }, (_, i) => (i % 2 ? owner : manager).raw('POST', '/v1/stores/coffee/catalog/publish', { expectedCatalogVersion: publishedVersion })))
    expect(replies.map(r => r.status).sort()).toEqual([201, 409, 409, 409, 409, 409])
    await stuck(owner, 'LAYOUT_CHANGED', publishedVersion)
  })

  it('지운 선택지는 품절 목록과 함께 품절되는 목록에서도 빠진다', async () => {
    const manager = await member('MANAGER'), s = await staff(await tablet('burger')), d = await openDraft(manager, 'burger'), drink = groupOf(d, 'drink')
    await s.call('PUT', '/v1/stores/burger/stock/item%3Acola', { soldOut: true, until: null })
    await saveGroup(manager, { ...drink.value, defaultOptionId: null, options: drink.value.options.filter(o => o.optionId !== 'cola') }, drink.revision, 'burger')
    const after = await openDraft(manager, 'burger')
    /* 사진을 바꾸는 조건에 지운 선택지가 남아 있으면 그것부터 고친다 */
    for (const e of after.items) {
      const photoWhen = e.value.photoWhen.filter(p => !p.when.some(w => w.groupId === 'drink' && w.optionIds.includes('cola')))
      if (photoWhen.length < e.value.photoWhen.length) await saveItem(manager, { ...e.value, photoWhen }, e.revision, 'burger')
    }
    await release(manager, d.publishedVersion, 'burger')
    expect((await live(manager, 'burger')).stockLinks!.flatMap(l => l.targetKeys)).not.toContain('option:drink:cola')
    expect(await query("SELECT target_key FROM stock WHERE sold_out = 1", 'burger')).toEqual([{ target_key: 'item:cola' }])
  })

  it('세션을 연 손님의 메뉴판 주소는 공개한 뒤에도 그대로다', async () => {
    const k = await kiosk('korean'), manager = await member('MANAGER'), session: Session = await start(k, 'korean'), first = await k.call<Catalog>('GET', session.catalogUrl)
    await release(manager, (await openDraft(manager, 'korean')).publishedVersion, 'korean')
    expect(await k.call('GET', session.catalogUrl)).toEqual(first)
  })
})

describe('그사이 바뀐 편집본', () => {
  const ask = (d: CatalogDraft, editRevision?: number) => ({ expectedCatalogVersion: d.publishedVersion, ...(editRevision !== undefined && { editRevision }) })
  const at = '/v1/stores/coffee/catalog/publish'

  it('보던 편집본과 다르면 내보내지 않는다. 다시 읽고 보내면 된다', async () => {
    const owner = await member(), manager = await member('MANAGER'), seen = await openDraft(owner), ame = itemOf(seen, 'ame')
    await saveItem(manager, { ...ame.value, note: '점장이 고침' }, ame.revision)
    const now = await openDraft(owner)
    expect(now.editRevision).toBeGreaterThan(seen.editRevision)
    expect(await owner.fails('DRAFT_CHANGED', 'POST', at, ask(seen, seen.editRevision))).toMatchObject({ currentRevision: now.editRevision })
    expect((await live(owner)).catalogVersion).toBe(seen.publishedVersion)
    expect((await owner.call<{ catalogVersion: number }>('POST', at, ask(now, now.editRevision))).catalogVersion).toBe(seen.publishedVersion + 1)
    /* 공개만으로는 편집본이 바뀌지 않는다 */
    expect((await openDraft(owner)).editRevision).toBe(now.editRevision)
  })

  it('보내지 않으면 지금처럼 그때의 편집본을 내보낸다', async () => {
    const manager = await member('MANAGER'), seen = await openDraft(manager), ame = itemOf(seen, 'ame')
    await saveItem(manager, { ...ame.value, priceWon: 4100 }, ame.revision)
    await manager.call('POST', at, ask(seen))
    expect((await live(manager)).items.find(i => i.itemId === 'ame')!.priceWon).toBe(4100)
  })

  it('저장과 내보내기가 겹쳐도 보지 않은 것은 나가지 않는다', async () => {
    const owner = await member(), manager = await member('MANAGER'), seen = await openDraft(owner), ame = itemOf(seen, 'ame')
    const [, sent] = await Promise.all([saveItem(manager, { ...ame.value, priceWon: 9100 }, ame.revision), owner.raw('POST', at, ask(seen, seen.editRevision))])
    expect([201, 412]).toContain(sent.status)
    expect((await live(owner)).items.find(i => i.itemId === 'ame')!.priceWon).toBe(ame.value.priceWon)
  })
})
