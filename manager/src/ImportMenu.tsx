import { useState } from "react";
import { FileSpreadsheet, Download } from "lucide-react";
import { api, useShop, queries } from "./api";
import { Modal, ErrorBox } from "./common";
import { useDirty } from "./dirty";

type Client = ReturnType<typeof api>;
type Draft = Awaited<ReturnType<Client["draft"]>>;
type Result = Awaited<ReturnType<Client["importItems"]>>;
const signature = (d: Draft) =>
  JSON.stringify([
    d.publishedVersion,
    d.categories.revision,
    d.items.map((x) => [x.value.itemId, x.revision]),
    d.groups.map((x) => [x.value.groupId, x.revision]),
  ]);
const sample =
  "itemId,name,priceWon,easyName,unit,category,aliases\r\nsample_latte,카페라떼,4500,우유 커피,잔,,라떼|라테\r\n";
export function ImportMenu({
  draft,
  close,
}: {
  draft: Draft;
  close: () => void;
}) {
  const { storeId } = useShop(),
    client = api(storeId);
  const [filename, setFilename] = useState("");
  const [busy, setBusy] = useState(false),
    [error, fail] = useState<Error | null>(null),
    [review, set] = useState<{
      text: string;
      version: string;
      result: Result;
      saved: boolean;
    }>();
  const result = review?.result,
    ready =
      !!result &&
      !result.problems.length &&
      !review.saved &&
      !!(result.added + result.changed);
  const stale = ready && review.version !== signature(draft);
  useDirty(busy);
  async function inspect(file?: File) {
    set(undefined);
    fail(null);
    if (!file) return;
    setFilename(file.name);
    setBusy(true);
    try {
      if (file.size > 65536 || !file.size)
        throw Error("비어 있지 않은 64KB 이하 파일을 선택해 주세요.");
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(
          await file.arrayBuffer(),
        );
      } catch {
        throw Error("CSV UTF-8 형식으로 다시 저장해 주세요.");
      }
      const result = await client.importItems(text, true);
      set({ text, result, version: signature(draft), saved: false });
    } catch (e) {
      fail(e as Error);
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!ready || busy || stale) return;
    setBusy(true);
    fail(null);
    let sent = false;
    try {
      if (signature(await client.draft()) !== review.version)
        throw Error(
          "다른 곳에서 메뉴가 바뀌었어요. 파일을 다시 검사해 주세요.",
        );
      sent = true;
      const result = await client.importItems(review.text, false);
      set({ ...review, result, saved: !result.problems.length });
    } catch (e) {
      set(undefined);
      fail(
        sent && e instanceof TypeError
          ? Error(
              "저장 결과를 확인할 수 없어요. 메뉴 목록을 확인한 후 다시 검사해 주세요.",
            )
          : (e as Error),
      );
    } finally {
      await queries.invalidateQueries({ queryKey: [storeId, "draft"] });
      setBusy(false);
    }
  }
  return (
    <Modal
      title="CSV로 메뉴 등록"
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="csv-guide">
        <FileSpreadsheet />
        <div>
          <b>UTF-8 CSV · 최대 64KB</b>
          <p>
            메뉴 번호(itemId), 이름(name), 가격(priceWon)이 필요해요. 같은
            번호의 메뉴는 수정돼요.
          </p>
        </div>
      </div>
      <a
        className="actions"
        download="menu-template.csv"
        href={
          "data:text/csv;charset=utf-8," + encodeURIComponent("\uFEFF" + sample)
        }
      >
        <Download />
        예시 파일 받기
      </a>
      <details>
        <summary>카테고리와 옵션 번호 보기</summary>
        <p>
          category에는 카테고리 번호 한 개를, groupIds와 aliases에는 여러 값을 |
          로 구분해 넣으세요.
        </p>
        {[
          ...draft.categories.value.map((c) => [
            c.name,
            c.categoryId,
            "카테고리",
          ]),
          ...draft.groups.map(({ value: g }) => [g.name, g.groupId, "옵션"]),
        ].map(([name, id, type]) => (
          <p key={type + id}>
            {type} · {name} <code>{id}</code>
          </p>
        ))}
      </details>
      <small>
        groupIds 열의 빈칸은 기존 옵션 연결을 해제해요. 연결을 유지하려면 열을
        빼세요.
      </small>
      <label className="file-select">
        메뉴 CSV 파일
        <span>
          <b>파일 선택</b>
          {filename || "선택한 파일 없음"}
        </span>
        <input
          aria-label="메뉴 CSV 파일"
          type="file"
          accept=".csv,text/csv"
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            void inspect(f);
          }}
        />
      </label>
      {busy && <p role="status">{ready ? "저장 중…" : "검사 중…"}</p>}
      <ErrorBox error={error} />
      {result &&
        (result.problems.length ? (
          <div className="warning" role="alert">
            <b>오류 {result.problems.length}건 · 저장하지 않았어요</b>
            {result.problems.map((p, i) => (
              <p key={i}>
                {p.line}행 {p.field} · {p.message}
              </p>
            ))}
          </div>
        ) : (
          <p role="status" className="csv-summary">
            {review.saved
              ? "초안 저장 완료"
              : ready
                ? "검사 완료"
                : "변경할 메뉴가 없어요"}{" "}
            · 추가 {result.added}개 · 수정 {result.changed}개
          </p>
        ))}
      {stale && (
        <p role="alert">메뉴가 변경됐어요. 파일을 다시 선택해 주세요.</p>
      )}
      {ready && (
        <button className="primary" disabled={busy || stale} onClick={save}>
          메뉴 초안에 저장
        </button>
      )}
      {review?.saved && (
        <>
          <small>메뉴판을 내보내면 손님 화면에 반영돼요.</small>
          <button onClick={close}>목록으로</button>
        </>
      )}
    </Modal>
  );
}
