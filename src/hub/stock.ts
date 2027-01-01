// 품절. 이 지점에만 적용된다
import type { Options, Stock } from '../generated/schema'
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

