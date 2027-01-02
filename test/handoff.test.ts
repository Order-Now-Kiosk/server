// 휴대폰에서 담고 키오스크에서 이어서 주문하기: NFC 와 QR코드로 넘기고, 되돌리고, 카드로 낸다
import { env, exports } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Cart, Handoff, Order, Session, StoreSettings, Tokens } from '../src/generated/schema'
import { newId } from '../src/lib/ids'
import { AMERICANO, approval, Caller, change, changeFails, type DeviceCaller, ifMatch, kiosk, Listener, member, orderBody, pass, pay, query, report, SMS_CODE, start, tablet } from './lib/world'

const SECOND = 1000, MINUTE = 60 * SECOND, CLIENT = 'android/1.0.0'
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  await turn(true)
})
afterEach(() => { vi.useRealTimers() })

async function turn(handoff: boolean, storeId = 'coffee') {
  const owner = await member(), s = await owner.call<StoreSettings>('GET', `/v1/stores/${storeId}/settings`)
  await owner.call('PUT', `/v1/stores/${storeId}/settings`, { ...s, flags: { ...s.flags, handoff } }, ifMatch(s.revision))
}
const nobody = new Caller(null, CLIENT)
const as = (t: Tokens) => new Caller(t.accessToken, CLIENT)
const guest = async () => as(await nobody.call<Tokens>('POST', '/v1/auth/guest', { installationId: newId('ins', Date.now()), platform: 'ANDROID' }))
const open = (c: Caller, storeId = 'coffee') => c.call<Session>('POST', '/v1/sessions', { storeId, channel: 'APP', fulfillment: 'TAKEOUT', atStore: true })
const first = (s: Session) => ({ cartId: s.cartId, revision: s.cartRevision })
const cartOf = (c: Caller, id: string) => c.call<Cart>('GET', `/v1/carts/${id}`)
async function picked(storeId = 'coffee') {
  const app = await guest(), session = await open(app, storeId)
  return { app, session, cart: await change(app, first(session), { op: 'ADD', lines: [AMERICANO] }) }
}
async function hear(c: Caller, storeId = 'coffee'): Promise<Listener> {
  const r = await exports.default.fetch(`https://api.test/v1/me/events?storeId=${storeId}`, { headers: { upgrade: 'websocket', 'sec-websocket-protocol': `ordernow.v1, bearer.${c.token}` } })
  return new Listener(r.webSocket!)
}
interface Ref { connectRef: string; url: string; expiresAt: string }
interface Code { code: string; qrText: string; expiresAt: string }
const refOf = (k: DeviceCaller) => k.call<Ref>('POST', `/v1/devices/${k.id}/connect-refs`)
const sending = (k: DeviceCaller, cart: Cart, r: Ref, more = {}) => ({ cartId: cart.cartId, expectedRevision: cart.revision, deviceId: k.id, connectRef: r.connectRef, ...more })
const codeBody = (cart: Cart, more = {}) => ({ cartId: cart.cartId, expectedRevision: cart.revision, ...more })
const codeOf = (c: Caller, cart: Cart, more = {}) => c.call<Code>('POST', '/v1/handoff-codes', codeBody(cart, more))
const act = (c: Caller, h: Handoff, what: string, body: unknown = {}) => c.call<Handoff>('POST', `/v1/handoffs/${h.handoffId}/${what}`, body)
const see = (c: Caller, h: Handoff) => c.call<Handoff>('GET', `/v1/handoffs/${h.handoffId}`)
const claimCode = (k: Caller, s: Session, code: string, o = {}) => k.call<Handoff>('POST', '/v1/handoff-codes/claim', { sessionId: s.sessionId, code }, o)
/** QR코드로 넘겨 키오스크가 받은 것까지 */
async function given() {
  const p = await picked(), k = await kiosk(), { code } = await codeOf(p.app, p.cart), at = await start(k)
  return { ...p, k, code, at, h: await claimCode(k, at, code) }
}
const orderIt = (k: Caller, at: Session, h: Handoff, cart = h.cart) => k.call<Order>('POST', '/v1/orders', { ...orderBody(at, cart), handoffId: h.handoffId })

