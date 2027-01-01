// 모의 직원(MOCK_STAFF=on): 직원 화면이 없어도 주문이 끝까지 간다
import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HelpRequest, Order } from '../src/generated/schema'
import { callStaff, kiosk, ordered, paid, pass, pay } from './lib/world'

const SECOND = 1000
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  env.MOCK_STAFF = 'on'
})
afterEach(() => {
  env.MOCK_STAFF = 'off'
  vi.useRealTimers()
})

it('접수, 나왔어요, 가져가기를 차례로 한다', async () => {
  const k = await kiosk(), feed = await k.listen('coffee'), { order } = await paid(k), now = () => k.call<Order>('GET', `/v1/orders/${order.orderId}`)
  expect(order).toMatchObject({ status: 'ACCEPTANCE_PENDING', ticket: null })
  await pass(1.2 * SECOND)
  expect((await feed.waitFor('order.accepted')).data.number).toBe(101)
  await pass(20 * SECOND)
  expect(await now()).toMatchObject({ status: 'READY', ticket: { counter: '2번 창구' } })
  await pass(180 * SECOND)
  expect(await now()).toMatchObject({ status: 'PICKED_UP' })
})

