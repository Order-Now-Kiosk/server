// 환불과 확인이 필요한 결제. PIN 은 Worker 가 먼저 확인하고(src/index.ts) 여기로는 넘기지 않는다
import type { PaymentConflict } from '../generated/schema'
import { fail, invalid } from '../lib/errors'
import { iso, MINUTE, SECOND } from '../lib/time'
import type { HubContext, HubHandler } from './context'
import { attemptView, findOrder, everyone, moveOrderTo, myOrder, orderView, ownerOf, refundView, terminalRefund, ticketOf, type AttemptRow, type OrderRow, type RefundRow } from './order-store'
import { failAttempt, findAttempt, myAttempt, succeed } from './payment'

interface ConflictRow {
  conflict_id: string; order_id: string; attempt_id: string; kind: PaymentConflict['kind']; amount_won: number; terminal_id: string; terminal_tx_id: string | null
  approval_no: string | null; approved_at: number | null; device_label: string | null; status: PaymentConflict['status']; received_at: number
}
const conflictView = (c: ConflictRow): PaymentConflict => ({
  conflictId: c.conflict_id, orderId: c.order_id, attemptId: c.attempt_id, kind: c.kind, amountWon: c.amount_won, terminalId: c.terminal_id,
  terminalTxId: c.terminal_tx_id, approvalNo: c.approval_no, deviceLabel: c.device_label ?? '', status: c.status, receivedAt: iso(c.received_at),
})
const findConflict = (x: HubContext, id: string) => x.sql.one<ConflictRow>('SELECT * FROM payment_conflicts WHERE conflict_id = ?', id)
const findRefund = (x: HubContext, id: string) => x.sql.one<RefundRow>('SELECT * FROM refunds WHERE refund_id = ?', id)

/** 정한 사람. 나중에 누가 했는지 찾을 수 있게 남긴다 */
const me = (x: HubContext) => x.actor.id

/* ── 환불의 상태 ── */
function emitRefund(x: HubContext, o: OrderRow, r: RefundRow): void {
  const data = { refundId: r.refund_id, orderId: o.order_id, status: r.status, amountWon: r.amount_won, terminal: null }
  x.emit('refund.changed', r.refund_id, r.revision, ['staff', ownerOf(o)], data)
  /* 단말기에 취소를 보내는 것은 결제한 키오스크 한 대다. 승인 정보도 그 기기에만 간다 */
  if (o.device_id) x.emit('refund.changed', r.refund_id, r.revision, [`kiosk:${o.device_id}`], { ...data, terminal: r.status === 'PENDING' ? terminalRefund(x, r) : null })
}
interface NewRefund { amountWon: number; reason: string; note: string | null; conflictId?: string }
function newRefund(x: HubContext, o: OrderRow, a: AttemptRow, f: NewRefund): RefundRow {
  const refundId = x.id('ref')
  x.sql.insert('refunds', {
    refund_id: refundId, order_id: o.order_id, attempt_id: a.attempt_id, conflict_id: f.conflictId ?? null, amount_won: f.amountWon,
    status: 'PENDING', revision: 1, reason: f.reason, note: f.note, requested_by: me(x), created_at: x.now,
  })
  const r = findRefund(x, refundId)!
  emitRefund(x, o, r)
  return r
}
/** 돌려줬거나, 단말기가 거절했다 */
export function finishRefund(x: HubContext, r: RefundRow, event: 'provider.refunded' | 'staff.cash_returned' | 'provider.rejected', terminalTxId: string | null = null): void {
  const to = event === 'provider.rejected' ? 'FAILED' : 'SUCCEEDED'
  x.sql.update('refunds', { refund_id: r.refund_id }, { status: x.next('refund', r.status, event, to), revision: r.revision + 1, terminal_tx_id: terminalTxId, finished_at: x.now })
  /* 맞지 않는 승인을 돌려주지 못했다. 다시 정할 수 있게 연다 */
  if (to === 'FAILED' && r.conflict_id) x.sql.update('payment_conflicts', { conflict_id: r.conflict_id }, { status: 'OPEN' })
  emitRefund(x, findOrder(x, r.order_id)!, findRefund(x, r.refund_id)!)
}

