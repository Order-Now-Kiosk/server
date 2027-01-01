// 가격 계산은 contracts/price.mjs 하나만 쓴다. 키오스크도 같은 파일을 쓰므로 금액이 어긋나지 않는다
import { optionsKey as key, priceSelection as price, visibleGroups as visible } from '../../contracts/price.mjs'
import type { Catalog, OptionGroup, Options, Selection, Stock } from '../generated/schema'

export type Priced =
  | { ok: true; unitPriceWon: number; lineAmountWon: number; options: Options }
  | { ok: false; errors: { field: string; code: string }[] }

export const priceSelection = (catalog: Catalog, selection: Selection, stock: Stock[] = []) =>
  (price as unknown as (c: Catalog, s: Selection, k: Stock[]) => Priced)(catalog, selection, stock)
export const visibleGroups = (catalog: Catalog, itemId: string, options: Options) =>
  (visible as unknown as (c: Catalog, i: string, o: Options) => OptionGroup[] | null)(catalog, itemId, options)
/** 같은 메뉴인지 비교하는 값 */
export const optionsKey = (options: Options) => (key as unknown as (o: Options) => string)(options)
