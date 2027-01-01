// 장바구니를 읽고 쓰기, 손님에게 보일 모양으로 바꾸기
import type { Cart, CartLine, Catalog, LastChange, Options } from '../generated/schema'
import { optionsKey } from '../lib/price'
import type { HubContext } from './context'
import { soldOutList, soldOutPart } from './stock'

export interface Line { lineId: string; itemId: string; options: Options; quantity: number; unitPriceWon: number }
export type Fulfillment = 'DINE_IN' | 'TAKEOUT'
export interface CartData {
  cartId: string
  sessionId: string
  deviceId: string | null
  catalogVersion: number
  fulfillment: Fulfillment | null
  revision: number
  /** OPEN 고르는 중, ORDERED 돈을 냈다, CLOSED 손님이 떠났다 */
  status: 'OPEN' | 'ORDERED' | 'CLOSED'
  lastChange: LastChange | null
  lines: Line[]
}

interface CartRow { cart_id: string; session_id: string; device_id: string | null; catalog_version: number; fulfillment: Fulfillment | null; revision: number; status: CartData['status']; last_change: string | null }
interface LineRow { line_id: string; item_id: string; options: string; quantity: number; unit_price_won: number }

export function loadCart(x: HubContext, cartId: string): CartData | null {
  const c = x.sql.one<CartRow>('SELECT c.*, s.device_id FROM carts c JOIN sessions s ON s.session_id = c.session_id WHERE c.cart_id = ?', cartId)
  if (!c) return null
  const lines = x.sql.all<LineRow>('SELECT * FROM cart_lines WHERE cart_id = ? ORDER BY position', cartId)
  return {
    cartId: c.cart_id, sessionId: c.session_id, deviceId: c.device_id, catalogVersion: c.catalog_version, fulfillment: c.fulfillment,
    revision: c.revision, status: c.status, lastChange: c.last_change ? JSON.parse(c.last_change) as LastChange : null,
    lines: lines.map(l => ({ lineId: l.line_id, itemId: l.item_id, options: JSON.parse(l.options) as Options, quantity: l.quantity, unitPriceWon: l.unit_price_won })),
  }
}
/** 이 키오스크의 장바구니. 남의 것이면 NOT_FOUND */
export function myCart(x: HubContext, cartId: string): CartData {
  const c = loadCart(x, cartId)
  x.mine(c && { device_id: c.deviceId })
  return c!
}

