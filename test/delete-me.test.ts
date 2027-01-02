// 탈퇴: 전화번호, 카드, 자주 시킨 메뉴는 지우고, 주문과 돈의 기록은 이름 없이 남긴다
import { env, exports } from 'cloudflare:workers'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Handoff, Me, Order, PaymentMethod, Session, Tokens } from '../src/generated/schema'
import { newId } from '../src/lib/ids'
import { accept, AMERICANO, Caller, change, kiosk, Listener, member, move, orderBody, pass, query, SMS_CODE, staff, tablet } from './lib/world'

const SECOND = 1000, CLIENT = 'android/1.0.0', nobody = new Caller(null, CLIENT)
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  env.MOCK_PAYMENT = 'on'
})
afterEach(() => {
  env.MOCK_PAYMENT = 'off'
  vi.useRealTimers()
})

let phones = 0
const newPhone = () => `0107770${String(++phones).padStart(4, '0')}`
async function login(phone: string, from: Caller = nobody): Promise<Caller> {
  const { challengeId } = await nobody.call<{ challengeId: string }>('POST', '/v1/auth/phone', { phone })
  return new Caller((await from.call<{ tokens: Tokens }>('POST', '/v1/auth/phone/verify', { challengeId, code: SMS_CODE })).tokens.accessToken, CLIENT)
}
const guest = async (installationId = newId('ins', Date.now())) => new Caller((await nobody.call<Tokens>('POST', '/v1/auth/guest', { installationId, platform: 'ANDROID' })).accessToken, CLIENT)
async function addCard(c: Caller): Promise<void> {
  await c.call('POST', '/v1/me/payment-methods')
  await pass(3 * SECOND)
  await c.call('GET', '/v1/me/payment-methods')
}
async function cart(c: Caller, storeId = 'coffee') {
  const s = await c.call<Session>('POST', '/v1/sessions', { storeId, channel: 'APP', fulfillment: 'TAKEOUT', atStore: true })
  const line = storeId === 'coffee' ? AMERICANO : { itemId: 'cola', options: {}, quantity: 1 }
  return { s, cart: await change(c, { cartId: s.cartId, revision: s.cartRevision }, { op: 'ADD', lines: [line] }) }
}
async function order(c: Caller, storeId = 'coffee'): Promise<Order> {
  const made = await cart(c, storeId)
  return c.call<Order>('POST', '/v1/orders', orderBody(made.s, made.cart))
}
async function bought(c: Caller, storeId = 'coffee'): Promise<Order> {
  const o = await order(c, storeId), { paymentMethods: [card] } = await c.call<{ paymentMethods: PaymentMethod[] }>('GET', '/v1/me/payment-methods')
  await c.call('POST', `/v1/orders/${o.orderId}/payments`, { method: 'APP_CARD', expectedAmountWon: o.totalWon, paymentMethodId: card!.paymentMethodId })
  await pass(4 * SECOND, storeId)
  return c.call<Order>('GET', `/v1/orders/${o.orderId}`)
}
async function finish(o: Order): Promise<void> {
  const t = await tablet(o.storeId), s = await staff(t)
  await move(s, await move(s, await accept(t, o), 'READY'), 'PICKED_UP')
}
const leave = (c: Caller) => c.call('DELETE', '/v1/me')
const count = async (table: string, where: string, value: string) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where} = ?`).bind(value).first<number>('n'))!

it('비회원일 때의 것까지 두 지점에서 모두 지우고, 주문과 금액은 남긴다', async () => {
  const phone = newPhone(), g = await guest(), before = await order(g), c = await login(phone, g)
  await addCard(c)
  const a = await bought(c), b = await bought(c, 'burger'), { userId } = await c.call<Me>('GET', '/v1/me')
  await finish(a)
  await finish(b)
  const old = (await query<{ owner_id: string }>(`SELECT owner_id FROM orders WHERE order_id = '${before.orderId}'`))[0]!.owner_id
  const { business_date: date } = (await query<{ business_date: string }>(`SELECT business_date FROM orders WHERE order_id = '${a.orderId}'`))[0]!
  const day = async () => (await member('MANAGER')).call<{ cardWon: number }>('GET', `/v1/stores/coffee/reports/daily?businessDate=${date}`), money = (await day()).cardWon
  await leave(c)

  await c.fails('UNAUTHENTICATED', 'GET', '/v1/me')
  expect(await query(`SELECT owner_id, status, total_won FROM orders WHERE order_id = '${a.orderId}'`)).toEqual([{ owner_id: null, status: 'PICKED_UP', total_won: a.totalWon }])
  expect(await query(`SELECT owner_id FROM orders WHERE order_id = '${b.orderId}'`, 'burger')).toEqual([{ owner_id: null }])
  expect((await day()).cardWon).toBe(money)
  for (const id of [userId!, old]) {
    for (const table of ['users', 'cards', 'card_registrations', 'refresh_tokens']) expect(await count(table, 'user_id', id), table).toBe(0)
    expect(await count('app_refs', 'owner_id', id)).toBe(0)
    for (const table of ['sessions', 'orders', 'handoffs']) expect(await query(`SELECT 1 FROM ${table} WHERE owner_id = '${id}'`), table).toEqual([])
    expect(await query(`SELECT 1 FROM command_receipts WHERE actor_id = '${id}'`)).toEqual([])
  }

  /* 같은 번호로 다시 오면 처음 온 사람이다 */
  const again = await login(phone)
  expect((await again.call<Me>('GET', '/v1/me')).userId).not.toBe(userId)
  expect(await again.call('GET', '/v1/me/orders')).toEqual({ orders: [], nextCursor: null })
  expect(await again.call('GET', '/v1/me/payment-methods')).toEqual({ paymentMethods: [] })
  await again.fails('NOT_FOUND', 'GET', `/v1/orders/${a.orderId}`)
})

it('어느 지점에든 끝나지 않은 주문이 있으면 아무것도 지우지 않고, 받은 뒤에는 된다', async () => {
  const c = await login(newPhone())
  await addCard(c)
  const a = await bought(c)
  await finish(a)
  const b = await bought(c, 'burger')
  await c.fails('ORDER_STATE', 'DELETE', '/v1/me')
  expect((await c.call<{ orders: Order[] }>('GET', '/v1/me/orders')).orders.map(o => o.orderId)).toEqual([b.orderId, a.orderId])
  expect((await c.call<{ paymentMethods: PaymentMethod[] }>('GET', '/v1/me/payment-methods')).paymentMethods).toHaveLength(1)
  await finish(b)
  await leave(c)
})

it('담던 것과 돈을 내지 않은 주문은 거두고, 실시간 연결을 끊는다', async () => {
  const g = await guest(), o = await order(g)
  const r = await exports.default.fetch('https://api.test/v1/me/events?storeId=coffee', { headers: { upgrade: 'websocket', 'sec-websocket-protocol': `ordernow.v1, bearer.${g.token}` } }), heard = new Listener(r.webSocket!)
  await leave(g)
  await vi.waitFor(() => expect(heard.closed?.code).toBe(4401))
  expect(await query(`SELECT o.status, o.owner_id, s.status AS session FROM orders o JOIN sessions s USING (session_id) WHERE order_id = '${o.orderId}'`)).toEqual([{ status: 'CANCELLED', owner_id: null, session: 'ENDED' }])
})

it('키오스크가 이어받은 장바구니는 키오스크에서 계속 주문할 수 있다', async () => {
  const k = await kiosk(), g = await guest(), made = await cart(g)
  const flags = await member(), now = await flags.call<Record<string, unknown> & { revision: number; flags: object }>('GET', '/v1/stores/coffee/settings')
  await flags.call('PUT', '/v1/stores/coffee/settings', { ...now, flags: { ...now.flags, handoff: true } }, { headers: { 'if-match': String(now.revision) } })
  const { code } = await g.call<{ code: string }>('POST', '/v1/handoff-codes', { cartId: made.cart.cartId, expectedRevision: made.cart.revision })
  const s = await k.call<Session>('POST', '/v1/sessions', { storeId: 'coffee', channel: 'KIOSK', fulfillment: 'TAKEOUT' })
  const h = await k.call<Handoff>('POST', '/v1/handoff-codes/claim', { code, sessionId: s.sessionId })
  await leave(g)
  const o = await k.call<Order>('POST', '/v1/orders', { ...orderBody(s, h.cart), handoffId: h.handoffId })
  expect(await query(`SELECT owner_id FROM orders WHERE order_id = '${o.orderId}'`)).toEqual([{ owner_id: null }])
  await k.call('DELETE', `/v1/sessions/${s.sessionId}?reason=DONE`)
})

it('같은 앱이 다시 시작하면 새 비회원이고, 남의 것과 직원 명단은 그대로다', async () => {
  const installation = newId('ins', Date.now()), g = await guest(installation), other = await guest(), o = await order(other)
  const idOf = async (c: Caller) => (JSON.parse(atob(c.token!.split('.')[1]!.replaceAll('-', '+').replaceAll('_', '/'))) as { sub: string }).sub
  await leave(g)
  expect(await idOf(await guest(installation))).not.toBe(await idOf(g))
  expect((await other.call<Order>('GET', `/v1/orders/${o.orderId}`)).orderId).toBe(o.orderId)
  await leave(await member('STAFF'))
  expect((await (await member('STAFF')).call<Me>('GET', '/v1/me')).memberships.length).toBeGreaterThan(0)
})
