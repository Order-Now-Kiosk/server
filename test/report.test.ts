// 하루 정리와 지난 주문 목록
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Order, Refund } from '../src/generated/schema'
import { accept, type Caller, callStaff, kiosk, member, ordered, paid, pay, staff, tablet } from './lib/world'

const MINUTE = 60_000, HOUR = 60 * MINUTE
/* 영업일은 새벽 5시에 바뀐다. 한국 시각 2027-03-02 12:00 */
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2027-03-02T03:00:00Z') }) })
afterEach(() => { vi.useRealTimers() })

const report = (who: Caller, date: string, storeId = 'coffee') => who.call<Record<string, number>>('GET', `/v1/stores/${storeId}/reports/daily?businessDate=${date}`)
const list = async (who: Caller, query: string) => (await who.call<{ orders: Order[] }>('GET', `/v1/stores/coffee/orders?${query}`)).orders.map(o => o.orderId)
const refund = (who: Caller, o: Order) => who.call<Refund>('POST', `/v1/orders/${o.orderId}/refunds`, { attemptId: o.payment!.attemptId, amountWon: o.totalWon, reason: 'CUSTOMER_REQUEST', pin: '000000' })

it('주문은 주문한 날에, 환불은 돌려준 날에 넣는다. 새벽 주문은 어제 것이다', async () => {
  const k = await kiosk(), t = await tablet(), worker = await staff(t), manager = await member('MANAGER')
  expect(await report(manager, '2027-03-02')).toEqual({ businessDate: '2027-03-02', orders: 0, cancelled: 0, cardWon: 0, cashWon: 0, refundedWon: 0, helpRequests: 0, averageOrderSec: null })

  const card = await accept(t, (await paid(k)).order), { order: cashOrder } = await ordered(k), cash = await pay(k, cashOrder, 'CASH')
  vi.setSystemTime(Date.now() + 2 * MINUTE)
  await worker.call('POST', `/v1/orders/${cashOrder.orderId}/payments/${cash.attemptId}/cash-received`, { receivedWon: 10000 })
  await accept(t, await k.call<Order>('GET', `/v1/orders/${cashOrder.orderId}`))
  /* 돈을 안 낸 주문은 세지 않는다 */
  await ordered(k)
  await callStaff(k)
  const first = await report(manager, '2027-03-02')
  /* 현금을 내면 직원을 부른 것이 하나 더 생긴다 */
  expect(first).toMatchObject({ orders: 2, cancelled: 0, cardWon: card.totalWon, cashWon: cashOrder.totalWon, refundedWon: 0, helpRequests: 2, averageOrderSec: 60 })

  /* 한국 시각 3월 3일 새벽 4시는 아직 2일, 5시부터 3일 */
  vi.setSystemTime(Date.parse('2027-03-02T19:59:00Z'))
  const owner = await member(), late = (await paid(await k.login())).order
  expect(await report(owner, '2027-03-02')).toMatchObject({ orders: 3 })
  vi.setSystemTime(Date.parse('2027-03-02T20:01:00Z'))
  await k.call('POST', `/v1/refunds/${(await refund(owner, late)).refundId}/result`, { result: 'REFUNDED' })
  expect(await report(owner, '2027-03-02')).toMatchObject({ orders: 3, cancelled: 1, refundedWon: 0, cardWon: card.totalWon + late.totalWon })
  expect(await report(owner, '2027-03-03')).toMatchObject({ orders: 0, refundedWon: late.totalWon })

  /* 지난 날의 주문도 날짜를 적으면 나온다 */
  expect(await list(owner, 'status=CANCELLED&businessDate=2027-03-02')).toEqual([late.orderId])
  expect(await list(owner, 'status=CANCELLED')).toEqual([])
  expect(await list(owner, 'status=ACTIVE&businessDate=2027-03-02')).toEqual(expect.arrayContaining([card.orderId, cashOrder.orderId]))
})

it('점장부터 보고, 다른 지점 것은 섞이지 않는다', async () => {
  const t = await tablet(), manager = await member('MANAGER')
  vi.setSystemTime(Date.now() + 24 * HOUR)
  await paid(await kiosk('coffee'))
  const [coffee, burger] = [await report(await member('MANAGER'), '2027-03-03'), await report(await member('MANAGER'), '2027-03-03', 'burger')]
  expect([coffee.orders! > 0, burger.orders]).toEqual([true, 0])
  vi.setSystemTime(Date.now() - 24 * HOUR)
  await (await staff(t)).fails('FORBIDDEN', 'GET', '/v1/stores/coffee/reports/daily?businessDate=2027-03-02')
  await (await member('STAFF')).fails('FORBIDDEN', 'GET', '/v1/stores/coffee/reports/daily?businessDate=2027-03-02')
  await manager.fails('INVALID_REQUEST', 'GET', '/v1/stores/coffee/reports/daily?businessDate=2027-02-30')
  await manager.fails('INVALID_REQUEST', 'GET', '/v1/stores/coffee/reports/daily')
})
