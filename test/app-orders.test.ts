// 앱의 내 주문, 자주 시킨 메뉴, 수령했어요, 실시간 알림
import { env, exports } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Order, PaymentMethod, Session, Tokens, Usual } from '../src/generated/schema'
import { newId } from '../src/lib/ids'
import { accept, AMERICANO, Caller, change, kiosk, Listener, member, move, orderBody, paid, pass, publish, SMS_CODE, staff, tablet } from './lib/world'

const SECOND = 1000, MINUTE = 60 * SECOND, DAY = 1440 * MINUTE, CLIENT = 'android/1.0.0'
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  env.MOCK_PAYMENT = 'on'
})
afterEach(() => {
  env.MOCK_PAYMENT = 'off'
  vi.useRealTimers()
})

const nobody = new Caller(null, CLIENT)
let phones = 0
const newPhone = () => `0108880${String(++phones).padStart(4, '0')}`
async function login(phone = newPhone(), from: Caller = nobody): Promise<Caller> {
  const { challengeId } = await nobody.call<{ challengeId: string }>('POST', '/v1/auth/phone', { phone })
  return new Caller((await from.call<{ tokens: Tokens }>('POST', '/v1/auth/phone/verify', { challengeId, code: SMS_CODE })).tokens.accessToken, CLIENT)
}
const guest = async () => new Caller((await nobody.call<Tokens>('POST', '/v1/auth/guest', { installationId: newId('ins', Date.now()), platform: 'ANDROID' })).accessToken, CLIENT)
async function customer(): Promise<Caller> {
  const c = await login()
  await c.call('POST', '/v1/me/payment-methods')
  await pass(3 * SECOND)
  return c
}
type Line = { itemId: string; options: Record<string, string[]>; quantity: number }
async function order(c: Caller, storeId = 'coffee', line: Line = AMERICANO): Promise<Order> {
  const s = await c.call<Session>('POST', '/v1/sessions', { storeId, channel: 'APP', fulfillment: 'TAKEOUT', atStore: true })
  const cart = await change(c, { cartId: s.cartId, revision: s.cartRevision }, { op: 'ADD', lines: [line] })
  return c.call<Order>('POST', '/v1/orders', orderBody(s, cart))
}
const see = (c: Caller, o: Order) => c.call<Order>('GET', `/v1/orders/${o.orderId}`)
async function paying(c: Caller, o: Order): Promise<void> {
  const { paymentMethods: [card] } = await c.call<{ paymentMethods: PaymentMethod[] }>('GET', '/v1/me/payment-methods')
  await c.call('POST', `/v1/orders/${o.orderId}/payments`, { method: 'APP_CARD', expectedAmountWon: o.totalWon, paymentMethodId: card!.paymentMethodId })
}
async function bought(c: Caller, storeId = 'coffee', line?: Line): Promise<Order> {
  const o = await order(c, storeId, line)
  await paying(c, o)
  await pass(4 * SECOND, storeId)
  return see(c, o)
}
async function ready(o: Order): Promise<Order> {
  const t = await tablet(o.storeId), s = await staff(t)
  return move(s, await accept(t, o), 'READY')
}
const pickUp = (c: Caller, o: Order) => c.call<Order>('POST', `/v1/orders/${o.orderId}/pickup`)
interface Page { orders: Order[]; nextCursor: string | null }
const mine = (c: Caller, query = '') => c.call<Page>('GET', `/v1/me/orders${query}`)
const ids = (p: Page) => p.orders.map(o => o.orderId)
const usuals = async (c: Caller, storeId = 'coffee') => (await c.call<{ usuals: Usual[] }>('GET', `/v1/me/stores/${storeId}/usuals`)).usuals
async function listen(c: Caller, storeId = 'coffee'): Promise<Listener> {
  const r = await exports.default.fetch(`https://api.test/v1/me/events?storeId=${storeId}`, { headers: { upgrade: 'websocket', 'sec-websocket-protocol': `ordernow.v1, bearer.${c.token}` } })
  expect(r.status).toBe(101)
  return new Listener(r.webSocket!)
}

