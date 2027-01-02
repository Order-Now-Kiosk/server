import { checkAliases } from "../../contracts/alias.mjs";
import hints from "../../contracts/voice-hints.json";
import type { Model } from "./api";
type Group = Model["OptionGroup"];
export type MenuData = { items: Model["Item"][]; groups: Group[] };
export function validateAliases(
  text: string,
  target:
    | { item: Model["Item"] }
    | { groupId: string; option: Group["options"][number] },
  catalog: MenuData,
) {
  const names = text
    .split(/[,|]/)
    .map((n) => n.trim())
    .filter(Boolean);
  return checkAliases(names, target, catalog, hints);
}
export function Aliases({
  text,
  change,
  result,
}: {
  text: string;
  change: (value: string) => void;
  result: ReturnType<typeof validateAliases>;
}) {
  return (
    <div className="alias-editor">
      <label>
        말로 부르는 다른 이름
        <input
          value={text}
          onChange={(e) => change(e.target.value)}
          placeholder="예) 라떼, 라테"
          aria-invalid={!!result.problems.length}
        />
      </label>
      <small>쉼표로 구분 · 이름당 16자 · {result.aliases.length}/10개</small>
      {result.problems.map((p) => (
        <small className="danger" role="alert" key={p.index}>
          {p.index + 1}번째 · {p.message}
        </small>
      ))}
      {result.notices.map((p) => (
        <small className="warning" key={p.word}>
          {p.message}
        </small>
      ))}
    </div>
  );
}

export const nameKey = (name: string) =>
  name.normalize("NFC").replace(/\s/g, "");
