// 품절. 이 지점에만 적용된다
import type { LineDiff, Options, Stock } from '../generated/schema'
import { fail, invalid } from '../lib/errors'
import { businessDayEnd, iso } from '../lib/time'
import type { HubContext, HubHandler } from './context'
import type { Sql } from './sql'

interface StockRow { target_key: string; sold_out: number; until: number | null }
const view = (s: StockRow): Stock => ({ targetKey: s.target_key, soldOut: !!s.sold_out, until: iso(s.until) })

export const soldOutList = (sql: Sql): Stock[] => sql.all<StockRow>('SELECT * FROM stock WHERE sold_out = 1 ORDER BY target_key').map(view)

/** 고른 것 가운데 품절인 것. 상품이 품절이면 {}, 선택지가 품절이면 어느 것인지, 없으면 null */
export function soldOutPart(stock: Stock[], line: { itemId: string; options: Options }): { groupId?: string; optionId?: string } | null {
  const sold = new Set(stock.map(s => s.targetKey))
  if (sold.has(`item:${line.itemId}`)) return {}
  for (const [groupId, ids] of Object.entries(line.options)) {
    for (const optionId of ids) if (sold.has(`option:${groupId}:${optionId}`)) return { groupId, optionId }
  }
  return null
}

/** 담은 줄 가운데 품절인 것 */
export function soldOutDiffs(x: HubContext, lines: { lineId: string; itemId: string; options: Options; quantity: number; unitPriceWon: number }[]): LineDiff[] {
  const stock = soldOutList(x.sql)
  return lines.flatMap((l): LineDiff[] => {
    const sold = soldOutPart(stock, l)
    return sold ? [{ lineId: l.lineId, itemId: l.itemId, reason: sold.optionId ? 'OPTION_UNAVAILABLE' : 'SOLD_OUT', beforeWon: l.unitPriceWon * l.quantity, afterWon: null, ...sold }] : []
  })
}

/** 하나를 바꾸고 모든 화면에 알린다 */
export function changeStock(x: HubContext, targetKey: string, soldOut: boolean, until: number | null): Stock {
  x.sql.run(
    'INSERT INTO stock (target_key, sold_out, until) VALUES (?1, ?2, ?3) ON CONFLICT (target_key) DO UPDATE SET sold_out = ?2, until = ?3',
    targetKey, soldOut ? 1 : 0, soldOut ? until : null,
  )
  const s = view({ target_key: targetKey, sold_out: soldOut ? 1 : 0, until: soldOut ? until : null })
  x.emit('stock.changed', targetKey, null, ['kiosk', 'staff', 'app'], s)
  return s
}

export const stockHandlers = {
  getStock: x => [200, { stock: soldOutList(x.sql) }],

  setStock(x, { params, body }) {
    const targetKey = params.targetKey!, { soldOut, until } = body as { soldOut: boolean; until?: string | null }
    const [, item, group, option] = /^(?:item:([a-z0-9_-]+)|option:([a-z0-9_-]+):([a-z0-9_-]+))$/.exec(targetKey) ?? invalid('targetKey', 'item:… 또는 option:…:… 이어야 해요')
    const catalog = x.catalog()
    const exists = item ? catalog.items.some(i => i.itemId === item) : catalog.groups.some(g => g.groupId === group && g.options.some(o => o.optionId === option))
    if (!exists) fail('NOT_FOUND')

    /* until 을 안 보냈으면 영업일이 끝날 때까지, null 이면 직원이 다시 켤 때까지 */
    const end = until === undefined ? businessDayEnd(x.now, x.store.settings.businessDayStart) : until === null ? null : Date.parse(until)
    const changed = changeStock(x, targetKey, soldOut, end)
    /* 콜라가 품절이면 세트 음료의 콜라도 품절이다 */
    for (const linked of catalog.stockLinks?.find(l => `item:${l.itemId}` === targetKey)?.targetKeys ?? []) changeStock(x, linked, soldOut, end)
    return [200, changed]
  },
} satisfies Record<string, HubHandler>
