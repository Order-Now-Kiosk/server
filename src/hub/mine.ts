// 앱 손님 한 사람의 것: 내 주문, 자주 시킨 메뉴, 수령했어요
import { isApp } from '../auth/actor'
import type { Options, Order, Selection, Usual } from '../generated/schema'
import { fail } from '../lib/errors'
import { optionsKey, priceSelection, visibleGroups } from '../lib/price'
import { DAY, iso } from '../lib/time'
import type { FieldError } from '../lib/validate'
import { labels } from './cart-store'
import type { HubContext, HubHandler } from './context'
import { orderPickedUp } from './order'
import { myOrder, orderView } from './order-store'
import { soldOutList, soldOutPart } from './stock'

export interface MyOrdersQuery { /** 끝나지 않은 주문만 */ active: boolean; /** 이 주문보다 먼저 만든 것 */ before: string | null; limit: number }

/** 결제하지 않고 그만둔 주문은 보이지 않는다 */
export function ordersOf(x: HubContext, owners: string[], { active, before, limit }: MyOrdersQuery): Order[] {
  return x.sql.all<{ order_id: string }>(
    `SELECT o.order_id FROM orders o WHERE o.owner_id IN (SELECT value FROM json_each(?1)) AND (?2 IS NULL OR o.order_id < ?2)
     AND (o.status IN ('ACCEPTANCE_PENDING', 'ACCEPTED', 'READY') ${active ? '' : 'OR o.paid_at IS NOT NULL'}
       OR (o.status = 'PAYMENT_PENDING' AND EXISTS (SELECT 1 FROM payment_attempts a WHERE a.order_id = o.order_id AND a.status IN ('PROCESSING', 'UNKNOWN'))))
     ORDER BY o.order_id DESC LIMIT ?3`, JSON.stringify(owners), before, limit,
  ).map(o => orderView(x, o.order_id))
}

const USUAL_DAYS = 90 * DAY, MAX_USUALS = 3
export interface PastLine { item_id: string; easy_name: string; easy_option_labels: string; options: string; quantity: number; unit_price_won: number; created_at: number }
interface Group { last: PastLine; options: Options; count: number }

/** 전에 시킨 조합의 지금 값과 판매 여부 */
function usualView(x: HubContext, { last, options, count }: Group): Usual {
  const catalog = x.catalog(), item = catalog.items.find(i => i.itemId === last.item_id && i.active)
  /* 고른 묶음이 이 메뉴에서 빠졌으면 같은 것을 시킬 수 없다 */
  const shown = item ? visibleGroups(catalog, last.item_id, options) ?? [] : [], onSale = item && Object.keys(options).every(id => shown.some(g => g.groupId === id))
  const price = onSale ? priceSelection(catalog, { itemId: last.item_id, options, quantity: 1 }) : null, won = price?.ok ? price.unitPriceWon : null
  const soldOut = soldOutPart(soldOutList(x.sql), { itemId: last.item_id, options }) !== null
  /* 이름은 지금 메뉴판의 것. 이제 없는 메뉴면 그때의 것 */
  const names = won === null ? { easyName: last.easy_name, easyOptionLabels: JSON.parse(last.easy_option_labels) as string[] } : labels(catalog, last.item_id, options)
  return {
    selection: { itemId: last.item_id, options, quantity: Math.min(last.quantity, item?.maxQuantity ?? last.quantity) }, easyName: names.easyName, easyOptionLabels: names.easyOptionLabels,
    count, lastOrderedAt: iso(last.created_at), lastPriceWon: last.unit_price_won, currentPriceWon: soldOut ? null : won,
    availability: won === null ? 'REMOVED' : soldOut ? 'SOLD_OUT' : won !== last.unit_price_won ? 'PRICE_CHANGED' : 'OK',
  }
}

/** 보낼 조합. 지금 메뉴판에 있는 것인지 보고, 이름과 값을 함께 적는다. 품절은 곧 풀릴 수 있어 막지 않는다 */
export function shareLines(x: HubContext, lines: Selection[]): { lines: PastLine[] } | { errors: FieldError[] } {
  const catalog = x.catalog(), made: PastLine[] = [], errors: FieldError[] = []
  lines.forEach((l, i) => {
    const on = catalog.items.some(item => item.itemId === l.itemId && item.active), p = priceSelection(catalog, l)
    if (!on) errors.push({ field: `lines[${i}].itemId`, code: 'ITEM_NOT_FOUND', message: '메뉴판에 없는 메뉴예요' })
    else if (!p.ok) errors.push(...p.errors.map(e => ({ field: `lines[${i}].${e.field}`, code: e.code, message: '지금 메뉴판에서 고를 수 없어요' })))
    else {
      const names = labels(catalog, l.itemId, p.options)
      made.push({ item_id: l.itemId, easy_name: names.easyName, easy_option_labels: JSON.stringify(names.easyOptionLabels), options: JSON.stringify(p.options), quantity: l.quantity, unit_price_won: p.unitPriceWon, created_at: x.now })
    }
  })
  return errors.length ? { errors } : { lines: made }
}
/** 받은 조합. 값은 보낼 때의 것과 견준다 */
export const sharedLines = (x: HubContext, lines: PastLine[]): Usual[] => lines.map(last => usualView(x, { last, options: JSON.parse(last.options) as Options, count: 0 }))

export const mineHandlers = {
  listUsuals(x) {
    const owners = isApp(x.actor) ? x.actor.owners ?? [] : []
    const lines = x.sql.all<PastLine>(
      `SELECT l.item_id, l.easy_name, l.easy_option_labels, l.options, l.quantity, l.unit_price_won, o.created_at FROM orders o JOIN order_lines l USING (order_id)
       WHERE o.owner_id IN (SELECT value FROM json_each(?)) AND o.status = 'PICKED_UP' AND o.picked_up_at > ? ORDER BY o.order_id DESC, l.line_no`, JSON.stringify(owners), x.now - USUAL_DAYS,
    )
    const groups = new Map<string, Group>()
    for (const last of lines) {
      const options = JSON.parse(last.options) as Options, key = `${last.item_id}|${optionsKey(options)}`, old = groups.get(key)
      if (old) old.count++
      else groups.set(key, { last, options, count: 1 })
    }
    /* 먼저 들어간 것이 최근 것이고, 정렬은 같은 횟수의 차례를 지킨다 */
    const all = [...groups.values()], often = all.filter(g => g.count > 1).sort((a, b) => b.count - a.count).slice(0, MAX_USUALS)
    return [200, { usuals: (often.length ? often : all.slice(0, 1)).map(g => usualView(x, g)) }]
  },

  pickUpOrder(x, { params }) {
    const o = myOrder(x, params.orderId!)
    /* 직원이 먼저 건넸다고 눌렀으면 그대로 둔다 */
    if (o.status !== 'PICKED_UP') {
      if (o.status !== 'READY') fail('ORDER_STATE', { currentRevision: o.revision })
      orderPickedUp(x, o, 'customer.picked_up')
    }
    return [200, orderView(x, o.order_id)]
  },
} satisfies Record<string, HubHandler>