describe('NFC 로 넘기기', () => {
  it('키오스크가 받고, 카드로 내면 앱에도 번호가 간다', async () => {
    const { app, cart } = await picked(), k = await kiosk(), heard = await k.listen('coffee'), phone = await hear(app), r = await refOf(k)
    expect(r.url).toBe(`https://ordernow.example/k/${k.id}?c=${r.connectRef}`)
    const sent = await app.call<Handoff>('POST', '/v1/handoffs', sending(k, cart, r, { textLevel: 3 }))
    expect(sent).toMatchObject({ status: 'PENDING', deviceId: k.id, textLevel: 3, editableBy: null, currentOrderId: null, cart: { totalWon: 4000, lockedByHandoffId: sent.handoffId } })
    expect((await heard.waitFor('handoff.pending')).data).toEqual({ handoffId: sent.handoffId, connectRef: r.connectRef, itemCount: 1, totalWon: 4000, expiresAt: sent.expiresAt })
    /* 늦게 붙은 키오스크는 첫 모습에서 안다 */
    expect((await (await k.listen('coffee')).waitFor('snapshot')).data.snapshot.handoff).toMatchObject({ handoffId: sent.handoffId })
    await changeFails(app, 'CART_LOCKED', cart, { op: 'CLEAR' })
    /* 두 번 대도 인계는 하나다 */
    expect((await app.call<Handoff>('POST', '/v1/handoffs', sending(k, cart, r))).handoffId).toBe(sent.handoffId)

    const at = await start(k), h = await act(k, sent, 'claim', { sessionId: at.sessionId, connectRef: r.connectRef })
    expect(h).toMatchObject({ status: 'CLAIMED', editableBy: 'KIOSK', cart: { cartId: cart.cartId, totalWon: 4000 } })
    expect(await act(k, sent, 'claim', { sessionId: at.sessionId, connectRef: r.connectRef })).toMatchObject({ status: 'CLAIMED' })
    await phone.waitFor('handoff.changed', e => e.data.status === 'CLAIMED')

    /* 키오스크에서 고치고 낸다 */
    const two = await change(k, h.cart, { op: 'SET_QUANTITY', lineId: h.cart.lines[0]!.lineId, quantity: 2 })
    const o = await orderIt(k, at, h, two)
    expect(o).toMatchObject({ channel: 'KIOSK', deviceLabel: k.label, totalWon: 8000 })
    expect(await see(app, h)).toMatchObject({ currentOrderId: o.orderId, currentOrderStatus: 'PAYMENT_PENDING', cart: { totalWon: 8000 } })
    const a = await pay(k, o)
    await report(k, a, approval(a))
    expect((await phone.waitFor('handoff.changed', e => e.data.status === 'COMPLETED')).data.currentOrderId).toBe(o.orderId)
    expect(await see(app, h)).toMatchObject({ status: 'COMPLETED', editableBy: null, currentOrderStatus: 'ACCEPTANCE_PENDING', cart: { lockedByHandoffId: null } })
    await (await tablet()).call('POST', `/v1/orders/${o.orderId}/acceptance`, { revision: 2 })
    await phone.waitFor('order.accepted', e => e.data.orderId === o.orderId)
    expect((await app.call<Order>('GET', `/v1/orders/${o.orderId}`)).ticket?.number).toBe(101)
    expect((await app.call<{ orders: Order[] }>('GET', '/v1/me/orders')).orders.map(x => x.orderId)).toEqual([o.orderId])
    await app.fails('ALREADY_PAID', 'POST', `/v1/handoffs/${h.handoffId}/release`, { by: 'APP' })
    await app.fails('ALREADY_PAID', 'POST', '/v1/handoff-codes', codeBody(two))
    /* 손님이 떠나도 낸 주문은 그대로다 */
    await k.call('DELETE', `/v1/sessions/${at.sessionId}?reason=DONE`)
    expect(await see(app, h)).toMatchObject({ status: 'COMPLETED', currentOrderId: o.orderId })
  })

  it('키오스크가 거절하거나, 앱이 그만두거나, 60초가 지나면 앱에서 다시 고친다', async () => {
    const { app, cart } = await picked(), k = await kiosk(), send = async () => app.call<Handoff>('POST', '/v1/handoffs', sending(k, cart, await refOf(k)))
    const a = await send()
    expect(await act(k, a, 'decline', { reason: 'DEVICE_BUSY' })).toMatchObject({ status: 'DECLINED', editableBy: 'APP', cart: { lockedByHandoffId: null } })
    await app.fails('HANDOFF_CLOSED', 'POST', `/v1/handoffs/${a.handoffId}/cancel`, {})
    const b = await send()
    expect(await act(app, b, 'cancel')).toMatchObject({ status: 'CANCELLED', editableBy: 'APP' })
    const c = await send(), at = await start(k), phone = await hear(app), [row] = await query<{ connect_ref: string }>(`SELECT connect_ref FROM handoffs WHERE handoff_id = '${c.handoffId}'`)
    await pass(MINUTE)
    await phone.waitFor('handoff.changed', e => e.data.status === 'EXPIRED')
    await k.fails('HANDOFF_EXPIRED', 'POST', `/v1/handoffs/${c.handoffId}/claim`, { sessionId: at.sessionId, connectRef: row!.connect_ref })
    await k.fails('HANDOFF_CLOSED', 'POST', `/v1/handoffs/${c.handoffId}/decline`, { reason: 'DEVICE_BUSY' })
    expect(await change(app, cart, { op: 'CLEAR' })).toMatchObject({ itemCount: 0 })
  })

  it('주소는 한 번, 60초 동안, 그 키오스크에만 쓴다', async () => {
    const { app, cart } = await picked(), k = await kiosk(), other = await kiosk(), r = await refOf(k), far = await kiosk('burger')
    await turn(true, 'burger')
    await app.fails('HANDOFF_EXPIRED', 'POST', '/v1/handoffs', sending(other, cart, r))
    await app.fails('DEVICE_MISMATCH', 'POST', '/v1/handoffs', sending(far, cart, await refOf(far)))
    await app.fails('CART_CHANGED', 'POST', '/v1/handoffs', sending(k, { ...cart, revision: 9 }, r))
    await k.fails('FORBIDDEN', 'POST', `/v1/devices/${other.id}/connect-refs`)
    await pass(MINUTE)
    await app.fails('HANDOFF_EXPIRED', 'POST', '/v1/handoffs', sending(k, cart, r))
    const fresh = await refOf(k), h = await app.call<Handoff>('POST', '/v1/handoffs', sending(k, cart, fresh)), at = await start(other)
    await other.fails('DEVICE_MISMATCH', 'POST', `/v1/handoffs/${h.handoffId}/claim`, { sessionId: at.sessionId, connectRef: fresh.connectRef })
    await act(app, h, 'cancel')
    await app.fails('HANDOFF_EXPIRED', 'POST', '/v1/handoffs', sending(k, cart, fresh))
  })

  it('쓰고 있는 키오스크에는 넘기지 못하고, 남의 인계는 못 본다', async () => {
    const { app, cart } = await picked(), k = await kiosk(), at = await start(k), stranger = await guest()
    await change(k, first(at), { op: 'ADD', lines: [AMERICANO] })
    await app.fails('DEVICE_BUSY', 'POST', '/v1/handoffs', sending(k, cart, await refOf(k)))
    await k.call('DELETE', `/v1/sessions/${at.sessionId}?reason=HOME`)
    const h = await app.call<Handoff>('POST', '/v1/handoffs', sending(k, cart, await refOf(k))), next = await picked()
    await next.app.fails('DEVICE_BUSY', 'POST', '/v1/handoffs', sending(k, next.cart, await refOf(k)))
    await stranger.fails('NOT_FOUND', 'GET', `/v1/handoffs/${h.handoffId}`)
    await stranger.fails('NOT_FOUND', 'POST', `/v1/handoffs/${h.handoffId}/cancel`, {})
    await stranger.fails('NOT_FOUND', 'POST', '/v1/handoffs', sending(k, cart, await refOf(k)))
    await (await kiosk()).fails('NOT_FOUND', 'GET', `/v1/handoffs/${h.handoffId}`)
    await k.fails('NOT_FOUND', 'GET', `/v1/carts/${cart.cartId}`)
  })
})

