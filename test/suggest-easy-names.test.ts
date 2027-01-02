// AI 가 비워 둔 쉬운 이름을 권하기. 진짜 OpenAI 는 부르지 않는다
import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { EasyLabel } from '../src/generated/schema'
import { type Caller, ifMatch, member, openDraft } from './lib/world'

const ROOT = '/v1/stores/coffee/easy-names', KEY = 'sk-proj-abcdefghij_KLMNOP-x7Qa'
interface Kind { 종류: string; 지을것: { no: number; 이름: string }[]; 쓰는이름: string[] }
let asked: Kind[][], name: (이름: string, 종류: string) => unknown, meanwhile: () => Promise<unknown>
beforeEach(async () => {
  asked = []
  name = 이름 => `쉬운 ${이름}`.slice(0, 16)
  meanwhile = async () => {}
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) => {
    const text = (JSON.parse(init!.body as string) as { input: { content: string }[] }).input[1]!.content
    let out: unknown = { ok: true }
    if (text.startsWith('[')) {
      const kinds = JSON.parse(text) as Kind[]
      asked.push(kinds)
      await meanwhile()
      out = { names: kinds.flatMap(k => k.지을것.map(t => ({ no: t.no, easy: name(t.이름, k.종류) }))) }
    }
    return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(out) }] }] })
  })
  await env.DB.batch(['ai_keys', 'rate_limits', 'easy_blanks', 'menu_drafts'].map(t => env.DB.prepare(`DELETE FROM ${t}`)))
})
afterEach(() => vi.restoreAllMocks())

const ready = async () => { const owner = await member('OWNER'); await owner.call('PUT', '/v1/stores/coffee/ai-key', { key: KEY }); return owner }
const list = async (who: Caller) => (await who.call<{ labels: EasyLabel[] }>('GET', ROOT)).labels
const one = async (who: Caller, key: string) => (await list(who)).find(l => l.sourceKey === key)!
const put = async (who: Caller, key: string, label: string | null) => who.call<EasyLabel>('PUT', `${ROOT}/${key}`, { label }, ifMatch((await one(who, key)).revision))
const suggest = async (who: Caller, body = {}) => (await who.call<{ labels: EasyLabel[] }>('POST', `${ROOT}/suggest`, body)).labels

