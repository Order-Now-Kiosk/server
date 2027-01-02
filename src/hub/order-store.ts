// 주문과 결제 시도를 읽고, 보일 모양으로 바꾸고, 바뀐 것을 알린다
import type { Options, Order, OrderStatus, PaymentAttempt, PaymentStatus, Refund } from '../generated/schema'
import { iso, koreanTime, SECOND } from '../lib/time'
import type { Fulfillment } from './cart-store'
import type { Audience, HubContext } from './context'

export interface OrderRow {
  order_id: string; session_id: string; cart_id: string; cart_revision: number; channel: 'KIOSK' | 'APP'; device_id: string | null; device_label: string | null; owner_id: string | null
  fulfillment: Fulfillment; status: OrderStatus; revision: number; total_won: number; business_date: string; bring_to: string | null; recall_count: number
  nudges: number; nudge_at: number | null; created_at: number; paid_at: number | null; accepted_at: number | null; ready_at: number | null
}
export interface AttemptRow {
  attempt_id: string; order_id: string; method: 'TERMINAL_CARD' | 'APP_CARD' | 'CASH'; status: PaymentStatus; revision: number; amount_won: number
  terminal_id: string | null; terminal_tx_id: string | null; approval_no: string | null; approved_at: number | null; card_name: string | null; masked_pan: string | null
  decline_code: string | null; created_at: number; read_at: number | null; unknown_at: number | null; finished_at: number | null
}
export interface RefundRow {
  refund_id: string; order_id: string; attempt_id: string; conflict_id: string | null; amount_won: number; status: Refund['status']; revision: number; reason: string
  created_at: number; finished_at: number | null
}
interface OrderLineRow {
  line_no: number; item_id: string; name: string; easy_name: string; options: string; option_labels: string; easy_option_labels: string; ticket_notes: string
  quantity: number; unit_price_won: number; line_amount_won: number
}

/* ── 찾기 ── */
export const findOrder = (x: HubContext, orderId: string) => x.sql.one<OrderRow>('SELECT * FROM orders WHERE order_id = ?', orderId)
/** 이 사람이 볼 수 있는 주문. 아니면 NOT_FOUND */
export const myOrder = (x: HubContext, orderId: string) => x.mine(findOrder(x, orderId))
/** 이 장바구니로 만든, 아직 돈을 안 받은 주문 */
export const openOrderOf = (x: HubContext, cartId: string) => x.sql.one<OrderRow>("SELECT * FROM orders WHERE cart_id = ? AND status = 'PAYMENT_PENDING'", cartId)
/** 아직 끝나지 않은 결제 시도 */
export const liveAttempt = (x: HubContext, orderId: string) =>
  x.sql.one<AttemptRow>("SELECT * FROM payment_attempts WHERE order_id = ? AND status IN ('AWAITING_CARD', 'AWAITING_CASH', 'PROCESSING', 'UNKNOWN')", orderId)
export const paidAttempt = (x: HubContext, orderId: string) => x.sql.one<AttemptRow>("SELECT * FROM payment_attempts WHERE order_id = ? AND status = 'SUCCEEDED'", orderId)
const orderLines = (x: HubContext, orderId: string) => x.sql.all<OrderLineRow>('SELECT * FROM order_lines WHERE order_id = ? ORDER BY line_no', orderId)
export const ticketOf = (x: HubContext, orderId: string) => x.sql.one<{ number: number; counter: string | null }>('SELECT number, counter FROM tickets WHERE order_id = ?', orderId)

/* ── 보일 모양 ── */
/** 결과를 모르는 결제는 2·4·8·16·30초, 그 뒤 30초마다 키오스크가 단말기에 다시 묻는다 */
export const RETRY_SECONDS = [2, 4, 8, 16, 30]
function nextInquiryAt(x: HubContext, a: AttemptRow): string | null {
  if (a.status !== 'UNKNOWN' || a.unknown_at === null) return null
  const passed = (x.now - a.unknown_at) / SECOND
  const next = RETRY_SECONDS.find(t => t > passed) ?? 30 * (Math.floor(passed / 30) + 1)
  return iso(a.unknown_at + next * SECOND)
}
export const attemptView = (x: HubContext, a: AttemptRow): PaymentAttempt => ({
  attemptId: a.attempt_id, orderId: a.order_id, method: a.method, status: a.status, amountWon: a.amount_won, terminalId: a.terminal_id,
  approvalNo: a.approval_no, cardName: a.card_name, maskedPan: a.masked_pan, declineCode: a.decline_code,
  createdAt: iso(a.created_at), finishedAt: iso(a.finished_at), nextInquiryAt: nextInquiryAt(x, a),
})

export const refundView = (r: RefundRow): Refund => ({
  refundId: r.refund_id, orderId: r.order_id, attemptId: r.attempt_id, amountWon: r.amount_won, status: r.status, reason: r.reason,
  createdAt: iso(r.created_at), finishedAt: iso(r.finished_at),
})
/** 이 주문의 마지막 환불. 살아 있는 주문에 잘못 붙은 승인을 돌려준 것은 주문의 환불이 아니다 */
const refundOf = (x: HubContext, o: OrderRow) =>
  x.sql.one<RefundRow>(`SELECT * FROM refunds WHERE order_id = ? ${o.status === 'CANCELLED' ? '' : 'AND conflict_id IS NULL'} ORDER BY rowid DESC LIMIT 1`, o.order_id)

