// 앱에서 카드를 등록하고, 그 카드로 결제한다 (모의 결제사)
import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Cart, Order, PaymentAttempt, PaymentMethod, Receipt, Refund, Session, Tokens } from '../src/generated/schema'
import { newId } from '../src/lib/ids'
import { accept, AMERICANO, Caller, change, kiosk, member, orderBody, ordered, pass, query, SMS_CODE, tablet } from './lib/world'

const SECOND = 1000, CLIENT = 'android/1.0.0'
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
async function customer(): Promise<Caller> {
  const { challengeId } = await nobody.call<{ challengeId: string }>('POST', '/v1/auth/phone', { phone: `0107770${String(++phones).padStart(4, '0')}` })
  return new Caller((await nobody.call<{ tokens: Tokens }>('POST', '/v1/auth/phone/verify', { challengeId, code: SMS_CODE })).tokens.accessToken, CLIENT)
}
interface Started { registrationId: string; registrationUrl: string; expiresAt: string }
interface Registration { status: string; paymentMethodId: string | null }
const begin = (c: Caller) => c.call<Started>('POST', '/v1/me/payment-methods')
const look = (c: Caller, r: Started) => c.call<Registration>('GET', `/v1/me/payment-methods/registrations/${r.registrationId}`)
const cards = async (c: Caller) => (await c.call<{ paymentMethods: PaymentMethod[] }>('GET', '/v1/me/payment-methods')).paymentMethods
async function register(c: Caller): Promise<string> {
  const r = await begin(c)
  await pass(3 * SECOND)
  return (await look(c, r)).paymentMethodId!
}
async function order(c: Caller): Promise<Order> {
  const s = await c.call<Session>('POST', '/v1/sessions', { storeId: 'coffee', channel: 'APP', fulfillment: 'TAKEOUT', atStore: true })
  expect(s.capabilities.appPayment).toBe(true)
  const cart = await change(c, { cartId: s.cartId, revision: s.cartRevision }, { op: 'ADD', lines: [AMERICANO] })
  return c.call<Order>('POST', '/v1/orders', orderBody(s, cart))
}
const payment = (paymentMethodId?: string, method = 'APP_CARD') => ({ method, expectedAmountWon: 4000, ...(paymentMethodId && { paymentMethodId }) })
const payBy = (c: Caller, o: Order, card: string, key?: string) => c.call<PaymentAttempt>('POST', `/v1/orders/${o.orderId}/payments`, payment(card), key ? { key } : {})
const now = (c: Caller, a: PaymentAttempt) => c.call<PaymentAttempt>('GET', `/v1/orders/${a.orderId}/payments/${a.attemptId}`)
const see = (c: Caller, o: Order) => c.call<Order>('GET', `/v1/orders/${o.orderId}`)

describe('카드 등록', () => {
  it('3초 뒤 등록되고, 여러 번 조회해도 카드는 하나다', async () => {
    const c = await customer(), r = await begin(c)
    expect(r.registrationUrl).toContain(r.registrationId)
    expect(await look(c, r)).toMatchObject({ status: 'PENDING', paymentMethodId: null })
    expect(await cards(c)).toEqual([])
    await pass(3 * SECOND)
    const all = await Promise.all([look(c, r), look(c, r), cards(c)])
    expect(all[0]).toMatchObject({ status: 'SUCCEEDED' })
    expect(await cards(c)).toMatchObject([{ paymentMethodId: all[0].paymentMethodId, cardName: '체험카드', isDefault: true }])
  })
  it('기본 카드를 지우면 다른 카드가 기본이 되고, 남의 카드와 등록은 못 본다', async () => {
    const c = await customer(), other = await customer(), r = await begin(c)
    await pass(3 * SECOND)
    const first = (await look(c, r)).paymentMethodId!, second = await register(c)
    expect(await cards(c)).toMatchObject([{ paymentMethodId: first, isDefault: true }, { paymentMethodId: second, isDefault: false, last4: '0002' }])
    await other.fails('NOT_FOUND', 'GET', `/v1/me/payment-methods/registrations/${r.registrationId}`)
    await other.fails('NOT_FOUND', 'DELETE', `/v1/me/payment-methods/${first}`)
    const key = crypto.randomUUID()
    for (let i = 0; i < 2; i++) await c.call('DELETE', `/v1/me/payment-methods/${first}`, undefined, { key })
    expect(await cards(c)).toMatchObject([{ paymentMethodId: second, isDefault: true }])
    await c.fails('NOT_FOUND', 'DELETE', `/v1/me/payment-methods/${first}`)
  })
  it('비회원은 등록할 수 없고, 모의 결제를 끄면 등록을 시작할 수 없다', async () => {
    const g = new Caller((await nobody.call<Tokens>('POST', '/v1/auth/guest', { installationId: newId('ins', Date.now()), platform: 'ANDROID' })).accessToken, CLIENT)
    await g.fails('FORBIDDEN', 'GET', '/v1/me/payment-methods')
    const c = await customer(), r = await begin(c)
    env.MOCK_PAYMENT = 'off'
    await c.fails('PROVIDER_ERROR', 'POST', '/v1/me/payment-methods')
    await pass(601 * SECOND)
    expect(await look(c, r)).toMatchObject({ status: 'EXPIRED', paymentMethodId: null })
  })
})

