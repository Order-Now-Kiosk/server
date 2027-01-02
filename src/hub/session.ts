// 세션: 손님 한 명이 첫 화면을 누른 때부터 떠날 때까지
import { isApp } from '../auth/actor'
import type { Session } from '../generated/schema'
import { fail } from '../lib/errors'
import { iso, MINUTE } from '../lib/time'
import { accepting } from './accepting'
import { loadCart, newCart, saveCart, type Fulfillment } from './cart-store'
import type { HubContext, HubHandler } from './context'
import { closePending, liveHandoff, release } from './handoff'
import { finishHelp, markCustomerLeft, type HelpRow } from './help'
import { cancelUnpaidOrder, liveAttempt, openOrderOf } from './order-store'
import { cancelAttempt } from './payment'
import { findSession, sessionOf, type SessionRow } from './session-store'
import { checkVersion } from './version'

/** 30분 동안 쓰지 않으면 끝난다 */
export const SESSION_MS = 30 * MINUTE

/** 화면이 기다리는 시간(초). 서버가 정해 주고 키오스크가 따른다 */
const TIMERS: Session['timers'] = {
  idleSec: 120, idleWarnSec: 20, cardWaitSec: 60, cardHelpSec: 20, resultWaitSec: 30, doneSec: 7, doneUntakenSec: 20, doneReadAloudSec: 45,
  cardLeftRemindSec: 4, cardLeftStaffSec: 15, handoffSec: 60,
}

function sessionView(x: HubContext, s: SessionRow): Session {
  const { storeId } = x.store
  return {
    sessionId: s.session_id, storeId, channel: s.channel, cartId: s.cart_id, cartRevision: loadCart(x, s.cart_id)!.revision,
    catalogVersion: s.catalog_version, layoutVersion: s.layout_version,
    catalogUrl: `/v1/stores/${storeId}/catalog?version=${s.catalog_version}`, layoutUrl: `/v1/stores/${storeId}/layout?version=${s.layout_version}`,
    capabilities: x.capabilities, timers: TIMERS, expiresAt: iso(s.last_active_at + SESSION_MS),
  }
}

/** 손님이 떠났다. 카드를 읽기 전이면 결제를 거두고, 읽은 뒤면 결과가 나올 때까지 주문을 그대로 둔다 */
export function closeSession(x: HubContext, s: SessionRow, status: 'ENDED' | 'EXPIRED', reason: string): void {
  x.sql.update('sessions', { session_id: s.session_id }, { status, end_reason: reason, ended_at: x.now })

  const handoff = liveHandoff(x, s.cart_id)
  if (handoff && !s.device_id) {
    /* 키오스크에서 쓰고 있는 장바구니는 그대로 둔다. 되돌아올 때 닫힌다 */
    if (handoff.status === 'CLAIMED') return
    closePending(x, handoff, 'app.cancel', 'CANCELLED')
  }

  const order = openOrderOf(x, s.cart_id)
  if (order) {
    const attempt = liveAttempt(x, order.order_id)
    if (attempt?.status === 'AWAITING_CARD' || attempt?.status === 'AWAITING_CASH') cancelAttempt(x, order, attempt, 'customer.back')
    if (!liveAttempt(x, order.order_id)) cancelUnpaidOrder(x, order, 'session.ended', 'LEFT')
  }
  for (const help of x.sql.all<HelpRow>("SELECT * FROM help_requests WHERE session_id = ? AND status <> 'DONE'", s.session_id)) {
    if (help.kind === 'CASH') finishHelp(x, help, 'auto_resolved')
    else markCustomerLeft(x, help)
  }
  if (openOrderOf(x, s.cart_id)) return
  if (handoff?.status === 'CLAIMED') return release(x, handoff, 'session.ended')
  const cart = loadCart(x, s.cart_id)!
  if (cart.status === 'OPEN') saveCart(x, { ...cart, status: 'CLOSED', lines: [] })
}

export const sessionHandlers = {
  startSession(x, { body }) {
    const { storeId, channel, fulfillment, atStore } = body as { storeId: string; channel: 'KIOSK' | 'APP'; fulfillment?: Fulfillment; atStore?: boolean }
    const owner = isApp(x.actor) ? x.actor : null, kiosk = owner ? null : x.kiosk
    checkVersion(x.client)
    if (channel !== (owner ? 'APP' : 'KIOSK') || storeId !== x.store.storeId) fail('FORBIDDEN')
    if (!accepting(x, kiosk ?? undefined).open) fail('STORE_CLOSED')

    /* 이 키오스크에 끝나지 않은 세션이 있으면 닫고 새로 만든다 */
    const old = kiosk && x.sql.one<SessionRow>("SELECT * FROM sessions WHERE device_id = ? AND status = 'ACTIVE'", kiosk.id)
    if (old) closeSession(x, old, 'ENDED', 'RESTART')

    const sessionId = x.id('ses'), cartId = newCart(x, sessionId, fulfillment ?? null)
    x.sql.insert('sessions', {
      session_id: sessionId, cart_id: cartId, channel, device_id: kiosk?.id ?? null, owner_id: owner?.id ?? null, at_store: owner && Number(atStore ?? false), catalog_version: x.store.catalogVersion, layout_version: x.store.layoutVersion,
      status: 'ACTIVE', created_at: x.now, last_active_at: x.now,
    })
    if (owner) x.keepRefs(owner.id, sessionId, cartId)
    return [201, sessionView(x, sessionOf(x, sessionId))]
  },

  endSession(x, { params, query }) {
    const s = x.mine(findSession(x, params.sessionId!))
    if (s.status === 'ACTIVE') closeSession(x, s, 'ENDED', query.reason as string)
    return [204]
  },
} satisfies Record<string, HubHandler>
