// 여러 번 눌러도, 결과를 몰라도, 늦게 와도 돈과 주문이 어긋나지 않는지
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Order, PaymentAttempt } from '../src/generated/schema'
import { newId } from '../src/lib/ids'
import { AMERICANO, approval, callStaff, change, changeFails, command, hub, kiosk, orderBody, ordered, paid, pass, pay, query, report, start } from './lib/world'

const SECOND = 1000, MINUTE = 60 * SECOND
const ten = <T>(fn: () => Promise<T>) => Promise.all(Array.from({ length: 10 }, fn))
const conflicts = () => query<{ kind: string; attempt_id: string; terminal_id: string; status: string }>('SELECT * FROM payment_conflicts ORDER BY received_at, rowid')
const attemptsOf = (o: Order) => query<{ status: string }>(`SELECT status FROM payment_attempts WHERE order_id = '${o.orderId}'`)

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }) })
afterEach(() => { vi.useRealTimers() })

describe('같은 요청이 여러 번 온다', () => {
  it('같은 키로 열 번 보내면 결과는 하나다', async () => {
    const k = await kiosk(), s = await start(k), add = command({ op: 'ADD', lines: [AMERICANO] }, 1)
    const carts = await ten(() => k.call<any>('POST', `/v1/carts/${s.cartId}/commands`, add, { key: add.actionId }))
    expect(new Set(carts.map(c => JSON.stringify(c))).size).toBe(1)
    expect(carts[0].itemCount).toBe(1)

    const orders = await ten(() => k.raw<Order>('POST', '/v1/orders', orderBody(s, carts[0]), { key: `order-${s.sessionId}` }))
    expect(new Set(orders.map(o => o.body.orderId)).size).toBe(1)
    expect(orders.every(o => o.status === 201)).toBe(true)
    const order = orders[0]!.body, body = { method: 'TERMINAL_CARD', expectedAmountWon: order.totalWon }
    const attempts = await ten(() => k.call<PaymentAttempt>('POST', `/v1/orders/${order.orderId}/payments`, body, { key: `pay-${order.orderId}` }))
    expect(new Set(attempts.map(a => a.attemptId)).size).toBe(1)

    const ok = approval(attempts[0]!)
    await ten(() => report(k, attempts[0]!, ok))
    expect(await query(`SELECT seq FROM events WHERE type = 'order.paid' AND entity_id = '${order.orderId}'`)).toHaveLength(1)
    expect(await conflicts()).toEqual([])
  })

  it('키가 다른 결제 요청 열 개가 동시에 와도 하나만 시작된다', async () => {
    const k = await kiosk(), { order } = await ordered(k)
    const replies = await ten(() => k.raw('POST', `/v1/orders/${order.orderId}/payments`, { method: 'TERMINAL_CARD', expectedAmountWon: order.totalWon }))
    expect(replies.filter(r => r.status === 202)).toHaveLength(1)
    expect(replies.filter(r => r.status === 409)).toHaveLength(9)
    expect(await attemptsOf(order)).toHaveLength(1)
  })

  it('코드가 틀려도 데이터베이스가 두 번째 결제를 막는다', async () => {
    const k = await kiosk(), { order } = await paid(k)
    await expect(query(`INSERT INTO payment_attempts (attempt_id, order_id, method, status, revision, amount_won, created_at) VALUES ('att_x', '${order.orderId}', 'CASH', 'AWAITING_CASH', 1, 100, 0)`))
      .rejects.toThrow(/UNIQUE/)
  })

  it('같은 키에 다른 내용이면 KEY_REUSED, 거절도 같은 답으로 기억한다', async () => {
    const k = await kiosk(), { order } = await ordered(k), url = `/v1/orders/${order.orderId}/payments`, card = { method: 'TERMINAL_CARD', expectedAmountWon: order.totalWon }
    const a = await k.call<PaymentAttempt>('POST', url, card, { key: 'payment-key-number-1' })
    await k.fails('KEY_REUSED', 'POST', url, { ...card, method: 'CASH' }, { key: 'payment-key-number-1' })
    await k.fails('PAYMENT_IN_PROGRESS', 'POST', url, card, { key: 'payment-key-number-2' })
    await k.call('POST', `${url}/${a.attemptId}/cancel`, { reason: 'BACK' })
    await k.fails('PAYMENT_IN_PROGRESS', 'POST', url, card, { key: 'payment-key-number-2' })
    expect(await k.call('POST', url, card, { key: 'payment-key-number-3' })).toMatchObject({ status: 'AWAITING_CARD' })
  })

  it('하루가 지나면 기억을 지운다', async () => {
    const k = await kiosk()
    await start(k)
    expect((await query<{ n: number }>('SELECT COUNT(*) AS n FROM command_receipts'))[0]!.n).toBeGreaterThan(0)
    await pass(26 * 60 * MINUTE)
    expect(await query('SELECT COUNT(*) AS n FROM command_receipts')).toEqual([{ n: 0 }])
  })
})

