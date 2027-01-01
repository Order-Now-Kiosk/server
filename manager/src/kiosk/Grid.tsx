// Order-Now-Kiosk/kiosk e29e371 · 메뉴 미리보기용으로 연결부만 조정
import { useLayoutEffect, useRef, useState } from "react";
import { Art, Btn, useView, type Item, type State } from "./view";
import { T } from "./Text";
const won = (amount: number) => amount.toLocaleString("ko-KR") + "원";
/** 단계와 매장 틀마다 [칸 수, 칸의 가장 작은 높이] */
const TEMPLATE = {
  top: { 1: [4, 262], 2: [3, 372] },
  side: { 1: [3, 286], 2: [2, 400] },
  list: { 1: [1, 206], 2: [1, 268] },
} as const;
function cells(s: State): readonly [number, number] {
  if (s.level > 2) return s.level === 3 ? [2, 470] : [1, 250];
  const [cols, min] = TEMPLATE[s.layout!.tpl][s.level as 1 | 2];
  return [cols, s.low ? min * 0.88 : min];
}
interface Fit {
  per: number;
  height: number;
  single: boolean;
}
/** 한 화면에 들어가는 만큼만 보인다. 한 쪽에 다 들어가면 쪽 넘기기를 없애고 그 자리까지 쓴다 */
function measure(
  grid: HTMLElement,
  pager: HTMLElement,
  s: State,
  total: number,
): Fit {
  const [cols, min] = cells(s),
    gap = s.level === 3 ? 24 : s.level === 4 ? 26 : 14,
    was = pager.style.display;
  const fit = (single: boolean): Fit => {
    pager.style.display = single ? "none" : "";
    const H = grid.clientHeight - (s.level === 4 ? 30 : 0);
    let rows = Math.max(1, Math.floor((H + gap) / (min + gap)));
    if (s.level > 2) rows = Math.min(s.level === 4 ? 3 : 2, rows);
    return {
      per: rows * cols,
      height: Math.min((H - gap * (rows - 1)) / rows, min * 1.42),
      single,
    };
  };
  let best = fit(false);
  if (total <= best.per) best = fit(true);
  pager.style.display = was;
  return best;
}

export function priceText(
  price: number,
  varies: boolean,
  level: number,
): string {
  return won(price) + (varies ? (level < 3 ? "~" : "부터") : "");
}

function Card({ item }: { item: Item }) {
  const { s, menu } = useView(),
    { level } = s,
    list = level < 3 && s.layout!.tpl === "list",
    v = item.itemId;
  const art = <Art item={item} />,
    name = level > 2 ? item.easyName : item.name;
  if (menu.soldOut(s.sold, item))
    return (
      <Btn
        a="so"
        v={v}
        className={`${level === 4 ? "r" : list ? "row" : "card"} so`}
      >
        {art}
        <span className="tx">
          <b>
            <T>{name}</T>
          </b>
          <span className="hint">
            <T>{level > 2 ? "오늘은 다 팔렸어요" : "다 팔렸어요"}</T>
          </span>
        </span>
      </Btn>
    );
  const inCart = s.cart.lines.reduce(
      (n, l) => n + (l.itemId === v ? l.quantity : 0),
      0,
    ),
    badge = inCart > 0 && <span className="badge">{inCart}</span>;
  const heat = menu.heat(item),
    other = menu.otherTemp(item),
    old = menu.oldName(item);
  const facts = [
    item.note !== heat && heat,
    other && (level > 1 ? other : "핫 · 아이스"),
  ]
    .filter(Boolean)
    .join(" · ");
  const tip = [old, item.note ?? item.serving, facts]
      .filter(Boolean)
      .join(" · "),
    foot = item.note === heat ? heat : facts;
  const price = (
    <span className="price">
      <T>{priceText(item.priceWon, menu.varies(item), level)}</T>
    </span>
  );
  if (level === 4)
    return (
      <Btn a="item" v={v} className="r">
        {art}
        <span>
          <b>
            <T>{item.easyName}</T>
          </b>
          {tip && (
            <small>
              <T>{tip}</T>
            </small>
          )}
          {price}
        </span>
        <span className="ar">›</span>
      </Btn>
    );
  const tag = item.tag && level < 3 && (
    <span className="tag">
      {item.tag.split(" ").flatMap((w, i) => (i ? [<br key={i} />, w] : [w]))}
    </span>
  );
  if (list)
    return (
      <Btn a="item" v={v} className="row">
        {art}
        <span>
          <b>
            <T>{item.name}</T>
          </b>
          <small>
            <T>
              {[item.serving ?? item.note, facts].filter(Boolean).join(" · ")}
            </T>
          </small>
          {price}
        </span>
        <span className="go">
          담기<i>+</i>
        </span>
        {tag}
        {badge}
      </Btn>
    );
  return (
    <Btn a="item" v={v} className="card">
      {tag}
      {badge}
      {art}
      <span className="tx">
        <b>
          <T>{name}</T>
        </b>
        {level === 3
          ? tip && (
              <span className="hint">
                <T>{tip}</T>
              </span>
            )
          : foot && (
              <span className={`ft ${heat ? "ho" : ""}`}>
                <T>{foot}</T>
              </span>
            )}
        {price}
      </span>
    </Btn>
  );
}

export function Grid() {
  const { s, menu } = useView(),
    items = menu.categories[s.category]?.items ?? [],
    grid = useRef<HTMLDivElement>(null),
    pager = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<Fit | null>(null);
  useLayoutEffect(() => {
    const next = measure(grid.current!, pager.current!, s, items.length);
    if (
      !fit ||
      next.per !== fit.per ||
      next.height !== fit.height ||
      next.single !== fit.single
    )
      setFit(next);
  });
  const per = fit?.per ?? 1,
    pages = Math.max(1, Math.ceil(items.length / per)),
    page = Math.min(Math.floor(s.itemAt / per), pages - 1),
    big = s.level > 2;
  const tall =
    s.level === 3 &&
    items.some(
      (i) =>
        i.note ||
        i.serving ||
        menu.oldName(i) ||
        menu.heat(i) ||
        menu.otherTemp(i),
    );
  return (
    <div className="menu">
      <div
        ref={grid}
        id="grid"
        className={s.level === 4 ? "big" : `grid ${tall ? "hh" : ""}`}
        style={
          s.level < 4
            ? {
                gridTemplateColumns: `repeat(${cells(s)[0]},minmax(0,1fr))`,
                gridAutoRows: fit?.height,
              }
            : undefined
        }
      >
        {fit &&
          items
            .slice(page * per, page * per + per)
            .map((i) => <Card key={i.itemId} item={i} />)}
      </div>
      <div
        ref={pager}
        id="pager"
        className="pager"
        style={{ display: fit?.single ? "none" : "" }}
      >
        <Btn a="page" v={String((page - 1) * per)} disabled={!page}>
          {big ? "앞 메뉴" : "이전"}
        </Btn>
        <div>
          {big ? (
            <T>{`${page + 1} / ${pages}`}</T>
          ) : (
            [...Array(pages).keys()].map((i) => (
              <i key={i} className={i === page ? "on" : ""} />
            ))
          )}
        </div>
        <Btn a="page" v={String((page + 1) * per)} disabled={page >= pages - 1}>
          {big ? "다른 메뉴" : "다음"}
        </Btn>
      </div>
    </div>
  );
}
