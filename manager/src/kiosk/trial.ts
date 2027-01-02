import {
  optionsKey,
  priceSelection,
  visibleGroups,
} from "../../../contracts/price.mjs";
import type { Item, Menu } from "./view";
import type { Model } from "../api";
export type Options = Model["Options"];
export type Line = {
  item: Item;
  itemId: string;
  key: string;
  options: Options;
  labels: string[];
  price: number;
  quantity: number;
};
export function groups(menu: Menu, item: Item, options: Options) {
  return visibleGroups(menu.catalog, item.itemId, options) ?? [];
}
// 앞 선택이 바뀌면 숨겨진 묶음과 선택지를 지운다.
export function normalize(
  menu: Menu,
  item: Item,
  sold: Set<string>,
  input: Options,
  fill = false,
) {
  let options = { ...input };
  for (let i = 0; i <= item.groupIds.length; i++) {
    const next: Options = {};
    for (const g of groups(menu, item, options)) {
      const id = g.groupId;
      const available = g.options
        .map((o) => o.optionId)
        .filter((o) => !sold.has("option:" + id + ":" + o));
      const defaults =
        item.defaultOptions?.[id] ??
        (g.defaultOptionId ? [g.defaultOptionId] : []);
      const picked = (options[id] ?? defaults)
        .filter((o) => available.includes(o))
        .slice(0, g.max);
      if (fill)
        for (const o of available)
          if (picked.length < g.min && !picked.includes(o)) picked.push(o);
      next[id] = picked;
    }
    if (optionsKey(options) === optionsKey(next)) return next;
    options = next;
  }
  return options;
}
export function quote(
  menu: Menu,
  item: Item,
  sold: Set<string>,
  options: Options,
  quantity = 1,
): Line | undefined {
  if (!item.active) return;
  const itemId = item.itemId;
  const result = priceSelection(
    menu.catalog,
    { itemId, options, quantity },
    Array.from(sold, (targetKey) => ({ targetKey, soldOut: true })),
  );
  if (!result.ok) return;
  const labels = groups(menu, item, options).flatMap((g) =>
    g.options
      .filter((o) => options[g.groupId]?.includes(o.optionId))
      .map((o) => o.name),
  );
  return {
    item,
    itemId,
    options,
    quantity,
    price: result.unitPriceWon,
    labels,
    key: JSON.stringify([itemId, optionsKey(result.options)]),
  };
}
export function mergeLines(lines: Line[], line: Line, editing?: string) {
  const remaining = lines.filter(
    (l) => l.key !== editing || editing === line.key,
  );
  const same = remaining.find((l) => l.key === line.key);
  const quantity =
    line.quantity + (editing === line.key ? 0 : (same?.quantity ?? 0));
  if (quantity > line.item.maxQuantity) return;
  return same
    ? remaining.map((l) => (l === same ? { ...line, quantity } : l))
    : [...remaining, line];
}
export function totals(lines: Line[]) {
  return {
    lines,
    itemCount: lines.reduce((n, l) => n + l.quantity, 0),
    totalWon: lines.reduce((n, l) => n + l.price * l.quantity, 0),
  };
}