describe('결과를 모르는 결제', () => {
  it('30초가 지나면 모름이 되고, 저절로 실패하지 않으며, 새 결제를 막는다', async () => {
    const k = await kiosk(), { order, cart } = await ordered(k), a = await pay(k, order), url = `/v1/orders/${order.orderId}/payments`
    await report(k, a, { result: 'CARD_READ', amountWon: a.amountWon, terminalId: a.terminalId })
    await k.fails('CARD_ALREADY_READ', 'POST', `${url}/${a.attemptId}/cancel`, { reason: 'BACK' })
    await pass(29 * SECOND)
    expect(await k.call('GET', `${url}/${a.attemptId}`)).toMatchObject({ status: 'PROCESSING', nextInquiryAt: null })
    await pass(SECOND)
    const lost = await k.call<PaymentAttempt>('GET', `${url}/${a.attemptId}`)
    expect(lost.status).toBe('UNKNOWN')
    expect(Date.parse(lost.nextInquiryAt!) - Date.now()).toBeLessThanOrEqual(2 * SECOND)

    await pass(10 * MINUTE)
    expect(await k.call('GET', `${url}/${a.attemptId}`)).toMatchObject({ status: 'UNKNOWN' })
    for (const method of ['TERMINAL_CARD', 'CASH']) await k.fails('PAYMENT_IN_PROGRESS', 'POST', url, { method, expectedAmountWon: order.totalWon })
    await changeFails(k, 'PAYMENT_IN_PROGRESS', cart, { op: 'CLEAR' })
    await k.fails('PAYMENT_IN_PROGRESS', 'POST', `/v1/orders/${order.orderId}/cancel`, { reason: 'LEFT' })

    /* 단말기가 '그런 거래는 없었다'고 답해야만 풀린다 */
    expect(await report(k, a, { result: 'NOT_FOUND', amountWon: a.amountWon, terminalId: a.terminalId })).toMatchObject({ status: 'FAILED' })
    expect(await pay(k, order)).toMatchObject({ status: 'AWAITING_CARD' })
  })

  it('손님이 떠난 뒤에 승인이 확인되면 주문은 그대로 이어진다', async () => {
    const k = await kiosk(), { order, session } = await ordered(k), a = await pay(k, order)
    await report(k, a, { result: 'NO_RESULT', amountWon: a.amountWon, terminalId: a.terminalId })
    await k.call('DELETE', `/v1/sessions/${session.sessionId}?reason=HOME`)
    expect(await k.call('GET', `/v1/orders/${order.orderId}`)).toMatchObject({ status: 'PAYMENT_PENDING', payment: { status: 'UNKNOWN' } })
    await start(k)
    expect(await report(k, a, approval(a))).toMatchObject({ status: 'SUCCEEDED' })
    expect(await k.call('GET', `/v1/orders/${order.orderId}`)).toMatchObject({ status: 'ACCEPTANCE_PENDING' })
  })

  it('손님이 떠난 뒤에 실패로 밝혀지면 주문도 닫는다', async () => {
    const k = await kiosk(), { order, session } = await ordered(k), a = await pay(k, order)
    await report(k, a, { result: 'NO_RESULT', amountWon: a.amountWon, terminalId: a.terminalId })
    await k.call('DELETE', `/v1/sessions/${session.sessionId}?reason=HOME`)
    await report(k, a, { result: 'DECLINED', amountWon: a.amountWon, terminalId: a.terminalId, declineCode: 'LIMIT' })
    expect(await k.call('GET', `/v1/orders/${order.orderId}`)).toMatchObject({ status: 'CANCELLED', payment: { status: 'FAILED', declineCode: 'LIMIT' } })
  })
})