describe('받을 수 없는 키오스크', () => {
  it('멈춘 매장과 키오스크에는 넘기지 못하고, 끊은 키오스크의 주소는 못 쓴다', async () => {
    const { app, cart } = await picked(), k = await kiosk(), owner = await member(), r = await refOf(k), send = (code: string) => app.fails(code, 'POST', '/v1/handoffs', sending(k, cart, r))
    const pause = async (paused: boolean) => {
      const s = await owner.call<StoreSettings>('GET', '/v1/stores/coffee/settings')
      await owner.call('PUT', '/v1/stores/coffee/settings', { ...s, paused }, ifMatch(s.revision))
    }
    await pause(true)
    await send('DEVICE_BUSY')
    await pause(false)
    await owner.call('PATCH', `/v1/devices/${k.id}`, { paused: true })
    await send('DEVICE_BUSY')
    await owner.call('PATCH', `/v1/devices/${k.id}`, { paused: false })
    const h = await app.call<Handoff>('POST', '/v1/handoffs', sending(k, cart, r)), spare = await refOf(k)
    await owner.call('DELETE', `/v1/devices/${k.id}`)
    expect(await see(app, h)).toMatchObject({ status: 'DECLINED', editableBy: 'APP' })
    await app.fails('HANDOFF_EXPIRED', 'POST', '/v1/handoffs', sending(k, cart, spare))
  })
})

