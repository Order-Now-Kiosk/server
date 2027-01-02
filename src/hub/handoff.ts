// 휴대폰에서 담은 것을 키오스크로 넘기기. NFC 는 키오스크의 주소(connectRef)를 휴대폰이 읽고, QR코드는 휴대폰의 번호(code)를 키오스크가 읽는다.
// 장바구니는 하나다. 넘기면 키오스크 세션이 그 장바구니를 가리키고, 되돌리면 키오스크는 새 장바구니를 받는다
import { isApp } from '../auth/actor'
import type { Handoff } from '../generated/schema'
import { fail, invalid } from '../lib/errors'
import { toBase64Url } from '../lib/ids'
import { iso, MINUTE } from '../lib/time'
import { accepting } from './accepting'
import { cartTotal, cartView, itemCount, loadCart, myCart, newCart, saveCart, type CartData } from './cart-store'
import type { HubContext, HubHandler } from './context'
import { cancelUnpaidOrder, liveAttempt, openOrderOf } from './order-store'
import { findSession, sessionOf, touch, type SessionRow } from './session-store'
import { soldOutDiffs } from './stock'

export interface HandoffRow {
  handoff_id: string; cart_id: string; owner_id: string; device_id: string; device_label: string; session_id: string | null; status: Handoff['status']; revision: number
  text_level: number | null; connect_ref: string | null; code: string | null; release_asked: number; created_at: number; expires_at: number
}
interface CodeRow { code: string; handoff_id: string; cart_id: string; cart_revision: number; text_level: number | null; expires_at: number; used_at: number | null }

/** 주소와 번호를 쓸 수 있는 시간. 넘긴 것을 키오스크가 받을 때까지도 이만큼 기다린다 */
const LIFE = MINUTE
/** 태그에 싣는 주소의 앞부분. 진짜 주소를 정하면 앱의 appDomain 과 함께 바꾼다 */
const LINK = 'https://ordernow.example/k'
const newCode = () => toBase64Url(crypto.getRandomValues(new Uint8Array(16)))

/* ── 찾기 ── */
const findHandoff = (x: HubContext, handoffId: string) => x.sql.one<HandoffRow>('SELECT * FROM handoffs WHERE handoff_id = ?', handoffId)
const myHandoff = (x: HubContext, handoffId: string) => x.mine(findHandoff(x, handoffId))
/** 이 장바구니를 키오스크가 받기를 기다리거나, 받아서 쓰고 있는 인계 */
export const liveHandoff = (x: HubContext, cartId: string) => x.sql.one<HandoffRow>("SELECT * FROM handoffs WHERE cart_id = ? AND status IN ('PENDING', 'CLAIMED')", cartId)
/** 키오스크가 받아서 쓰고 있는 인계 */
export function claimedHandoff(x: HubContext, cartId: string): HandoffRow | null {
  const h = liveHandoff(x, cartId)
  return h?.status === 'CLAIMED' ? h : null
}
/** 이 키오스크가 아직 안 받은 인계 */
export function pendingOf(x: HubContext, deviceId: string) {
  const h = x.sql.one<HandoffRow>("SELECT * FROM handoffs WHERE device_id = ? AND status = 'PENDING'", deviceId)
  return h && pendingData(x, h)
}

/* ── 보일 모양과 알림 ── */
const EDITOR: Partial<Record<Handoff['status'], Handoff['editableBy']>> = { PENDING: null, CLAIMED: 'KIOSK', COMPLETED: null }
function view(x: HubContext, handoffId: string): Handoff {
  const h = findHandoff(x, handoffId)!, order = currentOrder(x, h)
  return {
    handoffId, status: h.status, storeId: x.store.storeId, deviceId: h.device_id, deviceLabel: h.device_label, ...(h.text_level !== null && { textLevel: h.text_level }),
    cart: cartView(x, loadCart(x, h.cart_id)!), editableBy: h.status in EDITOR ? EDITOR[h.status]! : 'APP',
    currentOrderId: order?.order_id ?? null, currentOrderStatus: order?.status ?? null, expiresAt: iso(h.expires_at),
  }
}
/** 이 인계로 만든 주문. 돈을 내기 전에 그만둔 것은 빼고 본다 */
const currentOrder = (x: HubContext, h: HandoffRow) =>
  x.sql.one<{ order_id: string; status: Handoff['currentOrderStatus'] }>("SELECT order_id, status FROM orders WHERE handoff_id = ? AND (status = 'PAYMENT_PENDING' OR paid_at IS NOT NULL)", h.handoff_id)
