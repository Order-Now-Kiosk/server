// 탈퇴: 전화번호, 카드, 자주 시킨 메뉴는 지우고, 주문과 돈의 기록은 이름 없이 남긴다
import { env, exports } from 'cloudflare:workers'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Handoff, Me, Order, PaymentMethod, Session, Tokens } from '../src/generated/schema'
import { newId } from '../src/lib/ids'
import { deleteMe } from '../src/worker/delete-me'
import type { WorkerRequest } from '../src/worker/handler'
import { accept, AMERICANO, Caller, change, kiosk, Listener, hub, member, move, orderBody, pass, query, SMS_CODE, staff, tablet } from './lib/world'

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

const idOf = async (c: Caller) => (await c.call<Me>('GET', '/v1/me')).userId!
const connect = async (c: Caller, storeId: string) => {
  const r = await exports.default.fetch(`https://api.test/v1/me/events?storeId=${storeId}`, { headers: { upgrade: 'websocket', 'sec-websocket-protocol': `ordernow.v1, bearer.${c.token}` } })
  return new Listener(r.webSocket!)
}

it('환불 결과를 기다리는 동안에는 안 되고, 끝나면 된다', async () => {
  const c = await login(newPhone())
  await addCard(c)
  const o = await bought(c), manager = await staff(await tablet(), 'MANAGER'), [a] = await query<{ attempt_id: string }>(`SELECT attempt_id FROM payment_attempts WHERE order_id = '${o.orderId}'`)
  await finish(o)
  await manager.call('POST', `/v1/orders/${o.orderId}/refunds`, { attemptId: a!.attempt_id, amountWon: o.totalWon, reason: 'OUT_OF_STOCK', pin: '000000' })
  await c.fails('ORDER_STATE', 'DELETE', '/v1/me')
  await pass(4 * SECOND)
  await leave(c)
})

it('한 지점이 안 된다고 하면 다른 지점의 것도 그대로이고, 바로 다시 주문할 수 있다', async () => {
  const c = await login(newPhone())
  await addCard(c)
  const a = await bought(c), b = await order(c, 'burger'), { paymentMethods: [card] } = await c.call<{ paymentMethods: PaymentMethod[] }>('GET', '/v1/me/payment-methods')
  await finish(a)
  await c.call('POST', `/v1/orders/${b.orderId}/payments`, { method: 'APP_CARD', expectedAmountWon: b.totalWon, paymentMethodId: card!.paymentMethodId })
  await c.fails('ORDER_STATE', 'DELETE', '/v1/me')
  expect((await c.call<Order>('GET', `/v1/orders/${a.orderId}`)).orderId).toBe(a.orderId)
  await order(c)
})

it('지우는 동안 온 그 손님의 요청은 받지 않는다. 멈춘 것이면 30초 뒤에 풀린다', async () => {
  const c = await login(newPhone()), other = await guest(), userId = await idOf(c), { s } = await cart(c)
  /* 지점이 된다고 답한 뒤에 늦게 닿은 요청 */
  expect(await hub().forget('coffee', [userId], 'check')).toBe(true)
  await c.fails('UNAUTHENTICATED', 'GET', `/v1/carts/${s.cartId}`)
  await order(other)
  await hub().forget('coffee', [userId], 'release')
  await c.call('GET', `/v1/carts/${s.cartId}`)
  /* 문을 닫은 뒤에 새로 온 요청. 다른 지점도 마찬가지다 */
  await env.DB.prepare('UPDATE users SET leaving_at = ? WHERE user_id = ?').bind(Date.now(), userId).run()
  await c.fails('UNAUTHENTICATED', 'POST', '/v1/sessions', { storeId: 'burger', channel: 'APP', fulfillment: 'TAKEOUT', atStore: true })
  await c.fails('INTERNAL', 'DELETE', '/v1/me')
  await pass(31 * SECOND)
  await cart(c, 'burger')
  await leave(c)
})

it('주문하지 않고 다녀간 지점과 연결만 한 지점도 잊는다', async () => {
  const c = await login(newPhone()), userId = await idOf(c)
  await cart(c)
  const heard = await connect(c, 'korean')
  await env.DB.prepare('DELETE FROM app_refs WHERE owner_id = ?').bind(userId).run()
  await leave(c)
  await vi.waitFor(() => expect(heard.closed?.code).toBe(4401))
  expect(await query(`SELECT 1 FROM sessions WHERE owner_id = '${userId}'`)).toEqual([])
  expect(await count('app_visits', 'owner_id', userId)).toBe(0)
})

it('한 지점이 오류를 내면 다른 지점이 늦게 답해도 잠금이 모두 풀리고, 다시 보내면 된다', async () => {
  const c = await login(newPhone()), userId = await idOf(c), { s } = await cart(c)
  await cart(c, 'burger')
  const steps: string[] = [], STORE_HUB = {
    idFromName: (name: string) => name,
    get: (storeId: string) => ({
      forget: async (id: string, owners: string[], step: 'check' | 'forget' | 'release') => {
        if (storeId === 'burger' && step === 'check') throw new Error('끊김')
        if (step === 'check') await new Promise(done => setTimeout(done, 30))
        steps.push(`${storeId}:${step}`)
        return hub(storeId).forget(id, owners, step)
      },
    }),
  }
  const request = { env: { ...env, STORE_HUB }, actor: { kind: 'MEMBER', id: userId, exp: 0 }, now: Date.now() } as unknown as WorkerRequest
  await expect(deleteMe(request)).rejects.toThrow('끊김')
  expect(steps[0]).toBe('coffee:check')
  await c.call('GET', `/v1/carts/${s.cartId}`)
  await leave(c)
})

it('탈퇴하는 중인 번호로는 로그인하지 못하고, 비회원은 하던 것을 그대로 쓴다', async () => {
  const phone = newPhone(), c = await login(phone), userId = await idOf(c), g = await guest(), o = await order(g, 'burger')
  const { challengeId } = await nobody.call<{ challengeId: string }>('POST', '/v1/auth/phone', { phone }), verify = { challengeId, code: SMS_CODE }
  await env.DB.prepare('UPDATE users SET leaving_at = ? WHERE user_id = ?').bind(Date.now(), userId).run()
  await g.fails('CODE_REJECTED', 'POST', '/v1/auth/phone/verify', verify)
  expect((await g.call<Order>('GET', `/v1/orders/${o.orderId}`)).orderId).toBe(o.orderId)
  /* 탈퇴가 안 됐으면 같은 번호를 그대로 쓸 수 있다 */
  await env.DB.prepare('UPDATE users SET leaving_at = NULL WHERE user_id = ?').bind(userId).run()
  const { tokens } = await g.call<{ tokens: Tokens }>('POST', '/v1/auth/phone/verify', verify)
  const again = new Caller(tokens.accessToken, CLIENT)
  expect((await again.call<Order>('GET', `/v1/orders/${o.orderId}`)).orderId).toBe(o.orderId)
  await leave(again)
  expect(await query(`SELECT owner_id FROM orders WHERE order_id = '${o.orderId}'`, 'burger')).toEqual([{ owner_id: null }])
})
