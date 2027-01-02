import { useState } from "react";
import { Sparkles } from "lucide-react";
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
  name,
  easy,
  option = false,
  text,
  change,
  result,
}: {
  name: string;
  easy: string;
  option?: boolean;
  text: string;
  change: (value: string) => void;
  result: ReturnType<typeof validateAliases>;
}) {
  const [shown, toggle] = useState(false);
  const normalized = (s: string) => nameKey(s).toLowerCase();
  const seen = new Set([name, easy, ...result.aliases].map(normalized));
  const examples = option
    ? [
        ["아이스", "차갑게", "시원하게"],
        ["핫", "따뜻하게", "뜨겁게"],
        ["바닐라", "바닐라맛", "바닐라향"],
      ]
    : [
        ["아메리카노", "아메리카노 커피", "아메", "블랙커피"],
        ["라떼", "라테", "우유 커피"],
        ["라테", "라떼", "우유 커피"],
        ["크루아상", "크로와상", "크로아상"],
      ];
  const candidates =
    examples
      .find(([term]) => name.includes(term))
      ?.slice(1)
      .filter((x) => !seen.has(normalized(x))) ?? [];
  const full = result.aliases.length >= 10;
  return (
    <div className="alias-editor">
      <div className="row">
        <b>말로 부르는 다른 이름</b>
        <button
          type="button"
          className="ai-open"
          aria-expanded={shown}
          onClick={() => toggle(!shown)}
        >
          <Sparkles />+ AI
        </button>
      </div>
      <input
        aria-label="말로 부르는 다른 이름"
        value={text}
        onChange={(e) => change(e.target.value)}
        placeholder="예) 라떼, 라테"
        aria-invalid={!!result.problems.length}
      />

      <small>쉼표로 구분 · 이름당 16자 · {result.aliases.length}/10개</small>
      {shown && (
        <div className="ai-examples">
          <b>추천 미리보기</b>
          <small>
            실제 AI 호출 없이 예시를 보여줘요. 선택한 이름은 초안을 저장할 때
            반영돼요.
          </small>
          {!name.trim() ? (
            <small>
              {option ? "선택지" : "메뉴"} 이름을 먼저 입력해 주세요.
            </small>
          ) : full ? (
            <small>다른 이름은 10개까지 넣을 수 있어요.</small>
          ) : candidates.length ? (
            <div className="actions">
              {candidates.slice(0, 10 - result.aliases.length).map((x) => (
                <button
                  type="button"
                  key={x}
                  onClick={() =>
                    change([text.trim(), x].filter(Boolean).join(", "))
                  }
                >
                  + {x}
                </button>
              ))}
            </div>
          ) : (
            <small>더 추가할 예시가 없어요. 위에 직접 입력해 주세요.</small>
          )}
        </div>
      )}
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
