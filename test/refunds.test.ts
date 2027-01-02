// 환불과 확인이 필요한 결제. 한 번 받은 돈은 한 번만 돌려준다
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Order, PaymentAttempt, PaymentConflict, Refund, StoreSettings } from '../src/generated/schema'
import { accept, approval, Caller, DeviceCaller, ifMatch, kiosk, member, move, ordered, paid, pass, pay, query, report, staff, tablet } from './lib/world'

const SECOND = 1000, MINUTE = 60 * SECOND, PIN = '000000'
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }) })
afterEach(() => { vi.useRealTimers() })

const body = (o: Order, more = {}) => ({ attemptId: o.payment!.attemptId, amountWon: o.totalWon, reason: 'CUSTOMER_REQUEST', pin: PIN, ...more })
const refund = (who: Caller, o: Order, more = {}, key?: string) => who.call<Refund>('POST', `/v1/orders/${o.orderId}/refunds`, body(o, more), key ? { key } : {})
const result = (who: Caller, r: Refund, value: string, more = {}) => who.call<Refund>('POST', `/v1/refunds/${r.refundId}/result`, { result: value, ...more })
const read = (who: Caller, o: Order) => who.call<Order>('GET', `/v1/orders/${o.orderId}`)
interface Unresolved { attempts: PaymentAttempt[]; conflicts: PaymentConflict[]; unaccepted: Order[]; failedRefunds: Refund[] }
const unresolved = (who: Caller, storeId = 'coffee') => who.call<Unresolved>('GET', `/v1/stores/${storeId}/payments/unresolved`)
/** 카드를 읽고 30초 동안 답이 없어 결과를 모르는 주문 */
async function unknown(k: DeviceCaller, storeId = 'coffee') {
  const { order } = await ordered(k, storeId), a = await pay(k, order)
  await report(k, a, approval(a, { result: 'CARD_READ', approvalNo: null, terminalTxId: null }))
  await pass(30 * SECOND, storeId)
  return { order, attempt: a }
}

