declare module "*contracts/price.mjs" {
  type Model = import("../api").Model;
  type Options = Model["Options"];
  export function visibleGroups(
    catalog: Model["Catalog"],
    itemId: string,
    options: Options,
  ): Model["OptionGroup"][] | null;
  export function optionsKey(options: Options): string;
  export function priceSelection(
    catalog: Model["Catalog"],
    selection: { itemId: string; options: Options; quantity: number },
    stock: { targetKey: string; soldOut: boolean }[],
  ):
    | {
        ok: true;
        unitPriceWon: number;
        lineAmountWon: number;
        options: Options;
      }
    | { ok: false; errors: { field: string; code: string }[] };
}
