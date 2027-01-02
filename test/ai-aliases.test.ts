// 매장이 AI 키를 넣고, AI 가 ‘말로 부르는 다른 이름’을 지어 주기. 진짜 OpenAI 는 부르지 않는다
import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AiKey } from '../src/generated/schema'
import { type Caller, member, openDraft } from './lib/world'

const KEY = 'sk-proj-abcdefghij_KLMNOP-x7Qa', AT = '/v1/stores/coffee/ai-key', SUGGEST = '/v1/stores/coffee/aliases/suggest'
type Sent = { url: string; key: string; body: { model: string; store: boolean; input: { content: string }[] } }
let sent: Sent[], answer: () => Response | Promise<Response>
const says = (value: unknown, status = 'completed') => () => Response.json({ status, output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text: typeof value === 'string' ? value : JSON.stringify(value) }] }] })
const refuses = (status: number, code: string) => () => Response.json({ error: { code, type: code, message: `Incorrect API key provided: ${KEY}` } }, { status })

beforeEach(async () => {
  sent = []
  answer = says({ ok: true })
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    sent.push({ url: String(url), key: new Headers(init!.headers).get('authorization')!, body: JSON.parse(init!.body as string) })
    return answer()
  })
  await env.DB.batch([env.DB.prepare('DELETE FROM ai_keys'), env.DB.prepare('DELETE FROM rate_limits')])
})
afterEach(() => vi.restoreAllMocks())

const save = (who: Caller, key: string | null) => who.call<AiKey>('PUT', AT, { key })
const suggest = async (who: Caller, body: object) => (await who.call<{ aliases: string[] }>('POST', SUGGEST, body)).aliases
const ready = async () => { const owner = await member('OWNER'); await save(owner, KEY); sent = []; return owner }

it('점주가 키를 넣고 지운다. 키는 잠가 두고 어디에도 그대로 남기지 않는다', async () => {
  const logs: unknown[] = []
  for (const m of ['log', 'error', 'warn'] as const) vi.spyOn(console, m).mockImplementation((...a) => void logs.push(...a))
  const owner = await member('OWNER'), manager = await member('MANAGER')
  expect(await manager.call('GET', AT)).toEqual({ registered: false, last4: null, updatedAt: null })
  const saved = await save(owner, KEY)
  expect(saved).toEqual({ registered: true, last4: 'x7Qa', updatedAt: expect.any(String) })
  expect(await manager.call('GET', AT)).toEqual(saved)
  expect(sent).toMatchObject([{ url: 'https://api.openai.com/v1/responses', key: `Bearer ${KEY}`, body: { model: 'gpt-6-luna', store: false } }])

  const rows = await env.DB.batch([env.DB.prepare('SELECT * FROM ai_keys'), env.DB.prepare('SELECT * FROM write_receipts')])
  expect(JSON.stringify([rows.map(r => r.results), logs])).not.toContain(KEY.slice(0, -4))
  /* 다른 매장에는 없다 */
  expect(await (await member('OWNER')).call('GET', AT.replace('coffee', 'burger'))).toMatchObject({ registered: false })
  expect(await save(owner, null)).toEqual({ registered: false, last4: null, updatedAt: null })
})

it('안 되는 키는 까닭을 알리고 저장하지 않는다. 있던 키는 그대로다', async () => {
  const owner = await ready()
  for (const [reply, why] of [[refuses(401, 'invalid_api_key'), '맞지 않아요'], [refuses(429, 'insufficient_quota'), '돈이 없어요'], [refuses(403, 'permission'), '권한'], [refuses(404, 'model_not_found'), '권한']] as const) {
    answer = reply
    const e = await owner.fails('INVALID_REQUEST', 'PUT', AT, { key: KEY.replace('x7Qa', 'zzzz') })
    expect(e.errors).toEqual([{ field: 'key', code: 'INVALID_REQUEST', message: expect.stringContaining(why) }])
  }
  answer = () => new Response('null', { status: 401 })
  await owner.fails('INVALID_REQUEST', 'PUT', AT, { key: KEY })
  /* OpenAI 쪽 문제는 키 탓이 아니다 */
  for (const reply of [refuses(429, 'rate_limit_exceeded'), refuses(500, 'server_error'), refuses(403, 'unsupported_country_region_territory'), () => Promise.reject(new TypeError('network'))]) {
    answer = reply
    await owner.fails('PROVIDER_ERROR', 'PUT', AT, { key: KEY })
  }
  expect(await owner.call('GET', AT)).toMatchObject({ registered: true, last4: 'x7Qa' })
  for (const key of ['sk-short', `${KEY}\nx: y`, `${KEY} `]) await owner.fails('INVALID_REQUEST', 'PUT', AT, { key })
})

it('키는 점주만 넣고, 이름은 점장도 짓는다', async () => {
  await ready()
  const manager = await member('MANAGER')
  await manager.fails('FORBIDDEN', 'PUT', AT, { key: null })
  const other = await member('STAFF')
  await other.fails('FORBIDDEN', 'GET', AT)
  await other.fails('FORBIDDEN', 'POST', SUGGEST, { name: '유자차' })
  answer = says({ aliases: ['유자티'] })
  expect(await suggest(manager, { name: '유자차' })).toEqual(['유자티'])
})

