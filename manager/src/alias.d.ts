declare module "*contracts/alias.mjs" {
  export function checkAliases(
    list: string[],
    target: object,
    catalog: object,
    hints: object,
  ): {
    aliases: string[];
    problems: { index: number; word: string; message: string }[];
    notices: { word: string; message: string }[];
  };
}