describe('QR코드로 넘기기', () => {
  it('키오스크가 읽는 순간 받은 것이 되고, 앱은 알림의 번호로 바로 찾는다', async () => {
    const { app, cart } = await picked(), k = await kiosk(), phone = await hear(app), old = await codeOf(app, cart), c = await codeOf(app, cart, { textLevel: 2 }), at = await start(k)
    expect(c.qrText).toBe(`ON1/coffee/${c.code}`)
    expect(await cartOf(app, cart.cartId)).toMatchObject({ lockedByHandoffId: null })
    const h = await claimCode(k, at, c.code)
    expect(h).toMatchObject({ status: 'CLAIMED', textLevel: 2, cart: { cartId: cart.cartId } })
    const { data } = await phone.waitFor('handoff.changed')
    expect(data).toEqual({ handoffId: h.handoffId, status: 'CLAIMED', currentOrderId: null })
    expect(await see(app, h)).toMatchObject({ status: 'CLAIMED' })
    expect(await cartOf(app, cart.cartId)).toMatchObject({ lockedByHandoffId: h.handoffId })
    await app.fails('CART_LOCKED', 'POST', '/v1/handoff-codes', codeBody(cart))
    /* 답을 못 받은 키오스크가 한참 뒤 다시 보내도 처음 결과다 */
    await pass(2 * MINUTE)
    expect((await claimCode(k, at, c.code)).handoffId).toBe(h.handoffId)
    const other = await kiosk(), there = await start(other)
    for (const code of [c.code, old.code, 'x'.repeat(22)]) await other.fails('HANDOFF_EXPIRED', 'POST', '/v1/handoff-codes/claim', { sessionId: there.sessionId, code })
  })

  it('앞의 번호도 60초는 쓸 수 있지만, 장바구니를 고쳤으면 못 쓴다', async () => {
    const { app, cart } = await picked(), k = await kiosk(), at = await start(k), stale = await codeOf(app, cart)
    const two = await change(app, cart, { op: 'SET_QUANTITY', lineId: cart.lines[0]!.lineId, quantity: 2 })
    await k.fails('HANDOFF_EXPIRED', 'POST', '/v1/handoff-codes/claim', { sessionId: at.sessionId, code: stale.code })
    const old = await codeOf(app, two)
    await pass(50 * SECOND)
    await codeOf(app, two)
    expect((await claimCode(k, at, old.code)).cart.totalWon).toBe(8000)
  })

  it('비었거나 품절이면 번호를 주지 않고, 키오스크를 쓰고 있으면 받지 않는다', async () => {
    const { app, cart } = await picked(), empty = await open(app), k = await kiosk(), at = await start(k), { code } = await codeOf(app, cart)
    await app.fails('EMPTY_CART', 'POST', '/v1/handoff-codes', { cartId: empty.cartId, expectedRevision: 1 })
    await change(k, first(at), { op: 'ADD', lines: [AMERICANO] })
    await k.fails('DEVICE_BUSY', 'POST', '/v1/handoff-codes/claim', { sessionId: at.sessionId, code })
    await (await kiosk()).fails('FORBIDDEN', 'POST', '/v1/handoff-codes/claim', { sessionId: at.sessionId, code })
    const owner = await member()
    await owner.call('PUT', '/v1/stores/coffee/stock/item:ame', { soldOut: true })
    expect((await app.fails('SOLD_OUT', 'POST', '/v1/handoff-codes', codeBody(cart))).diffs).toMatchObject([{ itemId: 'ame', reason: 'SOLD_OUT' }])
    await owner.call('PUT', '/v1/stores/coffee/stock/item:ame', { soldOut: false })
  })

  it('앱에서 내려던 주문은 닫고 넘긴다', async () => {
    const { app, session, cart } = await picked(), o = await app.call<Order>('POST', '/v1/orders', orderBody(session, cart))
    await codeOf(app, cart)
    expect(await app.call<Order>('GET', `/v1/orders/${o.orderId}`)).toMatchObject({ status: 'CANCELLED' })
  })
})

