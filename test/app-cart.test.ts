// 휴대폰 앱에서 담기: 매장마다 세션을 열고, 내 것만 보고, 비회원이 담은 것은 회원이 이어받는다
import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Cart, Order, Session, Tokens } from '../src/generated/schema'
import { newId } from '../src/lib/ids'
import { AMERICANO, Caller, change, changeFails, command, kiosk, member, orderBody, ordered, pass, query, SMS_CODE, staff, start, tablet } from './lib/world'

const MINUTE = 60_000, CLIENT = 'android/1.0.0'
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }) })
afterEach(() => { vi.useRealTimers() })

const nobody = new Caller(null, CLIENT)
const as = (t: Tokens) => new Caller(t.accessToken, CLIENT)
const begin = () => nobody.call<Tokens>('POST', '/v1/auth/guest', { installationId: newId('ins', Date.now()), platform: 'ANDROID' })
const guest = async () => as(await begin())
const appSession = (storeId = 'coffee', more = {}) => ({ storeId, channel: 'APP', fulfillment: 'TAKEOUT', atStore: true, ...more })
const open = (c: Caller, storeId = 'coffee', more = {}) => c.call<Session>('POST', '/v1/sessions', appSession(storeId, more))
const first = (s: Session) => ({ cartId: s.cartId, revision: s.cartRevision })
const add = (c: Caller, s: Session) => change(c, first(s), { op: 'ADD', lines: [AMERICANO] })
/** 비회원이 로그인해 회원이 된다 */
async function login(c: Caller, phone: string): Promise<Caller> {
  const { challengeId } = await nobody.call<{ challengeId: string }>('POST', '/v1/auth/phone', { phone })
  return as((await c.call<{ tokens: Tokens }>('POST', '/v1/auth/phone/verify', { challengeId, code: SMS_CODE })).tokens)
}

describe('앱에서 담기', () => {
  it('비회원이 매장을 골라 담고, 고치고, 그만둔다', async () => {
    const g = await guest(), s = await open(g)
    expect(s).toMatchObject({ storeId: 'coffee', channel: 'APP', cartRevision: 1 })
    const cart = await add(g, s)
    expect(cart).toMatchObject({ totalWon: 4000, storeId: 'coffee', fulfillment: 'TAKEOUT' })
    expect(await change(g, cart, { op: 'SET_QUANTITY', lineId: cart.lines[0]!.lineId, quantity: 2 })).toMatchObject({ totalWon: 8000 })
    expect(await g.call<Cart>('GET', `/v1/carts/${s.cartId}`)).toMatchObject({ totalWon: 8000 })
    await g.call('DELETE', `/v1/sessions/${s.sessionId}?reason=HOME`)
    await changeFails(g, 'SESSION_EXPIRED', { cartId: s.cartId, revision: 4 }, { op: 'ADD', lines: [AMERICANO] })
  })
  it('여러 매장에서 동시에 담는다', async () => {
    const g = await guest(), coffee = await open(g), burger = await open(g, 'burger')
    await add(g, coffee)
    expect(await g.call<Cart>('GET', `/v1/carts/${coffee.cartId}`)).toMatchObject({ storeId: 'coffee', itemCount: 1 })
    expect(await g.call<Cart>('GET', `/v1/carts/${burger.cartId}`)).toMatchObject({ storeId: 'burger', itemCount: 0 })
  })
  it('30분 동안 쓰지 않으면 끝난다', async () => {
    const t = await begin(), s = await open(as(t))
    await pass(31 * MINUTE)
    const g = as(await nobody.call<Tokens>('POST', '/v1/auth/refresh', { refreshToken: t.refreshToken }))
    await changeFails(g, 'SESSION_EXPIRED', first(s), { op: 'ADD', lines: [AMERICANO] })
  })
  it('없는 매장과 맞지 않는 채널은 거절한다', async () => {
    const g = await guest()
    await g.fails('NOT_FOUND', 'POST', '/v1/sessions', appSession('nowhere'))
    await g.fails('FORBIDDEN', 'POST', '/v1/sessions', appSession('coffee', { channel: 'KIOSK' }))
    await (await kiosk()).fails('FORBIDDEN', 'POST', '/v1/sessions', appSession())
  })
  it('같은 키로 다시 보내면 같은 세션이고, 매장 찾는 기록이 빠졌으면 그때 채운다', async () => {
    const g = await guest(), key = crypto.randomUUID()
    const a = await g.call<Session>('POST', '/v1/sessions', appSession(), { key })
    await env.DB.prepare('DELETE FROM app_refs WHERE ref_id IN (?, ?)').bind(a.sessionId, a.cartId).run()
    await g.fails('NOT_FOUND', 'GET', `/v1/carts/${a.cartId}`)
    const b = await g.call<Session>('POST', '/v1/sessions', appSession(), { key })
    expect(b.sessionId).toBe(a.sessionId)
    await add(g, b)
  })
})

