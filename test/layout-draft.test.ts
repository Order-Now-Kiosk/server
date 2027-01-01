// 배치 편집: 시안을 저장하고, 검사하고, 공개하고, 예전 것을 가져온다
import { describe, expect, it } from 'vitest'
import type { Layout, LayoutDraft } from '../src/generated/schema'
import { type Caller, ifMatch, kiosk, member, openDraft, publish, staff, start, tablet } from './lib/world'

const open = (who: Caller, storeId = 'coffee') => who.call<LayoutDraft>('GET', `/v1/stores/${storeId}/layout-draft`)
const save = (who: Caller, layout: Layout, revision: number, storeId = 'coffee') => who.call<LayoutDraft>('PUT', `/v1/stores/${storeId}/layout-draft`, { layout }, ifMatch(revision))
const fields = (d: LayoutDraft) => d.problems.map(p => [p.field, p.code])
async function request(who: Caller, storeId = 'coffee') {
  const d = await open(who, storeId), { publishedVersion } = await openDraft(who, storeId), { layouts } = await list(who, storeId)
  return { draftRevision: d.draftRevision, expectedLayoutVersion: layouts.find(l => l.current)!.layoutVersion, catalogVersion: publishedVersion }
}
interface Listed { layoutVersion: number; publishedByName: string; restoredFrom: number | null; current: boolean }
const list = (who: Caller, storeId = 'coffee') => who.call<{ layouts: Listed[] }>('GET', `/v1/stores/${storeId}/layouts`)
const release = async (who: Caller, storeId = 'coffee') => who.call<{ layoutVersion: number }>('POST', `/v1/stores/${storeId}/layouts/publish`, await request(who, storeId))

it('체험 매장 세 곳의 배치에는 걸리는 것이 없고, 안 고쳤으면 공개된 배치가 시안이다', async () => {
  const manager = await member('MANAGER')
  for (const storeId of ['coffee', 'burger', 'korean']) {
    const layout = await manager.call<Layout>('GET', `/v1/stores/${storeId}/layout`)
    expect(await open(manager, storeId)).toMatchObject({ storeId, draftRevision: 1, baseLayoutVersion: layout.layoutVersion, layout, problems: [], updatedByName: null })
  }
  expect((await manager.raw('GET', '/v1/stores/coffee/layout-draft')).headers.get('etag')).toBe('"1"')
})

it('시안은 손님에게 안 보이고, 공개하면 키오스크에 알린다. 예전 배치를 가져와 다시 공개할 수 있다', async () => {
  const k = await kiosk(), manager = await member('MANAGER'), heard = await k.listen('coffee'), first = await open(manager), old = first.layout
  const mine: Layout = { ...old, color: '#103a5c', blocks: [...old.blocks, { id: 'n1', type: 'notice', title: '오늘은 일찍 닫아요' }, { id: 'p1', type: 'pick', title: '겨울 메뉴', itemIds: ['ame'] }] }
  const saved = await save(manager, mine, first.draftRevision)
  expect(saved).toMatchObject({ draftRevision: first.draftRevision + 1, layout: mine, problems: [], updatedByName: '박점장' })
  expect(await k.call('GET', '/v1/stores/coffee/layout')).toEqual(old)

  const { layoutVersion } = await release(manager)
  expect((await heard.waitFor('layout.published')).data).toEqual({ layoutVersion })
  const session = await start(k)
  expect(session.layoutVersion).toBe(layoutVersion)
  expect(await k.call('GET', session.layoutUrl)).toEqual({ ...mine, layoutVersion })
  expect(await open(manager)).toMatchObject({ draftRevision: saved.draftRevision, baseLayoutVersion: layoutVersion, layout: { layoutVersion } })

  /* 예전 배치는 바로 공개되지 않고 시안이 된다 */
  const owner = await member(), back = await owner.call<LayoutDraft>('POST', `/v1/stores/coffee/layouts/${old.layoutVersion}/restore`, undefined, ifMatch(saved.draftRevision))
  expect(back).toMatchObject({ draftRevision: saved.draftRevision + 1, layout: old, updatedByName: '최점주' })
  expect((await k.call<Layout>('GET', '/v1/stores/coffee/layout')).layoutVersion).toBe(layoutVersion)
  await owner.fails('DRAFT_CHANGED', 'POST', `/v1/stores/coffee/layouts/${old.layoutVersion}/restore`, undefined, ifMatch(saved.draftRevision))
  await owner.fails('NOT_FOUND', 'POST', '/v1/stores/coffee/layouts/999/restore', undefined, ifMatch(back.draftRevision))
  const again = await release(owner)
  expect((await list(owner)).layouts).toMatchObject([
    { layoutVersion: again.layoutVersion, publishedByName: '최점주', restoredFrom: old.layoutVersion, current: true },
    { layoutVersion, publishedByName: '박점장', restoredFrom: null, current: false },
    { layoutVersion: old.layoutVersion, publishedByName: '기본 배치', restoredFrom: null, current: false },
  ])
})

