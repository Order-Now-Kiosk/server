// 주문 만들기, 접수와 번호, 나왔어요, 번호판
import type { Board, LineDiff, Order, Receipt } from '../generated/schema'
import { fail, invalid } from '../lib/errors'
import { priceSelection, visibleGroups } from '../lib/price'
import { iso, koreanTime, MINUTE, SECOND } from '../lib/time'
import { accepting } from './accepting'
import { editableCart } from './cart'
import { cartTotal, labels, myCart, saveCart, type CartData, type Fulfillment } from './cart-store'
import type { HubContext, HubHandler } from './context'
import { handedOver } from './handoff'
import {
  cancelUnpaidOrder, emitPaid, everyone, liveAttempt, moveOrderTo, myOrder, openOrderOf, orderView, ownerOf, paidAttempt, RETRY_SECONDS, ticketOf, type OrderRow,
} from './order-store'
import { findSession, type SessionRow } from './session-store'
import { soldOutList, soldOutPart } from './stock'

/* ── 주문 만들기 ── */
/** 담은 줄을 지금 메뉴판과 견준다. 달라진 줄마다 앞뒤 금액과 까닭을 적는다 */
function differences(x: HubContext, cart: CartData): LineDiff[] {
  const catalog = x.catalog(), stock = soldOutList(x.sql)
  return cart.lines.flatMap((l): LineDiff[] => {
    const diff = { lineId: l.lineId, itemId: l.itemId, beforeWon: l.unitPriceWon * l.quantity, afterWon: null }
    if (!catalog.items.some(i => i.itemId === l.itemId && i.active)) return [{ ...diff, reason: 'ITEM_REMOVED' }]
    const sold = soldOutPart(stock, l)
    if (sold) return [{ ...diff, reason: sold.optionId ? 'OPTION_UNAVAILABLE' : 'SOLD_OUT', ...sold }]
    const price = priceSelection(catalog, l), shown = visibleGroups(catalog, l.itemId, l.options) ?? []
    if (!price.ok || Object.keys(l.options).some(id => !shown.some(g => g.groupId === id))) return [{ ...diff, reason: 'OPTION_UNAVAILABLE' }]
    return price.unitPriceWon === l.unitPriceWon ? [] : [{ ...diff, reason: 'PRICE_CHANGED', afterWon: price.lineAmountWon }]
  })
}

function placeOrder(x: HubContext, cart: CartData, session: SessionRow, fulfillment: Fulfillment): string {
  const orderId = x.id('ord'), catalog = x.catalog(cart.catalogVersion)
  const kiosk = session.channel === 'KIOSK' ? x.kiosk : null
  x.sql.insert('orders', {
    order_id: orderId, session_id: session.session_id, cart_id: cart.cartId, cart_revision: cart.revision, channel: session.channel, device_id: kiosk?.id ?? null, device_label: kiosk?.label ?? null, owner_id: cart.ownerId, handoff_id: cart.lockedBy,
    fulfillment, status: 'PAYMENT_PENDING', revision: 1, total_won: cartTotal(cart), business_date: x.businessDate, created_at: x.now,
  })
  cart.lines.forEach((l, i) => {
    const names = labels(catalog, l.itemId, l.options)
    x.sql.insert('order_lines', {
      order_id: orderId, line_no: i + 1, item_id: l.itemId, name: names.name, easy_name: names.easyName, options: JSON.stringify(l.options),
      option_labels: JSON.stringify(names.optionLabels), easy_option_labels: JSON.stringify(names.easyOptionLabels), ticket_notes: JSON.stringify(names.ticketNotes),
      quantity: l.quantity, unit_price_won: l.unitPriceWon, line_amount_won: l.unitPriceWon * l.quantity,
    })
  })
  return orderId
}

