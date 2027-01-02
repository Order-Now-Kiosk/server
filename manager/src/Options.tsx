import { nameKey, Aliases, validateAliases, type MenuData } from "./Aliases";
import { discard, useDirty } from "./dirty";
import { Dropdown } from "./Dropdown";
import { useState } from "react";
import { type Model, useSave } from "./api";
import { Modal, Toggle, ErrorBox, won } from "./common";

type Group = Model["OptionGroup"];
type Choice = Group["options"][number];
type Row = { revision: number; value: Group };
const id = () => crypto.randomUUID().replaceAll("-", "").slice(0, 16);
function choice(): Choice {
  return {
    optionId: "o" + id(),
    name: "",
    easyName: "",
    priceDeltaWon: 0,
    note: null,
    photoId: null,
  };
}
function fresh(): Row {
  return {
    revision: 0,
    value: {
      groupId: "g" + id(),
      name: "",
      easyName: "",
      question: null,
      min: 0,
      max: 1,
      defaultOptionId: null,
      options: [choice()],
    },
  };
}

function Editor({
  row,
  catalog,
  linked,
  close,
}: {
  row: Row;
  catalog: MenuData;
  linked: string[];
  close: () => void;
}) {
  const [g, set] = useState(row.value),
    save = useSave();
  const change = (patch: Partial<Group>) => set({ ...g, ...patch });
  const update = (o: Choice, patch: Partial<Choice>) =>
    change({
      options: g.options.map((x) => (x === o ? { ...x, ...patch } : x)),
    });
  const [texts, write] = useState<Record<string, string>>({});
  const text = (o: Choice) => texts[o.optionId] ?? (o.aliases ?? []).join(", ");
  const current = {
    ...g,
    options: g.options.map((o) => ({
      ...o,
      aliases: text(o)
        .split(/[,|]/)
        .map((n) => n.trim())
        .filter(Boolean),
    })),
  };
  const checks = current.options.map((option) =>
    validateAliases(
      text(option),
      { groupId: g.groupId, option },
      {
        items: catalog.items,
        groups: [
          ...catalog.groups.filter((x) => x.groupId !== g.groupId),
          current,
        ],
      },
    ),
  );
  const dirty = g !== row.value || Object.keys(texts).length > 0;
  useDirty(dirty);
  const easy = g.options
    .filter((o) => !o.visibleWhen)
    .map((o) => o.easyName.trim() || o.name.trim())
    .filter(Boolean);
  const clash = new Set(easy.map(nameKey)).size !== easy.length;
  const names = g.options.map((o) => o.name.trim());
  const duplicate =
    new Set(names.filter(Boolean)).size !== names.filter(Boolean).length;
  const badRange = g.min > g.max || g.max > g.options.length;
  const invalid =
    clash ||
    checks.some((x) => x.problems.length) ||
    duplicate ||
    badRange ||
    !g.name.trim() ||
    names.includes("");
  return (
    <Modal
      title={row.revision ? "옵션 그룹 수정" : "옵션 그룹 등록"}
      close={() => {
        if (!save.isPending && discard(dirty)) close();
      }}
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (invalid || save.isPending) return;
          const body = {
            ...g,
            name: g.name.trim(),
            easyName: g.easyName.trim() || g.name.trim(),
            question: g.question?.trim() || null,
            options: g.options.map((o, i) => ({
              ...o,
              aliases: checks[i].aliases,
              name: o.name.trim(),
              easyName: o.easyName.trim() || o.name.trim(),
            })),
          };
          save.mutate((a) => a.group(body, row.revision), { onSuccess: close });
        }}
      >
        {linked.length > 0 && (
          <small>게시하면 {linked.join(", ")}에 함께 적용돼요.</small>
        )}
        <label>
          그룹 이름
          <input
            required
            value={g.name}
            placeholder="예) 우유 종류"
            onChange={(e) => change({ name: e.target.value })}
          />
        </label>
        <label>
          쉬운 이름
          <input
            value={g.easyName}
            placeholder={g.name}
            onChange={(e) => change({ easyName: e.target.value })}
          />
        </label>
        <label>
          손님에게 묻는 말
          <input
            value={g.question ?? ""}
            placeholder="어떤 우유로 드릴까요?"
            onChange={(e) => change({ question: e.target.value })}
          />
        </label>
        <div className="choice-fields">
          {(["min", "max"] as const).map((k) => (
            <label key={k}>
              {k === "min" ? "최소 선택 수" : "최대 선택 수"}
              <input
                type="number"
                required
                min={k === "min" ? 0 : 1}
                max={g.options.length}
                value={Number.isNaN(g[k]) ? "" : g[k]}
                onChange={(e) => change({ [k]: e.target.valueAsNumber })}
              />
            </label>
          ))}
        </div>
        <small className={badRange ? "danger" : ""}>
          {badRange
            ? "최소·최대 선택 수를 선택지 개수에 맞춰 주세요."
            : "최소 선택 수가 0이면 고르지 않아도 돼요."}
        </small>
        {g.options.map((o, i) => (
          <fieldset className="stack line" key={o.optionId}>
            <div className="choice-fields">
              <label>
                선택지 {i + 1}
                <input
                  required
                  value={o.name}
                  onChange={(e) => update(o, { name: e.target.value })}
                />
              </label>
              <label>
                추가 금액 (원)
                <input
                  type="number"
                  required
                  min={0}
                  max={Number.MAX_SAFE_INTEGER}
                  value={Number.isNaN(o.priceDeltaWon) ? "" : o.priceDeltaWon}
                  onChange={(e) =>
                    update(o, { priceDeltaWon: e.target.valueAsNumber })
                  }
                />
              </label>
            </div>
            <label>
              선택지 쉬운 이름
              <input
                value={o.easyName}
                placeholder={o.name}
                onChange={(e) => update(o, { easyName: e.target.value })}
              />
            </label>
            <Aliases
              name={o.name}
              easy={o.easyName}
              groupId={g.groupId}
              optionId={
                row.revision &&
                row.value.options.some((x) => x.optionId === o.optionId)
                  ? o.optionId
                  : undefined
              }
              text={text(o)}
              change={(value) => write({ ...texts, [o.optionId]: value })}
              result={checks[i]}
            />
            {g.options.length > 1 &&
              !row.value.options.some(
                (x) => row.revision && x.optionId === o.optionId,
              ) && (
                <button
                  type="button"
                  onClick={() =>
                    change({
                      options: g.options.filter((x) => x !== o),
                      defaultOptionId:
                        g.defaultOptionId === o.optionId
                          ? null
                          : g.defaultOptionId,
                    })
                  }
                >
                  선택지 빼기
                </button>
              )}
          </fieldset>
        ))}
        {clash && !duplicate && (
          <small role="alert" className="danger">
            선택지의 쉬운 이름이 겹쳐요.
          </small>
        )}
        {duplicate && (
          <small role="alert" className="danger">
            선택지 이름이 겹쳐요.
          </small>
        )}
        <button
          type="button"
          onClick={() => change({ options: [...g.options, choice()] })}
        >
          선택지 추가
        </button>
        <label>
          기본 선택지
          <Dropdown
            value={g.defaultOptionId ?? ""}
            onChange={(e) =>
              change({ defaultOptionId: e.target.value || null })
            }
          >
            <option value="">없음</option>
            {g.options.map((o, i) => (
              <option key={o.optionId} value={o.optionId}>
                {o.name || "선택지 " + (i + 1)}
              </option>
            ))}
          </Dropdown>
        </label>
        <ErrorBox error={save.error} />
        <button className="primary" disabled={invalid || save.isPending}>
          옵션 초안 저장
        </button>
      </form>
    </Modal>
  );
}

