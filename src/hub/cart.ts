// 장바구니 명령: 담기, 고치기, 빼기, 되돌리기. 값과 판매 여부는 price.mjs 가 정한다
import type { CartCommand, CartStep, Selection } from '../generated/schema'
import { fail, invalid } from '../lib/errors'
import { optionsKey, priceSelection } from '../lib/price'
import { cartView, myCart, saveCart, type CartData, type Line } from './cart-store'
import type { HubContext, HubHandler } from './context'
import { cancelUnpaidOrder, liveAttempt, openOrderOf } from './order-store'
import { sessionOf, touch } from './session-store'
import { soldOutList } from './stock'

/* ── 값 매기기 ── */
/** price.mjs 의 까닭 → 계약의 오류. 여러 개면 위의 것부터 */
const PRICE_ERRORS = [
  ['INVALID_REQUEST', 'INVALID_REQUEST'], ['ITEM_NOT_FOUND', 'NOT_FOUND'], ['OPTION_NOT_FOUND', 'OPTION_UNAVAILABLE'],
  ['OPTION_LIMIT', 'OPTION_UNAVAILABLE'], ['OPTION_REQUIRED', 'OPTION_REQUIRED'], ['SOLD_OUT', 'SOLD_OUT'], ['QUANTITY_LIMIT', 'QUANTITY_LIMIT'],
] as const

/** 담을 수 있는 선택인지 보고 값을 매긴다. at 은 오류에 적을 칸의 앞머리 */
function priced(x: HubContext, cart: CartData, selection: Selection, at: string) {
  const catalog = x.catalog(cart.catalogVersion), item = catalog.items.find(i => i.itemId === selection.itemId)
  const result = item && !item.active
    ? { ok: false as const, errors: [{ field: 'itemId', code: 'ITEM_NOT_FOUND' }] }
    : priceSelection(catalog, selection, soldOutList(x.sql))
  if (result.ok) return result
  const [reason, code] = PRICE_ERRORS.find(([r]) => result.errors.some(e => e.code === r))!
  return fail(code, { errors: result.errors.filter(e => e.code === reason).map(e => ({ field: at ? `${at}.${e.field}` : e.field, code })) })
}

/* ── 명령 하나 ── */
type Choice = Pick<Line, 'itemId' | 'options'>
const isSame = (a: Choice, b: Choice) => a.itemId === b.itemId && optionsKey(a.options) === optionsKey(b.options)
const byId = (lines: Line[], lineId: string) => lines.find(l => l.lineId === lineId)

/** 한 줄 담기. 같은 메뉴가 있으면 수량만 더한다 */
function put(x: HubContext, cart: CartData, line: Omit<Line, 'lineId'>): Line {
  const old = cart.lines.find(l => isSame(l, line))
  if (!old) {
    const added = { lineId: x.id('lin'), ...line }
    cart.lines.push(added)
    return added
  }
  const max = x.catalog(cart.catalogVersion).items.find(i => i.itemId === line.itemId)!.maxQuantity
  if (old.quantity + line.quantity > max) fail('QUANTITY_LIMIT')
  old.quantity += line.quantity
  return old
}

/** 명령 하나를 하고 마지막으로 바뀐 줄을 돌려준다 */
function apply(x: HubContext, cart: CartData, c: CartStep, at: string): Line | null {
  const field = (name: string) => (at ? `${at}.${name}` : name)
  const remove = (line: Line) => { cart.lines = cart.lines.filter(l => l !== line) }

  if (c.op === 'ADD') {
    let last: Line | null = null
    c.lines.forEach((s, i) => {
      const p = priced(x, cart, s, field(`lines[${i}]`))
      last = put(x, cart, { itemId: s.itemId, options: p.options, quantity: s.quantity, unitPriceWon: p.unitPriceWon })
    })
    return last
  }
  if (c.op === 'CLEAR') {
    cart.lines = []
    return null
  }
  if (c.op === 'SET_FULFILLMENT') {
    cart.fulfillment = c.fulfillment
    return null
  }

  const line = byId(cart.lines, c.lineId) ?? fail('NOT_FOUND')
  if (c.op === 'REMOVE' || (c.op === 'SET_QUANTITY' && c.quantity === 0)) {
    remove(line)
    return null
  }
  if (c.op === 'SET_QUANTITY') {
    /* 줄이는 것은 품절이어도 된다 */
    if (c.quantity > line.quantity) priced(x, cart, { ...line, quantity: c.quantity }, at)
    line.quantity = c.quantity
    return line
  }

  /* SET_OPTIONS. applyQuantity 를 주면 그만큼만 떼어 바꾼다 (두 잔 가운데 한 잔만 아이스로) */
  const quantity = c.applyQuantity ?? line.quantity
  if (quantity > line.quantity) invalid(field('applyQuantity'), '담은 수량보다 많아요')
  const p = priced(x, cart, { itemId: line.itemId, options: c.options, quantity }, at)
  const next = { itemId: line.itemId, options: p.options, quantity, unitPriceWon: p.unitPriceWon }
  if (quantity < line.quantity) {
    if (isSame(line, next)) return line
    line.quantity -= quantity
    return put(x, cart, next)
  }
  const twin = cart.lines.some(l => l !== line && isSame(l, next))
  if (!twin) return Object.assign(line, next)
  remove(line)
  return put(x, cart, next)
}

/** 지금 고쳐도 되는 장바구니 */
export function editableCart(x: HubContext, cartId: string): CartData {
  const cart = myCart(x, cartId)
  if (cart.status !== 'OPEN' || sessionOf(x, cart.sessionId).status !== 'ACTIVE') fail('SESSION_EXPIRED')
  touch(x, cart.sessionId)
  return cart
}

export const cartHandlers = {
  getCart(x, { params }) {
    const cart = myCart(x, params.cartId!)
    return cart.status === 'CLOSED' ? fail('SESSION_EXPIRED') : [200, cartView(x, cart)]
  },

} satisfies Record<string, HubHandler>