describe('환불', () => {
  it('점장이 PIN 을 누르면 주문을 취소하고, 결제한 키오스크만 단말기에 취소를 보낸다', async () => {
    const k = await kiosk(), other = await kiosk(), t = await tablet(), manager = await member('MANAGER'), first = await paid(k), order = await accept(t, first.order)
    const heard = await k.listen('coffee'), next = await other.listen('coffee'), desk = await t.listen('coffee')
    const r = await refund(manager, order)
    expect(r).toMatchObject({ status: 'PENDING', amountWon: order.totalWon, reason: 'CUSTOMER_REQUEST', finishedAt: null })
    expect((await heard.waitFor('order.cancelled')).data).toEqual({ orderId: order.orderId, number: order.ticket!.number, reason: 'CUSTOMER_REQUEST' })
    const { terminal } = (await heard.waitFor('refund.changed')).data
    expect(terminal).toMatchObject({ approvalNo: '12345678', approvedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })
    expect((await desk.waitFor('refund.changed')).data.terminal).toBeNull()
    await next.waitFor('snapshot')
    expect(next.of('refund.changed')).toEqual([])
    expect(await read(k, order)).toMatchObject({ status: 'CANCELLED', refund: { status: 'PENDING' } })
    expect((await t.call<{ preparing: number[] }>('GET', '/v1/stores/coffee/board')).preparing).not.toContain(order.ticket!.number)

    expect(await result(k, r, 'REFUNDED', { terminalTxId: 'C1' })).toMatchObject({ status: 'SUCCEEDED', finishedAt: expect.any(String) })
    /* 답을 못 받은 키오스크가 또 올려도 그대로다 */
    expect((await result(k, r, 'REFUNDED', { terminalTxId: 'C1' })).status).toBe('SUCCEEDED')
    expect((await read(manager, order)).refund!.status).toBe('SUCCEEDED')
  })

  it('동시에 여러 번 눌러도 환불은 하나고, 끝난 뒤에도 다시 못 한다', async () => {
    const k = await kiosk(), owner = await member(), manager = await member('MANAGER'), { order } = await paid(k)
    const replies = await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? owner : manager).raw<Refund>('POST', `/v1/orders/${order.orderId}/refunds`, body(order))))
    expect(replies.filter(r => r.status === 202)).toHaveLength(1)
    await result(k, replies.find(r => r.status === 202)!.body, 'REFUNDED')
    await owner.fails('REFUND_IN_PROGRESS', 'POST', `/v1/orders/${order.orderId}/refunds`, body(order))
    expect(await query(`SELECT 1 FROM refunds WHERE order_id = '${order.orderId}'`)).toHaveLength(1)
  })

  it('답을 못 받아 같은 요청을 다시 보내면 같은 환불을 준다', async () => {
    const manager = await member('MANAGER'), { order } = await paid(await kiosk()), key = 'refund-key-0000001'
    expect(await refund(manager, order, {}, key)).toEqual(await refund(manager, order, {}, key))
  })

  it('PIN 이 틀리거나, 직원이거나, 금액이 다르면 하지 않는다', async () => {
    const t = await tablet(), manager = await member('MANAGER'), { order } = await paid(await kiosk()), url = `/v1/orders/${order.orderId}/refunds`
    await (await staff(t)).fails('FORBIDDEN', 'POST', url, body(order))
    await manager.fails('PIN_REJECTED', 'POST', url, body(order, { pin: '111111' }))
    await manager.fails('INVALID_REQUEST', 'POST', url, body(order, { amountWon: order.totalWon - 100 }))
    expect((await read(manager, order)).status).toBe('ACCEPTANCE_PENDING')
    await (await member('MANAGER')).fails('NOT_FOUND', 'POST', url, body(order, { attemptId: 'att_00000000000000000000000000' }))
  })

  /* 체험 매장의 영업일은 새벽 5시에 바뀐다 */
  const at = (kst: string) => vi.setSystemTime(Date.parse(`${kst}+09:00`))
  /** 밤 11시에 주문해 바로 건네 드렸다 */
  async function handed(method: 'CARD' | 'CASH' = 'CARD') {
    at('2027-04-01T23:00:00')
    const k = await kiosk(), t = await tablet(), manager = await member('MANAGER')
    let order: Order
    if (method === 'CARD') order = (await paid(k)).order
    else {
      const o = await ordered(k), a = await pay(k, o.order, 'CASH')
      await (await staff(t)).call('POST', `/v1/orders/${o.order.orderId}/payments/${a.attemptId}/cash-received`, { receivedWon: 10000 })
      order = await read(k, o.order)
    }
    return { k, t, order: await move(manager, await move(manager, await accept(t, order), 'READY'), 'PICKED_UP') }
  }

  it('건네 드린 주문도 주문한 영업일이 끝나기 전까지 돌려준다', async () => {
    const { k, order } = await handed()
    at('2027-04-02T04:59:59')
    const manager = await member('MANAGER'), heard = await (await k.login()).listen('coffee'), before = await manager.call<{ refundedWon: number; cancelled: number }>('GET', '/v1/stores/coffee/reports/daily?businessDate=2027-04-01')
    const r = await refund(manager, order)
    expect((await heard.waitFor('order.cancelled')).data).toMatchObject({ orderId: order.orderId, number: order.ticket!.number })
    expect((await heard.waitFor('refund.changed')).data.terminal).toMatchObject({ approvalNo: '12345678' })
    expect(await read(manager, order)).toMatchObject({ status: 'CANCELLED', refund: { status: 'PENDING' } })
    await manager.fails('REFUND_IN_PROGRESS', 'POST', `/v1/orders/${order.orderId}/refunds`, body(order))
    await result(k, r, 'REFUNDED')
    expect(await manager.call('GET', '/v1/stores/coffee/reports/daily?businessDate=2027-04-01')).toMatchObject({ cancelled: before.cancelled + 1, refundedWon: before.refundedWon + order.totalWon })
  })

  it('영업일이 지나면 건네 드린 주문은 돌려주지 않는다. 그 전에 한 환불이 거절된 것은 다시 한다', async () => {
    const late = await handed(), failed = await handed()
    await result(failed.k, await refund(await member('MANAGER'), failed.order), 'REJECTED')
    at('2027-04-02T05:00:00')
    const manager = await member('MANAGER')
    await manager.fails('REFUND_CLOSED', 'POST', `/v1/orders/${late.order.orderId}/refunds`, body(late.order))
    expect((await read(manager, late.order)).status).toBe('PICKED_UP')
    expect(await refund(manager, failed.order)).toMatchObject({ status: 'PENDING' })
  })

  it('영업일이 바뀌는 시각을 늦춰도 방금 건넨 주문은 돌려준다', async () => {
    at('2027-04-02T05:30:00')
    const t = await tablet(), manager = await member('MANAGER'), owner = await member(), { order } = await paid(await kiosk())
    const done = await move(manager, await move(manager, await accept(t, order), 'READY'), 'PICKED_UP')
    const begin = async (businessDayStart: string) => {
      const s = await owner.call<StoreSettings>('GET', '/v1/stores/coffee/settings')
      await owner.call('PUT', '/v1/stores/coffee/settings', { ...s, businessDayStart }, ifMatch(s.revision))
    }
    await begin('06:00')
    expect(await refund(manager, done)).toMatchObject({ status: 'PENDING' })
    await begin('05:00')
  })

  it('아직 건네지 않은 주문은 영업일이 지나도 돌려준다', async () => {
    at('2027-04-01T23:00:00')
    const { order } = await paid(await kiosk())
    at('2027-04-02T05:00:00')
    expect(await refund(await member('MANAGER'), order)).toMatchObject({ status: 'PENDING' })
  })

  it('건네 드린 현금 주문은 직원이 돌려주고 끝낸다', async () => {
    const { t, order } = await handed('CASH'), r = await refund(await member('MANAGER'), order)
    expect(await result(await staff(t), r, 'CASH_RETURNED')).toMatchObject({ status: 'SUCCEEDED' })
  })

  it('PIN 은 어디에도 남지 않는다', async () => {
    const manager = await member('MANAGER'), { order } = await paid(await kiosk())
    await refund(manager, order, { note: '음료를 쏟음' })
    /* 직원 번호에도 0 이 이어져 있어서, 값 전체가 PIN 인 것과 pin 이라는 이름을 찾는다 */
    const kept = JSON.stringify([await query('SELECT * FROM command_receipts'), await query('SELECT * FROM refunds')]).replaceAll('\\', '')
    expect(kept).toContain('음료를 쏟음')
    expect(kept).not.toMatch(/"pin"|"000000"/)
  })

  it('단말기가 거절하면 PIN 을 다시 받고 새로 한다. 취소는 또 알리지 않는다', async () => {
    const k = await kiosk(), manager = await member('MANAGER'), { order } = await paid(k), heard = await k.listen('coffee'), first = await refund(manager, order)
    await result(k, first, 'REJECTED')
    expect((await unresolved(manager)).failedRefunds.map(r => r.refundId)).toContain(first.refundId)
    const second = await refund(manager, order)
    expect(second.refundId).not.toBe(first.refundId)
    await k.fails('ORDER_STATE', 'POST', `/v1/refunds/${first.refundId}/result`, { result: 'REFUNDED' })
    await result(k, second, 'REFUNDED')
    await heard.waitFor('refund.changed', e => e.data.refundId === second.refundId && e.data.status === 'SUCCEEDED')
    expect(heard.of('order.cancelled')).toHaveLength(1)
    expect((await unresolved(manager)).failedRefunds.map(r => r.orderId)).not.toContain(order.orderId)
  })

  it('현금은 직원이 돌려준 뒤 올린다', async () => {
    const k = await kiosk(), worker = await staff(await tablet()), manager = await member('MANAGER'), { order } = await ordered(k), a = await pay(k, order, 'CASH')
    await worker.call('POST', `/v1/orders/${order.orderId}/payments/${a.attemptId}/cash-received`, { receivedWon: 10000 })
    const heard = await k.listen('coffee'), r = await refund(manager, await read(k, order))
    expect((await heard.waitFor('refund.changed')).data.terminal).toBeNull()
    await worker.fails('ORDER_STATE', 'POST', `/v1/refunds/${r.refundId}/result`, { result: 'REFUNDED' })
    await (await kiosk()).fails('NOT_FOUND', 'POST', `/v1/refunds/${r.refundId}/result`, { result: 'CASH_RETURNED' })
    expect((await result(worker, r, 'CASH_RETURNED')).status).toBe('SUCCEEDED')
  })

  it('꺼져 있던 키오스크는 다시 붙을 때 마저 할 환불을 받고, 10분 넘게 답이 없으면 확인할 것에 나온다', async () => {
    const k = await kiosk(), manager = await member('MANAGER'), { order } = await paid(k), r = await refund(manager, order)
    const waiting = (await (await k.listen('coffee')).waitFor('snapshot')).data.snapshot.refunds
    expect(waiting).toEqual([{ refundId: r.refundId, orderId: order.orderId, amountWon: order.totalWon, terminal: expect.objectContaining({ approvalNo: '12345678' }) }])
    expect((await unresolved(manager)).failedRefunds.map(f => f.refundId)).not.toContain(r.refundId)
    vi.setSystemTime(Date.now() + 10 * MINUTE + SECOND)
    expect((await unresolved(manager)).failedRefunds.map(f => f.refundId)).toContain(r.refundId)
  })

  it('환불한 주문에 승인이 늦게 또 와도 결제 완료로 돌아가지 않는다', async () => {
    const k = await kiosk(), manager = await member('MANAGER'), { order, attempt } = await paid(k)
    await result(k, await refund(manager, order), 'REFUNDED')
    await report(k, attempt, approval(attempt, { terminalTxId: '늦게 온 승인' }))
    expect(await read(k, order)).toMatchObject({ status: 'CANCELLED', refund: { status: 'SUCCEEDED' } })
    await manager.fails('ORDER_STATE', 'POST', `/v1/orders/${order.orderId}/payments/${attempt.attemptId}/resolve`, { outcome: 'SUCCEEDED', note: '', pin: PIN })
    expect((await unresolved(manager)).conflicts.map(c => c.orderId)).toContain(order.orderId)
  })
})

