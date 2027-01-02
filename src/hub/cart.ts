// 장바구니 명령: 담기, 고치기, 빼기, 되돌리기. 값과 판매 여부는 price.mjs 가 정한다
import { isApp } from '../auth/actor'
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
  return fail(code, { errors: result.errors.filter(e => e.code === reason).map(e => ({ field: at ? `${at}.${e.field}` : e.field, code })), maxQuantity: item?.maxQuantity })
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
  const { maxQuantity } = x.catalog(cart.catalogVersion).items.find(i => i.itemId === line.itemId)!
  if (old.quantity + line.quantity > maxQuantity) fail('QUANTITY_LIMIT', { maxQuantity })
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

/* ── 되돌리기 ── */
type Snapshot = Pick<CartData, 'lines' | 'fulfillment'>
const snapshot = (c: CartData): Snapshot => structuredClone({ lines: c.lines, fulfillment: c.fulfillment })
const contentOf = (l: Line | undefined) => l && JSON.stringify([l.itemId, optionsKey(l.options), l.quantity])

/** ADD 는 그때 늘린 수량만 빼고, 나머지는 바꾸기 전으로 돌린다. 그 사이 같은 줄이 바뀌었으면 하지 않는다 */
function undo(x: HubContext, cart: CartData, actionId: string): void {
  const action = x.sql.one<{ op: string; before: string; after: string; undone: number }>('SELECT * FROM cart_actions WHERE cart_id = ? AND action_id = ?', cart.cartId, actionId)
  if (!action || action.undone) return fail('UNDO_CONFLICT')
  const before = JSON.parse(action.before) as Snapshot, after = JSON.parse(action.after) as Snapshot
  const changedIds = [...new Set([...before.lines, ...after.lines].map(l => l.lineId))]
    .filter(id => contentOf(byId(before.lines, id)) !== contentOf(byId(after.lines, id)))

  if (action.op === 'ADD') {
    for (const id of changedIds) {
      const line = byId(cart.lines, id), then = byId(after.lines, id)!, added = then.quantity - (byId(before.lines, id)?.quantity ?? 0)
      if (!line || !isSame(line, then) || line.quantity < added) return fail('UNDO_CONFLICT')
      line.quantity -= added
      if (!line.quantity) cart.lines = cart.lines.filter(l => l !== line)
    }
  } else {
    if (changedIds.some(id => contentOf(byId(cart.lines, id)) !== contentOf(byId(after.lines, id)))) fail('UNDO_CONFLICT')
    for (const id of changedIds) {
      const was = byId(before.lines, id), now = byId(cart.lines, id)
      if (!was) cart.lines = cart.lines.filter(l => l !== now)
      else if (now) Object.assign(now, was)
      else if (cart.lines.some(l => isSame(l, was))) fail('UNDO_CONFLICT')
      else cart.lines.splice(before.lines.indexOf(was), 0, was)
    }
    if (before.fulfillment !== after.fulfillment) {
      if (cart.fulfillment !== after.fulfillment) fail('UNDO_CONFLICT')
      cart.fulfillment = before.fulfillment
    }
  }
  x.sql.run('UPDATE cart_actions SET undone = 1 WHERE cart_id = ? AND action_id = ?', cart.cartId, actionId)
}

/** 지금 고쳐도 되는 장바구니 */
export function editableCart(x: HubContext, cartId: string): CartData {
  const cart = myCart(x, cartId)
  if (cart.lockedBy && isApp(x.actor)) fail('CART_LOCKED')
  if (cart.status !== 'OPEN' || sessionOf(x, cart.heldBy).status !== 'ACTIVE') fail('SESSION_EXPIRED')
  touch(x, cart.heldBy)
  return cart
}

export const cartHandlers = {
  getCart(x, { params }) {
    const cart = myCart(x, params.cartId!)
    return cart.status === 'CLOSED' ? fail('SESSION_EXPIRED') : [200, cartView(x, cart)]
  },

  changeCart(x, { params, body }) {
    const c = body as CartCommand, cart = editableCart(x, params.cartId!)
    const order = openOrderOf(x, cart.cartId)
    if (order && liveAttempt(x, order.order_id)) fail('PAYMENT_IN_PROGRESS')
    /* 손님이 본 장바구니와 지금 것이 다르면 아무것도 바꾸지 않는다 */
    if (c.expectedRevision !== cart.revision) fail('CART_CHANGED', { currentRevision: cart.revision })

    const before = snapshot(cart)
    let last: Line | null = null
    if (c.op === 'UNDO') undo(x, cart, c.undoOf)
    else if (c.op === 'MANY') c.commands.forEach((step, i) => { last = apply(x, cart, step, `commands[${i}]`) ?? last })
    else last = apply(x, cart, c, '')
    if (last && !cart.lines.includes(last)) last = null

    /* 금액을 확인한 뒤에 메뉴를 바꿨다. 그 주문은 닫고 다시 확인하게 한다 */
    if (order) cancelUnpaidOrder(x, order, 'customer.changed', 'CART_CHANGED')
    cart.revision++
    const line = last as Line | null, counts = ['ADD', 'SET_QUANTITY', 'MANY'].includes(c.op)
    const addedQuantity = line && counts ? Math.max(0, line.quantity - (byId(before.lines, line.lineId)?.quantity ?? 0)) : 0
    cart.lastChange = c.op === 'UNDO' ? null : { actionId: c.actionId, lineId: line?.lineId ?? null, addedQuantity }
    saveCart(x, cart)
    x.sql.insert('cart_actions', { cart_id: cart.cartId, action_id: c.actionId, op: c.op, before: JSON.stringify(before), after: JSON.stringify(snapshot(cart)) })
    return [200, cartView(x, cart)]
  },
} satisfies Record<string, HubHandler>