describe('내 것만', () => {
  it('다른 손님과 키오스크의 것은 있는지도 모르고, 키오스크도 앱의 것을 못 본다', async () => {
    const g = await guest(), other = await guest(), k = await kiosk(), mine = await open(g), theirs = await start(k)
    const order = await g.call<Order>('POST', '/v1/orders', orderBody(mine, await add(g, mine)))
    for (const [who, s] of [[other, mine], [k, mine], [g, theirs]] as const) {
      await who.fails('NOT_FOUND', 'GET', `/v1/carts/${s.cartId}`)
      await changeFails(who, 'NOT_FOUND', first(s), { op: 'CLEAR' })
      await who.fails('NOT_FOUND', 'DELETE', `/v1/sessions/${s.sessionId}?reason=HOME`)
    }
    await other.fails('NOT_FOUND', 'GET', `/v1/orders/${order.orderId}`)
    await k.fails('NOT_FOUND', 'GET', `/v1/orders/${order.orderId}`)
    /* 내 세션 번호에 남의 장바구니를 붙여도 안 된다 */
    const s = await open(other), cart = await add(other, s)
    await other.fails('NOT_FOUND', 'POST', '/v1/orders', { ...orderBody(s, cart), cartId: mine.cartId })
  })
  it('비회원이 담은 것을 로그인한 회원이 이어받고, 다른 회원은 못 본다', async () => {
    const g = await guest(), s = await open(g), cart = await add(g, s), m = await login(g, '01055551001')
    expect(await m.call<Cart>('GET', `/v1/carts/${s.cartId}`)).toMatchObject({ totalWon: 4000 })
    const more = await change(m, cart, { op: 'ADD', lines: [AMERICANO] })
    expect(await m.call<Order>('POST', '/v1/orders', orderBody(s, more))).toMatchObject({ totalWon: 8000 })
    await (await login(nobody, '01055551002')).fails('NOT_FOUND', 'GET', `/v1/carts/${s.cartId}`)
  })
  it('비회원으로 보내고 답을 못 받은 채 로그인해 다시 보내도 한 번만 한다', async () => {
    const g = await guest(), key = crypto.randomUUID(), s = await g.call<Session>('POST', '/v1/sessions', appSession(), { key })
    const body = command({ op: 'ADD', lines: [AMERICANO] }, 1), path = `/v1/carts/${s.cartId}/commands`, cart = await g.call<Cart>('POST', path, body, { key: body.actionId })
    const orderKey = crypto.randomUUID(), order = await g.call<Order>('POST', '/v1/orders', orderBody(s, cart), { key: orderKey })
    /* 주문은 만들었지만 매장 찾는 기록을 못 남겼다 */
    await env.DB.prepare('DELETE FROM app_refs WHERE ref_id = ?').bind(order.orderId).run()
    const m = await login(g, '01055551003')
    expect((await m.call<Session>('POST', '/v1/sessions', appSession(), { key })).sessionId).toBe(s.sessionId)
    await m.fails('KEY_REUSED', 'POST', '/v1/sessions', appSession('coffee', { fulfillment: 'DINE_IN' }), { key })
    expect(await m.call<Cart>('POST', path, body, { key: body.actionId })).toEqual(cart)
    expect((await m.call<Order>('POST', '/v1/orders', orderBody(s, cart), { key: orderKey })).orderId).toBe(order.orderId)
    expect(await m.call<Order>('GET', `/v1/orders/${order.orderId}`)).toMatchObject({ orderId: order.orderId })
  })
})

describe('앱 주문 만들기', () => {
  it('주문을 만들고 거둘 수 있다. 등록한 카드가 없어 결제는 아직 못 한다', async () => {
    const g = await guest(), s = await open(g), order = await g.call<Order>('POST', '/v1/orders', orderBody(s, await add(g, s)))
    expect(order).toMatchObject({ channel: 'APP', status: 'PAYMENT_PENDING', totalWon: 4000 })
    expect(await g.call<Order>('GET', `/v1/orders/${order.orderId}`)).toMatchObject({ orderId: order.orderId })
    await g.fails('PAYMENT_METHOD_UNAVAILABLE', 'POST', `/v1/orders/${order.orderId}/payments`, { method: 'APP_CARD', expectedAmountWon: 4000, paymentMethodId: newId('pmt', Date.now()) })
    expect(await query(`SELECT 1 FROM payment_attempts WHERE order_id = '${order.orderId}'`)).toEqual([])
    expect(await g.call<Order>('POST', `/v1/orders/${order.orderId}/cancel`, { reason: 'LEFT' })).toMatchObject({ status: 'CANCELLED' })
  })
  it('매장 밖에서 미리 하는 주문은 아직 받지 않는다', async () => {
    const g = await guest()
    for (const atStore of [false, undefined]) {
      const s = await open(g, 'coffee', { atStore }), cart = await add(g, s)
      await g.fails('PREORDER_UNAVAILABLE', 'POST', '/v1/orders', orderBody(s, cart))
    }
  })
  it('직원도 손님으로 주문하고, 매장의 다른 주문은 직원으로 본다', async () => {
    const owner = await member('OWNER'), s = await open(owner), order = await owner.call<Order>('POST', '/v1/orders', orderBody(s, await add(owner, s)))
    await owner.call('GET', `/v1/orders/${order.orderId}`)
    const atKiosk = await ordered(await kiosk())
    await owner.call('GET', `/v1/orders/${atKiosk.order.orderId}`)
    await (await staff(await tablet())).call('GET', `/v1/orders/${order.orderId}`)
  })
})