const answer = (x: HubContext, handoffId: string, status = 200): [number, Handoff] => [status, view(x, handoffId)]

function pendingData(x: HubContext, h: HandoffRow) {
  const cart = loadCart(x, h.cart_id)!
  return { handoffId: h.handoff_id, connectRef: h.connect_ref!, itemCount: itemCount(cart.lines), totalWon: cartTotal(cart), expiresAt: iso(h.expires_at) }
}
function emitChanged(x: HubContext, handoffId: string): void {
  const h = findHandoff(x, handoffId)!
  x.emit('handoff.changed', handoffId, h.revision, [`kiosk:${h.device_id}`, `owner:${h.owner_id}`], { handoffId, status: h.status, currentOrderId: currentOrder(x, h)?.order_id ?? null })
}
const change = (x: HubContext, h: HandoffRow, event: string, to: Handoff['status'], more: Record<string, SqlStorageValue> = {}) =>
  x.sql.update('handoffs', { handoff_id: h.handoff_id }, { status: x.next('handoff', h.status, event, to), revision: h.revision + 1, ...more })

/* ── 끝내기 ── */
/** 키오스크가 받지 않고 끝났다. 앱에서 다시 고칠 수 있다 */
export function closePending(x: HubContext, h: HandoffRow, event: string, to: 'DECLINED' | 'EXPIRED' | 'CANCELLED'): void {
  change(x, h, event, to, { closed_at: x.now })
  touch(x, loadCart(x, h.cart_id)!.sessionId)
  emitChanged(x, h.handoff_id)
}
/** 끊은 키오스크의 주소는 더 못 쓰고, 그 키오스크가 받을 것도 없던 일로 한다 */
export function dropDevices(x: HubContext, deviceIds: string[]): void {
  const left = JSON.stringify(deviceIds)
  x.sql.run('UPDATE connect_refs SET used_at = ? WHERE used_at IS NULL AND device_id NOT IN (SELECT value FROM json_each(?))', x.now, left)
  for (const h of x.sql.all<HandoffRow>("SELECT * FROM handoffs WHERE status = 'PENDING' AND device_id NOT IN (SELECT value FROM json_each(?))", left)) closePending(x, h, 'kiosk.decline', 'DECLINED')
}
/** 키오스크에서 고친 내용까지 휴대폰으로 돌려준다. 아직 안 낸 주문은 먼저 닫아야 한다 */
export function release(x: HubContext, h: HandoffRow, event: 'app.release' | 'terminal.cancelled' | 'session.ended'): void {
  change(x, h, event, 'RELEASED', { closed_at: x.now })
  const kiosk = sessionOf(x, h.session_id!), cart = loadCart(x, h.cart_id)!
  if (kiosk.status === 'ACTIVE') x.sql.update('sessions', { session_id: kiosk.session_id }, { cart_id: newCart(x, kiosk.session_id, null) })
  if (sessionOf(x, cart.sessionId).status === 'ACTIVE') touch(x, cart.sessionId)
  /* 그사이 앱에서 그만뒀다. 돌아갈 곳이 없다 */
  else saveCart(x, { ...cart, status: 'CLOSED', lines: [] })
  emitChanged(x, h.handoff_id)
}
/** 키오스크에서 돈을 냈다 */
export function completeHandoff(x: HubContext, cartId: string): void {
  const h = claimedHandoff(x, cartId)
  if (!h) return
  change(x, h, 'order.paid', 'COMPLETED', { closed_at: x.now })
  emitChanged(x, h.handoff_id)
}
/** 앱이 돌려 달라고 한 사이에 카드를 읽었다. 그대로 결제한다고 다시 알린다 */
export function tellCardRead(x: HubContext, cartId: string): void {
  const h = claimedHandoff(x, cartId)
  if (!h?.release_asked) return
  x.sql.update('handoffs', { handoff_id: h.handoff_id }, { release_asked: 0, revision: h.revision + 1 })
  emitChanged(x, h.handoff_id)
}

