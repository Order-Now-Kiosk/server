// 모의 직원 (MOCK_STAFF=on). 직원 태블릿 화면이 아직 없어서 서버가 직원이 할 일을 대신한다.
// 이것이 없으면 돈을 낸 주문이 번호를 못 받고 '접수 확인 중'에 머문다. 운영에서는 반드시 끈다
import type { NextJob } from '../hub/jobs'
import { claimHelp, finishHelp, type HelpRow } from '../hub/help'
import { acceptOrder, orderPickedUp, orderReady } from '../hub/order'
import { findOrder, type AttemptRow, type OrderRow, type RefundRow } from '../hub/order-store'
import { succeed } from '../hub/payment'
import { finishRefund } from '../hub/refund'
import { SECOND } from '../lib/time'

/** 사람이 하는 데 걸린다고 칠 시간 */
const ACCEPT = 1.2 * SECOND, READY = 20 * SECOND, PICK_UP = 180 * SECOND, CASH = 8 * SECOND, CLAIM_HELP = 4 * SECOND, FINISH_HELP = 12 * SECOND

export const mockStaffJobs: NextJob[] = [
  sql => {
    const o = sql.one<OrderRow>("SELECT * FROM orders WHERE status = 'ACCEPTANCE_PENDING' ORDER BY paid_at LIMIT 1")
    return o && { at: o.paid_at! + ACCEPT, run: x => acceptOrder(x, o) }
  },
  sql => {
    const o = sql.one<OrderRow>("SELECT * FROM orders WHERE status = 'ACCEPTED' ORDER BY accepted_at LIMIT 1")
    return o && { at: o.accepted_at! + READY, run: x => orderReady(x, o) }
  },
  sql => {
    const o = sql.one<OrderRow>("SELECT * FROM orders WHERE status = 'READY' ORDER BY ready_at LIMIT 1")
    return o && { at: o.ready_at! + PICK_UP, run: x => orderPickedUp(x, o) }
  },
  sql => {
    const a = sql.one<AttemptRow>("SELECT * FROM payment_attempts WHERE status = 'AWAITING_CASH' ORDER BY created_at LIMIT 1")
    return a && { at: a.created_at + CASH, run: x => succeed(x, findOrder(x, a.order_id)!, a, 'staff.cash_received') }
  },
  sql => {
    const r = sql.one<RefundRow>("SELECT r.* FROM refunds r JOIN payment_attempts a USING (attempt_id) WHERE r.status = 'PENDING' AND a.method = 'CASH' ORDER BY r.created_at LIMIT 1")
    return r && { at: r.created_at + CASH, run: x => finishRefund(x, r, 'staff.cash_returned') }
  },
  sql => {
    const r = sql.one<HelpRow>("SELECT * FROM help_requests WHERE status = 'NEW' ORDER BY created_at LIMIT 1")
    return r && { at: r.created_at + CLAIM_HELP, run: x => claimHelp(x, r, '김직원') }
  },
  sql => {
    const r = sql.one<HelpRow>("SELECT * FROM help_requests WHERE status = 'COMING' AND kind <> 'CASH' ORDER BY created_at LIMIT 1")
    return r && { at: Math.max(r.claimed_at!, r.created_at + FINISH_HELP), run: x => finishHelp(x, r, 'staff.complete') }
  },
]
