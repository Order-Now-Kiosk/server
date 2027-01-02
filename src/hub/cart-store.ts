// 장바구니를 읽고 쓰기, 손님에게 보일 모양으로 바꾸기
import type { Cart, CartLine, Catalog, LastChange, Options } from '../generated/schema'
import { optionsKey } from '../lib/price'
import type { HubContext } from './context'
import { soldOutList, soldOutPart } from './stock'

export interface Line { lineId: string; itemId: string; options: Options; quantity: number; unitPriceWon: number }
export type Fulfillment = 'DINE_IN' | 'TAKEOUT'
export interface CartData {
  cartId: string
  /** 처음 만든 세션 */
  sessionId: string
  /** 지금 고칠 수 있는 세션. 키오스크로 넘겼으면 그 키오스크의 것 */
  heldBy: string
  /** 키오스크로 넘기는 중이거나 넘긴 동안. 앱에서는 고칠 수 없다 */
  lockedBy: string | null
  /** 키오스크. 앱에서 담은 것은 넘겨받은 키오스크 */
  deviceId: string | null
  ownerId: string | null
  catalogVersion: number
  fulfillment: Fulfillment | null
  revision: number
  /** OPEN 고르는 중, ORDERED 돈을 냈다, CLOSED 손님이 떠났다 */
  status: 'OPEN' | 'ORDERED' | 'CLOSED'
  lastChange: LastChange | null
  lines: Line[]
}

interface CartRow { cart_id: string; session_id: string; device_id: string | null; owner_id: string | null; catalog_version: number; fulfillment: Fulfillment | null; revision: number; status: CartData['status']; last_change: string | null
  handoff_id: string | null; handoff_status: 'PENDING' | 'CLAIMED' | 'COMPLETED' | null; held_by: string | null; held_on: string | null }
interface LineRow { line_id: string; item_id: string; options: string; quantity: number; unit_price_won: number }

export function loadCart(x: HubContext, cartId: string): CartData | null {
  const c = x.sql.one<CartRow>(
    `SELECT c.*, s.device_id, s.owner_id, h.handoff_id, h.status AS handoff_status, h.session_id AS held_by, h.device_id AS held_on FROM carts c JOIN sessions s ON s.session_id = c.session_id
     LEFT JOIN handoffs h ON h.cart_id = c.cart_id AND h.status IN ('PENDING', 'CLAIMED', 'COMPLETED') WHERE c.cart_id = ?`, cartId)
  if (!c) return null
  /* 받기 전(PENDING)에는 아직 그 키오스크의 것이 아니다 */
  const taken = c.handoff_status === 'CLAIMED' || c.handoff_status === 'COMPLETED'
  const lines = x.sql.all<LineRow>('SELECT * FROM cart_lines WHERE cart_id = ? ORDER BY position', cartId)
  return {
    cartId: c.cart_id, sessionId: c.session_id, heldBy: (taken && c.held_by) || c.session_id, lockedBy: c.handoff_status === 'COMPLETED' ? null : c.handoff_id,
    deviceId: taken ? c.held_on : c.device_id, ownerId: c.owner_id, catalogVersion: c.catalog_version, fulfillment: c.fulfillment,
    revision: c.revision, status: c.status, lastChange: c.last_change ? JSON.parse(c.last_change) as LastChange : null,
    lines: lines.map(l => ({ lineId: l.line_id, itemId: l.item_id, options: JSON.parse(l.options) as Options, quantity: l.quantity, unitPriceWon: l.unit_price_won })),
  }
}
/** 이 키오스크나 이 손님의 장바구니. 남의 것이면 NOT_FOUND */
export function myCart(x: HubContext, cartId: string): CartData {
  const c = loadCart(x, cartId)
  x.mine(c && { device_id: c.deviceId, owner_id: c.ownerId })
  return c!
}

/** 새 장바구니. 비어 있다 */
export function newCart(x: HubContext, sessionId: string, fulfillment: Fulfillment | null): string {
  const cartId = x.id('crt')
  x.sql.insert('carts', { cart_id: cartId, session_id: sessionId, catalog_version: x.store.catalogVersion, fulfillment, revision: 1, status: 'OPEN', last_change: null })
  return cartId
}
export function saveCart(x: HubContext, c: CartData): void {
  x.sql.update('carts', { cart_id: c.cartId }, {
    catalog_version: c.catalogVersion, fulfillment: c.fulfillment, revision: c.revision, status: c.status,
    last_change: c.lastChange && JSON.stringify(c.lastChange),
  })
  x.sql.run('DELETE FROM cart_lines WHERE cart_id = ?', c.cartId)
  c.lines.forEach((l, position) => x.sql.insert('cart_lines', {
    line_id: l.lineId, cart_id: c.cartId, position, item_id: l.itemId, options: JSON.stringify(l.options),
    options_key: optionsKey(l.options), quantity: l.quantity, unit_price_won: l.unitPriceWon,
  }))
}

export const cartTotal = (c: CartData) => c.lines.reduce((sum, l) => sum + l.unitPriceWon * l.quantity, 0)
export const itemCount = (lines: { quantity: number }[]) => lines.reduce((sum, l) => sum + l.quantity, 0)

/** 화면과 주문서에 적을 이름 */
export function labels(catalog: Catalog, itemId: string, options: Options) {
  const item = catalog.items.find(i => i.itemId === itemId)!
  const picked = item.groupIds.flatMap(id => catalog.groups.find(g => g.groupId === id)!.options.filter(o => options[id]?.includes(o.optionId)))
  return {
    name: item.name,
    easyName: item.easyName,
    optionLabels: picked.map(o => o.name),
    easyOptionLabels: picked.map(o => o.summaryName || o.easyName),
    ticketNotes: picked.flatMap(o => o.ticketNote || []),
  }
}

export function cartView(x: HubContext, c: CartData): Cart {
  const catalog = x.catalog(c.catalogVersion), stock = soldOutList(x.sql)
  const lines = c.lines.map((l): CartLine => {
    const { ticketNotes: _, ...names } = labels(catalog, l.itemId, l.options)
    return {
      lineId: l.lineId, itemId: l.itemId, ...names, options: l.options, quantity: l.quantity,
      unitPriceWon: l.unitPriceWon, lineAmountWon: l.unitPriceWon * l.quantity, soldOut: soldOutPart(stock, l) !== null,
    }
  })
  return {
    cartId: c.cartId, storeId: x.store.storeId, revision: c.revision, fulfillment: c.fulfillment, lines,
    itemCount: itemCount(c.lines), totalWon: cartTotal(c), lastChange: c.lastChange, lockedByHandoffId: c.lockedBy,
  }
}