export interface TerminalRefund { terminalTxId: string; approvalNo: string; approvedOn: string }
/** 단말기에 취소를 보낼 때 쓰는 원래 승인. 현금이거나 승인 번호를 모르면 null 이고 직원이 직접 한다 */
export function terminalRefund(x: HubContext, r: RefundRow): TerminalRefund | null {
  const t = x.sql.one<{ terminal_tx_id: string | null; approval_no: string | null; approved_at: number | null }>(
    r.conflict_id ? 'SELECT * FROM payment_conflicts WHERE conflict_id = ?' : "SELECT * FROM payment_attempts WHERE attempt_id = ? AND method = 'TERMINAL_CARD'", r.conflict_id ?? r.attempt_id,
  )
  return t?.terminal_tx_id ? { terminalTxId: t.terminal_tx_id, approvalNo: t.approval_no ?? '', approvedOn: koreanTime(t.approved_at ?? r.created_at).slice(0, 10) } : null
}
/** 끊겼다 다시 붙은 키오스크가 단말기로 마저 취소할 것 */
export const refundsToSend = (x: HubContext, deviceId: string) =>
  x.sql.all<RefundRow>("SELECT r.* FROM refunds r JOIN orders o USING (order_id) WHERE r.status = 'PENDING' AND o.device_id = ? ORDER BY r.rowid", deviceId).flatMap(r => {
    const terminal = terminalRefund(x, r)
    return terminal ? [{ refundId: r.refund_id, orderId: r.order_id, amountWon: r.amount_won, terminal }] : []
  })

export function orderView(x: HubContext, orderId: string): Order {
  const o = findOrder(x, orderId)!, refund = refundOf(x, o)
  const payment = paidAttempt(x, orderId) ?? x.sql.one<AttemptRow>('SELECT * FROM payment_attempts WHERE order_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1', orderId)
  return {
    orderId: o.order_id, storeId: x.store.storeId, storeLabel: x.storeLabel, channel: o.channel, fulfillment: o.fulfillment, status: o.status, revision: o.revision,
    lines: orderLines(x, orderId).map(l => ({
      lineNo: l.line_no, itemId: l.item_id, name: l.name, easyName: l.easy_name, options: JSON.parse(l.options) as Options,
      optionLabels: JSON.parse(l.option_labels) as string[], easyOptionLabels: JSON.parse(l.easy_option_labels) as string[],
      quantity: l.quantity, unitPriceWon: l.unit_price_won, lineAmountWon: l.line_amount_won,
    })),
    totalWon: o.total_won, payment: payment && attemptView(x, payment), refund: refund && refundView(refund), ticket: ticketOf(x, orderId), recallCount: o.recall_count,
    deviceLabel: o.device_label, createdAt: iso(o.created_at), paidAt: iso(o.paid_at), acceptedAt: iso(o.accepted_at), readyAt: iso(o.ready_at),
  }
}

/* ── 알리기 ── */
export const kioskOf = (o: OrderRow): Audience | null => (o.device_id ? `kiosk:${o.device_id}` : null)
/** 앱으로 주문한 손님 */
export const ownerOf = (o: OrderRow): Audience | null => (o.owner_id ? `owner:${o.owner_id}` : null)
export const everyone = (o: OrderRow): (Audience | null)[] => [kioskOf(o), 'staff', 'display', ownerOf(o)]

/** 직원 화면에 새 주문을 알린다. 직원 화면이 받았다고 답해야(acceptOrder) 번호가 나온다 */
export function emitPaid(x: HubContext, o: OrderRow): void {
  x.emit('order.paid', o.order_id, o.revision, ['staff'], {
    orderId: o.order_id, deviceLabel: o.device_label, channel: o.channel, fulfillment: o.fulfillment, totalWon: o.total_won, paidAt: iso(o.paid_at),
    lines: orderLines(x, o.order_id).map(l => ({
      name: l.name, easyName: l.easy_name, quantity: l.quantity,
      optionLabels: [...JSON.parse(l.option_labels) as string[], ...JSON.parse(l.ticket_notes) as string[]],
    })),
  })
}

/* ── 바꾸기 ── */
/** 주문의 상태를 바꾸고 revision 을 올린다. 바뀐 주문을 돌려준다 */
export function moveOrderTo(x: HubContext, o: OrderRow, event: string, to: OrderStatus, more: Record<string, SqlStorageValue> = {}): OrderRow {
  x.sql.update('orders', { order_id: o.order_id }, { status: x.next('order', o.status, event, to), revision: o.revision + 1, ...more })
  return findOrder(x, o.order_id)!
}
/** 돈을 안 받은 주문을 닫는다 */
export function cancelUnpaidOrder(x: HubContext, o: OrderRow, event: 'customer.changed' | 'session.ended', reason: string): void {
  const closed = moveOrderTo(x, o, event, 'CANCELLED', { cancel_reason: reason, cancelled_at: x.now })
  x.emit('order.cancelled', o.order_id, closed.revision, [kioskOf(o), ownerOf(o)], { orderId: o.order_id, number: null, reason })
}
