// 쉬운 이름만 모아서 보고 고치기
import { expect, it, vi } from 'vitest'
import type { Catalog, EasyLabel } from '../src/generated/schema'
import { type Caller, ifMatch, kiosk, member, openDraft, staff, tablet } from './lib/world'

const ROOT = '/v1/stores/coffee/easy-names'
const list = async (who: Caller) => (await who.call<{ labels: EasyLabel[] }>('GET', ROOT)).labels
const one = async (who: Caller, key: string) => (await list(who)).find(l => l.sourceKey === key)!
const put = (who: Caller, key: string, body: object, revision: number) => who.call<EasyLabel>('PUT', `${ROOT}/${key}`, body, ifMatch(revision))

it('메뉴, 종류, 선택지의 쉬운 이름을 모두 보여 준다', async () => {
  const manager = await member('MANAGER'), d = await openDraft(manager), labels = await list(manager)
  expect(labels.map(l => l.sourceKey)).toEqual([
    ...d.items.map(e => `item:${e.value.itemId}`), ...d.categories.value.map(c => `category:${c.categoryId}`),
    ...d.groups.flatMap(e => e.value.options.map(o => `option:${e.value.groupId}:${o.optionId}`)),
  ])
  const latte = d.items.find(e => e.value.itemId === 'latte')!
  expect(labels.find(l => l.sourceKey === 'item:latte')).toEqual({
    sourceKey: 'item:latte', sourceName: latte.value.name, label: latte.value.easyName, aliases: latte.value.aliases, proposedLabel: null, origin: 'MANUAL', reviewStatus: 'APPROVED', conflictsWith: [], revision: latte.revision,
  })
})

it('메뉴의 쉬운 이름과 다른 이름을 고치고, 비우면 원래 이름을 쓴다. 공개하기 전에는 손님에게 안 보인다', async () => {
  const manager = await member('MANAGER'), before = await one(manager, 'item:latte')
  const a = await put(manager, 'item:latte', { label: ' 우유  커피 ', aliases: ['우유커피'] }, before.revision)
  expect(a).toMatchObject({ label: '우유 커피', aliases: ['우유커피'], reviewStatus: 'APPROVED', revision: before.revision + 1 })
  expect(await one(manager, 'item:latte')).toEqual(a)
  /* aliases 를 안 보내면 그대로다 */
  const b = await put(manager, 'item:latte', { label: null }, a.revision)
  expect(b).toMatchObject({ label: null, aliases: ['우유커피'], reviewStatus: 'NEEDS_REVIEW' })
  expect(await one(manager, 'item:latte')).toEqual(b)
  const saved = (await openDraft(manager)).items.find(e => e.value.itemId === 'latte')!
  expect(saved).toMatchObject({ revision: b.revision, value: { easyName: before.sourceName } })
  const live = (await (await kiosk()).call<Catalog>('GET', '/v1/stores/coffee/catalog')).items.find(i => i.itemId === 'latte')!
  expect(live.easyName).toBe(before.label)

  /* 메뉴 편집에서 쉬운 이름을 적으면 이제 빈칸이 아니다 */
  await manager.call('PUT', '/v1/stores/coffee/items/latte', { ...saved.value, easyName: '우유 커피' }, ifMatch(b.revision))
  const c = await one(manager, 'item:latte')
  expect(c).toMatchObject({ label: '우유 커피', reviewStatus: 'APPROVED' })
  /* 원래 이름을 직접 적은 것은 정한 것이다 */
  expect(await put(manager, 'item:latte', { label: before.sourceName }, c.revision)).toMatchObject({ label: before.sourceName, reviewStatus: 'APPROVED' })
  expect(await one(manager, 'item:latte')).toMatchObject({ label: before.sourceName, reviewStatus: 'APPROVED' })
})

it('종류와 선택지도 고친다. 종류에는 다른 이름이 없다', async () => {
  const manager = await member('MANAGER'), all = await list(manager)
  for (const kind of ['category:', 'option:']) {
    const old = all.find(l => l.sourceKey.startsWith(kind))!, next = await put(manager, old.sourceKey, { label: '아주 쉬운 이름' }, old.revision)
    expect(next).toMatchObject({ label: '아주 쉬운 이름', aliases: old.aliases, revision: old.revision + 1 })
    expect(await one(manager, old.sourceKey)).toEqual(next)
  }
  const c = (await list(manager)).find(l => l.sourceKey.startsWith('category:'))!
  expect((await manager.fails('INVALID_REQUEST', 'PUT', `${ROOT}/${c.sourceKey}`, { label: '이름', aliases: ['별명'] }, ifMatch(c.revision))).errors![0]!.field).toBe('aliases')
})

it('띄어쓰기만 달라도 같은 이름으로 보고 막는다', async () => {
  const manager = await member('MANAGER'), all = await list(manager)
  for (const kind of ['item:', 'category:']) {
    const [a, b] = all.filter(l => l.sourceKey.startsWith(kind)) as [EasyLabel, EasyLabel]
    const e = await manager.fails('LABEL_CONFLICT', 'PUT', `${ROOT}/${b.sourceKey}`, { label: [...a.label!.replace(/\s/g, '')].join(' ') }, ifMatch(b.revision))
    expect(e.errors).toEqual([{ field: 'label', code: 'LABEL_CONFLICT', message: `‘${a.sourceName}’의 쉬운 이름과 같아요` }])
  }
  expect(await list(manager)).toEqual(all)
})