describe('막는 것', () => {
  it('다른 사람이 먼저 고치거나 공개했다. 메뉴판이 바뀌었으면 다시 확인하게 한다', async () => {
    const owner = await member(), manager = await member('MANAGER'), d = await open(owner, 'burger'), url = '/v1/stores/burger/layouts/publish'
    await save(owner, d.layout, d.draftRevision, 'burger')
    expect(await manager.fails('DRAFT_CHANGED', 'PUT', '/v1/stores/burger/layout-draft', { layout: d.layout }, ifMatch(d.draftRevision))).toMatchObject({ currentRevision: d.draftRevision + 1 })
    const replies = await Promise.all(Array.from({ length: 6 }, () => owner.raw('PUT', '/v1/stores/burger/layout-draft', { layout: d.layout }, ifMatch(d.draftRevision + 1))))
    expect(replies.map(r => r.status).sort()).toEqual([200, 412, 412, 412, 412, 412])

    const ask = await request(owner, 'burger')
    await manager.fails('DRAFT_CHANGED', 'POST', url, { ...ask, draftRevision: 1 })
    await manager.fails('MENU_CHANGED', 'POST', url, { ...ask, catalogVersion: 99 })
    const tries = await Promise.all(Array.from({ length: 6 }, () => manager.raw('POST', url, ask)))
    expect(tries.map(r => r.status).sort()).toEqual([201, 409, 409, 409, 409, 409])
    await manager.fails('LAYOUT_CHANGED', 'POST', url, ask)
  })

  it('규칙에 걸리면 저장은 되고 공개는 안 된다', async () => {
    const manager = await member('MANAGER'), d = await open(manager, 'korean'), { layout } = d, url = '/v1/stores/korean/layouts/publish'
    const bad = await save(manager, {
      ...layout, color: '#ffe08a', poster: { ...layout.poster, itemId: 'nope' },
      blocks: [{ id: 'a', type: 'menu' }, { id: 'a', type: 'pick', title: '추천', itemIds: ['nope'] }, { id: 'b', type: 'banner', size: 'm', title: '광고', desc: '', itemId: 'bibim', options: { nope: ['x'] }, bg: '#eeeeee' }],
    }, d.draftRevision, 'korean')
    expect(fields(bad)).toEqual(expect.arrayContaining([
      ['color', 'LAYOUT_INVALID'], ['blocks[1].id', 'LAYOUT_INVALID'], ['blocks[2].bg', 'LAYOUT_INVALID'],
      ['poster.itemId', 'NOT_FOUND'], ['blocks[1].itemIds', 'NOT_FOUND'], ['blocks[2].options.nope', 'NOT_FOUND'],
    ]))
    await manager.fails('LAYOUT_INVALID', 'POST', url, await request(manager, 'korean'))
    const noMenu = await save(manager, { ...layout, blocks: layout.blocks.filter(b => b.type !== 'menu') }, bad.draftRevision, 'korean')
    expect(fields(noMenu)).toEqual([['blocks', 'PROTECTED_AREA']])
    await manager.fails('PROTECTED_AREA', 'POST', url, await request(manager, 'korean'))
    await save(manager, layout, noMenu.draftRevision, 'korean')
  })

  it('계약의 모양이 아니면 저장도 안 된다. 어느 칸인지 알려 준다', async () => {
    const manager = await member('MANAGER'), d = await open(manager, 'korean')
    const long = { ...d.layout, blocks: [{ id: 'menu', type: 'menu' }, { id: 'ad', type: 'banner', size: 'm', title: '열여섯 글자를 훌쩍 넘는 아주 긴 광고 제목', desc: '', itemId: 'mj', bg: '#7a3b1a' }] }
    expect((await manager.fails('INVALID_REQUEST', 'PUT', '/v1/stores/korean/layout-draft', { layout: long }, ifMatch(d.draftRevision))).errors).toEqual([expect.objectContaining({ field: 'layout.blocks[1].title' })])
  })

  it('직원은 볼 수 없고, 메뉴판을 공개하면 시안의 걸리는 것도 다시 본다', async () => {
    const t = await tablet('korean'), worker = await staff(t), manager = await member('MANAGER'), d = await open(manager, 'korean')
    await worker.fails('FORBIDDEN', 'GET', '/v1/stores/korean/layout-draft')
    await worker.fails('FORBIDDEN', 'GET', '/v1/stores/korean/layouts')
    await save(manager, { ...d.layout, blocks: [...d.layout.blocks, { id: 'p', type: 'pick', title: '추천', itemIds: ['gong'] }] }, d.draftRevision, 'korean')
    await publish('korean', 'gong', { active: false })
    expect(fields(await open(manager, 'korean'))).toEqual([['blocks[2].itemIds', 'NOT_FOUND']])
  })
})