describe('맞지 않는 승인은 저절로 고치지 않고 적어 둔다', () => {
  it('취소한 뒤에 온 승인, 다른 금액, 다른 주문에 쓴 거래번호', async () => {
    const k = await kiosk(), one = await ordered(k), a = await pay(k, one.order), before = (await conflicts()).length
    await k.call('POST', `/v1/orders/${a.orderId}/payments/${a.attemptId}/cancel`, { reason: 'BACK' })
    const late = approval(a)
    for (let i = 0; i < 3; i++) expect(await report(k, a, late)).toMatchObject({ status: 'CANCELLED' })
    expect(await k.call('GET', `/v1/orders/${a.orderId}`)).toMatchObject({ status: 'PAYMENT_PENDING' })

    const b = await pay(k, one.order), good = approval(b)
    expect(await report(k, b, approval(b, { amountWon: 400 }))).toMatchObject({ status: 'AWAITING_CARD' })
    expect(await report(k, b, good)).toMatchObject({ status: 'SUCCEEDED' })

    const two = await ordered(k), c = await pay(k, two.order)
    expect(await report(k, c, approval(c, { terminalTxId: good.terminalTxId }))).toMatchObject({ status: 'AWAITING_CARD' })
    expect((await conflicts()).slice(before).map(c => c.kind)).toEqual(['LATE_APPROVAL', 'AMOUNT_MISMATCH', 'DUPLICATE_TX'])
  })

  it('시작한 단말기가 아닌 곳의 결과로는 결제가 되지도 끝나지도 않는다', async () => {
    const k = await kiosk(), { order } = await ordered(k), a = await pay(k, order)
    for (const result of ['CARD_READ', 'DECLINED', 'NO_RESULT', 'NOT_FOUND', 'TIMEOUT', 'APPROVED']) {
      expect(await report(k, a, { ...approval(a), result, terminalId: 't99' }), result).toMatchObject({ status: 'AWAITING_CARD', terminalId: a.terminalId })
    }
    expect((await conflicts()).filter(c => c.attempt_id === a.attemptId)).toMatchObject([{ kind: 'TERMINAL_MISMATCH', terminal_id: 't99', status: 'OPEN' }])
    expect(await report(k, a, approval(a))).toMatchObject({ status: 'SUCCEEDED' })
  })

  it('까닭이 겹치면 거래번호 → 늦은 승인 → 단말기 → 금액 순서로 하나만 적는다', async () => {
    const k = await kiosk(), one = await ordered(k), a = await pay(k, one.order), used = approval(a)
    await report(k, a, used)
    const two = await ordered(k), b = await pay(k, two.order), wrong = { amountWon: 400 }
    const kinds = async () => (await conflicts()).filter(c => c.attempt_id === b.attemptId).map(c => c.kind)
    await report(k, b, approval(b, wrong))
    await report(k, b, approval(b, { ...wrong, terminalId: 't99' }))
    expect(await report(k, b, approval(b, { ...wrong, terminalTxId: used.terminalTxId }))).toMatchObject({ status: 'AWAITING_CARD' })
    await k.call('POST', `/v1/orders/${b.orderId}/payments/${b.attemptId}/cancel`, { reason: 'BACK' })
    await report(k, b, approval(b, { ...wrong, terminalId: 't98' }))
    expect(await kinds()).toEqual(['AMOUNT_MISMATCH', 'TERMINAL_MISMATCH', 'DUPLICATE_TX', 'LATE_APPROVAL'])
  })

  it('전체 카드번호는 받지 않고, 어디에도 남기지 않는다', async () => {
    const k = await kiosk(), { order } = await ordered(k), a = await pay(k, order), url = `/v1/orders/${a.orderId}/payments/${a.attemptId}/result`
    const e = await k.fails('INVALID_REQUEST', 'POST', url, approval(a, { maskedPan: '1234-5678-9012-3456' }), { key: 'same-key-for-approval' })
    expect(JSON.stringify(e)).not.toContain('9012')
    /* 가려서 같은 키로 다시 보낼 수 있다 */
    expect(await k.call('POST', url, approval(a), { key: 'same-key-for-approval' })).toMatchObject({ status: 'SUCCEEDED' })
  })

  it('가린 모양이 아니면 거절하고, 번호를 모르면 null 로 받는다', async () => {
    const k = await kiosk(), { order } = await ordered(k), a = await pay(k, order), url = `/v1/orders/${a.orderId}/payments/${a.attemptId}/result`
    for (const maskedPan of ['', '7890', '1234-5678-****-3456', '1234-567*-****-3456', '1234-56**-****-34567', '****-****-***2-3456']) {
      expect((await k.fails('INVALID_REQUEST', 'POST', url, approval(a, { maskedPan }))).errors, maskedPan).toMatchObject([{ field: 'maskedPan' }])
    }
    expect(await k.call('GET', `/v1/orders/${order.orderId}`)).toMatchObject({ status: 'PAYMENT_PENDING', payment: { status: 'AWAITING_CARD' } })
    expect(await report(k, a, approval(a, { maskedPan: null }))).toMatchObject({ status: 'SUCCEEDED', maskedPan: null })
  })
})

