// 가족에게 조합 보내기
import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Selection, Session, Tokens, Usual } from '../src/generated/schema'
import { newId } from '../src/lib/ids'
import { AMERICANO, Caller, change, kiosk, member, publish, query, SMS_CODE, staff, tablet } from './lib/world'

const CLIENT = 'android/1.0.0', HOUR = 3600_000, nobody = new Caller(null, CLIENT)
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }) })
afterEach(() => { vi.useRealTimers() })

let phones = 0
async function login(): Promise<Caller> {
  const { challengeId } = await nobody.call<{ challengeId: string }>('POST', '/v1/auth/phone', { phone: `0106660${String(++phones).padStart(4, '0')}` })
  return new Caller((await nobody.call<{ tokens: Tokens }>('POST', '/v1/auth/phone/verify', { challengeId, code: SMS_CODE })).tokens.accessToken, CLIENT)
}
const guest = async () => new Caller((await nobody.call<Tokens>('POST', '/v1/auth/guest', { installationId: newId('ins', Date.now()), platform: 'ANDROID' })).accessToken, CLIENT)
interface Share { code: string; url: string; expiresAt: string }
interface Shared { storeId: string; storeLabel: string; lines: Usual[] }
const send = (c: Caller, lines: Selection[] = [AMERICANO], storeId = 'coffee', o = {}) => c.call<Share>('POST', '/v1/shares', { storeId, lines }, o)
const open = (c: Caller, code: string) => c.call<Shared>('GET', `/v1/shares/${code}`)

it('비회원도 여러 번 보고 그대로 담을 수 있다. 보기만 해서는 아무것도 생기지 않는다', async () => {
  const c = await login(), g = await guest(), s = await send(c, [AMERICANO, { itemId: 'cookie', options: {}, quantity: 2 }])
  expect(s.code).toMatch(/^[2-9A-HJKMNP-TW-Z]{8}$/)
  expect([s.url, Date.parse(s.expiresAt)]).toEqual([`https://ordernow.example/s/${s.code}`, Date.now() + 24 * HOUR])
  const orders = await query('SELECT COUNT(*) AS n FROM orders'), got = await open(g, s.code)
  expect(got).toMatchObject({ storeId: 'coffee', lines: [{ selection: AMERICANO, count: 0, availability: 'OK' }, { selection: { itemId: 'cookie', quantity: 2 }, availability: 'OK' }] })
  expect(got.lines[0]!.currentPriceWon).toBe(got.lines[0]!.lastPriceWon)
  expect(await open(c, s.code.toLowerCase())).toEqual(got)
  expect(await query('SELECT COUNT(*) AS n FROM orders')).toEqual(orders)
  const at = await g.call<Session>('POST', '/v1/sessions', { storeId: 'coffee', channel: 'APP', fulfillment: 'TAKEOUT', atStore: true })
  const cart = await change(g, { cartId: at.cartId, revision: at.cartRevision }, { op: 'ADD', lines: got.lines.map(l => l.selection) })
  expect(cart.totalWon).toBe(got.lines.reduce((sum, l) => sum + l.currentPriceWon! * l.selection.quantity, 0))
})

it('열 때의 값과 판매 여부를 다시 본다', async () => {
  const c = await login(), g = await guest(), { code } = await send(c, [AMERICANO, { itemId: 'cookie', options: {}, quantity: 1 }, { itemId: 'waf', options: {}, quantity: 1 }]), s = await staff(await tablet())
  const before = await open(g, code)
  await publish('coffee', 'ame', { priceWon: 9000 })
  await publish('coffee', 'waf', { active: false })
  await s.call('PUT', '/v1/stores/coffee/stock/item%3Acookie', { soldOut: true, until: null })
  const after = await open(g, code)
  expect(after.lines.map(l => [l.availability, l.currentPriceWon === null])).toEqual([['PRICE_CHANGED', false], ['SOLD_OUT', true], ['REMOVED', true]])
  expect(after.lines.map(l => l.lastPriceWon)).toEqual(before.lines.map(l => l.lastPriceWon))
  expect(after.lines[2]!.easyName).toBe(before.lines[2]!.easyName)
  await c.fails('INVALID_REQUEST', 'POST', '/v1/shares', { storeId: 'coffee', lines: [{ itemId: 'waf', options: {}, quantity: 1 }] })
  await s.call('PUT', '/v1/stores/coffee/stock/item%3Acookie', { soldOut: false })
  await publish('coffee', 'waf', { active: true })
})

it('24시간이 지나면 볼 수 없고, 다음에 보낼 때 지운다', async () => {
  const c = await login(), g = await guest(), { code } = await send(c)
  vi.setSystemTime(Date.now() + 24 * HOUR - 1)
  const late = await guest()
  await open(late, code)
  vi.setSystemTime(Date.now() + 1)
  await late.fails('NOT_FOUND', 'GET', `/v1/shares/${code}`)
  await g.fails('UNAUTHENTICATED', 'GET', `/v1/shares/${code}`)
  await send(await login())
  expect(await env.DB.prepare('SELECT 1 FROM shares WHERE code = ?').bind(code).first()).toBeNull()
})

it('회원만 보낼 수 있고, 고를 수 없는 것과 없는 매장은 거절하며, 같은 요청은 한 번만 한다', async () => {
  const c = await login(), body = { storeId: 'coffee', lines: [AMERICANO] }
  await (await guest()).fails('FORBIDDEN', 'POST', '/v1/shares', body)
  await (await kiosk()).fails('FORBIDDEN', 'POST', '/v1/shares', body)
  await nobody.fails('UNAUTHENTICATED', 'GET', '/v1/shares/ABCDEFGH')
  await c.fails('NOT_FOUND', 'GET', '/v1/shares/ABCDEFGH')
  const e = await c.fails('INVALID_REQUEST', 'POST', '/v1/shares', { storeId: 'coffee', lines: [AMERICANO, { itemId: 'ame', options: { size: ['nope'] }, quantity: 1 }, { itemId: 'nope', options: {}, quantity: 1 }] })
  expect(new Set(e.errors!.map(x => x.field))).toEqual(new Set(['lines[1].options.temp', 'lines[1].options.size', 'lines[2].itemId']))
  expect((await c.fails('INVALID_REQUEST', 'POST', '/v1/shares', { ...body, storeId: 'nope' })).errors![0]!.field).toBe('storeId')
  const o = { key: 'share-once-0000001' }
  expect(await send(c, [AMERICANO], 'coffee', o)).toEqual(await send(c, [AMERICANO], 'coffee', o))
  /* 직원도 손님으로서 보낼 수 있다 */
  await send(await member('STAFF'), [{ itemId: 'cola', options: {}, quantity: 1 }], 'burger')
})