describe('내 주문', () => {
  it('여러 매장의 주문을 최근 것부터 나눠 주고, 결제하지 않은 것은 뺀다', async () => {
    const c = await customer(), a = await bought(c), b = await bought(c, 'burger', { itemId: 'cola', options: {}, quantity: 1 }), d = await bought(c)
    await order(c)
    await bought(await customer())
    await paid(await kiosk())
    expect(ids(await mine(c))).toEqual([d.orderId, b.orderId, a.orderId])
    const first = await mine(c, '?limit=2')
    expect(ids(first)).toEqual([d.orderId, b.orderId])
    const rest = await mine(c, `?limit=2&cursor=${first.nextCursor}`)
    expect(ids(rest)).toEqual([a.orderId])
    expect(rest.nextCursor).toBeNull()
    await c.fails('INVALID_REQUEST', 'GET', '/v1/me/orders?cursor=abc')
    expect(await mine(await guest())).toEqual({ orders: [], nextCursor: null })
  })
  it('active 면 결제 중이거나 아직 못 받은 것만 준다', async () => {
    const c = await customer(), done = await bought(c), o = await order(c)
    await ready(done)
    await pickUp(c, done)
    expect(ids(await mine(c, '?active=true'))).toEqual([])
    await paying(c, o)
    expect(ids(await mine(c, '?active=true'))).toEqual([o.orderId])
    expect(ids(await mine(c, '?active=false'))).toEqual([o.orderId, done.orderId])
  })
  it('비회원 때 만든 주문이 로그인한 뒤에도 보인다', async () => {
    const g = await guest(), o = await order(g), phone = newPhone(), c = await login(phone, g)
    await c.call('POST', '/v1/me/payment-methods')
    await pass(3 * SECOND)
    await paying(c, o)
    expect(ids(await mine(c))).toEqual([o.orderId])
  })
})

describe('수령했어요', () => {
  it('나온 주문을 손님이 받았다고 누른다. 두 번 누르거나 직원이 먼저 눌러도 된다', async () => {
    const c = await customer(), o = await bought(c), path = `/v1/orders/${o.orderId}/pickup`
    await c.fails('ORDER_STATE', 'POST', path)
    const r = await ready(o), s = await staff(await tablet())
    await s.call('POST', `/v1/orders/${o.orderId}/recalls`, { expectedRevision: r.revision })
    await (await customer()).fails('NOT_FOUND', 'POST', path)
    const got = await pickUp(c, o)
    expect(got).toMatchObject({ status: 'PICKED_UP' })
    expect(await pickUp(c, o)).toEqual(got)
    const other = await ready(await bought(c))
    await move(s, other, 'PICKED_UP')
    expect(await pickUp(c, other)).toMatchObject({ status: 'PICKED_UP' })
  })
})

describe('자주 시킨 메뉴', () => {
  const HOT = { ...AMERICANO, options: { temp: ['hot'], size: ['m'] } }
  async function had(c: Caller, line: Line = AMERICANO, storeId = 'coffee') {
    const o = await bought(c, storeId, line)
    await ready(o)
    await pickUp(c, o)
  }
  it('찾아간 주문을 세고, 한 번뿐이면 마지막 것 하나를 준다', async () => {
    const c = await customer()
    expect(await usuals(c)).toEqual([])
    await bought(c)
    expect(await usuals(c)).toEqual([])
    await had(c, HOT)
    await had(c)
    expect(await usuals(c)).toMatchObject([{ selection: AMERICANO, count: 1, availability: 'OK', lastPriceWon: 4000, currentPriceWon: 4000 }])
    await had(c, HOT)
    expect(await usuals(c)).toMatchObject([{ selection: HOT, count: 2 }])
    expect(await usuals(c, 'burger')).toEqual([])
    await c.fails('NOT_FOUND', 'GET', '/v1/me/stores/nowhere/usuals')
  })
  it('품절, 값이 바뀐 것, 없어진 메뉴를 알려 주고, 90일이 지나면 잊는다', async () => {
    const phone = newPhone(), c = await login(phone), cola = { itemId: 'cola', options: {}, quantity: 1 }
    await c.call('POST', '/v1/me/payment-methods')
    await pass(3 * SECOND)
    await had(c, cola, 'burger')
    const before = (await usuals(c, 'burger'))[0]!.currentPriceWon!
    await publish('burger', 'cola', { priceWon: before + 500 })
    await pass(11 * SECOND, 'burger')
    expect(await usuals(c, 'burger')).toMatchObject([{ availability: 'PRICE_CHANGED', lastPriceWon: before, currentPriceWon: before + 500 }])
    const s = await staff(await tablet('burger'))
    await s.call('PUT', '/v1/stores/burger/stock/item:cola', { soldOut: true })
    expect(await usuals(c, 'burger')).toMatchObject([{ availability: 'SOLD_OUT', currentPriceWon: null }])
    await publish('burger', 'cola', { active: false })
    await pass(11 * SECOND, 'burger')
    expect(await usuals(c, 'burger')).toMatchObject([{ availability: 'REMOVED', currentPriceWon: null }])
    vi.setSystemTime(Date.now() + 91 * DAY)
    expect(await usuals(await login(phone), 'burger')).toEqual([])
  })
  it('고른 옵션 묶음이 메뉴에서 빠졌으면 없어진 것이고, 담을 수 있는 개수까지만 권한다', async () => {
    const c = await customer(), latte = { itemId: 'latte', options: { temp: ['ice'], size: ['m'] }, quantity: 3 }
    await had(c, latte)
    await publish('coffee', 'latte', { maxQuantity: 2 })
    await pass(11 * SECOND)
    expect(await usuals(c)).toMatchObject([{ selection: { quantity: 2 }, availability: 'OK' }])
    await publish('coffee', 'latte', { groupIds: ['temp'] })
    await pass(11 * SECOND)
    expect(await usuals(c)).toMatchObject([{ availability: 'REMOVED', currentPriceWon: null, easyOptionLabels: [expect.any(String), expect.any(String)] }])
  })
})