it('메뉴 편집으로 겹치게 된 이름은 양쪽에 겹침으로 보이고, 공개할 때 막힌다', async () => {
  const manager = await member('MANAGER'), d = await openDraft(manager), ame = d.items.find(e => e.value.itemId === 'ame')!, latte = d.items.find(e => e.value.itemId === 'latte')!
  await manager.call('PUT', '/v1/stores/coffee/items/latte', { ...latte.value, easyName: ame.value.easyName.replace(/\s/g, '') }, ifMatch(latte.revision))
  expect(await one(manager, 'item:latte')).toMatchObject({ reviewStatus: 'CONFLICT', conflictsWith: ['item:ame'] })
  expect(await one(manager, 'item:ame')).toMatchObject({ reviewStatus: 'CONFLICT', conflictsWith: ['item:latte'] })
  expect((await openDraft(manager)).problems.map(p => p.code)).toContain('LABEL_CONFLICT')
})

it('잘못된 값, 오래된 버전, 없는 이름, 권한 없는 사람은 거절한다', async () => {
  const manager = await member('MANAGER'), now = await one(manager, 'item:latte'), at = `${ROOT}/item:latte`
  await manager.fails('INVALID_REQUEST', 'PUT', at, { label: '열여섯 글자를 훌쩍 넘기는 아주 긴 이름' }, ifMatch(now.revision))
  await manager.fails('INVALID_REQUEST', 'PUT', at, { label: '   ' }, ifMatch(now.revision))
  expect((await manager.fails('INVALID_REQUEST', 'PUT', at, { label: '이름', aliases: ['주세요'] }, ifMatch(now.revision))).errors![0]!.field).toBe('aliases[0]')
  await manager.fails('DRAFT_CHANGED', 'PUT', at, { label: '새 이름' }, ifMatch(now.revision + 1))
  for (const key of ['item:nope', 'nope', 'option:size:nope']) await manager.fails('NOT_FOUND', 'PUT', `${ROOT}/${key}`, { label: '새 이름' }, ifMatch(1))
  await (await staff(await tablet())).fails('FORBIDDEN', 'GET', ROOT)
  expect(await one(manager, 'item:latte')).toEqual(now)
})

it('둘이 동시에 고치면 한 사람만 되고, 빈칸 표시도 된 쪽을 따른다', async () => {
  const manager = await member('MANAGER'), now = await one(manager, 'item:latte')
  const done = await Promise.allSettled([put(manager, 'item:latte', { label: '새 이름' }, now.revision), put(manager, 'item:latte', { label: null }, now.revision)])
  const won = done.filter(r => r.status === 'fulfilled')
  expect(won).toHaveLength(1)
  expect(await one(manager, 'item:latte')).toEqual(won[0]!.value)
})

it('같은 때에 같은 내용으로 저장해도 안 된 쪽은 빈칸 표시를 바꾸지 않는다', async () => {
  const manager = await member('MANAGER')
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    for (const order of [[null, 'name'], ['name', null]]) {
      const now = await one(manager, 'item:latte'), done = await Promise.allSettled(order.map(l => put(manager, 'item:latte', { label: l && now.sourceName }, now.revision)))
      const won = done.filter(r => r.status === 'fulfilled')
      expect(won).toHaveLength(1)
      expect(await one(manager, 'item:latte')).toEqual(won[0]!.value)
    }
  } finally {
    vi.useRealTimers()
  }
})

it('다른 선택지의 다른 이름과 같으면 막고, 그쪽의 이름을 지우지 않는다', async () => {
  const manager = await member('MANAGER'), before = await openDraft(manager), { value, revision } = before.groups.find(g => g.value.groupId === 'size')!
  const has = value.options.find(o => o.aliases?.length)!, me = value.options.find(o => o !== has)!
  const e = await manager.fails('LABEL_CONFLICT', 'PUT', `${ROOT}/option:size:${me.optionId}`, { label: has.aliases![0] }, ifMatch(revision))
  expect(e.errors![0]!.message).toContain(has.name)
  const own = await manager.fails('INVALID_REQUEST', 'PUT', `${ROOT}/option:size:${me.optionId}`, { label: '독특한 컵', aliases: [has.aliases![0]] }, ifMatch(revision))
  expect(own.errors!.map(x => [x.field, x.code])).toEqual([['aliases[0]', 'ALIAS_TAKEN']])
  expect(await openDraft(manager)).toEqual(before)
})

it('비운 뒤에 메뉴 편집이나 CSV 에서 쉬운 이름을 적으면, 원래 이름으로 되돌려도 빈칸이 되지 않는다', async () => {
  const manager = await member('MANAGER'), blank = async () => put(manager, 'item:latte', { label: null }, (await one(manager, 'item:latte')).revision)
  const item = async () => (await openDraft(manager)).items.find(e => e.value.itemId === 'latte')!
  const edit = async (easyName: string) => { const { value, revision } = await item(); await manager.call('PUT', '/v1/stores/coffee/items/latte', { ...value, easyName }, ifMatch(revision)) }
  const csv = async (easyName: string) => { const { value } = await item(); await manager.call('POST', '/v1/stores/coffee/items/import?dryRun=false', `itemId,name,easyName,priceWon\nlatte,${value.name},${easyName},${value.priceWon}`, { headers: { 'content-type': 'text/csv' } }) }
  for (const write of [edit, csv]) {
    const { sourceName } = await blank()
    await edit(sourceName)
    expect(await one(manager, 'item:latte')).toMatchObject({ label: null })
    await write('우유 넣은 커피')
    await edit(sourceName)
    expect(await one(manager, 'item:latte')).toMatchObject({ label: sourceName, reviewStatus: 'APPROVED' })
  }
})
