import type { Locator } from "@playwright/test";
export async function choose(
  field: Locator,
  value: string | { index: number },
) {
  await field.click();
  const list = field.page().getByRole("listbox");
  await (
    typeof value === "string"
      ? list.locator('[data-value="' + value + '"]')
      : list.getByRole("option").nth(value.index)
  ).click();
}
