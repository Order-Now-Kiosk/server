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

  it('손님이 본 것과 다르면 바꾸지 않고 지금 버전을 알려 준다', async () => {
    const { k, cart } = await open(), now = await change(k, cart, { op: 'ADD', lines: [AMERICANO] })
    expect((await changeFails(k, 'CART_CHANGED', cart, { op: 'CLEAR' })).currentRevision).toBe(now.revision)
  })

})