describe('카드를 대기 전', () => {
  it('거절되면 다시 낼 수 있고, 시간이 지나면 시도만 끝난다', async () => {
    const k = await kiosk(), { order } = await ordered(k), a = await pay(k, order)
    expect(await report(k, a, { result: 'DECLINED', amountWon: a.amountWon, terminalId: a.terminalId, declineCode: 'LIMIT' })).toMatchObject({ status: 'FAILED', declineCode: 'LIMIT' })
    const b = await pay(k, order)
    expect(await report(k, b, { result: 'TIMEOUT', amountWon: b.amountWon, terminalId: b.terminalId })).toMatchObject({ status: 'CANCELLED' })
    const c = await pay(k, order)
    expect(await report(k, c, approval(c))).toMatchObject({ status: 'SUCCEEDED' })
    await k.fails('ALREADY_PAID', 'POST', `/v1/orders/${order.orderId}/payments`, { method: 'CASH', expectedAmountWon: order.totalWon })
    await k.fails('ALREADY_PAID', 'POST', `/v1/orders/${order.orderId}/payments/${c.attemptId}/cancel`, { reason: 'BACK' })
    await k.fails('ALREADY_PAID', 'POST', `/v1/orders/${order.orderId}/cancel`, { reason: 'LEFT' })
  })

  it('메뉴를 바꾸러 가면 그 주문은 닫히고 새 금액으로 다시 만든다', async () => {
    const k = await kiosk(), { order, cart, session } = await ordered(k), a = await pay(k, order)
    await changeFails(k, 'PAYMENT_IN_PROGRESS', cart, { op: 'CLEAR' })
    await k.call('POST', `/v1/orders/${a.orderId}/payments/${a.attemptId}/cancel`, { reason: 'CART_CHANGED' })
    expect(await k.call('GET', `/v1/orders/${order.orderId}`)).toMatchObject({ status: 'CANCELLED' })
    const more = await change(k, cart, { op: 'ADD', lines: [AMERICANO] })
    const again = await k.call<Order>('POST', '/v1/orders', orderBody(session, more))
    expect(again.orderId).not.toBe(order.orderId)
    expect(again.totalWon).toBe(order.totalWon * 2)
  })

  it('현금을 기다리다 30분이 지나면 세션, 주문, 도움 요청이 함께 닫힌다', async () => {
    const k = await kiosk(), { order, cart } = await ordered(k)
    await pay(k, order, 'CASH')
    await pass(30 * MINUTE + SECOND)
    await k.login()
    expect(await k.call('GET', `/v1/orders/${order.orderId}`)).toMatchObject({ status: 'CANCELLED', payment: { status: 'CANCELLED' } })
    expect(await query(`SELECT status FROM help_requests WHERE order_id = '${order.orderId}'`)).toEqual([{ status: 'DONE' }])
    await k.fails('SESSION_EXPIRED', 'GET', `/v1/carts/${cart.cartId}`)
  })
})

it('자리로 가져다 달라고 하면 나왔을 때도 받을 곳이 그 자리다', async () => {
  const k = await kiosk(), { order } = await paid(k)
  expect((await callStaff(k, { kind: 'BRING', step: 'DONE', orderId: order.orderId, itemCount: 1 })).status).toBe(201)
  await hub().run({ storeId: 'coffee', op: 'acceptOrder', actor: { kind: 'DEVICE', id: newId('dev', 0), storeId: 'coffee', deviceKind: 'STAFF_TABLET', label: '', terminalId: null, paused: false, exp: 0 },
    client: 'manager/1.0.0', params: { orderId: order.orderId }, query: {}, body: {}, idempotency: null })
  expect((await k.call<Order>('GET', `/v1/orders/${order.orderId}`)).ticket!.counter).toBe(`${k.label} 옆`)
})
