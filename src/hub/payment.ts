// 결제 시도. 한 주문에 살아 있거나 성공한 시도는 하나뿐이다
import { isApp } from '../auth/actor'
import type { PaymentConflict, PaymentStatus } from '../generated/schema'
import { fail, invalid } from '../lib/errors'
import { SECOND } from '../lib/time'
import { accepting } from './accepting'
import { itemCount, loadCart, saveCart } from './cart-store'
import type { HubContext, HubHandler } from './context'
import { claimedHandoff, completeHandoff, handedOver, release, tellCardRead } from './handoff'
import { finishHelp, newHelp, openCashHelp } from './help'
import { attemptView, cancelUnpaidOrder, emitPaid, findOrder, kioskOf, liveAttempt, moveOrderTo, myOrder, openOrderOf, ownerOf, type AttemptRow, type OrderRow } from './order-store'
import { sessionOf, touch } from './session-store'
import { soldOutDiffs } from './stock'

export const findAttempt = (x: HubContext, attemptId: string) => x.sql.one<AttemptRow>('SELECT * FROM payment_attempts WHERE attempt_id = ?', attemptId)
export function myAttempt(x: HubContext, params: Record<string, string>): [OrderRow, AttemptRow] {
  const o = myOrder(x, params.orderId!), a = findAttempt(x, params.attemptId!)
  return a?.order_id === o.order_id ? [o, a] : fail('NOT_FOUND')
}
/** 모의 결제(src/providers/mock-payment.ts)가 적는 승인 번호. 이때는 단말기의 거래 번호가 없다 */
export const MOCK_APPROVAL_NO = '00000000'
const LIVE: PaymentStatus[] = ['AWAITING_CARD', 'AWAITING_CASH', 'PROCESSING', 'UNKNOWN']
const isLive = (a: AttemptRow) => LIVE.includes(a.status)
const isPaid = (o: OrderRow) => ['ACCEPTANCE_PENDING', 'ACCEPTED', 'READY', 'PICKED_UP'].includes(o.status)

/* ── 시도의 상태 바꾸기 ── */
function emitPayment(x: HubContext, o: OrderRow, a: AttemptRow): void {
  x.emit('payment.changed', a.attempt_id, a.revision, [kioskOf(o), 'staff', ownerOf(o)],
    { orderId: o.order_id, attemptId: a.attempt_id, method: a.method, status: a.status, amountWon: a.amount_won, deviceLabel: o.device_label })
}
function move(x: HubContext, o: OrderRow, a: AttemptRow, event: string, to: PaymentStatus, more: Record<string, SqlStorageValue> = {}): AttemptRow {
  x.sql.update('payment_attempts', { attempt_id: a.attempt_id }, { status: x.next('paymentAttempt', a.status, event, to), revision: a.revision + 1, ...more })
  const changed = findAttempt(x, a.attempt_id)!
  emitPayment(x, o, changed)
  return changed
}

/** 카드를 읽기 전에 그만뒀다 */
export function cancelAttempt(x: HubContext, o: OrderRow, a: AttemptRow, event: string): void {
  move(x, o, a, event, 'CANCELLED', { finished_at: x.now })
  const help = a.method === 'CASH' && openCashHelp(x, o.order_id)
  if (help) finishHelp(x, help, 'auto_resolved')
}
function readCard(x: HubContext, o: OrderRow, a: AttemptRow): AttemptRow {
  const read = move(x, o, a, 'bridge.card_read', 'PROCESSING', { read_at: x.now })
  tellCardRead(x, o.cart_id)
  return read
}
/** 30초 동안 결과가 없다. 실패로 치지 않는다. 손님 카드에서 돈이 나갔을 수 있다 */
export const loseResult = (x: HubContext, o: OrderRow, a: AttemptRow) => move(x, o, a, 'no_result', 'UNKNOWN', { unknown_at: x.now })