describe('앱 결제', () => {
  it('4초 뒤 승인되어 매장에 들어가고, 번호와 영수증이 나온다', async () => {
    const c = await customer(), card = await register(c), t = await tablet(), feed = await t.listen('coffee'), o = await order(c), a = await payBy(c, o, card)
    expect(a).toMatchObject({ method: 'APP_CARD', status: 'PROCESSING', amountWon: 4000, cardName: '체험카드', terminalId: null })
    await pass(3.9 * SECOND)
    expect((await now(c, a)).status).toBe('PROCESSING')
    await pass(0.1 * SECOND)
    expect(await now(c, a)).toMatchObject({ status: 'SUCCEEDED' })
    await feed.waitFor('payment.changed', e => e.data.status === 'SUCCEEDED')
    const paid = await see(c, o)
    expect(paid).toMatchObject({ status: 'ACCEPTANCE_PENDING', channel: 'APP' })
    await accept(t, paid)
    expect((await see(c, o)).ticket?.number).toBeTruthy()
    expect(await c.call<Receipt>('GET', `/v1/orders/${o.orderId}/receipt`)).toMatchObject({ totalWon: 4000, cardName: '체험카드' })
    await c.fails('ALREADY_PAID', 'POST', `/v1/orders/${o.orderId}/payments`, payment(card))
  })
  it('두 번 눌러도 한 번만 결제하고, 그사이 카드를 지워도 같은 답을 준다', async () => {
    const c = await customer(), card = await register(c), o = await order(c), key = crypto.randomUUID(), a = await payBy(c, o, card, key)
    await c.fails('PAYMENT_IN_PROGRESS', 'POST', `/v1/orders/${o.orderId}/payments`, payment(card))
    await c.fails('CARD_ALREADY_READ', 'POST', `/v1/orders/${o.orderId}/payments/${a.attemptId}/cancel`, { reason: 'BACK' })
    await c.call('DELETE', `/v1/me/payment-methods/${card}`)
    expect(await payBy(c, o, card, key)).toEqual(a)
    await pass(4 * SECOND)
    expect((await now(c, a)).status).toBe('SUCCEEDED')
    expect(await query(`SELECT 1 FROM payment_attempts WHERE order_id = '${o.orderId}'`)).toHaveLength(1)
  })
  it('거절되면 같은 주문을 다른 카드로 다시 낸다', async () => {
    const c = await customer(), good = await register(c), bad = await register(c), o = await order(c), a = await payBy(c, o, bad)
    await pass(4 * SECOND)
    expect(await now(c, a)).toMatchObject({ status: 'FAILED', declineCode: 'LIMIT' })
    const again = await payBy(c, await see(c, o), good)
    await pass(4 * SECOND)
    expect((await now(c, again)).status).toBe('SUCCEEDED')
  })
  it('남의 카드, 지운 카드, 단말기와 현금으로는 못 내고, 키오스크는 앱 카드로 못 낸다', async () => {
    const c = await customer(), other = await customer(), theirs = await register(other), mine = await register(c), o = await order(c), path = `/v1/orders/${o.orderId}/payments`
    await c.call('DELETE', `/v1/me/payment-methods/${mine}`)
    for (const body of [payment(theirs), payment(mine), payment(), payment(undefined, 'TERMINAL_CARD'), payment(undefined, 'CASH')]) await c.fails('PAYMENT_METHOD_UNAVAILABLE', 'POST', path, body)
    await other.fails('NOT_FOUND', 'POST', path, payment(theirs))
    const k = await kiosk(), at = await ordered(k)
    await k.fails('PAYMENT_METHOD_UNAVAILABLE', 'POST', `/v1/orders/${at.order.orderId}/payments`, payment(theirs))
  })
  it('결제를 기다리다 앱을 닫아도 승인되고, 매니저가 환불하면 서버가 돌려준다', async () => {
    const c = await customer(), o = await order(c), card = await register(c), a = await payBy(c, o, card)
    await c.call('DELETE', `/v1/sessions/${(await query<{ session_id: string }>(`SELECT session_id FROM orders WHERE order_id = '${o.orderId}'`))[0]!.session_id}?reason=HOME`)
    await pass(4 * SECOND)
    expect((await see(c, o)).status).toBe('ACCEPTANCE_PENDING')
    const manager = await member('MANAGER')
    await manager.call<Refund>('POST', `/v1/orders/${o.orderId}/refunds`, { attemptId: a.attemptId, amountWon: 4000, reason: 'CUSTOMER_REQUEST', pin: '000000' })
    await pass(3 * SECOND)
    expect(await query(`SELECT status FROM refunds WHERE order_id = '${o.orderId}'`)).toEqual([{ status: 'SUCCEEDED' }])
  })
  it('결제를 기다리다 앱을 닫았는데 거절되면 주문과 장바구니가 닫힌다', async () => {
    const c = await customer(), o = (await register(c), await order(c)), bad = await register(c)
    await payBy(c, o, bad)
    const [row] = await query<{ session_id: string; cart_id: string }>(`SELECT session_id, cart_id FROM orders WHERE order_id = '${o.orderId}'`)
    await c.call('DELETE', `/v1/sessions/${row!.session_id}?reason=HOME`)
    await pass(4 * SECOND)
    expect((await see(c, o)).status).toBe('CANCELLED')
    await c.fails('SESSION_EXPIRED', 'GET', `/v1/carts/${row!.cart_id}`)
  })
  it('결제한 장바구니는 더 고칠 수 없다', async () => {
    const c = await customer(), card = await register(c), o = await order(c)
    await payBy(c, o, card)
    await pass(4 * SECOND)
    const [{ cart_id }] = await query<{ cart_id: string }>(`SELECT cart_id FROM orders WHERE order_id = '${o.orderId}'`) as [{ cart_id: string }]
    const cart = await c.call<Cart>('GET', `/v1/carts/${cart_id}`)
    const act = newId('act', Date.now())
    expect((await c.raw('POST', `/v1/carts/${cart_id}/commands`, { op: 'CLEAR', actionId: act, expectedRevision: cart.revision, source: 'TOUCH' }, { key: act })).status).toBeGreaterThanOrEqual(400)
  })
})
