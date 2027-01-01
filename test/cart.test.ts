// 장바구니와 주문 만들기: 값, 품절, 되돌리기, 메뉴판이 바뀐 경우
import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Catalog, Order, Stock } from '../src/generated/schema'
import { AMERICANO, change, changeFails, kiosk, orderBody, ordered, pass, start, staff, tablet } from './lib/world'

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

})