export function failAttempt(x: HubContext, o: OrderRow, a: AttemptRow, event: string, declineCode: string | null = null): void {
  move(x, o, a, event, 'FAILED', { decline_code: declineCode, finished_at: x.now })
  /* 결과를 기다리는 사이 손님이 떠났으면 주문과 장바구니도 닫는다 */
  if (sessionOf(x, o.session_id).status === 'ACTIVE') return
  cancelUnpaidOrder(x, o, 'session.ended', 'LEFT')
  const handoff = claimedHandoff(x, o.cart_id)
  if (handoff) return release(x, handoff, 'session.ended')
  const cart = loadCart(x, o.cart_id)!
  if (cart.status === 'OPEN') saveCart(x, { ...cart, status: 'CLOSED', lines: [] })
}

interface Approval { terminal_id: string; terminal_tx_id: string | null; approval_no: string | null; approved_at: number; card_name: string | null; masked_pan: string | null }
/** 돈을 받았다. 주문은 직원 화면이 받았다고 답하기를 기다린다 */
export function succeed(x: HubContext, o: OrderRow, a: AttemptRow, event: string, approval?: Partial<Approval>): void {
  move(x, o, a, event, 'SUCCEEDED', { approved_at: x.now, ...approval, finished_at: x.now })
  const paid = moveOrderTo(x, o, 'payment.succeeded', 'ACCEPTANCE_PENDING', { paid_at: x.now, nudges: 0, nudge_at: x.now + 2 * SECOND })
  const cart = loadCart(x, o.cart_id)!
  saveCart(x, { ...cart, status: 'ORDERED' })
  completeHandoff(x, o.cart_id)
  const help = a.method === 'CASH' && openCashHelp(x, o.order_id)
  if (help) finishHelp(x, help, 'auto_resolved')
  emitPaid(x, paid)
}

/* ── 단말기 결과 ── */
interface Report {
  result: 'CARD_READ' | 'APPROVED' | 'DECLINED' | 'TIMEOUT' | 'NO_RESULT' | 'NOT_FOUND'
  amountWon: number; terminalId: string; terminalTxId?: string | null; approvalNo?: string | null; approvedAt?: string | null
  cardName?: string | null; maskedPan?: string | null; declineCode?: string | null
}

function approved(x: HubContext, o: OrderRow, a: AttemptRow, r: Report, ours: boolean): void {
  const txId = r.terminalTxId ?? null
  /* 답을 못 받은 키오스크가 같은 승인을 다시 올렸다 */
  if (a.status === 'SUCCEEDED' && ours && a.terminal_tx_id === txId) return

  const approval: Approval = {
    terminal_id: r.terminalId, terminal_tx_id: txId, approval_no: r.approvalNo ?? null, approved_at: r.approvedAt ? Date.parse(r.approvedAt) : x.now,
    card_name: r.cardName ?? null, masked_pan: r.maskedPan ?? null,
  }
  const mocked = a.status === 'SUCCEEDED' && a.approval_no === MOCK_APPROVAL_NO && a.terminal_tx_id === null
  const usedElsewhere = txId !== null && x.sql.one('SELECT 1 FROM payment_attempts WHERE terminal_id = ? AND terminal_tx_id = ? AND attempt_id <> ?', r.terminalId, txId, a.attempt_id)
  /* 모의 결제가 먼저 승인했다. 같은 카드의 결과이므로 단말기의 승인으로 바꿔 적는다 */
  if (mocked && ours && !usedElsewhere && txId !== null && r.amountWon === a.amount_won) {
    x.sql.update('payment_attempts', { attempt_id: a.attempt_id }, { ...approval })
    return
  }
  /* 까닭이 여럿이면 위의 것 하나만 적는다 */
  const conflict: PaymentConflict['kind'] | null = usedElsewhere ? 'DUPLICATE_TX'
    : !isLive(a) ? 'LATE_APPROVAL'
    : !ours ? 'TERMINAL_MISMATCH'
    : r.amountWon !== a.amount_won ? 'AMOUNT_MISMATCH'
    : null
  if (!conflict) {
    /* 카드를 읽었다는 알림이 빠지고 승인이 먼저 올 수 있다 */
    const read = a.status === 'AWAITING_CARD' ? readCard(x, o, a) : a
    succeed(x, o, read, read.status === 'UNKNOWN' ? 'inquiry.approved' : 'bridge.approved', approval)
    return
  }
  /* 맞지 않는 승인은 저절로 고치지 않는다. 적어 두고 매니저가 정한다 */
  if (x.sql.one('SELECT 1 FROM payment_conflicts WHERE attempt_id = ? AND terminal_id = ? AND terminal_tx_id IS ?', a.attempt_id, r.terminalId, txId)) return
  x.sql.insert('payment_conflicts', {
    conflict_id: x.id('cfl'), order_id: o.order_id, attempt_id: a.attempt_id, kind: conflict, amount_won: r.amountWon, ...approval,
    device_label: x.kiosk.label, status: 'OPEN', received_at: x.now,
  })
}

