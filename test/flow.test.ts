// 메인 흐름: 메뉴 고르기 → 담기 → 결제 → 번호 → 나왔어요 → 가져가기
import { describe, expect, it } from 'vitest'
import type { Board, Catalog, Order, Receipt } from '../src/generated/schema'
import { accept, AMERICANO, approval, change, display, kiosk, move, orderBody, pay, report, staff, start, tablet } from './lib/world'

describe('메뉴를 고르고 담고 결제한다', () => {
  it('카드로 내고 번호를 받아 가져간다', async () => {
    const k = await kiosk(), t = await tablet(), s = await staff(t), screen = await display()
    const kioskFeed = await k.listen('coffee'), staffFeed = await t.listen('coffee'), boardFeed = await screen.listen('coffee')
    expect((await kioskFeed.waitFor('snapshot')).data.role).toBe('KIOSK')

    const session = await start(k)
    const catalog = await k.call<Catalog>('GET', session.catalogUrl)
    expect(catalog.items.length).toBeGreaterThan(5)
    expect(catalog.photos[0]!.url400).toMatch(/^https:/)
    await k.call('GET', session.layoutUrl)

    let cart = await change(k, { cartId: session.cartId, revision: session.cartRevision }, { op: 'ADD', lines: [AMERICANO] })
    cart = await change(k, cart, { op: 'ADD', lines: [AMERICANO] })
    expect(cart.lines).toHaveLength(1)
    expect(cart.lines[0]).toMatchObject({ itemId: 'ame', quantity: 2, soldOut: false })
    expect(cart.totalWon).toBe(cart.lines[0]!.unitPriceWon * 2)

    const order = await k.call<Order>('POST', '/v1/orders', orderBody(session, cart))
    expect(order).toMatchObject({ status: 'PAYMENT_PENDING', totalWon: cart.totalWon, ticket: null, payment: null })

    const attempt = await pay(k, order)
    expect(attempt).toMatchObject({ status: 'AWAITING_CARD', amountWon: order.totalWon, terminalId: k.terminalId })
    expect(await report(k, attempt, { result: 'CARD_READ', amountWon: order.totalWon, terminalId: k.terminalId })).toMatchObject({ status: 'PROCESSING' })
    expect(await report(k, attempt, approval(attempt))).toMatchObject({ status: 'SUCCEEDED', approvalNo: '12345678' })

    /* 돈을 냈지만 매장이 받기 전에는 번호가 없다 */
    expect(await k.call('GET', `/v1/orders/${order.orderId}`)).toMatchObject({ status: 'ACCEPTANCE_PENDING', ticket: null })
    const paidEvent = await staffFeed.waitFor('order.paid')
    expect(paidEvent.data).toMatchObject({ orderId: order.orderId, totalWon: order.totalWon })
    expect(kioskFeed.of('order.paid')).toEqual([])

    const accepted = await t.call<Order>('POST', `/v1/orders/${order.orderId}/acceptance`, { revision: paidEvent.revision })
    expect(accepted).toMatchObject({ status: 'ACCEPTED', ticket: { number: 101, counter: null } })
    expect((await kioskFeed.waitFor('order.accepted')).data.number).toBe(101)
    /* 같은 답을 또 보내도 번호는 그대로다 */
    expect((await accept(t, accepted)).ticket!.number).toBe(101)

    const receipt = await k.call<Receipt>('GET', `/v1/orders/${order.orderId}/receipt`)
    expect(receipt.supplyWon + receipt.vatWon).toBe(order.totalWon)
    expect(receipt.maskedPan).toBe('1234-56**-****-7890')

    const ready = await move(s, accepted, 'READY')
    expect(ready.ticket).toEqual({ number: 101, counter: '2번 창구' })
    await boardFeed.waitFor('order.ready')
    expect(await screen.call<Board>('GET', '/v1/stores/coffee/board')).toMatchObject({ preparing: [], ready: [{ number: 101, counter: '2번 창구' }], waiting: [] })
    const recalled = await s.call<Order>('POST', `/v1/orders/${order.orderId}/recalls`, { expectedRevision: ready.revision })
    expect(recalled.recallCount).toBe(1)
    expect(await move(s, recalled, 'PICKED_UP')).toMatchObject({ status: 'PICKED_UP' })
    expect(await screen.call<Board>('GET', '/v1/stores/coffee/board')).toEqual({ preparing: [], ready: [], waiting: [] })
    await k.call('DELETE', `/v1/sessions/${session.sessionId}?reason=DONE`)
  })

  it('현금을 고르면 직원을 부르고, 직원이 받으면 끝난다', async () => {
    const k = await kiosk(), t = await tablet(), s = await staff(t), feed = await k.listen('coffee')
    const session = await start(k), cart = await change(k, { cartId: session.cartId, revision: 1 }, { op: 'ADD', lines: [AMERICANO] })
    const order = await k.call<Order>('POST', '/v1/orders', orderBody(session, cart)), attempt = await pay(k, order, 'CASH')
    expect(attempt.status).toBe('AWAITING_CASH')
    const { helpRequests } = await t.call<{ helpRequests: { helpId: string; kind: string; amountWon: number; orderId: string }[] }>('GET', '/v1/stores/coffee/help-requests')
    expect(helpRequests).toMatchObject([{ kind: 'CASH', amountWon: order.totalWon, orderId: order.orderId }])

    const url = `/v1/orders/${order.orderId}/payments/${attempt.attemptId}/cash-received`
    await k.fails('FORBIDDEN', 'POST', url, { receivedWon: 10000 })
    await s.fails('INVALID_REQUEST', 'POST', url, { receivedWon: order.totalWon - 100 })
    expect(await s.call('POST', url, { receivedWon: 10000 })).toMatchObject({ attempt: { status: 'SUCCEEDED' }, changeWon: 10000 - order.totalWon })
    await feed.waitFor('payment.changed', e => e.data.status === 'SUCCEEDED')
    expect(await t.call('GET', '/v1/stores/coffee/help-requests')).toEqual({ helpRequests: [] })
    expect((await k.call<Receipt>('GET', `/v1/orders/${order.orderId}/receipt`)).cardName).toBeNull()
  })

  it('세 매장의 값이 계약의 메뉴판과 같다', async () => {
    for (const [storeId, item] of [['burger', 'burger'], ['korean', 'korean']] as const) {
      const k = await kiosk(storeId), session = await start(k, storeId), catalog = await k.call<Catalog>('GET', session.catalogUrl)
      expect(catalog.storeId, item).toBe(storeId)
      let cart = { cartId: session.cartId, revision: 1, totalWon: 0 }, expected = 0
      for (const i of catalog.items.filter(i => i.active && i.groupIds.every(g => catalog.groups.find(x => x.groupId === g)!.min === 0)).slice(0, 3)) {
        cart = await change(k, cart, { op: 'ADD', lines: [{ itemId: i.itemId, options: {}, quantity: 1 }] })
        expected += i.priceWon
        expect(cart.totalWon).toBe(expected)
      }
      expect(expected).toBeGreaterThan(0)
    }
  })
})