/* ── 넘기기 ── */
/** 이 키오스크를 다른 손님이 쓰고 있는지. 담은 메뉴가 있거나, 넘어온 주문을 하고 있다 */
function inUse(x: HubContext, deviceId: string): boolean {
  const s = x.sql.one<SessionRow>("SELECT * FROM sessions WHERE device_id = ? AND status = 'ACTIVE'", deviceId)
  return !!s && (loadCart(x, s.cart_id)!.lines.length > 0 || claimedHandoff(x, s.cart_id) !== null)
}
const hasPending = (x: HubContext, deviceId: string) => x.sql.one("SELECT 1 FROM handoffs WHERE device_id = ? AND status = 'PENDING'", deviceId) !== null

/** 앱이 넘기려는 장바구니 */
function sendable(x: HubContext, cartId: string): CartData {
  if (!x.capabilities.handoff) fail('FORBIDDEN')
  const cart = myCart(x, cartId)
  if (cart.status === 'ORDERED') fail('ALREADY_PAID')
  if (cart.status === 'CLOSED' || sessionOf(x, cart.sessionId).status !== 'ACTIVE') fail('NOT_FOUND')
  touch(x, cart.sessionId)
  return cart
}
function checkCart(x: HubContext, cart: CartData, expectedRevision: number): void {
  if (expectedRevision !== cart.revision) fail('CART_CHANGED', { currentRevision: cart.revision })
  if (!cart.lines.length) fail('EMPTY_CART')
  const diffs = soldOutDiffs(x, cart.lines)
  if (diffs.length) fail('SOLD_OUT', { diffs })
  /* 앱에서 내려던 주문은 닫는다. 결제가 나가는 중이면 넘기지 않는다 */
  const order = openOrderOf(x, cart.cartId)
  if (!order) return
  if (liveAttempt(x, order.order_id)) fail('ALREADY_PAID')
  cancelUnpaidOrder(x, order, 'customer.changed', 'CART_CHANGED')
}

/** 장바구니를 키오스크 세션에 붙인다. 세션에 있던 빈 장바구니는 버린다 */
function attach(x: HubContext, cartId: string, session: SessionRow): void {
  saveCart(x, { ...loadCart(x, session.cart_id)!, status: 'CLOSED', lines: [] })
  x.sql.update('sessions', { session_id: session.session_id }, { cart_id: cartId })
  touch(x, session.session_id)
}