function reported(x: HubContext, o: OrderRow, a: AttemptRow, r: Report): void {
  /* 시작할 때 정한 단말기의 결과만 이 시도의 것이다 */
  const ours = a.terminal_id === null || a.terminal_id === r.terminalId
  if (r.result === 'APPROVED') return approved(x, o, a, r, ours)
  if (!isLive(a) || !ours || r.amountWon !== a.amount_won) return
  if (r.result === 'TIMEOUT' && a.status === 'AWAITING_CARD') return cancelAttempt(x, o, a, 'no_card_60s')

  const read = a.status === 'AWAITING_CARD' ? readCard(x, o, a) : a
  if (a.terminal_id === null) x.sql.update('payment_attempts', { attempt_id: a.attempt_id }, { terminal_id: r.terminalId })
  if (r.result === 'DECLINED') failAttempt(x, o, read, read.status === 'UNKNOWN' ? 'inquiry.not_found' : 'bridge.declined', r.declineCode ?? null)
  else if (r.result === 'NOT_FOUND') failAttempt(x, o, read.status === 'PROCESSING' ? loseResult(x, o, read) : read, 'inquiry.not_found')
  else if (r.result !== 'CARD_READ' && read.status === 'PROCESSING') loseResult(x, o, read)
}

/** 키오스크가 단말기를 거뒀다. 주문을 닫고 장바구니를 휴대폰으로 돌려준다 */
function giveBack(x: HubContext, { order_id, cart_id }: OrderRow): void {
  const open = openOrderOf(x, cart_id), handoff = claimedHandoff(x, cart_id)
  /* 그사이 다시 주문했다. 늦게 온 옛 요청이다 */
  if (open && open.order_id !== order_id) return
  if (open) cancelUnpaidOrder(x, open, 'customer.changed', 'HANDOFF_RELEASED')
  if (handoff) release(x, handoff, 'terminal.cancelled')
}

const answer = (x: HubContext, a: AttemptRow, status = 200): [number, unknown] => [status, attemptView(x, findAttempt(x, a.attempt_id)!)]

/** 시도의 첫 상태. 앱 카드는 손님이 댈 것이 없어 바로 결제사에 보낸다 */
const FIRST = { TERMINAL_CARD: 'AWAITING_CARD', CASH: 'AWAITING_CASH', APP_CARD: 'PROCESSING' } as const