describe('휴대폰으로 되돌리기', () => {
  it('카드를 기다리지 않으면 바로, 키오스크에서 고친 것까지 돌아온다', async () => {
    const { app, k, at, h, cart, code } = await given()
    const two = await change(k, h.cart, { op: 'SET_QUANTITY', lineId: cart.lines[0]!.lineId, quantity: 2 }), o = await orderIt(k, at, h, two)
    const back = await app.raw<Handoff>('POST', `/v1/handoffs/${h.handoffId}/release`, { by: 'APP' })
    expect(back).toMatchObject({ status: 200, body: { status: 'RELEASED', editableBy: 'APP', currentOrderId: null, cart: { totalWon: 8000, lockedByHandoffId: null } } })
    expect(await app.call<Order>('GET', `/v1/orders/${o.orderId}`)).toMatchObject({ status: 'CANCELLED' })
    await k.fails('NOT_FOUND', 'GET', `/v1/carts/${cart.cartId}`)
    await app.fails('HANDOFF_CLOSED', 'POST', `/v1/handoffs/${h.handoffId}/release`, { by: 'APP' })
    const three = await change(app, two, { op: 'SET_QUANTITY', lineId: cart.lines[0]!.lineId, quantity: 3 })
    /* 돌려준 뒤에는 옛 번호로 휴대폰의 장바구니를 볼 수 없다 */
    await k.fails('HANDOFF_EXPIRED', 'POST', '/v1/handoff-codes/claim', { sessionId: at.sessionId, code })
    /* 같은 키오스크 세션이 새 번호를 또 받을 수 있다 */
    expect(await claimCode(k, at, (await codeOf(app, three)).code)).toMatchObject({ status: 'CLAIMED', cart: { totalWon: 12000 } })
  })

  it('카드를 기다리면 키오스크가 단말기를 거둔 뒤 돌아온다', async () => {
    const { app, k, at, h } = await given(), heard = await k.listen('coffee'), o = await orderIt(k, at, h), a = await pay(k, o)
    const asked = await app.raw<Handoff>('POST', `/v1/handoffs/${h.handoffId}/release`, { by: 'APP' })
    expect(asked).toMatchObject({ status: 202, body: { status: 'CLAIMED' } })
    expect((await heard.waitFor('handoff.release_requested')).data).toEqual({ handoffId: h.handoffId, orderId: o.orderId, attemptId: a.attemptId })
    await k.call('POST', `/v1/orders/${o.orderId}/payments/${a.attemptId}/cancel`, { reason: 'HANDOFF_RELEASED' })
    expect(await see(app, h)).toMatchObject({ status: 'RELEASED', currentOrderId: null })
    await heard.waitFor('handoff.changed', e => e.data.status === 'RELEASED')
  })

  it('카드 기다리기를 막 그만둔 시도로 불러도 돌아온다', async () => {
    const { app, k, at, h } = await given(), o = await orderIt(k, at, h), a = await pay(k, o), cancel = (reason: string) => k.call('POST', `/v1/orders/${o.orderId}/payments/${a.attemptId}/cancel`, { reason })
    await app.call('POST', `/v1/handoffs/${h.handoffId}/release`, { by: 'APP' })
    await cancel('TIMEOUT')
    await cancel('HANDOFF_RELEASED')
    expect(await see(app, h)).toMatchObject({ status: 'RELEASED' })
  })

  it('그사이 카드를 읽었으면 그대로 결제하고 앱에 다시 알린다', async () => {
    const { app, k, at, h } = await given(), phone = await hear(app), a = await pay(k, await orderIt(k, at, h))
    await app.call('POST', `/v1/handoffs/${h.handoffId}/release`, { by: 'APP' })
    expect(phone.of('handoff.changed')).toEqual([])
    await report(k, a, { result: 'CARD_READ', amountWon: a.amountWon, terminalId: a.terminalId })
    expect((await phone.waitFor('handoff.changed')).data.status).toBe('CLAIMED')
    await app.fails('PAYMENT_IN_PROGRESS', 'POST', `/v1/handoffs/${h.handoffId}/release`, { by: 'APP' })
    await k.fails('CARD_ALREADY_READ', 'POST', `/v1/orders/${a.orderId}/payments/${a.attemptId}/cancel`, { reason: 'HANDOFF_RELEASED' })
    await report(k, a, approval(a))
    expect(await see(app, h)).toMatchObject({ status: 'COMPLETED' })
  })

  it('키오스크 손님이 떠나면 기다리던 결제를 거두고 돌려준다', async () => {
    const { app, k, at, h, cart } = await given(), a = await pay(k, await orderIt(k, at, h))
    await k.call('DELETE', `/v1/sessions/${at.sessionId}?reason=HOME`)
    expect(await see(app, h)).toMatchObject({ status: 'RELEASED' })
    expect(await app.call('GET', `/v1/orders/${a.orderId}/payments/${a.attemptId}`)).toMatchObject({ status: 'CANCELLED' })
    expect(await change(app, cart, { op: 'CLEAR' })).toMatchObject({ itemCount: 0 })
  })

  it('카드를 읽은 뒤 떠났는데 거절되면 그때 돌려준다. 그동안 키오스크는 다른 손님을 받는다', async () => {
    const { app, k, at, h, cart } = await given(), a = await pay(k, await orderIt(k, at, h))
    await report(k, a, { result: 'CARD_READ', amountWon: a.amountWon, terminalId: a.terminalId })
    await k.call('DELETE', `/v1/sessions/${at.sessionId}?reason=IDLE`)
    expect(await see(app, h)).toMatchObject({ status: 'CLAIMED' })
    const next = await picked(), there = await start(k)
    expect(await claimCode(k, there, (await codeOf(next.app, next.cart)).code)).toMatchObject({ status: 'CLAIMED', cart: { cartId: next.cart.cartId } })
    await report(k, a, { result: 'DECLINED', amountWon: a.amountWon, terminalId: a.terminalId, declineCode: 'LIMIT' })
    expect(await see(app, h)).toMatchObject({ status: 'RELEASED', cart: { totalWon: 4000 } })
    expect(await change(app, cart, { op: 'CLEAR' })).toMatchObject({ itemCount: 0 })
  })

  it('30분 동안 아무도 안 쓰면 키오스크를 먼저 닫아 휴대폰에는 남는다', async () => {
    const { h } = await given()
    await pass(30 * MINUTE)
    expect(await query(`SELECT status FROM handoffs WHERE handoff_id = '${h.handoffId}'`)).toEqual([{ status: 'RELEASED' }])
    expect(await query(`SELECT status FROM carts WHERE cart_id = '${h.cart.cartId}'`)).toEqual([{ status: 'OPEN' }])
  })
})

