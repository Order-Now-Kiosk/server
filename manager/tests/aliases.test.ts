import { expect, test } from "vitest";
import { validateAliases } from "../src/Aliases";
import type { Model } from "../src/api";
const item = {
  name: "라떼",
  easyName: "우유 커피",
  groupIds: [],
  aliases: [],
  priceWon: 4500,
  unit: "잔",
  serving: null,
  note: null,
  tag: null,
  hideQuantity: false,
  maxQuantity: 20,
  photoId: null,
  photoWhen: [],
  facts: { hot: null, rice: null, coffee: null },
  itemId: "latte",
  active: true,
} satisfies Model["Item"];
const catalog = { items: [item], groups: [] };
test("별칭을 정리하고 겹치는 다른 메뉴는 안내만 한다", () => {
  const r = validateAliases(
    "우유  커피, 우유 커피",
    { item: { ...item, itemId: "new" } },
    catalog,
  );
  expect(r.aliases).toEqual(["우유 커피"]);
  expect(r.notices).toHaveLength(1);
  expect(r.problems).toHaveLength(0);
});
test("주문 표현과 긴 별칭을 막는다", () => {
  expect(
    validateAliases(
      "카드 결제,가나다라마바사아자차카타파하가나다",
      { item },
      catalog,
    ).problems,
  ).toHaveLength(2);
});
test("한 그룹에서 다른 선택지의 이름을 별칭으로 쓸 수 없다", () => {
  const group = {
    groupId: "temp",
    options: [
      { name: "뜨겁게", optionId: "hot" },
      { name: "차갑게", optionId: "cold" },
    ],
  } as Model["OptionGroup"];
  expect(
    validateAliases(
      "차갑게",
      { groupId: "temp", option: group.options[0] },
      { ...catalog, groups: [group] },
    ).problems,
  ).toHaveLength(1);
});
