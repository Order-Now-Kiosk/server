// 모의 결제 (MOCK_PAYMENT=on). 진짜 결제사와 단말기가 없어서 카드를 읽고 몇 초 뒤 서버가 스스로 승인한다.
// 앱에 등록한 카드(APP_CARD)는 읽을 것이 없어 시도를 만든 때부터 센다.
// 카드를 읽기 전(AWAITING_CARD)에는 하지 않는다. 키오스크는 결제 방법 화면을 열 때 시도를 만들므로, 그때 승인하면 현금을 고르려던 손님도 결제된다.
// 돈을 받지 않고 주문이 접수되므로 운영에서는 반드시 끈다
import type { NextJob } from '../hub/jobs'
import { findOrder, type AttemptRow, type RefundRow } from '../hub/order-store'
import { failAttempt, MOCK_APPROVAL_NO, succeed } from '../hub/payment'
import { finishRefund } from '../hub/refund'
import { SECOND } from '../lib/time'
import { DECLINED_LAST4 } from './mock-cards'

/** 모의 단말기가 있는 화면은 1.6초쯤에 스스로 결과를 올린다. 거절이나 답 없음도 시험할 수 있게 그보다 늦게 한다 */
const APPROVE = 4 * SECOND, REFUND = 3 * SECOND

export const mockPaymentJobs: NextJob[] = [
  sql => {
    const a = sql.one<AttemptRow>("SELECT * FROM payment_attempts WHERE status = 'PROCESSING' ORDER BY read_at LIMIT 1")
    if (a?.method === 'APP_CARD') return { at: a.read_at! + APPROVE, run: x => {
      const o = findOrder(x, a.order_id)!
      if (a.masked_pan?.endsWith(DECLINED_LAST4)) failAttempt(x, o, a, 'provider.declined', 'LIMIT')
      else succeed(x, o, a, 'provider.approved', { approval_no: MOCK_APPROVAL_NO })
    } }
    return a && { at: a.read_at! + APPROVE, run: x => succeed(x, findOrder(x, a.order_id)!, a, 'bridge.approved', { approval_no: MOCK_APPROVAL_NO, card_name: '체험카드', masked_pan: '1234-56**-****-7890' }) }
  },
  /* 서버가 승인한 것은 단말기가 모르는 거래라 취소도 서버가 한다 */
  sql => {
    const r = sql.one<RefundRow>(
      `SELECT r.* FROM refunds r JOIN payment_attempts a USING (attempt_id)
       WHERE r.status = 'PENDING' AND r.conflict_id IS NULL AND a.approval_no = ? AND a.terminal_tx_id IS NULL ORDER BY r.created_at LIMIT 1`, MOCK_APPROVAL_NO)
    return r && { at: r.created_at + REFUND, run: x => finishRefund(x, r, 'provider.refunded') }
  },
]