describe('앱이 할 수 없는 것', () => {
  it('키오스크로 넘긴 주문을 앱에서 내거나 닫지 못한다', async () => {
    const { app, session, k, at, h, cart } = await given()
    await app.fails('CART_LOCKED', 'POST', '/v1/orders', orderBody(session, cart))
    await k.fails('INVALID_REQUEST', 'POST', '/v1/orders', { ...orderBody(at, h.cart), handoffId: newId('hof', Date.now()) })
    const o = await orderIt(k, at, h)
    await app.fails('FORBIDDEN', 'POST', `/v1/orders/${o.orderId}/cancel`, { reason: 'CART_CHANGED' })
    await app.fails('PAYMENT_METHOD_UNAVAILABLE', 'POST', `/v1/orders/${o.orderId}/payments`, { method: 'APP_CARD', expectedAmountWon: 4000, paymentMethodId: newId('pmt', Date.now()) })
    const a = await pay(k, o)
    await app.fails('FORBIDDEN', 'POST', `/v1/orders/${o.orderId}/payments/${a.attemptId}/cancel`, { reason: 'BACK' })
  })

  it('앱에서 그만둬도 키오스크에서는 이어서 내고, 내지 않으면 그때 닫힌다', async () => {
    const { app, session, k, at, h, cart } = await given()
    await app.call('DELETE', `/v1/sessions/${session.sessionId}?reason=HOME`)
    await change(k, h.cart, { op: 'SET_QUANTITY', lineId: cart.lines[0]!.lineId, quantity: 2 })
    await k.call('DELETE', `/v1/sessions/${at.sessionId}?reason=HOME`)
    expect(await see(app, h)).toMatchObject({ status: 'RELEASED' })
    await app.fails('SESSION_EXPIRED', 'GET', `/v1/carts/${cart.cartId}`)
  })

  it('받기 전에 앱에서 그만두면 인계도 끝난다', async () => {
    const { app, session, cart } = await picked(), k = await kiosk(), h = await app.call<Handoff>('POST', '/v1/handoffs', sending(k, cart, await refOf(k)))
    await app.call('DELETE', `/v1/sessions/${session.sessionId}?reason=HOME`)
    expect(await see(k, h)).toMatchObject({ status: 'CANCELLED' })
  })

  it('넘긴 뒤 로그인해도 회원이 이어서 본다', async () => {
    const { app, h, k, at } = await given(), { challengeId } = await nobody.call<{ challengeId: string }>('POST', '/v1/auth/phone', { phone: '01066660001' })
    const me = as((await app.call<{ tokens: Tokens }>('POST', '/v1/auth/phone/verify', { challengeId, code: SMS_CODE })).tokens)
    expect(await see(me, h)).toMatchObject({ status: 'CLAIMED' })
    const o = await orderIt(k, at, h)
    expect(await me.call<Order>('GET', `/v1/orders/${o.orderId}`)).toMatchObject({ orderId: o.orderId })
  })
})

