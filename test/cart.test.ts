// 장바구니와 주문 만들기: 값, 품절, 되돌리기, 메뉴판이 바뀐 경우
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Catalog, Order, Stock } from '../src/generated/schema'
import { AMERICANO, change, changeFails, command, kiosk, orderBody, ordered, pass, publish, start, staff, tablet } from './lib/world'

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }) })
afterEach(() => { vi.useRealTimers() })

const HOT = { ...AMERICANO, options: { temp: ['hot'], size: ['m'] } }
async function open(storeId = 'coffee') {
  const k = await kiosk(storeId), session = await start(k, storeId)
  return { k, session, cart: await k.call<any>('GET', `/v1/carts/${session.cartId}`) }
}

describe('담기', () => {
  it('값을 서버가 정하고, 안 골라도 되는 기본값은 같은 줄로 합친다', async () => {
    const { k, cart } = await open()
    const one = await change(k, cart, { op: 'ADD', lines: [AMERICANO, { ...AMERICANO, options: { ...AMERICANO.options, ice: ['n'] } }] })
    expect(one.lines).toMatchObject([{ quantity: 2, unitPriceWon: 4000, lineAmountWon: 8000, optionLabels: expect.any(Array) }])
    expect(one).toMatchObject({ totalWon: 8000, itemCount: 2, revision: 2, lastChange: { addedQuantity: 2 } })
  })

  it('고를 수 없는 것은 까닭을 알려 주고 아무것도 바꾸지 않는다', async () => {
    const { k, cart } = await open()
    const add = (line: object) => ({ op: 'ADD' as const, lines: [AMERICANO, { ...AMERICANO, ...line }] })
    expect((await changeFails(k, 'OPTION_REQUIRED', cart, add({ options: { size: ['m'] } }))).errors).toMatchObject([{ field: 'lines[1].options.temp' }])
    await changeFails(k, 'OPTION_UNAVAILABLE', cart, add({ options: { temp: ['lava'], size: ['m'] } }))
    await changeFails(k, 'NOT_FOUND', cart, add({ itemId: 'nothing' }))
    await changeFails(k, 'INVALID_REQUEST', cart, add({ quantity: 21 }))
    await changeFails(k, 'QUANTITY_LIMIT', cart, { op: 'ADD', lines: [{ ...AMERICANO, quantity: 15 }, { ...AMERICANO, quantity: 15 }] })
    expect(await k.call('GET', `/v1/carts/${cart.cartId}`)).toMatchObject({ revision: 1, lines: [] })
  })

  it('메뉴마다 정한 개수까지만 담고, 안내에도 그 개수를 쓴다', async () => {
    await publish('burger', 'cola', { maxQuantity: 3 })
    const { k, cart } = await open('burger'), add = (quantity: number) => ({ op: 'ADD' as const, lines: [{ itemId: 'cola', options: {}, quantity }] })
    const message = '한 번에 3개까지 담을 수 있어요.'
    const first = await changeFails(k, 'QUANTITY_LIMIT', cart, add(4))
    expect(first).toMatchObject({ message, errors: [{ field: 'lines[0].quantity' }] })
    expect(first).not.toHaveProperty('maxQuantity')

    /* 이미 담은 줄에 더할 때와 수량을 바로 고칠 때도 같다 */
    const full = await change(k, cart, add(3)), body = command(add(1), full.revision)
    const more = () => k.fails('QUANTITY_LIMIT', 'POST', `/v1/carts/${cart.cartId}/commands`, body, { key: body.actionId })
    expect(await more()).toMatchObject({ message })
    expect(await more(), '같은 요청을 다시 보내도 같은 안내').toMatchObject({ message })
    expect(await changeFails(k, 'QUANTITY_LIMIT', full, { op: 'SET_QUANTITY', lineId: full.lines[0]!.lineId, quantity: 4 })).toMatchObject({ message })
  })

  it('손님이 본 것과 다르면 바꾸지 않고 지금 버전을 알려 준다', async () => {
    const { k, cart } = await open(), now = await change(k, cart, { op: 'ADD', lines: [AMERICANO] })
    expect((await changeFails(k, 'CART_CHANGED', cart, { op: 'CLEAR' })).currentRevision).toBe(now.revision)
  })

  it('수량, 선택, 일부만 바꾸기, 빼기, 먹고 가기', async () => {
    const { k, cart } = await open()
    let c = await change(k, cart, { op: 'ADD', lines: [{ ...AMERICANO, quantity: 2 }] })
    const lineId = c.lines[0]!.lineId
    c = await change(k, c, { op: 'SET_OPTIONS', lineId, options: HOT.options, applyQuantity: 1 })
    expect(c.lines.map(l => [l.quantity, l.options.temp])).toEqual([[1, ['ice']], [1, ['hot']]])
    c = await change(k, c, { op: 'SET_OPTIONS', lineId, options: HOT.options })
    expect(c.lines).toMatchObject([{ quantity: 2, options: HOT.options }])
    c = await change(k, c, { op: 'SET_QUANTITY', lineId: c.lines[0]!.lineId, quantity: 5 })
    expect(c.totalWon).toBe(5 * 3500)
    c = await change(k, c, { op: 'SET_FULFILLMENT', fulfillment: 'DINE_IN' })
    expect(c.fulfillment).toBe('DINE_IN')
    c = await change(k, c, { op: 'REMOVE', lineId: c.lines[0]!.lineId })
    expect(c).toMatchObject({ lines: [], totalWon: 0 })
    await changeFails(k, 'NOT_FOUND', c, { op: 'REMOVE', lineId })
  })

  it('되돌리기', async () => {
    const { k, cart } = await open()
    let c = await change(k, cart, { op: 'ADD', lines: [AMERICANO] })
    c = await change(k, c, { op: 'ADD', lines: [{ ...AMERICANO, quantity: 2 }] })
    const added = c.lastChange!.actionId
    c = await change(k, c, { op: 'UNDO', undoOf: added })
    expect(c.lines).toMatchObject([{ quantity: 1 }])
    await changeFails(k, 'UNDO_CONFLICT', c, { op: 'UNDO', undoOf: added })

    c = await change(k, c, { op: 'ADD', lines: [HOT] })
    const full = c.lines
    c = await change(k, c, { op: 'CLEAR' })
    const cleared = c.lastChange!.actionId
    c = await change(k, c, { op: 'UNDO', undoOf: cleared })
    expect(c.lines).toEqual(full)

    c = await change(k, c, { op: 'MANY', commands: [{ op: 'REMOVE', lineId: full[0]!.lineId }, { op: 'SET_QUANTITY', lineId: full[1]!.lineId, quantity: 3 }] })
    const many = c.lastChange!.actionId
    c = await change(k, c, { op: 'SET_QUANTITY', lineId: full[1]!.lineId, quantity: 4 })
    await changeFails(k, 'UNDO_CONFLICT', c, { op: 'UNDO', undoOf: many })
  })
})