/* ── 접수와 번호 ── */
const FIRST_NUMBER = 101, LAST_NUMBER = 999
/** 영업일마다 101 부터. 아직 안 찾아간 번호는 건너뛴다 */
function nextNumber(x: HubContext): number {
  const inUse = new Set(x.sql.all<{ number: number }>('SELECT number FROM tickets WHERE open = 1').map(t => t.number))
  let n = x.sql.one<{ last_number: number }>('SELECT last_number FROM ticket_counter WHERE business_date = ?', x.businessDate)?.last_number ?? FIRST_NUMBER - 1
  for (let tries = FIRST_NUMBER; tries <= LAST_NUMBER; tries++) {
    n = n >= LAST_NUMBER ? FIRST_NUMBER : n + 1
    if (inUse.has(n)) continue
    x.sql.run('INSERT INTO ticket_counter (business_date, last_number) VALUES (?1, ?2) ON CONFLICT (business_date) DO UPDATE SET last_number = ?2', x.businessDate, n)
    return n
  }
  throw new Error('쓸 수 있는 번호가 없습니다')
}
const emitAccepted = (x: HubContext, o: OrderRow, number: number) =>
  x.emit('order.accepted', o.order_id, o.revision, everyone(o), { orderId: o.order_id, number, fulfillment: o.fulfillment })

/** 직원 화면이 주문을 받았다. 이때 처음으로 번호가 나온다 */
export function acceptOrder(x: HubContext, o: OrderRow): void {
  const number = nextNumber(x)
  x.sql.insert('tickets', { order_id: o.order_id, number, counter: o.bring_to, open: 1 })
  emitAccepted(x, moveOrderTo(x, o, 'staff_tablet.acked', 'ACCEPTED', { accepted_at: x.now, nudge_at: null }), number)
}
export function orderReady(x: HubContext, o: OrderRow, counter?: string): void {
  const place = counter ?? o.bring_to ?? (x.store.settings.pickupLabel || '카운터')
  x.sql.update('tickets', { order_id: o.order_id }, { counter: place })
  const moved = moveOrderTo(x, o, 'staff.ready', 'READY', { ready_at: x.now })
  x.emit('order.ready', o.order_id, moved.revision, everyone(o), { orderId: o.order_id, number: ticketOf(x, o.order_id)!.number, counter: place })
}
export function orderPickedUp(x: HubContext, o: OrderRow, event: 'staff.picked_up' | 'customer.picked_up' = 'staff.picked_up'): void {
  x.sql.update('tickets', { order_id: o.order_id }, { open: 0 })
  const moved = moveOrderTo(x, o, event, 'PICKED_UP', { picked_up_at: x.now })
  x.emit('order.picked_up', o.order_id, moved.revision, ['staff', 'display', ownerOf(o)], { orderId: o.order_id, number: ticketOf(x, o.order_id)!.number })
}
/** 접수가 늦으면 2·4·8·16·30초, 그 뒤 30초마다 같은 주문을 직원 화면에 다시 보낸다. 30초가 지나면 소리로 알린다 */
export function nudgeStaff(x: HubContext, o: OrderRow): void {
  const nudges = o.nudges + 1, early = RETRY_SECONDS[nudges], next = early ? o.paid_at! + early * SECOND : x.now + 30 * SECOND
  /* 서버가 오래 멈췄다 깨어나도 그동안 밀린 알림을 수천 번 보내지 않는다. 마지막 30초 것만 보낸다 */
  x.sql.update('orders', { order_id: o.order_id }, { nudges, nudge_at: Math.max(next, Date.now() - 30 * SECOND) })
  emitPaid(x, o)
  if (x.now - o.paid_at! >= 30 * SECOND) x.emit('order.acceptance_delayed', o.order_id, o.revision, ['staff'], { orderId: o.order_id, paidAt: iso(o.paid_at), attempts: nudges })
}

/* ── 번호판 ── */
const LATE = 10 * MINUTE
export function board(x: HubContext): Board {
  const rows = x.sql.all<{ number: number; counter: string | null; status: string; ready_at: number }>(
    "SELECT t.number, t.counter, o.status, o.ready_at FROM tickets t JOIN orders o USING (order_id) WHERE o.status IN ('ACCEPTED', 'READY') ORDER BY COALESCE(o.ready_at, o.accepted_at), t.number",
  )
  const ready = rows.filter(r => r.status === 'READY'), isLate = (r: { ready_at: number }) => x.now - r.ready_at >= LATE
  return {
    preparing: rows.filter(r => r.status === 'ACCEPTED').map(r => r.number),
    ready: ready.filter(r => !isLate(r)).map(r => ({ number: r.number, counter: r.counter, readyAt: iso(r.ready_at) })),
    waiting: ready.filter(isLate).map(r => r.number),
  }
}