describe('결과를 모르는 결제', () => {
  const resolve = (o: Order, a: PaymentAttempt) => `/v1/orders/${o.orderId}/payments/${a.attemptId}/resolve`
  it('됐다고 정하면 접수로 넘어가고, 두 사람이 동시에 정해도 한 번만 된다', async () => {
    const k = await kiosk(), manager = await member('MANAGER'), { order, attempt } = await unknown(k)
    expect((await unresolved(manager)).attempts.map(a => a.attemptId)).toContain(attempt.attemptId)
    const say = { note: '매출 내역에 있음', terminalTxId: 'TX-1', pin: PIN }
    const replies = await Promise.all([{ outcome: 'SUCCEEDED', ...say }, { outcome: 'FAILED', ...say }].map(b => manager.raw('POST', resolve(order, attempt), b)))
    expect(replies.map(r => r.status).sort()).toEqual([200, 409])
    expect((await unresolved(manager)).attempts.map(a => a.attemptId)).not.toContain(attempt.attemptId)
    expect(await query(`SELECT resolved_note FROM payment_attempts WHERE attempt_id = '${attempt.attemptId}'`)).toEqual([{ resolved_note: '매출 내역에 있음' }])
  })
  it('안 됐다고 정하면 다시 결제할 수 있다', async () => {
    const k = await kiosk(), manager = await member('MANAGER'), { order, attempt } = await unknown(k)
    await k.fails('PAYMENT_IN_PROGRESS', 'POST', `/v1/orders/${order.orderId}/payments`, { method: 'TERMINAL_CARD', expectedAmountWon: order.totalWon })
    expect(await manager.call('POST', resolve(order, attempt), { outcome: 'FAILED', note: '내역에 없음', pin: PIN })).toMatchObject({ status: 'FAILED' })
    await pay(k, order)
  })
  it('다른 주문에 쓴 승인 번호는 적을 수 없다', async () => {
    const k = await kiosk(), manager = await member('MANAGER'), { attempt: used } = await paid(k), { order, attempt } = await unknown(await kiosk())
    const [{ tx, terminal }] = await query<{ tx: string; terminal: string }>(`SELECT terminal_tx_id AS tx, terminal_id AS terminal FROM payment_attempts WHERE attempt_id = '${used.attemptId}'`) as [{ tx: string; terminal: string }]
    /* 단말기가 다르면 번호가 같아도 다른 승인이다 */
    expect(attempt.terminalId).not.toBe(terminal)
    await manager.call('POST', resolve(order, attempt), { outcome: 'SUCCEEDED', terminalTxId: tx, note: '', pin: PIN })
    const again = await unknown(k)
    await manager.fails('INVALID_REQUEST', 'POST', resolve(again.order, again.attempt), { outcome: 'SUCCEEDED', terminalTxId: tx, note: '', pin: PIN })
  })
})

