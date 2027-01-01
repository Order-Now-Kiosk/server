// 주문과 결제 시도를 읽고, 보일 모양으로 바꾸고, 바뀐 것을 알린다
import type { Options, Order, OrderStatus, PaymentAttempt, PaymentStatus } from '../generated/schema'
import { iso, SECOND } from '../lib/time'
import type { Fulfillment } from './cart-store'
import type { Audience, HubContext } from './context'

export interface OrderRow {
  order_id: string; session_id: string; cart_id: string; cart_revision: number; channel: 'KIOSK' | 'APP'; device_id: string | null; device_label: string | null
  fulfillment: Fulfillment; status: OrderStatus; revision: number; total_won: number; business_date: string; bring_to: string | null; recall_count: number
  nudges: number; nudge_at: number | null; created_at: number; paid_at: number | null; accepted_at: number | null; ready_at: number | null
}
export interface AttemptRow {
  attempt_id: string; order_id: string; method: 'TERMINAL_CARD' | 'CASH'; status: PaymentStatus; revision: number; amount_won: number
  terminal_id: string | null; terminal_tx_id: string | null; approval_no: string | null; approved_at: number | null; card_name: string | null; masked_pan: string | null
  decline_code: string | null; created_at: number; read_at: number | null; unknown_at: number | null; finished_at: number | null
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

