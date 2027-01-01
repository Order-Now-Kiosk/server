// 세션: 손님 한 명이 첫 화면을 누른 때부터 떠날 때까지
import type { Session } from '../generated/schema'
import { fail } from '../lib/errors'
import { iso, MINUTE } from '../lib/time'
import { accepting } from './accepting'
import { loadCart, newCart, saveCart, type Fulfillment } from './cart-store'
import type { HubContext, HubHandler } from './context'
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