describe('기능 켜기', () => {
  it('꺼져 있으면 시작할 수 없고 방법도 비어 있다', async () => {
    await turn(false)
    const { app, session, cart } = await picked(), k = await kiosk()
    expect(session.capabilities).toMatchObject({ handoff: false, handoffWays: [] })
    await app.fails('FORBIDDEN', 'POST', '/v1/handoff-codes', codeBody(cart))
    await k.fails('FORBIDDEN', 'POST', `/v1/devices/${k.id}/connect-refs`)
  })

  it('키오스크가 알려 온 상태로 방법의 순서를 정한다', async () => {
    await turn(true, 'korean')
    const a = await kiosk('korean'), b = await kiosk('korean'), app = await guest(), ways = async () => (await open(app, 'korean')).capabilities.handoffWays
    await pass(11 * SECOND, 'korean')
    const tell = (k: DeviceCaller, nfc: string, qr: string) => k.call('POST', `/v1/devices/${k.id}/heartbeat`, { appVersion: '1.0.0', terminal: 'READY', printer: 'READY', nfc, qr })
    expect(await ways()).toEqual(['QR', 'NFC'])
    await tell(a, 'READY', 'READY')
    expect(await ways()).toEqual(['NFC', 'QR'])
    await tell(b, 'NONE', 'READY')
    expect(await ways()).toEqual(['QR', 'NFC'])
    await tell(a, 'READY', 'NONE')
    expect(await ways()).toEqual(['QR', 'NFC'])
    await tell(b, 'NONE', 'NONE')
    expect(await ways()).toEqual(['NFC'])
    await env.DB.prepare('UPDATE devices SET paused = 1 WHERE store_id = ?').bind('korean').run()
    await pass(11 * SECOND, 'korean')
    expect(await ways()).toEqual([])
  })
})