describe('앱이 듣는 알림', () => {
  it('내 주문의 소식만, 처음부터 끝까지 온다', async () => {
    const c = await customer(), other = await customer(), feed = await listen(c), quiet = await listen(other), o = await order(c)
    await paying(c, o)
    await pass(4 * SECOND)
    await feed.waitFor('payment.changed', e => e.data.status === 'SUCCEEDED')
    await ready(await see(c, o))
    await feed.waitFor('order.accepted')
    await feed.waitFor('order.ready')
    await pickUp(c, o)
    await feed.waitFor('order.picked_up')
    /* 직원에게만 가는 것과 첫 모습은 오지 않는다 */
    expect(feed.of('order.paid')).toEqual([])
    expect(feed.of('snapshot')).toEqual([])
    await (await staff(await tablet())).call('PUT', '/v1/stores/coffee/stock/item:ame', { soldOut: true })
    await quiet.waitFor('stock.changed')
    expect(quiet.events.map(e => e.type)).toEqual(['stock.changed'])
    await (await staff(await tablet())).call('PUT', '/v1/stores/coffee/stock/item:ame', { soldOut: false })
  })
  it('비회원 때 만든 주문의 소식도 회원에게 온다', async () => {
    const g = await guest(), o = await order(g), c = await login(newPhone(), g), feed = await listen(c)
    await c.call('POST', `/v1/orders/${o.orderId}/cancel`, { reason: 'LEFT' })
    expect((await feed.waitFor('order.cancelled')).entityId).toBe(o.orderId)
  })
  it('내 새 토큰이면 이어 가고, 남의 토큰이거나 시간이 지나면 끊는다', async () => {
    const phone = newPhone(), c = await login(phone), feed = await listen(c), bad = await listen(c)
    vi.setSystemTime(Date.now() + 10 * MINUTE)
    feed.socket.send(JSON.stringify({ type: 'auth', accessToken: (await login(phone)).token }))
    bad.socket.send(JSON.stringify({ type: 'auth', accessToken: (await login()).token }))
    await vi.waitFor(() => expect(bad.closed?.code).toBe(4401))
    await pass(6 * MINUTE)
    expect(feed.closed).toBeNull()
    await pass(10 * MINUTE)
    await vi.waitFor(() => expect(feed.closed?.code).toBe(4401))
  })
  it('로그인해 회원이 된 비회원의 옛 토큰으로는 이어 갈 수 없다', async () => {
    const g = await guest(), feed = await listen(g)
    await login(newPhone(), g)
    feed.socket.send(JSON.stringify({ type: 'auth', accessToken: g.token }))
    await vi.waitFor(() => expect(feed.closed?.code).toBe(4401))
  })
  it('기기를 끊어도 앱의 연결은 그대로고, 없는 매장과 기기 토큰은 받지 않는다', async () => {
    const c = await login(), feed = await listen(c), k = await kiosk(), owner = await member()
    await owner.call('DELETE', `/v1/devices/${k.id}`)
    expect(feed.closed).toBeNull()
    const open = async (token: string | null, query: string) => (await exports.default.fetch(`https://api.test/v1/me/events${query}`, { headers: { upgrade: 'websocket', 'sec-websocket-protocol': `ordernow.v1, bearer.${token}` } })).status
    expect(await open(c.token, '?storeId=nowhere')).toBe(404)
    expect(await open(c.token, '')).toBe(400)
    expect(await open((await kiosk()).token, '?storeId=coffee')).toBe(403)
    expect(await open('x', '?storeId=coffee')).toBe(401)
    expect(await open('x', '')).toBe(401)
    await c.fails('NOT_FOUND', 'GET', '/v1/stores/nowhere/stock')
  })
})
