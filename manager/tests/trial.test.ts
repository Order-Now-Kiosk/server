import { test, expect } from "vitest";
import { normalize, quote, mergeLines, totals } from "../src/kiosk/trial";
import type { Menu, Item } from "../src/kiosk/view";
const item = {
  itemId: "tea",
  active: true,
  priceWon: 3000,
  maxQuantity: 2,
  groupIds: ["temp", "ice"],
} as Item;
const menu = {
  catalog: {
    items: [item],
    groups: [
      {
        groupId: "temp",
        min: 1,
        max: 1,
        options: [
          { optionId: "cold", priceDeltaWon: 500 },
          { optionId: "hot", priceDeltaWon: 0 },
        ],
      },
      {
        groupId: "ice",
        min: 0,
        max: 1,
        visibleWhen: [{ groupId: "temp", optionIds: ["cold"] }],
        options: [{ optionId: "extra", priceDeltaWon: 100 }],
      },
    ],
  },
} as unknown as Menu;
const sold = new Set<string>();
test("온도 변경 후 숨겨진 얼음 비용을 제외한다", () => {
  const options = normalize(menu, item, sold, {
    temp: ["hot"],
    ice: ["extra"],
  });
  expect(options).toEqual({ temp: ["hot"] });
  expect(quote(menu, item, sold, options)?.price).toBe(3000);
});
test("품절과 필수 선택 누락 시 담지 않는다", () => {
  expect(quote(menu, item, sold, {})).toBeUndefined();
  for (const target of ["item:tea", "option:temp:cold"])
    expect(
      quote(menu, item, new Set([target]), { temp: ["cold"] }),
    ).toBeUndefined();
});
test("같은 구성만 합치고 최대 수량 초과 시 기존 줄을 유지한다", () => {
  const cold = quote(menu, item, sold, { temp: ["cold"], ice: ["extra"] })!;
  const hot = quote(menu, item, sold, { temp: ["hot"] })!;
  const lines = mergeLines([cold, hot], cold)!;
  expect(totals(lines)).toMatchObject({ itemCount: 3, totalWon: 10200 });
  expect(mergeLines(lines, cold, hot.key)).toBeUndefined();
  expect(lines[0].quantity).toBe(2);
});