describe('맞지 않는 승인', () => {
  async function late(k: DeviceCaller, terminalTxId = crypto.randomUUID()) {
    const { order } = await ordered(k), a = await pay(k, order)
    await k.call('POST', `/v1/orders/${order.orderId}/payments/${a.attemptId}/cancel`, { reason: 'BACK' })
    await report(k, a, approval(a, { terminalTxId }))
    return { order, attempt: a }
  }
  const resolve = (who: Caller, c: PaymentConflict, action: string) => who.call<PaymentConflict>('POST', `/v1/payment-conflicts/${c.conflictId}/resolve`, { action, note: '확인함', pin: PIN })
  const conflictOf = async (who: Caller, o: Order) => (await unresolved(who)).conflicts.find(c => c.orderId === o.orderId)

  it('돌려주기로 하면 그 승인으로 환불을 만들고, 거절되면 다시 확인할 것에 나온다', async () => {
    const k = await kiosk(), manager = await member('MANAGER'), { order } = await late(k, 'LATE-1'), c = (await conflictOf(manager, order))!
    expect(c).toMatchObject({ kind: 'LATE_APPROVAL', status: 'OPEN', terminalTxId: 'LATE-1' })
    const heard = await k.listen('coffee')
    expect((await resolve(manager, c, 'REFUND')).status).toBe('CLOSED')
    const e = await heard.waitFor('refund.changed')
    expect(e.data).toMatchObject({ status: 'PENDING', terminal: { terminalTxId: 'LATE-1' } })
    expect(await conflictOf(manager, order)).toBeUndefined()
    /* 이미 닫힌 것을 또 눌러도 환불이 더 생기지 않는다 */
    await resolve(manager, c, 'REFUND')
    await k.call('POST', `/v1/refunds/${e.data.refundId}/result`, { result: 'REJECTED' })
    expect(await conflictOf(manager, order)).toBeDefined()
    expect((await unresolved(manager)).failedRefunds.map(r => r.refundId)).not.toContain(e.data.refundId)
    await resolve(manager, c, 'REFUND')
    expect(await query(`SELECT status FROM refunds WHERE conflict_id = '${c.conflictId}' ORDER BY rowid`)).toEqual([{ status: 'FAILED' }, { status: 'PENDING' }])
  })

  it('매출 내역에 없으면 적어 두고 닫는다', async () => {
    const manager = await member('MANAGER'), { order } = await late(await kiosk()), c = (await conflictOf(manager, order))!
    expect((await resolve(manager, c, 'NOT_CHARGED')).status).toBe('CLOSED')
    expect(await query(`SELECT 1 FROM refunds WHERE conflict_id = '${c.conflictId}'`)).toEqual([])
  })

  it('다른 주문을 낸 승인이면 여기서 돌려주지 않는다', async () => {
    const k = await kiosk(), manager = await member('MANAGER'), { attempt } = await paid(k)
    const [{ tx }] = await query<{ tx: string }>(`SELECT terminal_tx_id AS tx FROM payment_attempts WHERE attempt_id = '${attempt.attemptId}'`) as [{ tx: string }]
    const { order } = await late(k, tx), c = (await conflictOf(manager, order))!
    expect(c.kind).toBe('DUPLICATE_TX')
    await manager.fails('INVALID_REQUEST', 'POST', `/v1/payment-conflicts/${c.conflictId}/resolve`, { action: 'REFUND', note: '', pin: PIN })
    await resolve(manager, c, 'NOT_CHARGED')
  })
})

it('직원 화면이 30초 넘게 못 받은 주문도 확인할 것에 나온다', async () => {
  const manager = await member('MANAGER'), { order } = await paid(await kiosk())
  expect((await unresolved(manager)).unaccepted.map(o => o.orderId)).not.toContain(order.orderId)
  vi.setSystemTime(Date.now() + 31 * SECOND)
  expect((await unresolved(manager)).unaccepted.map(o => o.orderId)).toContain(order.orderId)
  await (await staff(await tablet())).fails('FORBIDDEN', 'GET', '/v1/stores/coffee/payments/unresolved')
})