it('아직 저장하지 않은 메뉴의 이름을 짓는다. 넣을 수 없는 이름과 헷갈리는 이름은 뺀다', async () => {
  const owner = await ready(), before = await openDraft(owner), latte = before.items.find(e => e.value.itemId === 'latte')!.value
  answer = says({ aliases: ['유자티', ' 유자  티 ', '주세요', '차', '유자차', '유자 음료', latte.name, '열여섯 글자를 훌쩍 넘기는 아주 긴 이름', 3, '꿀유자'] })
  expect(await suggest(owner, { name: '유자차', aliases: ['꿀 유자'] })).toEqual(['유자티', '유자 음료'])
  expect(await openDraft(owner)).toEqual(before)
  /* 이름과 종류만 보낸다 */
  expect(JSON.parse(sent[0]!.body.input[1]!.content)).toEqual({ 종류: '메뉴', 이름: '유자차', 쉬운이름: '유자차', 이미있는이름: ['꿀 유자'] })
})

it('이미 있는 메뉴는 자기 이름과 겹친다고 보지 않고, 선택지는 같은 묶음과 겹치면 뺀다', async () => {
  const owner = await ready(), d = await openDraft(owner), latte = d.items.find(e => e.value.itemId === 'latte')!.value
  answer = says({ aliases: [latte.aliases[0]!, '우유 들어간 커피'] })
  expect(await suggest(owner, { name: latte.name, easyName: latte.easyName, itemId: 'latte' })).toEqual([latte.aliases[0], '우유 들어간 커피'])
  const size = d.groups.find(g => g.value.groupId === 'size')!.value, [a, b] = size.options as [typeof size.options[0], typeof size.options[0]]
  answer = says({ aliases: [b.name.replace(/\(.*/, ''), '왕창 큰'] })
  expect(await suggest(owner, { name: a.name, easyName: a.easyName, groupId: 'size', optionId: a.optionId })).toEqual(['왕창 큰'])
  expect(JSON.parse(sent.at(-1)!.body.input[1]!.content)).toMatchObject({ 종류: '선택지', 묶음: size.name })
})

it('열 개를 넘기지 않고, 이미 열 개면 부르지 않는다', async () => {
  const owner = await ready(), ten = [...'가나다라마바사아자차'].map(c => `유자${c}${c}`)
  answer = says({ aliases: ten.map(w => `꿀${w}`) })
  expect(await suggest(owner, { name: '유자차', aliases: ten.slice(0, 7) })).toHaveLength(3)
  expect(await suggest(owner, { name: '유자차', aliases: ten })).toEqual([])
  expect(sent).toHaveLength(1)
})

it('키가 없거나 더는 못 쓰면 설정으로 보내고, AI 가 이상하게 답하면 다시 하게 한다', async () => {
  const owner = await member('OWNER'), why = async () => (await owner.fails('AI_KEY_REQUIRED', 'POST', SUGGEST, { name: '유자차' })).errors![0]!.message
  expect(await why()).toContain('아직')
  expect(sent).toEqual([])
  await save(owner, KEY)
  answer = refuses(401, 'invalid_api_key')
  expect(await why()).toContain('맞지 않아요')
  for (const reply of [says('{"ali', 'incomplete'), says('글자'), () => Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: '못 해요' }] }] }), refuses(503, 'server_is_overloaded')]) {
    answer = reply
    await owner.fails('PROVIDER_ERROR', 'POST', SUGGEST, { name: '유자차' })
  }
  for (const odd of [null, {}, { aliases: '유자' }]) {
    answer = says(odd)
    expect(await suggest(owner, { name: '유자차' })).toEqual([])
  }
  /* 다른 매장의 줄을 옮겨 놓아도 열리지 않는다 */
  await env.DB.prepare("INSERT INTO ai_keys SELECT 'burger', sealed, last4, updated_at FROM ai_keys WHERE store_id = 'coffee'").run()
  expect((await owner.fails('AI_KEY_REQUIRED', 'POST', SUGGEST.replace('coffee', 'burger'), { name: '유자차' })).errors![0]!.message).toContain('다시')
})

it('한 시간에 정한 만큼만 부른다. 같은 요청을 다시 보내면 돈이 또 들지 않는다', async () => {
  const owner = await ready()
  answer = says({ aliases: ['유자티'] })
  for (let i = 0; i < 2; i++) await owner.call('POST', SUGGEST, { name: '유자차' }, { key: 'same-key-000000000001' })
  expect(sent).toHaveLength(1)
  await env.DB.prepare("UPDATE rate_limits SET count = 60 WHERE name = 'ai-alias:coffee'").run()
  await owner.fails('RATE_LIMITED', 'POST', SUGGEST, { name: '유자차' })
  expect(sent).toHaveLength(1)
})

it('AI 가 오래 걸려도 겹쳐 온 같은 요청은 기다렸다가 같은 답을 받는다', async () => {
  const owner = await ready(), slow = says({ aliases: ['유자티'] })
  answer = async () => { await new Promise(done => setTimeout(done, 6500)); return slow() }
  const ask = () => owner.call('POST', SUGGEST, { name: '유자차' }, { key: 'slow-key-000000000001' })
  expect(await Promise.all([ask(), ask()])).toEqual([{ aliases: ['유자티'] }, { aliases: ['유자티'] }])
  expect(sent).toHaveLength(1)
}, 20_000)
