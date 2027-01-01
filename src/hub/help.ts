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

function emitHelp(x: HubContext, helpId: string): void {
  const r = findHelp(x, helpId)!
  x.emit('help.changed', helpId, r.revision, ['staff'], helpView(r, true))
  x.emit('help.changed', helpId, r.revision, [`kiosk:${r.device_id}`], helpView(r, false))
}
function move(x: HubContext, r: HelpRow, event: string, to: HelpRow['status'], more: Record<string, SqlStorageValue> = {}): void {
  x.sql.update('help_requests', { help_id: r.help_id }, { status: x.next('helpRequest', r.status, event, to), revision: r.revision + 1, ...more })
  emitHelp(x, r.help_id)
}

interface NewHelp { kind: HelpRow['kind']; sessionId?: string | null; step: string; askedText?: string | null; amountWon?: number; itemCount?: number; orderId?: string | null }
export function newHelp(x: HubContext, device: { id: string; label: string }, h: NewHelp): string {
  const helpId = x.id('hlp')
  x.sql.insert('help_requests', {
    help_id: helpId, kind: h.kind, device_id: device.id, device_label: device.label, session_id: h.sessionId ?? null, order_id: h.orderId ?? null,
    status: 'NEW', revision: 1, step: h.step, asked_text: h.askedText ?? null, amount_won: h.amountWon ?? null, item_count: h.itemCount ?? 0, created_at: x.now,
  })
  emitHelp(x, helpId)
  return helpId
}
/** 끝내고, 손님이 한 말을 모든 곳에서 지운다 */
export function finishHelp(x: HubContext, r: HelpRow, event: 'staff.complete' | 'auto_resolved' | 'customer.cancel'): void {
  x.sql.run("UPDATE events SET data = json_set(data, '$.askedText', NULL) WHERE entity_id = ?", r.help_id)
  move(x, r, event, 'DONE', { asked_text: null })
}
export const claimHelp = (x: HubContext, r: HelpRow, name: string) => move(x, r, 'staff.claim', 'COMING', { assignee_name: name, claimed_at: x.now })
/** 부른 손님이 떠났다. 요청은 남기고 표시만 한다 */
export const markCustomerLeft = (x: HubContext, r: HelpRow) => move(x, r, 'session.ended', r.status, { customer_left: 1 })

export const openCashHelp = (x: HubContext, orderId: string) =>
  x.sql.one<HelpRow>("SELECT * FROM help_requests WHERE kind = 'CASH' AND order_id = ? AND status <> 'DONE'", orderId)

const myHelp = (x: HubContext, helpId: string) => x.mine(findHelp(x, helpId))
const answer = (x: HubContext, helpId: string, status = 200): [number, HelpRequest] => [status, helpView(findHelp(x, helpId)!, x.actor.kind === 'STAFF')]

export const helpHandlers = {
  callStaff(x, { body }) {
    const b = body as { kind: 'HELP' | 'BRING' | 'CARD_LEFT'; sessionId?: string; step: string; askedText?: string; orderId?: string; itemCount?: number }, kiosk = x.kiosk
    if (b.sessionId && findSession(x, b.sessionId)?.device_id !== kiosk.id) fail('NOT_FOUND')
    const order = b.orderId ? myOrder(x, b.orderId) : null

    const open = x.sql.one<HelpRow>("SELECT * FROM help_requests WHERE device_id = ? AND kind = ? AND status <> 'DONE'", kiosk.id, b.kind)
    if (open && !open.customer_left) return answer(x, open.help_id)
    /* 떠난 손님의 요청이 남아 있으면 닫는다. 새 손님의 것과 섞이지 않게 한다 */
    if (open) finishHelp(x, open, 'auto_resolved')

    if (b.kind === 'BRING' && order) {
      const place = `${kiosk.label} 옆`
      x.sql.update('orders', { order_id: order.order_id }, { bring_to: place })
      x.sql.update('tickets', { order_id: order.order_id }, { counter: place })
    }
    return answer(x, newHelp(x, kiosk, b), 201)
  },

  listHelp: x => [200, {
    helpRequests: x.sql.all<HelpRow>("SELECT * FROM help_requests WHERE status <> 'DONE' ORDER BY created_at, help_id").map(r => helpView(r, true)),
  }],

  claimHelp(x, { params }) {
    const r = myHelp(x, params.helpId!), me = x.actor.kind === 'STAFF' ? x.actor.name : ''
    if (r.status !== 'NEW' && r.assignee_name !== me) fail('ALREADY_CLAIMED')
    if (r.status === 'NEW') claimHelp(x, r, me)
    return answer(x, r.help_id)
  },
  completeHelp(x, { params }) {
    const r = myHelp(x, params.helpId!)
    if (r.status !== 'DONE') finishHelp(x, r, 'staff.complete')
    return answer(x, r.help_id)
  },
  cancelHelp(x, { params }) {
    const r = myHelp(x, params.helpId!)
    if (r.kind !== 'HELP' && r.kind !== 'BRING') fail('NOT_FOUND')
    if (r.status !== 'DONE') finishHelp(x, r, 'customer.cancel')
    return answer(x, r.help_id)
  },
} satisfies Record<string, HubHandler>