const answer = (x: HubContext, orderId: string, status = 200): [number, Order] => [status, orderView(x, orderId)]
/** 앱 손님의 것이면 앱이 번호만으로 찾을 수 있게 적어 둔다. 키오스크로 넘긴 것도 그 손님의 주문이다 */
function ordered(x: HubContext, cart: CartData, orderId: string, status: number): [number, Order] {
  if (cart.ownerId) x.keepRefs(cart.ownerId, orderId)
  return answer(x, orderId, status)
}
/** 직원 화면이 보고 있는 주문이 지금 것과 같은지. 다르면 다시 읽게 한다 */
function checkRevision(o: OrderRow, expected: number, allowed: boolean): void {
  if (!allowed || o.revision !== expected) fail('ORDER_STATE', { currentRevision: o.revision })
}

export const orderHandlers = {
  createOrder(x, { body }) {
    const b = body as { sessionId: string; cartId: string; expectedRevision: number; expectedTotalWon: number; fulfillment: Fulfillment; handoffId?: string }
    const session = x.mine(findSession(x, b.sessionId))
    const before = myCart(x, b.cartId)
    if (before.status === 'ORDERED') fail('ALREADY_PAID')
    if (session.status !== 'ACTIVE') fail('SESSION_EXPIRED')
    if (session.cart_id !== b.cartId) invalid('cartId', '이 세션의 장바구니가 아니에요')
    if (b.handoffId && b.handoffId !== before.lockedBy) invalid('handoffId', '받은 인계가 아니에요')
    const cart = editableCart(x, b.cartId)
    if (b.expectedRevision !== cart.revision) fail('CART_CHANGED', { currentRevision: cart.revision })
    if (!cart.lines.length) fail('EMPTY_CART')
    if (!accepting(x).open) fail('STORE_CLOSED')
    /* 매장에 오기 전에 하는 주문. 아직 못 한다 (src/hub/context.ts 의 capabilities) */
    if (session.channel === 'APP' && !session.at_store && !x.capabilities.preorder) fail('PREORDER_UNAVAILABLE')

    /* 단추를 두 번 눌렀거나 답을 못 받았다. 이미 만든 주문을 준다 */
    const old = openOrderOf(x, cart.cartId)
    if (old && old.cart_revision === cart.revision && old.fulfillment === b.fulfillment && old.total_won === b.expectedTotalWon) return ordered(x, cart, old.order_id, 200)

    const diffs = differences(x, cart), has = (...reasons: LineDiff['reason'][]) => diffs.some(d => reasons.includes(d.reason))
    if (has('ITEM_REMOVED')) fail('MENU_CHANGED', { diffs, currentRevision: cart.revision })
    if (has('SOLD_OUT', 'OPTION_UNAVAILABLE')) fail('SOLD_OUT', { diffs })
    if (diffs.length) {
      /* 값이 바뀌었다. 새 값으로 다시 매겨 저장해 두고(keep), 손님이 확인하고 다시 누르게 한다 */
      cart.catalogVersion = x.store.catalogVersion
      for (const d of diffs) {
        const line = cart.lines.find(l => l.lineId === d.lineId)!
        line.unitPriceWon = d.afterWon! / line.quantity
      }
      cart.revision++
      saveCart(x, cart)
      fail('QUOTE_CHANGED', { diffs, currentRevision: cart.revision }, true)
    }
    /* 0원짜리 메뉴만 담으면 결제할 것이 없다 */
    if (!cartTotal(cart)) invalid('expectedTotalWon', '0원은 결제할 수 없어요')
    if (b.expectedTotalWon !== cartTotal(cart)) fail('QUOTE_CHANGED', { diffs: [], currentRevision: cart.revision })
    if (old) {
      if (liveAttempt(x, old.order_id)) fail('CART_CHANGED', { currentRevision: cart.revision })
      cancelUnpaidOrder(x, old, 'customer.changed', 'CART_CHANGED')
    }
    return ordered(x, cart, placeOrder(x, cart, session, b.fulfillment), 201)
  },

  getOrder: (x, { params }) => answer(x, myOrder(x, params.orderId!).order_id),

  getReceipt(x, { params }) {
    const o = myOrder(x, params.orderId!), a = paidAttempt(x, o.order_id) ?? fail('ORDER_STATE')
    const { lines } = orderView(x, o.order_id), supplyWon = Math.round(o.total_won / 1.1)
    const receipt: Receipt = {
      orderId: o.order_id, storeName: x.storeLabel, businessNo: x.store.businessNo,
      lines: lines.map(l => ({ label: l.name, quantity: l.quantity, amountWon: l.lineAmountWon })),
      totalWon: o.total_won, supplyWon, vatWon: o.total_won - supplyWon, cardName: a.card_name, maskedPan: a.masked_pan, approvalNo: a.approval_no,
      approvedAt: koreanTime(a.approved_at!).slice(0, 16).replace('T', ' '),
    }
    return [200, receipt]
  },

  cancelUnpaidOrder(x, { params, body }) {
    const o = myOrder(x, params.orderId!)
    if (handedOver(x, o)) fail('FORBIDDEN')
    if (o.paid_at !== null) fail('ALREADY_PAID')
    if (o.status !== 'PAYMENT_PENDING') fail('ORDER_STATE')
    if (liveAttempt(x, o.order_id)) fail('PAYMENT_IN_PROGRESS')
    cancelUnpaidOrder(x, o, 'customer.changed', (body as { reason: string }).reason)
    return answer(x, o.order_id)
  },

  /* ── 직원 화면 ── */
  listStoreOrders(x, { query }) {
    const { status = 'ACTIVE', businessDate } = query as { status?: string; businessDate?: string }, active = status === 'ACTIVE'
    /* 끝난 주문은 계속 쌓인다. 날짜를 안 적었으면 오늘 것만 준다 */
    const date = businessDate ?? (active ? null : x.businessDate)
    const rows = x.sql.all<{ order_id: string }>(
      `SELECT order_id FROM orders WHERE status IN (${active ? "'ACCEPTANCE_PENDING', 'ACCEPTED', 'READY'" : '?2'}) AND paid_at IS NOT NULL AND (?1 IS NULL OR business_date = ?1)
       ORDER BY CASE status WHEN 'ACCEPTANCE_PENDING' THEN 0 WHEN 'ACCEPTED' THEN 1 ELSE 2 END, created_at, order_id`, ...(active ? [date] : [date, status]),
    )
    return [200, { orders: rows.map(r => orderView(x, r.order_id)) }]
  },

  acceptOrder(x, { params }) {
    const o = myOrder(x, params.orderId!)
    if (o.status === 'PAYMENT_PENDING' || o.status === 'CANCELLED') fail('ORDER_STATE')
    /* 이미 받은 주문이면 번호를 새로 주지 않고 있던 것을 준다 */
    if (o.status === 'ACCEPTANCE_PENDING') acceptOrder(x, o)
    return answer(x, o.order_id)
  },

  moveOrder(x, { params, body }) {
    const o = myOrder(x, params.orderId!), { to, expectedRevision, counter } = body as { to: 'READY' | 'PICKED_UP' | 'ACCEPTED'; expectedRevision: number; counter?: string }
    if (o.status === to) return answer(x, o.order_id)
    checkRevision(o, expectedRevision, o.status === { READY: 'ACCEPTED', PICKED_UP: 'READY', ACCEPTED: 'READY' }[to])
    if (to === 'READY') orderReady(x, o, counter)
    else if (to === 'PICKED_UP') orderPickedUp(x, o)
    else emitAccepted(x, moveOrderTo(x, o, 'staff.undo_ready', 'ACCEPTED', { ready_at: null }), ticketOf(x, o.order_id)!.number)
    return answer(x, o.order_id)
  },

  recallOrder(x, { params, body }) {
    const o = myOrder(x, params.orderId!), { expectedRevision } = body as { expectedRevision: number }
    checkRevision(o, expectedRevision, o.status === 'READY')
    const moved = moveOrderTo(x, o, 'staff.recall', 'READY', { recall_count: o.recall_count + 1 }), ticket = ticketOf(x, o.order_id)!
    x.emit('order.recalled', o.order_id, moved.revision, ['staff', 'display', ownerOf(o)], { orderId: o.order_id, number: ticket.number, counter: ticket.counter, recallCount: moved.recall_count })
    return answer(x, o.order_id)
  },

  getBoard: x => [200, board(x)],
} satisfies Record<string, HubHandler>

