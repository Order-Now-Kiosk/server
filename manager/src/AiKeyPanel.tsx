import { useState } from "react";
import { KeyRound } from "lucide-react";
import { Modal } from "./common";
import { useShop } from "./api";
import { usePreview } from "./previewState";

export function AiKeyPanel() {
  const owner = useShop().role === "OWNER",
    { sampleKey, setSampleKey } = usePreview();
  const [mode, open] = useState<"등록" | "교체" | "삭제">();
  return (
    <section aria-label="AI 키 설정">
      <div className="row">
        <h2 className="actions">
          <KeyRound />
          AI 별칭 추천
        </h2>
        <small className="soon">미리보기</small>
      </div>
      <p>
        메뉴와 선택지를 손님이 말로 부르는 다른 이름으로도 찾을 수 있게
        도와줘요.
      </p>
      <div className="ai-key-status">
        <b>OpenAI API 키</b>
        <span role="status">
          {sampleKey ? "예시 키 · •••• " + sampleKey : "서버 연결 준비 중"}
        </span>
      </div>
      <small>
        현재는 예시로만 확인할 수 있어요. 실제 키를 받거나 OpenAI에 요청을
        보내지 않아요.
      </small>
      {owner ? (
        <div className="actions">
          <button onClick={() => open(sampleKey ? "교체" : "등록")}>
            {sampleKey ? "키 교체" : "키 등록"} 미리보기
          </button>
          {sampleKey && (
            <button className="danger" onClick={() => open("삭제")}>
              예시 키 삭제
            </button>
          )}
        </div>
      ) : (
        <small>점주만 키를 등록하거나 변경할 수 있어요.</small>
      )}
      {mode && owner && (
        <Modal
          title={"AI 키 " + mode + " 미리보기"}
          close={() => open(undefined)}
        >
          {mode === "삭제" ? (
            <p>예시 키를 삭제할까요? 직접 입력한 별칭은 유지돼요.</p>
          ) : (
            <>
              <label>
                OpenAI API 키
                <input
                  disabled
                  type="password"
                  autoComplete="off"
                  placeholder="실제 키 입력은 연결 후 가능해요"
                />
              </label>
              <small>
                연결 후에는 키를 확인한 뒤 끝 네 자리만 표시해요. 추천 요청에는
                메뉴·선택지 이름, 쉬운 이름, 기존 별칭과 그룹 이름이 사용돼요.
                사용료는 키 소유자에게 청구돼요.
              </small>
            </>
          )}
          <div className="row">
            <button onClick={() => open(undefined)}>취소</button>
            <button
              className="primary"
              onClick={() => {
                setSampleKey(
                  mode === "삭제" ? "" : sampleKey === "7xQ2" ? "9yA4" : "7xQ2",
                );
                open(undefined);
              }}
            >
              예시 키 {mode} 확인
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