export const handoffHandlers = {
  /* ── NFC ── */
  createConnectRef(x, { params }) {
    if (params.deviceId !== x.kiosk.id || !x.capabilities.handoff) fail('FORBIDDEN')
    x.sql.run('DELETE FROM connect_refs WHERE expires_at <= ?', x.now)
    const connectRef = newCode(), expires = x.now + LIFE
    x.sql.insert('connect_refs', { connect_ref: connectRef, device_id: x.kiosk.id, device_label: x.kiosk.label, expires_at: expires })
    return [201, { connectRef, url: `${LINK}/${x.kiosk.id}?c=${connectRef}`, expiresAt: iso(expires) }]
  },

  createHandoff(x, { body }) {
    const b = body as { cartId: string; expectedRevision: number; deviceId: string; connectRef: string; textLevel?: number }
    const cart = sendable(x, b.cartId), live = liveHandoff(x, cart.cartId)
    /* 두 번 대도 인계는 하나다 */
    if (live) return answer(x, live.handoff_id, 201)
    checkCart(x, cart, b.expectedRevision)
    const ref = x.sql.one<{ device_id: string; device_label: string; expires_at: number; used_at: number | null }>('SELECT * FROM connect_refs WHERE connect_ref = ?', b.connectRef)
    /* 이 지점에서 만든 주소도 아니고 이 지점의 기기도 아니다 */
    if (!ref && !x.store.devices.some(d => d.deviceId === b.deviceId)) fail('DEVICE_MISMATCH')
    if (ref?.device_id !== b.deviceId || ref.used_at !== null || ref.expires_at <= x.now) return fail('HANDOFF_EXPIRED')
    /* 매장이나 그 키오스크가 주문을 받지 않는 때에도 넘기지 않는다. 받을 수 없는데 장바구니만 잠긴다 */
    const open = accepting(x, x.store.devices.find(d => d.deviceId === b.deviceId)).open
    if (!open || inUse(x, b.deviceId) || hasPending(x, b.deviceId)) fail('DEVICE_BUSY')

    x.sql.update('connect_refs', { connect_ref: b.connectRef }, { used_at: x.now })
    const handoffId = x.id('hof')
    x.sql.insert('handoffs', {
      handoff_id: handoffId, cart_id: cart.cartId, owner_id: cart.ownerId, device_id: b.deviceId, device_label: ref.device_label, status: 'PENDING', revision: 1,
      text_level: b.textLevel ?? null, connect_ref: b.connectRef, created_at: x.now, expires_at: x.now + LIFE,
    })
    x.keepRefs(cart.ownerId!, handoffId)
    x.emit('handoff.pending', handoffId, 1, [`kiosk:${b.deviceId}`], pendingData(x, findHandoff(x, handoffId)!))
    return answer(x, handoffId, 201)
  },

  claimHandoff(x, { params, body }) {
    const h = findHandoff(x, params.handoffId!) ?? fail('NOT_FOUND'), { sessionId, connectRef } = body as { sessionId: string; connectRef: string }
    if (h.device_id !== x.kiosk.id || h.connect_ref !== connectRef) fail('DEVICE_MISMATCH')
    /* 답을 못 받아 다시 보냈다. 이미 돌려준 것이면 휴대폰의 장바구니라 보여 주지 않는다 */
    if (h.session_id === sessionId && h.status !== 'RELEASED') return answer(x, h.handoff_id)
    if (h.status === 'EXPIRED' || (h.status === 'PENDING' && h.expires_at <= x.now)) fail('HANDOFF_EXPIRED')
    if (h.status !== 'PENDING') fail('HANDOFF_CLOSED')
    const session = x.mine(findSession(x, sessionId))
    if (session.status !== 'ACTIVE') fail('NOT_FOUND')
    if (inUse(x, x.kiosk.id)) fail('DEVICE_BUSY')
    change(x, h, 'kiosk.claim', 'CLAIMED', { session_id: sessionId })
    attach(x, h.cart_id, session)
    emitChanged(x, h.handoff_id)
    return answer(x, h.handoff_id)
  },

  declineHandoff(x, { params }) {
    const h = myHandoff(x, params.handoffId!)
    if (h.status !== 'PENDING') fail('HANDOFF_CLOSED')
    closePending(x, h, 'kiosk.decline', 'DECLINED')
    return answer(x, h.handoff_id)
  },

  cancelHandoff(x, { params }) {
    const h = myHandoff(x, params.handoffId!)
    if (h.status !== 'PENDING') fail('HANDOFF_CLOSED')
    closePending(x, h, 'app.cancel', 'CANCELLED')
    return answer(x, h.handoff_id)
  },

  /* ── QR코드 ── */
  createHandoffCode(x, { body }) {
    const b = body as { cartId: string; expectedRevision: number; textLevel?: number }, cart = sendable(x, b.cartId)
    if (cart.lockedBy) fail('CART_LOCKED')
    checkCart(x, cart, b.expectedRevision)
    x.sql.run('DELETE FROM handoff_codes WHERE expires_at <= ?', x.now)
    /* 인계의 번호를 미리 정해 적어 둔다. 키오스크가 읽자마자 앱이 그 번호로 물어봐도 찾을 수 있다 */
    const code = newCode(), handoffId = x.id('hof'), expires = x.now + LIFE
    x.sql.insert('handoff_codes', { code, handoff_id: handoffId, cart_id: cart.cartId, cart_revision: cart.revision, text_level: b.textLevel ?? null, expires_at: expires })
    x.keepRefs(cart.ownerId!, handoffId)
    return [201, { code, qrText: `ON1/${x.store.storeId}/${code}`, expiresAt: iso(expires) }]
  },

  claimHandoffCode(x, { body }) {
    const { sessionId, code } = body as { sessionId: string; code: string }
    /* 답을 못 받아 다시 보냈다. 시간이 지났어도 처음 결과를 준다. 이미 돌려준 것은 빼고 */
    const before = x.sql.one<HandoffRow>('SELECT * FROM handoffs WHERE code = ?', code)
    if (before?.device_id === x.kiosk.id && before.session_id === sessionId && before.status !== 'RELEASED') return answer(x, before.handoff_id)

    const session = findSession(x, sessionId)
    if (session?.device_id !== x.kiosk.id) return fail('FORBIDDEN')
    if (session.status !== 'ACTIVE') return invalid('sessionId', '끝난 세션이에요')
    if (!x.capabilities.handoff) fail('FORBIDDEN')
    touch(x, sessionId)
    if (inUse(x, x.kiosk.id) || hasPending(x, x.kiosk.id)) fail('DEVICE_BUSY')
    const c = x.sql.one<CodeRow>('SELECT * FROM handoff_codes WHERE code = ?', code), cart = c && loadCart(x, c.cart_id)
    const usable = c && cart && c.used_at === null && c.expires_at > x.now && cart.revision === c.cart_revision && cart.status === 'OPEN' && !cart.lockedBy
      && sessionOf(x, cart.sessionId).status === 'ACTIVE'
    if (!usable) return fail('HANDOFF_EXPIRED')
    /* 번호를 만든 뒤 앱에서 다시 결제를 시작했을 수 있다 */
    const order = openOrderOf(x, cart.cartId)
    if (order && liveAttempt(x, order.order_id)) fail('HANDOFF_EXPIRED')
    if (order) cancelUnpaidOrder(x, order, 'customer.changed', 'CART_CHANGED')

    x.sql.update('handoff_codes', { code }, { used_at: x.now })
    x.sql.insert('handoffs', {
      handoff_id: c.handoff_id, cart_id: cart.cartId, owner_id: cart.ownerId, device_id: x.kiosk.id, device_label: x.kiosk.label, session_id: sessionId, status: 'CLAIMED', revision: 1,
      text_level: c.text_level, code, created_at: x.now, expires_at: c.expires_at,
    })
    attach(x, cart.cartId, session)
    emitChanged(x, c.handoff_id)
    return answer(x, c.handoff_id)
  },

  /* ── 보기와 되돌리기 ── */
  getHandoff: (x, { params }) => answer(x, myHandoff(x, params.handoffId!).handoff_id),

  releaseHandoff(x, { params }) {
    const h = myHandoff(x, params.handoffId!)
    if (h.status === 'COMPLETED') fail('ALREADY_PAID')
    if (h.status !== 'CLAIMED') fail('HANDOFF_CLOSED')
    const order = openOrderOf(x, h.cart_id), attempt = order && liveAttempt(x, order.order_id)
    if (attempt && attempt.status !== 'AWAITING_CARD') fail('PAYMENT_IN_PROGRESS')
    if (order && attempt) {
      /* 단말기가 카드를 기다린다. 키오스크가 거두고 cancelPayment(HANDOFF_RELEASED)를 부르면 그때 돌아온다 */
      change(x, h, 'app.release', 'CLAIMED', { release_asked: 1 })
      x.emit('handoff.release_requested', h.handoff_id, h.revision + 1, [`kiosk:${h.device_id}`], { handoffId: h.handoff_id, orderId: order.order_id, attemptId: attempt.attempt_id })
      return answer(x, h.handoff_id, 202)
    }
    if (order) cancelUnpaidOrder(x, order, 'customer.changed', 'HANDOFF_RELEASED')
    release(x, h, 'app.release')
    return answer(x, h.handoff_id)
  },
} satisfies Record<string, HubHandler>

/** 앱 손님이 부른 것이면, 키오스크로 넘긴 주문은 건드리지 못하게 한다 */
export const handedOver = (x: HubContext, order: { device_id: string | null }) => isApp(x.actor) && order.device_id !== null
