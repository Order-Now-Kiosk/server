// 결제 시도. 한 주문에 살아 있거나 성공한 시도는 하나뿐이다
import type { PaymentStatus } from '../generated/schema'
import { fail, invalid } from '../lib/errors'
import { SECOND } from '../lib/time'
import { accepting } from './accepting'
import { itemCount, loadCart, saveCart } from './cart-store'
import type { HubContext, HubHandler } from './context'
import { finishHelp, newHelp, openCashHelp } from './help'
import { attemptView, cancelUnpaidOrder, emitPaid, findOrder, kioskOf, liveAttempt, moveOrderTo, myOrder, type AttemptRow, type OrderRow } from './order-store'
import { sessionOf, touch } from './session-store'
import { soldOutList, soldOutPart } from './stock'

export const findAttempt = (x: HubContext, attemptId: string) => x.sql.one<AttemptRow>('SELECT * FROM payment_attempts WHERE attempt_id = ?', attemptId)
function myAttempt(x: HubContext, params: Record<string, string>): [OrderRow, AttemptRow] {
  const o = myOrder(x, params.orderId!), a = findAttempt(x, params.attemptId!)
  return a?.order_id === o.order_id ? [o, a] : fail('NOT_FOUND')
}
const LIVE: PaymentStatus[] = ['AWAITING_CARD', 'AWAITING_CASH', 'PROCESSING', 'UNKNOWN']
const isLive = (a: AttemptRow) => LIVE.includes(a.status)
const isPaid = (o: OrderRow) => ['ACCEPTANCE_PENDING', 'ACCEPTED', 'READY', 'PICKED_UP'].includes(o.status)

/* ── 시도의 상태 바꾸기 ── */
function emitPayment(x: HubContext, o: OrderRow, a: AttemptRow): void {
  x.emit('payment.changed', a.attempt_id, a.revision, [kioskOf(o), 'staff'],
    { orderId: o.order_id, attemptId: a.attempt_id, method: a.method, status: a.status, amountWon: a.amount_won, deviceLabel: o.device_label })
}
function move(x: HubContext, o: OrderRow, a: AttemptRow, event: string, to: PaymentStatus, more: Record<string, SqlStorageValue> = {}): AttemptRow {
  x.sql.update('payment_attempts', { attempt_id: a.attempt_id }, { status: x.next('paymentAttempt', a.status, event, to), revision: a.revision + 1, ...more })
  const changed = findAttempt(x, a.attempt_id)!
  emitPayment(x, o, changed)
  return changed
}