export const paymentHandlers = {
  startPayment(x, { params, body, card }) {
    const o = myOrder(x, params.orderId!), kiosk = isApp(x.actor) ? null : x.kiosk
    const { method, expectedAmountWon, terminalId } = body as { method: 'TERMINAL_CARD' | 'APP_CARD' | 'CASH'; expectedAmountWon: number; terminalId?: string }
    if (isPaid(o)) fail('ALREADY_PAID')
    if (o.status !== 'PAYMENT_PENDING') fail('ORDER_STATE')
    if (liveAttempt(x, o.order_id)) fail('PAYMENT_IN_PROGRESS')
    if (!accepting(x).open) fail('STORE_CLOSED')
    /* 앱은 등록한 카드로만, 키오스크는 단말기와 현금으로만 낸다 */
    if (handedOver(x, o)) fail('PAYMENT_METHOD_UNAVAILABLE')
    const usable = method === 'APP_CARD' ? !kiosk && card && x.capabilities.appPayment : kiosk && (method !== 'CASH' || x.capabilities.cash)
    if (!usable) fail('PAYMENT_METHOD_UNAVAILABLE')
    if (expectedAmountWon !== o.total_won) fail('QUOTE_CHANGED', { diffs: [] })

    /* 주문을 만든 뒤 카드를 대기 전에 품절됐을 수 있다 */
    const cart = loadCart(x, o.cart_id)!, diffs = soldOutDiffs(x, cart.lines)
    if (diffs.length) fail('SOLD_OUT', { diffs })

    touch(x, o.session_id)
    const attemptId = x.id('att')
    x.sql.insert('payment_attempts', {
      attempt_id: attemptId, order_id: o.order_id, method, status: FIRST[method], revision: 1, amount_won: o.total_won,
      terminal_id: method === 'TERMINAL_CARD' ? terminalId ?? kiosk!.terminalId : null, created_at: x.now,
      ...(method === 'APP_CARD' && { read_at: x.now, card_name: card!.cardName, masked_pan: `****-****-****-${card!.last4}` }),
    })
    x.sql.update('orders', { order_id: o.order_id }, { revision: o.revision + 1 })
    const a = findAttempt(x, attemptId)!
    emitPayment(x, o, a)
    if (method === 'CASH') newHelp(x, kiosk!, { kind: 'CASH', sessionId: o.session_id, step: 'PAY', amountWon: o.total_won, itemCount: itemCount(cart.lines), orderId: o.order_id })
    return answer(x, a, 202)
  },

  getPayment: (x, { params }) => answer(x, myAttempt(x, params)[1]),

  reportPaymentResult(x, { params, body }) {
    const [o, a] = myAttempt(x, params)
    if (a.method !== 'TERMINAL_CARD') fail('ORDER_STATE')
    touch(x, o.session_id)
    reported(x, o, a, body as Report)
    return answer(x, a)
  },

  cancelPayment(x, { params, body }) {
    const [o, a] = myAttempt(x, params), { reason } = body as { reason: 'BACK' | 'CART_CHANGED' | 'TIMEOUT' | 'HOME' | 'HANDOFF_RELEASED' }
    if (handedOver(x, o)) fail('FORBIDDEN')
    if (a.status === 'CANCELLED') {
      /* 기다리다 그만둔 바로 뒤에 앱이 돌려 달라고 했다 */
      if (reason === 'HANDOFF_RELEASED' && !liveAttempt(x, o.order_id)) giveBack(x, o)
      return answer(x, a)
    }
    if (a.status === 'SUCCEEDED') fail('ALREADY_PAID')
    if (a.status !== 'AWAITING_CARD' && a.status !== 'AWAITING_CASH') fail('CARD_ALREADY_READ')
    const event = a.method === 'CASH' ? 'customer.back' : reason === 'CART_CHANGED' ? 'cart.changed' : reason === 'TIMEOUT' ? 'no_card_60s' : 'customer.back'
    cancelAttempt(x, o, a, event)
    if (reason === 'CART_CHANGED') cancelUnpaidOrder(x, findOrder(x, o.order_id)!, 'customer.changed', 'CART_CHANGED')
    if (reason === 'HANDOFF_RELEASED') giveBack(x, o)
    return answer(x, a)
  },

  confirmCash(x, { params, body }) {
    const [o, a] = myAttempt(x, params), { receivedWon } = body as { receivedWon: number }
    if (a.status !== 'AWAITING_CASH') fail('ORDER_STATE')
    if (receivedWon < a.amount_won) invalid('receivedWon', '받을 돈보다 적어요')
    succeed(x, o, a, 'staff.cash_received')
    return [200, { attempt: attemptView(x, findAttempt(x, a.attempt_id)!), changeWon: receivedWon - a.amount_won }]
  },
} satisfies Record<string, HubHandler>
