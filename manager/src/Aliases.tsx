import { Link } from "react-router-dom";
import { api, AiKeyRequired, useShop } from "./api";
import { useState, useEffect, useRef } from "react";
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
  itemId,
  groupId,
  optionId,
  text,
  change,
  result,
}: {
  name: string;
  easy: string;
  itemId?: string;
  groupId?: string;
  optionId?: string;
  text: string;
  change: (value: string) => void;
  result: ReturnType<typeof validateAliases>;
}) {
  const { storeId } = useShop();
  const [suggestions, set] = useState<string[]>(),
    [pending, wait] = useState(false),
    [error, fail] = useState<Error>();
  const request = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    set(undefined);
    wait(false);
    fail(undefined);
    return () => {
      request.current?.abort();
      request.current = undefined;
    };
  }, [storeId, name, easy, itemId, groupId, optionId]);
  async function suggest() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    wait(true);
    fail(undefined);
    set(undefined);
    try {
      const data = await api(storeId).suggestAliases(
        {
          name: name.trim(),
          easyName: easy.trim() || undefined,
          aliases: result.aliases,
          itemId,
          groupId,
          optionId,
        },
        controller.signal,
      );
      if (!controller.signal.aborted) set(data.aliases);
    } catch (e) {
      if (!controller.signal.aborted)
        fail(e instanceof Error ? e : new Error("추천을 받지 못했어요."));
    } finally {
      if (!controller.signal.aborted) {
        request.current = undefined;
        wait(false);
      }
    }
  }
  const normalized = (s: string) => nameKey(s).toLowerCase();
  const seen = new Set([name, easy, ...result.aliases].map(normalized));
  const candidates = suggestions?.filter((x) => !seen.has(normalized(x)));
  const full = result.aliases.length >= 10;
  return (
    <div className="alias-editor">
      <div className="row">
        <b>말로 부르는 다른 이름</b>
        <button
          type="button"
          className="ai-open"
          disabled={pending || !name.trim() || full || !!result.problems.length}
          onClick={suggest}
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
      <small>+ AI는 매장 키로 요청하며 사용료가 발생할 수 있어요.</small>
      {pending && (
        <small role="status">
          추천을 받고 있어요. 최대 20초 걸릴 수 있어요.
        </small>
      )}
      {error && (
        <small role="alert" className="danger">
          {error.message}{" "}
          {error instanceof AiKeyRequired && (
            <Link to="/settings#ai-key">매장 설정에서 키 확인</Link>
          )}{" "}
          직접 입력해도 돼요.
        </small>
      )}
      {candidates && !full && (
        <div className="ai-examples" aria-live="polite">
          {candidates.length ? (
            <>
              <small>
                선택한 이름을 위에 추가해요. 초안을 저장할 때 반영돼요.
              </small>
              <div className="actions">
                {candidates.map((x) => (
                  <button
                    type="button"
                    key={x}
                    onClick={() =>
                      change(
                        [text.trim().replace(/[,|]+$/, ""), x]
                          .filter(Boolean)
                          .join(", "),
                      )
                    }
                  >
                    + {x}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <small>더 추천할 이름이 없어요.</small>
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
