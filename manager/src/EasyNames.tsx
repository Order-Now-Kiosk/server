import { useState } from "react";
import { type Model, useData, useSave } from "./api";
import { Modal, ErrorBox } from "./common";
import { useDirty, discard } from "./dirty";
type Entry = Model["EasyLabel"];
export function EasyNames({
  groups,
  close,
}: {
  groups: Model["OptionGroup"][];
  close: () => void;
}) {
  const q = useData("easyNames", (a) => a.easyNames()),
    save = useSave();
  const [term, search] = useState(""),
    [review, filter] = useState(false);
  const [entry, edit] = useState<Entry>(),
    [name, set] = useState("");
  const dirty = !!entry && name !== (entry.label ?? "");
  useDirty(dirty);
  const list = q.data?.labels ?? [];
  const shown = list.filter(
    (x) =>
      (!review || x.reviewStatus !== "APPROVED") &&
      [x.sourceName, x.label].some((v) => v?.includes(term.trim())),
  );
  const stale =
    !!entry &&
    entry.revision !==
      list.find((x) => x.sourceKey === entry.sourceKey)?.revision;
  function kind(key: string) {
    const [type, id] = key.split(":");
    return type === "item"
      ? "메뉴"
      : type === "category"
        ? "카테고리"
        : "옵션 · " + (groups.find((g) => g.groupId === id)?.name ?? id);
  }
  return (
    <Modal
      title="쉬운 이름"
      close={() => {
        if (!save.isPending && discard(dirty)) close();
      }}
    >
      {!q.data && !q.error && <p role="status">이름을 불러오는 중…</p>}
      {q.error && (
        <>
          <p className="warning" role="alert">
            이름 목록을 불러올 수 없어요. 메뉴와 옵션 편집에서도 이름을 바꿀 수
            있어요.
          </p>
          <button onClick={() => void q.refetch()}>다시 불러오기</button>
        </>
      )}
      {entry ? (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (!dirty || stale || save.isPending || q.error) return;
            save.mutate((a) => a.saveName(entry, name.trim() || null), {
              onSuccess: () => edit(undefined),
            });
          }}
        >
          <small>
            {kind(entry.sourceKey)} · {entry.sourceName}
          </small>
          <label>
            표시할 쉬운 이름
            <input
              autoFocus
              value={name}
              maxLength={16}
              onChange={(e) => set(e.target.value)}
              placeholder={entry.sourceName}
              disabled={save.isPending}
            />
          </label>
          <small>16자까지 입력할 수 있어요. 비우면 원래 이름을 사용해요.</small>
          {entry.conflictsWith.length > 0 && (
            <small className="danger">
              이름 겹침 ·{" "}
              {entry.conflictsWith
                .map(
                  (k) => list.find((x) => x.sourceKey === k)?.sourceName ?? k,
                )
                .join(", ")}
            </small>
          )}
          {stale && (
            <p className="warning">
              다른 곳에서 바뀌었어요. 목록에서 다시 열어 주세요.
            </p>
          )}
          <ErrorBox error={save.error} />
          <div className="row">
            <button
              type="button"
              disabled={save.isPending}
              onClick={() => {
                if (discard(dirty)) edit(undefined);
              }}
            >
              목록으로
            </button>
            <button
              className="primary"
              disabled={!dirty || stale || !!q.error || save.isPending}
            >
              이름 저장
            </button>
          </div>
        </form>
      ) : (
        q.data && (
          <>
            <small>메뉴판을 내보내면 손님에게 보여요.</small>
            <input
              aria-label="이름 검색"
              placeholder="원래 이름 또는 쉬운 이름 검색"
              value={term}
              onChange={(e) => search(e.target.value)}
            />
            <div className="actions">
              <button aria-pressed={!review} onClick={() => filter(false)}>
                전체 {list.length}
              </button>
              <button aria-pressed={review} onClick={() => filter(true)}>
                확인 필요{" "}
                {list.filter((x) => x.reviewStatus !== "APPROVED").length}
              </button>
            </div>
            {save.isSuccess && (
              <small role="status">이름을 초안에 저장했어요.</small>
            )}
            <div className="name-list">
              {shown.length === 0 && <small>표시할 이름이 없어요.</small>}
              {shown.map((x) => (
                <button
                  key={x.sourceKey}
                  disabled={!!q.error}
                  onClick={() => {
                    save.reset();
                    edit(x);
                    set(x.label ?? "");
                  }}
                >
                  <span>
                    <small>{kind(x.sourceKey)}</small>
                    {x.sourceName}
                  </span>
                  <span
                    className={x.reviewStatus === "CONFLICT" ? "danger" : ""}
                  >
                    {x.reviewStatus === "CONFLICT"
                      ? "이름 겹침"
                      : x.label || "미설정"}{" "}
                    ›
                  </span>
                </button>
              ))}
            </div>
          </>
        )
      )}
    </Modal>
  );
}
