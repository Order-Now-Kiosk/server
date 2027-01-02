import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Link2, Plus, History } from "lucide-react";
import { useData, type Model } from "./api";
import { Wait, Modal, won } from "./common";
import { usePreview, type StockRule } from "./previewState";
import { Empty, PreviewNote } from "./PanelParts";
import { Dropdown } from "./Dropdown";
import { discard, useDirty } from "./dirty";

const history = [
  {
    id: 3,
    date: "2026.12.29 13:40",
    who: "이하람",
    price: 4500,
    menu: "바닐라 라떼",
    total: 23,
  },
  {
    id: 2,
    date: "2026.12.23 09:10",
    who: "김가온",
    price: 4300,
    menu: "바닐라 라떼",
    total: 23,
  },
  {
    id: 1,
    date: "2026.12.18 10:30",
    who: "김가온",
    price: 4300,
    menu: "연유 라떼",
    total: 22,
  },
];
export function Versions() {
  const live = useData("catalog", (a) => a.catalog()),
    draft = useData("draft", (a) => a.draft());
  const [demo, mode] = useState(false),
    [selected, pick] = useState(1),
    [confirming, confirm] = useState(false);
  const { version, setVersion, log } = usePreview();
  if (!live.data || !draft.data) return <Wait list={[live, draft]} />;
  const d = draft.data,
    c = live.data,
    x = history[selected],
    latest = history[0];
  const changes = d.items.flatMap(({ value: item }) => {
    const old = c.items.find((a) => a.itemId === item.itemId);
    if (!old)
      return [
        {
          id: item.itemId,
          title: item.name,
          detail: "신규 · " + won(item.priceWon),
        },
      ];
    const detail = [
      old.name !== item.name && old.name + " → " + item.name,
      old.priceWon !== item.priceWon &&
        won(old.priceWon) + " → " + won(item.priceWon),
      old.active !== item.active && (item.active ? "판매 재개" : "판매 종료"),
      old.easyName !== item.easyName && "쉬운 이름 변경",
      old.photoId !== item.photoId && "사진 변경",
      JSON.stringify(old.aliases) !== JSON.stringify(item.aliases) &&
        "별칭 변경",
      JSON.stringify(old.groupIds) !== JSON.stringify(item.groupIds) &&
        "옵션 연결 변경",
    ]
      .filter(Boolean)
      .join(" · ");
    return detail ? [{ id: item.itemId, title: item.name, detail }] : [];
  });
  for (const item of c.items)
    if (!d.items.some((x) => x.value.itemId === item.itemId))
      changes.push({
        id: item.itemId,
        title: item.name,
        detail: "초안에서 제외",
      });
  return (
    <>
      {(draft.error || live.error) && (
        <p className="warning" role="alert">
          현재 메뉴판을 다시 불러오지 못해 마지막 조회 결과를 표시해요.
        </p>
      )}
      <div className="switcher">
        <button aria-pressed={!demo} onClick={() => mode(false)}>
          게시본과 초안
        </button>
        <button aria-pressed={demo} onClick={() => mode(true)}>
          이전 버전 복원
        </button>
      </div>
      {!demo ? (
        <section>
          <div className="row">
            <h2>현재 게시본 · v{c.catalogVersion}</h2>
            <span className="tag">
              {d.changed ? "초안 변경 있음" : "최신 상태"}
            </span>
          </div>
          <div className="compare">
            <p>
              <small>게시된 메뉴</small>
              {c.items.length}개 · 옵션 그룹 {c.groups.length}개
            </p>
            <ArrowRight />
            <p>
              <small>저장된 초안</small>
              {d.items.length}개 · 옵션 그룹 {d.groups.length}개
            </p>
          </div>
          <small>
            메뉴 이름, 가격, 판매 여부, 쉬운 이름, 사진, 별칭과 옵션 연결을
            비교해요.
          </small>
          {changes.map((row) => (
            <div key={row.id} className="row line">
              <b>{row.title}</b>
              <span>{row.detail}</span>
            </div>
          ))}
          {!changes.length && (
            <Empty
              title="비교 항목에 차이가 없어요"
              detail={
                d.changed
                  ? "옵션 그룹과 카테고리 등 나머지 항목은 메뉴 관리에서 확인해 주세요."
                  : "게시본과 저장한 초안이 같아요."
              }
            />
          )}
          <Link to="/menu">메뉴 관리로 이동 ›</Link>
        </section>
      ) : (
        <>
          <PreviewNote>
            이전 버전은 예시 메뉴판이에요. 복원한 내용은 실제 초안과 분리돼요.
          </PreviewNote>
          <div className="report-panes">
            <section>
              <h2>게시 이력</h2>
              {history.map((h, i) => (
                <button
                  key={h.id}
                  aria-pressed={selected === i}
                  className="record"
                  onClick={() => pick(i)}
                >
                  <span>
                    <b>
                      버전 {h.id} {i === 0 && "· 게시 중"}
                    </b>
                    <small>
                      {h.date} · {h.who}
                    </small>
                  </span>
                  <span>메뉴 {h.total}개</span>
                </button>
              ))}
            </section>
            <section>
              <h2>버전 {x.id} 상세</h2>
              <small>게시 중인 버전과 비교</small>
              <dl className="pairs">
                <div>
                  <dt>카페라떼</dt>
                  <dd>
                    {x.price === latest.price
                      ? won(x.price)
                      : won(latest.price) + " → " + won(x.price)}
                  </dd>
                </div>
                <div>
                  <dt>추천 메뉴</dt>
                  <dd>
                    {x.menu === latest.menu
                      ? x.menu
                      : latest.menu + " → " + x.menu}
                  </dd>
                </div>
              </dl>
              <button
                className="primary"
                disabled={!selected || version === x.id}
                onClick={() => confirm(true)}
              >
                <History />
                초안 복원 미리보기
              </button>
              {version && (
                <small role="status">
                  예시 초안에 버전 {version}을 적용했어요. 게시본은 유지돼요.
                </small>
              )}
            </section>
          </div>
          {confirming && (
            <Modal title="이전 버전 복원" close={() => confirm(false)}>
              <p>예시 초안을 버전 {x.id}의 내용으로 교체할까요?</p>
              <small>게시된 메뉴와 실제 가격은 바뀌지 않아요.</small>
              <button
                className="primary"
                onClick={() => {
                  log(
                    "메뉴",
                    "메뉴판 복원",
                    "버전 " + (version ?? latest.id),
                    "버전 " + x.id,
                  );
                  setVersion(x.id);
                  confirm(false);
                }}
              >
                예시 초안에 복원
              </button>
            </Modal>
          )}
        </>
      )}
    </>
  );
}
export function StockLinks() {
  const catalog = useData("catalog", (a) => a.catalog()),
    stock = useData("stock", (a) => a.stock());
  const { rules, setRules, log } = usePreview();
  const [edit, open] = useState<StockRule>(),
    [term, search] = useState(""),
    [remove, ask] = useState<StockRule>();
  if (!catalog.data || !stock.data) return <Wait list={[catalog, stock]} />;
  const c = catalog.data,
    original = c.stockLinks ?? [],
    list = rules ?? original;
  const name = (id: string) => c.items.find((i) => i.itemId === id)?.name ?? id;
  const options = c.groups.flatMap((g) =>
    g.options.map((o) => ({
      key: "option:" + g.groupId + ":" + o.optionId,
      name: g.name + " · " + o.name,
    })),
  );
  const describe = (r: StockRule) =>
    r.targetKeys
      .map((k) => options.find((o) => o.key === k)?.name ?? k)
      .join(", ");
  const shown = list.filter((x) =>
    [name(x.itemId), describe(x)].some((v) => v.includes(term.trim())),
  );
  return (
    <>
      {(catalog.error || stock.error) && (
        <p role="alert" className="warning">
          최신 판매 상태를 불러오지 못했어요.
        </p>
      )}
      <PreviewNote>
        게시 메뉴와 현재 연결을 불러왔어요. 연결 편집은 이 창에서만 연습할 수
        있어요.
      </PreviewNote>
      <section>
        <div className="row">
          <h2>
            {rules ? "미리보기 연결" : "게시된 연결"} {list.length}개
          </h2>
          <button
            className="primary"
            disabled={
              !options.length ||
              !c.items.some(
                (i) => i.active && !list.some((l) => l.itemId === i.itemId),
              )
            }
            onClick={() => open({ itemId: "", targetKeys: [] })}
          >
            <Plus />
            연결 추가
          </button>
        </div>
        <small>
          기준 메뉴를 품절로 바꾸면 연결한 옵션도 함께 품절돼요. 실제 판매
          상태는 메뉴 관리에서 변경해 주세요.
        </small>
        <input
          placeholder="메뉴 또는 옵션 검색"
          aria-label="연결 검색"
          value={term}
          onChange={(e) => search(e.target.value)}
        />
        {shown.map((r) => (
          <div key={r.itemId} className="row line">
            <div className="identity">
              <span className="symbol">
                <Link2 />
              </span>
              <span>
                <b>
                  {name(r.itemId)} ·{" "}
                  {stock.data.stock.some(
                    (s) => s.targetKey === "item:" + r.itemId && s.soldOut,
                  )
                    ? "품절"
                    : "판매 중"}
                </b>
                <small>{describe(r)}</small>
              </span>
            </div>
            <div className="actions">
              <button onClick={() => open(r)}>연결 수정</button>
              <button className="danger" onClick={() => ask(r)}>
                해제
              </button>
            </div>
          </div>
        ))}
        {!shown.length && (
          <Empty
            title={term ? "검색 결과가 없어요" : "연결한 메뉴가 없어요"}
            detail={
              options.length
                ? "기준 메뉴와 함께 품절될 옵션을 선택하세요."
                : "옵션이 있는 메뉴판을 먼저 게시해 주세요."
            }
          />
        )}
        {rules && (
          <button
            onClick={() => {
              setRules(undefined);
              search("");
            }}
          >
            게시된 연결로 초기화
          </button>
        )}
        <Link to="/menu">메뉴 관리로 이동 ›</Link>
      </section>
      {edit && (
        <RuleEditor
          rule={edit}
          items={c.items.filter(
            (i) =>
              i.itemId === edit.itemId ||
              (i.active && !list.some((l) => l.itemId === i.itemId)),
          )}
          options={options}
          close={() => open(undefined)}
          save={(r) => {
            setRules([...list.filter((x) => x.itemId !== edit.itemId), r]);
            log(
              "메뉴",
              name(r.itemId) + " 품절 연결",
              describe(edit) || "연결 없음",
              describe(r),
            );
            search("");
            open(undefined);
          }}
        />
      )}
      {remove && (
        <Modal title="품절 연결 해제" close={() => ask(undefined)}>
          <p>
            {name(remove.itemId)}의 연결 {remove.targetKeys.length}개를 예시
            목록에서 해제할까요?
          </p>
          <button
            className="primary"
            onClick={() => {
              setRules(list.filter((x) => x !== remove));
              log(
                "메뉴",
                name(remove.itemId) + " 연결 해제",
                describe(remove),
                "연결 없음",
              );
              ask(undefined);
            }}
          >
            미리보기에서 해제
          </button>
        </Modal>
      )}
    </>
  );
}
function RuleEditor({
  rule,
  items,
  options,
  close,
  save,
}: {
  rule: StockRule;
  items: Model["Item"][];
  options: { name: string; key: string }[];
  close: () => void;
  save: (x: StockRule) => void;
}) {
  const [id, set] = useState(rule.itemId),
    [keys, choose] = useState(rule.targetKeys),
    [term, search] = useState("");
  const dirty = id !== rule.itemId || keys !== rule.targetKeys;
  useDirty(dirty);
  const shown = options.filter((o) => o.name.includes(term.trim()));
  return (
    <Modal
      title="품절 연결 편집"
      close={() => {
        if (discard(dirty)) close();
      }}
    >
      <label>
        기준 메뉴
        <Dropdown value={id} onChange={(e) => set(e.target.value)}>
          <option disabled value="">
            메뉴 선택
          </option>
          {items.map((i) => (
            <option key={i.itemId} value={i.itemId}>
              {i.name}
            </option>
          ))}
        </Dropdown>
      </label>
      <label>
        함께 품절될 옵션 · {keys.length}개
        <input
          value={term}
          placeholder="그룹 또는 선택지 검색"
          onChange={(e) => search(e.target.value)}
        />
      </label>
      <div className="option-list">
        {shown.map((o) => (
          <label className="actions" key={o.key}>
            <input
              type="checkbox"
              checked={keys.includes(o.key)}
              onChange={(e) =>
                choose(
                  e.target.checked
                    ? [...keys, o.key]
                    : keys.filter((x) => x !== o.key),
                )
              }
            />
            {o.name}
          </label>
        ))}
        {!shown.length && <small>검색 결과가 없어요.</small>}
      </div>
      <button
        className="primary"
        disabled={!id || !keys.length || !dirty}
        onClick={() => save({ itemId: id, targetKeys: keys })}
      >
        미리보기에 연결
      </button>
    </Modal>
  );
}