/** 돈을 돌려줄 수 있는 주문. 이미 건네 드린 주문(PICKED_UP)은 주문한 영업일이 끝나기 전까지만 */
const REFUNDABLE = ['ACCEPTANCE_PENDING', 'ACCEPTED', 'READY', 'PICKED_UP', 'CANCELLED']
/** 이만큼 지나도 결과가 없는 환불은 확인할 것에 넣는다 */
const SILENT_MS = 10 * MINUTE

export const refundHandlers = {
  refundOrder(x, { params, body }) {
    const o = myOrder(x, params.orderId!), b = body as { attemptId: string; amountWon: number; reason: string; note?: string }
    const found = findAttempt(x, b.attemptId), a = found?.order_id === o.order_id ? found : fail('NOT_FOUND')
    /* 하고 있거나 끝난 환불이 있으면 또 하지 않는다. 데이터베이스(one_refund_per_attempt)도 막는다 */
    if (x.sql.one("SELECT 1 FROM refunds WHERE attempt_id = ? AND conflict_id IS NULL AND status <> 'FAILED'", a.attempt_id)) fail('REFUND_IN_PROGRESS')
    if (a.status !== 'SUCCEEDED' || !REFUNDABLE.includes(o.status)) fail('ORDER_STATE', { currentRevision: o.revision })
    /* 영업일이 바뀌는 시각을 늦추면 오늘 주문의 영업일이 지금보다 뒤일 수 있다. 그것은 지난 것이 아니다 */
    if (o.status === 'PICKED_UP' && o.business_date < x.businessDate) fail('REFUND_CLOSED')
    if (b.amountWon !== a.amount_won) invalid('amountWon', '전액만 돌려줄 수 있어요')

    /* 앞선 환불이 거절돼 다시 하는 것이면 주문은 이미 취소돼 있다. 취소를 또 알리지 않는다 */
    if (o.status !== 'CANCELLED') {
      x.sql.update('tickets', { order_id: o.order_id }, { open: 0 })
      const closed = moveOrderTo(x, o, 'refund.requested', 'CANCELLED', { cancel_reason: b.reason, cancelled_at: x.now, nudge_at: null })
      x.emit('order.cancelled', o.order_id, closed.revision, everyone(o), { orderId: o.order_id, number: ticketOf(x, o.order_id)?.number ?? null, reason: b.reason })
    }
    return [202, refundView(newRefund(x, o, a, { amountWon: a.amount_won, reason: b.reason, note: b.note ?? null }))]
  },

  /** 카드는 결제한 키오스크가, 현금은 돌려준 직원이 올린다. 키오스크가 꺼져 있으면 직원이 단말기에서 취소하고 올릴 수 있다 */
  reportRefundResult(x, { params, body }) {
    const r = findRefund(x, params.refundId!) ?? fail('NOT_FOUND'), o = myOrder(x, r.order_id), { result, terminalTxId } = body as { result: 'REFUNDED' | 'REJECTED' | 'CASH_RETURNED'; terminalTxId?: string | null }
    const event = ({ REFUNDED: 'provider.refunded', REJECTED: 'provider.rejected', CASH_RETURNED: 'staff.cash_returned' } as const)[result]
    if (r.status === (result === 'REJECTED' ? 'FAILED' : 'SUCCEEDED')) return [200, refundView(r)]
    const cash = findAttempt(x, r.attempt_id)!.method === 'CASH'
    if (r.status !== 'PENDING' || cash !== (result === 'CASH_RETURNED')) fail('ORDER_STATE', { currentRevision: o.revision })
    finishRefund(x, r, event, terminalTxId ?? null)
    return [200, refundView(findRefund(x, r.refund_id)!)]
  },

  /* ── 확인이 필요한 결제 ── */
  listUnresolved(x) {
    const attempts = x.sql.all<AttemptRow>("SELECT * FROM payment_attempts WHERE status = 'UNKNOWN' ORDER BY created_at, attempt_id")
    const conflicts = x.sql.all<ConflictRow>("SELECT * FROM payment_conflicts WHERE status = 'OPEN' ORDER BY received_at, conflict_id")
    const unaccepted = x.sql.all<{ order_id: string }>("SELECT order_id FROM orders WHERE status = 'ACCEPTANCE_PENDING' AND paid_at < ? ORDER BY paid_at, order_id", x.now - 30 * SECOND)
    /* 다시 한 환불이 있으면 앞선 실패는 빼고 마지막 것만 본다. 맞지 않는 승인의 실패는 conflicts 에 다시 나온다 */
    const refunds = x.sql.all<RefundRow>(
      `SELECT * FROM refunds r WHERE (status = 'PENDING' AND created_at < ?)
         OR (status = 'FAILED' AND conflict_id IS NULL AND NOT EXISTS (SELECT 1 FROM refunds n WHERE n.attempt_id = r.attempt_id AND n.conflict_id IS NULL AND n.rowid > r.rowid))
       ORDER BY created_at, refund_id`, x.now - SILENT_MS,
    )
    return [200, {
      attempts: attempts.map(a => attemptView(x, a)), conflicts: conflicts.map(conflictView),
      unaccepted: unaccepted.map(o => orderView(x, o.order_id)), failedRefunds: refunds.map(refundView),
    }]
  },

  /** 단말기 매출 내역과 맞춰 본 뒤, 결과를 모르던 결제를 됐다 또는 안 됐다로 정한다 */
  resolvePayment(x, { params, body }) {
    const [o, a] = myAttempt(x, params), { outcome, terminalTxId, note } = body as { outcome: 'SUCCEEDED' | 'FAILED'; terminalTxId?: string; note: string }
    if (a.status !== 'UNKNOWN') fail('ORDER_STATE', { currentRevision: o.revision })
    if (outcome === 'SUCCEEDED' && terminalTxId && x.sql.one('SELECT 1 FROM payment_attempts WHERE terminal_id IS ? AND terminal_tx_id = ? AND attempt_id <> ?', a.terminal_id, terminalTxId, a.attempt_id)) {
      invalid('terminalTxId', '다른 주문에 쓴 승인이에요')
    }
    x.sql.update('payment_attempts', { attempt_id: a.attempt_id }, { resolved_by: me(x), resolved_note: note })
    if (outcome === 'SUCCEEDED') succeed(x, o, a, 'manager.resolved', { terminal_tx_id: terminalTxId ?? null })
    else failAttempt(x, o, a, 'manager.resolved_failed')
    return [200, attemptView(x, findAttempt(x, a.attempt_id)!)]
  },

  /** 주문과 맞지 않는 승인을 돌려주거나(REFUND), 매출 내역에 없으면 적어 두고 닫는다(NOT_CHARGED) */
  resolveConflict(x, { params, body }) {
    const c = findConflict(x, params.conflictId!) ?? fail('NOT_FOUND'), { action, note } = body as { action: 'REFUND' | 'NOT_CHARGED'; note: string }
    if (c.status === 'CLOSED') return [200, conflictView(c)]
    if (action === 'REFUND') {
      /* 그 승인으로 낸 다른 주문이 있다. 여기서 돌려주면 그 주문의 돈이 사라진다 */
      if (c.terminal_tx_id && x.sql.one("SELECT 1 FROM payment_attempts WHERE terminal_id = ? AND terminal_tx_id = ? AND status = 'SUCCEEDED'", c.terminal_id, c.terminal_tx_id)) {
        invalid('action', '다른 주문의 결제예요. 돌려주려면 그 주문에서 환불해 주세요')
      }
      if (x.sql.one("SELECT 1 FROM refunds WHERE attempt_id = ? AND status = 'PENDING'", c.attempt_id)) fail('REFUND_IN_PROGRESS')
      newRefund(x, findOrder(x, c.order_id)!, findAttempt(x, c.attempt_id)!, { amountWon: c.amount_won, reason: c.kind, note, conflictId: c.conflict_id })
    }
    x.sql.update('payment_conflicts', { conflict_id: c.conflict_id }, { status: 'CLOSED', action, note, resolved_by: me(x), closed_at: x.now })
    return [200, conflictView(findConflict(x, c.conflict_id)!)]
  },
} satisfies Record<string, HubHandler>
