// 주문 만들기, 접수와 번호, 나왔어요, 번호판
import type { Board, LineDiff, Order, Receipt } from '../generated/schema'
import { fail, invalid } from '../lib/errors'
import { priceSelection, visibleGroups } from '../lib/price'
import { iso, koreanTime, MINUTE, SECOND } from '../lib/time'
import { accepting } from './accepting'
import { editableCart } from './cart'
import { cartTotal, labels, myCart, saveCart, type CartData, type Fulfillment } from './cart-store'
import type { Audience, HubContext, HubHandler } from './context'
import {
  cancelUnpaidOrder, emitPaid, kioskOf, liveAttempt, moveOrderTo, myOrder, openOrderOf, orderView, paidAttempt, RETRY_SECONDS, ticketOf, type OrderRow,
} from './order-store'
import { findSession } from './session-store'
import { soldOutList, soldOutPart } from './stock'

/* ── 주문 만들기 ── */
/** 담은 줄을 지금 메뉴판과 견준다. 달라진 줄마다 앞뒤 금액과 까닭을 적는다 */
function differences(x: HubContext, cart: CartData): LineDiff[] {
  const catalog = x.catalog(), stock = soldOutList(x.sql)
  return cart.lines.flatMap((l): LineDiff[] => {
    const diff = { lineId: l.lineId, itemId: l.itemId, beforeWon: l.unitPriceWon * l.quantity, afterWon: null }
    if (!catalog.items.some(i => i.itemId === l.itemId && i.active)) return [{ ...diff, reason: 'ITEM_REMOVED' }]
    const sold = soldOutPart(stock, l)
    if (sold) return [{ ...diff, reason: sold.optionId ? 'OPTION_UNAVAILABLE' : 'SOLD_OUT', ...sold }]
    const price = priceSelection(catalog, l), shown = visibleGroups(catalog, l.itemId, l.options) ?? []
    if (!price.ok || Object.keys(l.options).some(id => !shown.some(g => g.groupId === id))) return [{ ...diff, reason: 'OPTION_UNAVAILABLE' }]
    return price.unitPriceWon === l.unitPriceWon ? [] : [{ ...diff, reason: 'PRICE_CHANGED', afterWon: price.lineAmountWon }]
  })
}

