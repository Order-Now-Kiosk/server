// 도움 요청: 직원 부르기, 현금 받기, 자리로 가져다 주기, 카드를 두고 감
import type { HelpRequest } from '../generated/schema'
import { fail } from '../lib/errors'
import { iso } from '../lib/time'
import type { HubContext, HubHandler } from './context'
import { myOrder } from './order-store'
import { findSession } from './session-store'

export interface HelpRow {
  help_id: string; kind: HelpRequest['kind']; device_id: string; device_label: string; session_id: string | null; order_id: string | null
  status: HelpRequest['status']; revision: number; step: string | null; asked_text: string | null; amount_won: number | null; item_count: number
  assignee_name: string | null; customer_left: number; created_at: number; claimed_at: number | null
}

/** 손님이 한 말(askedText)은 직원에게만 보인다 */
export const helpView = (r: HelpRow, forStaff: boolean): HelpRequest => ({
  helpId: r.help_id, kind: r.kind, deviceId: r.device_id, deviceLabel: r.device_label, status: r.status, step: r.step,
  askedText: forStaff ? r.asked_text : null, amountWon: r.amount_won, itemCount: r.item_count, orderId: r.order_id,
  assigneeName: r.assignee_name, customerLeft: !!r.customer_left, createdAt: iso(r.created_at),
})
export const findHelp = (x: HubContext, helpId: string) => x.sql.one<HelpRow>('SELECT * FROM help_requests WHERE help_id = ?', helpId)