describe('주문 만들기', () => {
  it('같은 장바구니로 다시 누르면 같은 주문을 준다', async () => {
    const k = await kiosk(), { session, cart, order } = await ordered(k)
    const again = await k.raw<Order>('POST', '/v1/orders', orderBody(session, cart))
    expect(again.status).toBe(200)
    expect(again.body.orderId).toBe(order.orderId)
    const dineIn = await k.raw<Order>('POST', '/v1/orders', { ...orderBody(session, cart), fulfillment: 'DINE_IN' })
    expect(dineIn.status).toBe(201)
    expect(await k.call('GET', `/v1/orders/${order.orderId}`)).toMatchObject({ status: 'CANCELLED' })
  })

  it('비었거나 손님이 본 금액이 다르면 만들지 않는다', async () => {
    const { k, session, cart } = await open()
    await k.fails('EMPTY_CART', 'POST', '/v1/orders', { ...orderBody(session, cart), expectedTotalWon: 100 })
    const c = await change(k, cart, { op: 'ADD', lines: [AMERICANO] })
    await k.fails('QUOTE_CHANGED', 'POST', '/v1/orders', { ...orderBody(session, c), expectedTotalWon: 100 })
    await k.fails('CART_CHANGED', 'POST', '/v1/orders', { ...orderBody(session, c), expectedRevision: 1 })
  })

  it('품절: 담은 줄에 표시하고, 주문은 막고, 때가 되면 풀린다', async () => {
    const t = await tablet('burger'), s = await staff(t), k = await kiosk('burger'), feed = await k.listen('burger'), session = await start(k, 'burger')
    const cart = await change(k, { cartId: session.cartId, revision: 1 }, { op: 'ADD', lines: [{ itemId: 'cola', options: {}, quantity: 1 }] })
    await k.fails('FORBIDDEN', 'PUT', '/v1/stores/burger/stock/item%3Acola', { soldOut: true })
    await s.fails('NOT_FOUND', 'PUT', '/v1/stores/burger/stock/item%3Anothing', { soldOut: true })
    const sold = await s.call<Stock>('PUT', '/v1/stores/burger/stock/item%3Acola', { soldOut: true })
    expect(sold).toMatchObject({ targetKey: 'item:cola', soldOut: true, until: expect.stringMatching(/T20:00:00.000Z$/) })
    /* 세트 음료의 콜라도 같이 품절이 된다 */
    await feed.waitFor('stock.changed', e => e.data.targetKey === 'option:drink:cola')
    expect((await k.call<Catalog>('GET', session.catalogUrl)).stock!.map((x: Stock) => x.targetKey)).toEqual(['item:cola', 'option:drink:cola'])

    expect(await k.call('GET', `/v1/carts/${cart.cartId}`)).toMatchObject({ lines: [{ soldOut: true }], totalWon: cart.totalWon })
    await changeFails(k, 'SOLD_OUT', cart, { op: 'ADD', lines: [{ itemId: 'cola', options: {}, quantity: 1 }] })
    expect((await k.fails('SOLD_OUT', 'POST', '/v1/orders', orderBody(session, cart))).diffs).toMatchObject([{ reason: 'SOLD_OUT', afterWon: null }])

    await pass(Date.parse(sold.until!) - Date.now() + 1, 'burger')
    await k.login()
    expect(await k.call('GET', '/v1/stores/burger/stock')).toEqual({ stock: [] })
  })

  it('주문을 만든 뒤 품절되면 결제를 시작하지 않는다', async () => {
    const t = await tablet(), s = await staff(t), k = await kiosk(), { order } = await ordered(k)
    await s.call('PUT', '/v1/stores/coffee/stock/item%3Aame', { soldOut: true, until: null })
    await k.fails('SOLD_OUT', 'POST', `/v1/orders/${order.orderId}/payments`, { method: 'TERMINAL_CARD', expectedAmountWon: order.totalWon })
    expect(await s.call('PUT', '/v1/stores/coffee/stock/item%3Aame', { soldOut: false })).toEqual({ targetKey: 'item:ame', soldOut: false, until: null })
  })

  it('고르는 사이 메뉴판이 바뀌면 달라진 것을 보여 주고 다시 확인받는다', async () => {
    const k = await kiosk('korean'), session = await start(k, 'korean'), catalog = await k.call<Catalog>('GET', session.catalogUrl)
    const item = catalog.items.find(i => i.active && !i.groupIds.length)!
    const cart = await change(k, { cartId: session.cartId, revision: 1 }, { op: 'ADD', lines: [{ itemId: item.itemId, options: {}, quantity: 2 }] })
    await publish('korean', item.itemId, { priceWon: item.priceWon + 500 })
    const e = await k.fails('QUOTE_CHANGED', 'POST', '/v1/orders', orderBody(session, cart))
    expect(e.diffs).toMatchObject([{ reason: 'PRICE_CHANGED', beforeWon: cart.totalWon, afterWon: cart.totalWon + 1000 }])
    const fresh = await k.call<any>('GET', `/v1/carts/${cart.cartId}`)
    expect(fresh).toMatchObject({ revision: e.currentRevision, totalWon: cart.totalWon + 1000 })
    expect(await k.call('POST', '/v1/orders', orderBody(session, fresh))).toMatchObject({ totalWon: fresh.totalWon })

    await publish('korean', item.itemId, { active: false })
    const again = await change(k, fresh, { op: 'SET_FULFILLMENT', fulfillment: 'DINE_IN' })
    expect((await k.fails('MENU_CHANGED', 'POST', '/v1/orders', orderBody(session, again))).diffs).toMatchObject([{ reason: 'ITEM_REMOVED' }])
  })
})
