import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { KeyRound } from "lucide-react";
import { Modal } from "./common";
import { api, useShop, useData, queries, session } from "./api";

export function AiKeyPanel() {
  const shop = useShop(),
    { storeId } = shop,
    owner = shop.role === "OWNER";
  const q = useData("ai-key", (a) => a.aiKey());
  const [mode, open] = useState<"등록" | "교체" | "삭제">();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null),
    panel = useRef<HTMLElement>(null);
  const { hash } = useLocation();
  useEffect(() => {
    if (hash === "#ai-key" && !q.isPending)
      panel.current?.scrollIntoView({ block: "center" });
  }, [hash, q.isPending]);
  const close = () => {
    if (!busy) {
      open(undefined);
      setError("");
    }
  };
  async function submit() {
    if (busy) return;
    const key = mode === "삭제" ? null : input.current?.value.trim();
    if (key !== null && !key) {
      setError("키를 입력해 주세요.");
      return;
    }
    if (input.current) input.current.value = "";
    setBusy(true);
    setError("");
    try {
      const data = await api(storeId).saveAiKey(key ?? null);
      const queryKey = [storeId, "ai-key"];
      await queries.cancelQueries({ queryKey });
      if (session.getState().current === shop)
        queries.setQueryData(queryKey, data);
      open(undefined);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "키 설정에 실패했어요. 다시 시도해 주세요.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label="AI 키 설정" id="ai-key" ref={panel}>
      <h2 className="actions">
        <KeyRound />
        AI 별칭 추천
      </h2>
      <p>
        메뉴와 선택지를 손님이 말로 부르는 다른 이름으로도 찾을 수 있게
        도와줘요.
      </p>
      <div className="ai-key-status">
        <b>OpenAI API 키</b>
        <span role="status">
          {q.isError
            ? "조회 실패"
            : !q.data
              ? "확인 중…"
              : q.data.registered
                ? "등록됨 · •••• " + q.data.last4
                : "미등록"}
        </span>
      </div>
      {q.isError ? (
        <button type="button" onClick={() => q.refetch()}>
          다시 조회
        </button>
      ) : (
        q.data && (
          <>
            {q.data.updatedAt && (
              <small>
                최근 변경 ·{" "}
                {new Date(q.data.updatedAt).toLocaleString("ko-KR", {
                  timeZone: "Asia/Seoul",
                })}
              </small>
            )}
            <small>
              추천할 때 이름, 쉬운 이름, 기존 별칭과 옵션 그룹 이름을 OpenAI에
              보내요. 사용료는 키 소유자에게 청구돼요. 매장당 시간당 60회까지
              요청할 수 있어요.
            </small>
            {owner ? (
              <div className="actions">
                <button
                  type="button"
                  onClick={() => open(q.data.registered ? "교체" : "등록")}
                >
                  {q.data.registered ? "키 교체" : "키 등록"}
                </button>
                {q.data.registered && (
                  <button
                    type="button"
                    className="danger"
                    onClick={() => open("삭제")}
                  >
                    키 삭제
                  </button>
                )}
              </div>
            ) : (
              <small>점주만 키를 등록하거나 변경할 수 있어요.</small>
            )}
          </>
        )
      )}
      {mode && owner && (
        <Modal title={"AI 키 " + mode} close={close}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            {mode === "삭제" ? (
              <p>
                키를 삭제하면 이 매장에서 AI 추천을 쓸 수 없어요. 저장한 별칭은
                유지돼요.
              </p>
            ) : (
              <>
                <label>
                  OpenAI API 키
                  <input
                    ref={input}
                    required
                    disabled={busy}
                    type="password"
                    autoComplete="off"
                    placeholder="sk-…"
                  />
                </label>
                <small>
                  저장할 때 OpenAI에 연결해 키를 확인해요. 몇 초 걸릴 수 있어요.
                  이후에는 끝 네 자리만 보여요.
                </small>
              </>
            )}
            {error && (
              <small className="danger" role="alert">
                {error}
              </small>
            )}
            <div className="row">
              <button type="button" disabled={busy} onClick={close}>
                취소
              </button>
              <button
                type="submit"
                className={mode === "삭제" ? "danger" : "primary"}
                disabled={busy}
              >
                {busy
                  ? mode === "삭제"
                    ? "삭제 중…"
                    : "키 확인 중…"
                  : mode + " 확인"}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}
