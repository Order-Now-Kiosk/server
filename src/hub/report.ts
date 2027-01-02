// 하루 정리. 주문은 주문한 영업일에, 환불은 돌려준 영업일에 넣는다
import { businessDaySpan, SECOND } from '../lib/time'
import type { HubHandler } from './context'

export const reportHandlers = {
  getDailyReport(x, { query }) {
    const date = (query as { businessDate: string }).businessDate, [from, until] = businessDaySpan(date, x.store.settings.businessDayStart)
    /* 결제는 주문마다 성공한 것이 하나뿐이라 주문 수가 불어나지 않는다 */
    const day = x.sql.one<{ orders: number; cancelled: number; card: number; cash: number; took: number | null }>(
      `SELECT COUNT(*) AS orders, COALESCE(SUM(o.status = 'CANCELLED'), 0) AS cancelled,
         COALESCE(SUM(a.amount_won) FILTER (WHERE a.method IN ('TERMINAL_CARD', 'APP_CARD')), 0) AS card, COALESCE(SUM(a.amount_won) FILTER (WHERE a.method = 'CASH'), 0) AS cash,
         AVG(o.accepted_at - COALESCE(s.created_at, o.created_at)) AS took
       FROM orders o LEFT JOIN payment_attempts a ON a.order_id = o.order_id AND a.status = 'SUCCEEDED' LEFT JOIN sessions s ON s.session_id = o.session_id
       WHERE o.business_date = ? AND o.paid_at IS NOT NULL`, date,
    )!
    /* 주문과 맞지 않는 승인은 받은 돈에 안 넣었으므로 돌려준 것도 빼고 센다 */
    const back = x.sql.one<{ won: number }>("SELECT COALESCE(SUM(amount_won), 0) AS won FROM refunds WHERE status = 'SUCCEEDED' AND conflict_id IS NULL AND finished_at >= ? AND finished_at < ?", from, until)!
    const help = x.sql.one<{ n: number }>('SELECT COUNT(*) AS n FROM help_requests WHERE created_at >= ? AND created_at < ?', from, until)!
    return [200, {
      businessDate: date, orders: day.orders, cancelled: day.cancelled, cardWon: day.card, cashWon: day.cash, refundedWon: back.won,
      helpRequests: help.n, averageOrderSec: day.took === null ? null : Math.round(day.took / SECOND),
    }]
  },
} satisfies Record<string, HubHandler>