export function Options({
  groups,
  items,
  live,
  sold,
}: {
  groups: Row[];
  items: Model["Item"][];
  live: Group[];
  sold: Set<string>;
}) {
  const [row, edit] = useState<Row>(),
    save = useSave();
  const linked = (g: Group) =>
    items.filter((i) => i.groupIds.includes(g.groupId)).map((i) => i.name);
  return (
    <>
      <div className="row">
        <h2>옵션 그룹</h2>
        <button onClick={() => edit(fresh())}>옵션 그룹 등록</button>
      </div>
      <small>
        그룹을 저장하고 메뉴에서 연결해 주세요. 품절 변경은 게시된 모든 연결
        메뉴에 즉시 적용돼요.
      </small>
      <ErrorBox error={save.error} />
      {!groups.length && (
        <small>
          아직 옵션 그룹이 없어요. 그룹을 등록한 뒤 메뉴에 연결해 주세요.
        </small>
      )}
      {groups.map((r) => {
        const g = r.value,
          used = linked(g),
          published = live.find((x) => x.groupId === g.groupId);
        return (
          <div
            key={g.groupId}
            id={"group-" + g.groupId}
            tabIndex={-1}
            className="line stack"
          >
            <div className="row">
              <div>
                <b>{g.name}</b>
                <p>
                  <small>
                    {g.min ? "필수" : "선택"} · 최대 {g.max}개 ·{" "}
                    {used.length ? used.join(", ") : "연결된 메뉴 없음"}
                  </small>
                </p>
              </div>
              <button
                aria-label={g.name + " 그룹 수정"}
                onClick={() => edit(r)}
              >
                수정
              </button>
            </div>
            {g.options.map((o) => {
              const key = "option:" + g.groupId + ":" + o.optionId,
                active = published?.options.find(
                  (x) => x.optionId === o.optionId,
                );
              return (
                <div className="row" key={key}>
                  <span>
                    {o.name} {o.optionId === g.defaultOptionId && "· 기본"}{" "}
                    <small>+{won(o.priceDeltaWon)}</small>
                  </span>
                  {active ? (
                    <div className="actions">
                      <small>
                        {active.name !== o.name && active.name + " · "}
                        {sold.has(key) ? "품절" : "판매 중"}
                      </small>
                      <Toggle
                        label={g.name + " " + o.name + " 판매"}
                        on={!sold.has(key)}
                        disabled={save.isPending}
                        toggle={() =>
                          save.mutate((a) => a.stockChange(key, !sold.has(key)))
                        }
                      />
                    </div>
                  ) : (
                    <small>게시 전</small>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
      {row && (
        <Editor
          catalog={{ items, groups: groups.map((x) => x.value) }}
          row={row}
          linked={linked(row.value)}
          close={() => edit(undefined)}
        />
      )}
    </>
  );
}
