// 모의 결제(MOCK_PAYMENT=on): 카드를 읽고 몇 초 뒤 다음 화면으로 넘어간다
import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Order, PaymentAttempt, Refund } from '../src/generated/schema'
import { approval, kiosk, member, ordered, pass, pay, query, report, type Caller } from './lib/world'

const SECOND = 1000
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  env.MOCK_PAYMENT = 'on'
})
afterEach(() => {
  env.MOCK_PAYMENT = 'off'
  vi.useRealTimers()
})

const now = (k: Caller, a: PaymentAttempt) => k.call<PaymentAttempt>('GET', `/v1/orders/${a.orderId}/payments/${a.attemptId}`)
const read = (k: Caller, a: PaymentAttempt) => report(k, a, { result: 'CARD_READ', amountWon: a.amountWon, terminalId: a.terminalId })
async function reading() {
  const k = await kiosk(), { order } = await ordered(k), a = await pay(k, order)
  await read(k, a)
  return { k, order, a }
}

it('카드를 읽고 4초 뒤 승인하고 주문을 매장에 보낸다', async () => {
  const { k, order, a } = await reading(), feed = await k.listen('coffee')
  await pass(3.9 * SECOND)
  expect((await now(k, a)).status).toBe('PROCESSING')
  await pass(0.1 * SECOND)
  await feed.waitFor('payment.changed', e => e.data.status === 'SUCCEEDED')
  expect(await k.call<Order>('GET', `/v1/orders/${order.orderId}`)).toMatchObject({ status: 'ACCEPTANCE_PENDING' })
})

it('카드를 읽기 전에는 아무리 기다려도 승인하지 않는다', async () => {
  const k = await kiosk(), { order } = await ordered(k), a = await pay(k, order)
  await pass(50 * SECOND)
  expect((await now(k, a)).status).toBe('AWAITING_CARD')
  await k.call('POST', `/v1/orders/${order.orderId}/payments/${a.attemptId}/cancel`, { reason: 'BACK' })
  expect((await pay(k, order, 'CASH')).status).toBe('AWAITING_CASH')
})

it('단말기가 먼저 거절하면 승인하지 않는다', async () => {
  const { k, a } = await reading()
  await report(k, a, { result: 'DECLINED', amountWon: a.amountWon, terminalId: a.terminalId, declineCode: 'LIMIT' })
  await pass(10 * SECOND)
  expect((await now(k, a)).status).toBe('FAILED')
})

it('단말기의 승인이 늦게 오면 그 승인으로 바꿔 적고, 두 번 결제로 보지 않는다', async () => {
  const { k, a } = await reading()
  await pass(4 * SECOND)
  const real = approval(a)
  await report(k, a, real)
  await report(k, a, real)
  expect(await query('SELECT * FROM payment_conflicts')).toEqual([])
  expect(await query(`SELECT terminal_tx_id FROM payment_attempts WHERE attempt_id = '${a.attemptId}'`)).toEqual([{ terminal_tx_id: real.terminalTxId }])
  /* 또 다른 승인은 진짜로 두 번 결제된 것이다 */
  await report(k, a, approval(a))
  expect(await query('SELECT kind FROM payment_conflicts')).toEqual([{ kind: 'LATE_APPROVAL' }])
})

it('서버가 승인한 것은 환불도 몇 초 뒤 끝난다', async () => {
  const { k, order, a } = await reading(), feed = await k.listen('coffee')
  await pass(4 * SECOND)
  const r = await (await member('MANAGER')).call<Refund>('POST', `/v1/orders/${order.orderId}/refunds`, { attemptId: a.attemptId, amountWon: order.totalWon, reason: 'CUSTOMER_REQUEST', pin: '000000' })
  await pass(3 * SECOND)
  await feed.waitFor('refund.changed', e => e.data.refundId === r.refundId && e.data.status === 'SUCCEEDED')
})

it('끄면 스스로 승인하지 않는다', async () => {
  env.MOCK_PAYMENT = 'off'
  const { k, a } = await reading()
  await pass(10 * SECOND)
  expect((await now(k, a)).status).toBe('PROCESSING')
})