it('비워 둔 곳만 권하고, 편집본은 바꾸지 않는다. 점장이 정하면 권한 것은 없어진다', async () => {
  const owner = await ready()
  expect(await suggest(owner)).toEqual([])
  expect(asked).toEqual([])
  for (const key of ['item:latte', 'option:size:l']) await put(owner, key, null)
  const before = await openDraft(owner), rest = (await list(owner)).filter(l => l.label !== null), latte = await one(owner, 'item:latte')

  const got = await suggest(owner)
  expect(got).toEqual([{ ...latte, proposedLabel: `쉬운 ${latte.sourceName}`, origin: 'AI' }, expect.objectContaining({ sourceKey: 'option:size:l', label: null, origin: 'AI', reviewStatus: 'NEEDS_REVIEW' })])
  expect(await openDraft(owner)).toEqual(before)
  expect((await list(owner)).filter(l => l.label !== null)).toEqual(rest)
  /* 이름과 종류만 보낸다 */
  expect(asked[0]!.map(k => [k.종류, k.지을것.length])).toEqual([['메뉴', 1], [expect.stringMatching(/^선택지 \(/), 1]])
  expect(Object.keys(asked[0]![0]!)).toEqual(['종류', '지을것', '쓰는이름'])
  /* 다시 비워도 권한 것은 남고, 정하면 없어진다 */
  expect(await put(owner, 'item:latte', null)).toMatchObject({ label: null, proposedLabel: got[0]!.proposedLabel, origin: 'AI' })
  expect(await put(owner, 'item:latte', got[0]!.proposedLabel)).toMatchObject({ label: got[0]!.proposedLabel, proposedLabel: null, origin: 'MANUAL', reviewStatus: 'APPROVED' })
  expect(await put(owner, 'item:latte', null)).toMatchObject({ proposedLabel: null })
})

it('이미 권한 곳은 부탁할 때만 다시 짓고, 정한 이름은 부탁받아도 건드리지 않는다', async () => {
  const owner = await ready()
  await put(owner, 'item:latte', null)
  await suggest(owner)
  expect(await suggest(owner)).toEqual([])
  name = () => '우유 커피 두 번째'
  expect(await suggest(owner, { sourceKeys: ['item:latte', 'item:ame'] })).toEqual([expect.objectContaining({ sourceKey: 'item:latte', proposedLabel: '우유 커피 두 번째' })])
  expect(asked).toHaveLength(2)
  expect((await owner.fails('INVALID_REQUEST', 'POST', `${ROOT}/suggest`, { sourceKeys: ['item:latte', 'item:nope'] })).errors![0]!.field).toBe('sourceKeys[1]')
})

it('저장할 수 없는 이름은 권하지 않는다: 겹침, 너무 긺, 빈 글, 엉뚱한 답', async () => {
  const owner = await ready(), ame = await one(owner, 'item:ame')
  await put(owner, 'item:latte', null)
  await put(owner, 'item:cookie', null)
  const both = { sourceKeys: ['item:latte', 'item:cookie'] }
  for (const bad of [[...ame.label!.replace(/\s/g, '')].join(' '), '가'.repeat(17), '  ', '종\x07이', 3, null]) {
    name = () => bad
    expect((await suggest(owner, both)).map(l => l.proposedLabel)).toEqual([null, null])
  }
  /* 못 지은 곳은 부탁하기 전에는 다시 짓지 않는다 */
  const times = asked.length
  expect(await suggest(owner)).toEqual([])
  expect(asked).toHaveLength(times)
  /* 둘에 같은 이름을 지으면 하나만 남긴다 */
  name = () => '똑같은 이름'
  expect((await suggest(owner, both)).map(l => l.proposedLabel).filter(Boolean)).toEqual(['똑같은 이름'])
  /* 선택지는 같은 묶음의 다른 이름과도 겹치면 안 된다 */
  const size = (await openDraft(owner)).groups.find(g => g.value.groupId === 'size')!.value, has = size.options.find(o => o.aliases?.length)!, me = size.options.find(o => o !== has)!
  await put(owner, `option:size:${me.optionId}`, null)
  for (const same of [has.aliases![0], `${has.aliases![0]}!`]) {
    name = () => same
    expect(await suggest(owner, { sourceKeys: [`option:size:${me.optionId}`] })).toMatchObject([{ proposedLabel: null }])
  }
})

it('따로 불러도 이미 권한 이름을 또 권하지 않고, 다시 지어 못 지으면 전에 권한 이름을 지운다', async () => {
  const owner = await ready(), ask = async (key: string) => (await suggest(owner, { sourceKeys: [key] }))[0]!.proposedLabel
  for (const key of ['item:latte', 'item:cookie']) await put(owner, key, null)
  name = () => '달콤한 메뉴'
  expect(await ask('item:latte')).toBe('달콤한 메뉴')
  expect(await ask('item:cookie')).toBe(null)
  expect(asked[1]![0]!.쓰는이름).toContain('달콤한 메뉴')
  name = () => ''
  expect(await ask('item:latte')).toBe(null)
  expect(await one(owner, 'item:latte')).toMatchObject({ label: null, proposedLabel: null, origin: 'MANUAL' })
})

it('짓는 사이에 점장이 정했거나 원래 이름이 바뀌었으면 버린다', async () => {
  const owner = await ready()
  await put(owner, 'item:latte', null)
  meanwhile = () => put(owner, 'item:latte', '내가 정한 이름')
  expect(await suggest(owner)).toMatchObject([{ label: '내가 정한 이름', proposedLabel: null, origin: 'MANUAL' }])

  await put(owner, 'item:cookie', null)
  meanwhile = async () => {
    const { value, revision } = (await openDraft(owner)).items.find(e => e.value.itemId === 'cookie')!
    await owner.call('PUT', '/v1/stores/coffee/items/cookie', { ...value, name: '말차 쿠키', easyName: '말차 쿠키' }, ifMatch(revision))
  }
  expect(await suggest(owner)).toMatchObject([{ sourceName: '말차 쿠키', label: null, proposedLabel: null }])
})

it('한 번에 40개까지만 짓고, 다시 부르면 남은 것을 짓는다. 키가 없으면 알린다', async () => {
  const owner = await member('OWNER')
  await owner.fails('AI_KEY_REQUIRED', 'POST', `${ROOT}/suggest`, {})
  await ready()
  const all = await list(owner)
  await env.DB.batch(all.map(l => env.DB.prepare('INSERT INTO easy_blanks (store_id, source_key) VALUES (?, ?)').bind('coffee', l.sourceKey)))
  for (const e of (await openDraft(owner)).items) await owner.call('PUT', `/v1/stores/coffee/items/${e.value.itemId}`, { ...e.value, easyName: e.value.name }, ifMatch(e.revision))
  const d = await openDraft(owner)
  await owner.call('PUT', '/v1/stores/coffee/categories', { categories: d.categories.value.map(c => ({ ...c, easyName: c.name })) }, ifMatch(d.categories.revision))
  for (const g of d.groups) await owner.call('PUT', `/v1/stores/coffee/option-groups/${g.value.groupId}`, { ...g.value, options: g.value.options.map(o => ({ ...o, easyName: o.name })) }, ifMatch(g.revision))
  const blank = (await list(owner)).filter(l => l.label === null).length
  name = (이름, 종류) => `${이름}`.slice(0, 14) + 종류.length
  expect(await suggest(owner)).toHaveLength(Math.min(40, blank))
  expect(blank).toBeGreaterThan(40)
  expect((await suggest(owner)).length).toBe(blank - 40)
  expect(await suggest(owner)).toEqual([])
  await (await member('STAFF')).fails('FORBIDDEN', 'POST', `${ROOT}/suggest`, {})
})
