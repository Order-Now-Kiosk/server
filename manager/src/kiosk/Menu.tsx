import { won } from "../common";
import type { Line } from "./trial";
// Order-Now-Kiosk/kiosk e29e371 · 메뉴 미리보기용으로 연결부만 조정
import type { CSSProperties } from "react";
import {
  Art,
  Btn,
  Food,
  Icon,
  useView,
  type IconName,
  type Layout,
} from "./view";
import { T } from "./Text";
import { Grid, priceText } from "./Grid";
type LayoutBlock = Layout["blocks"][number];
/** 매장이 놓은 광고, 안내, 추천 줄. 문구를 비운 것과, 화면을 낮췄을 때의 광고는 내보내지 않는다 */
function Block({ b }: { b: LayoutBlock }) {
  const { s, menu } = useView();
  if (b.type === "menu") return <Grid />;
  if (b.type === "notice")
    return b.title.trim() ? (
      <div className="notice pk">
        <T>{b.title}</T>
      </div>
    ) : null;
  if (s.low) return null;
  if (b.type === "banner") {
    const item = menu.item(b.itemId);
    if (!`${b.title}${b.desc}`.trim() || !item) return null;
    return (
      <Btn
        a="item"
        disabled={!item.active || menu.soldOut(s.sold, item)}
        v={b.itemId}
        className={`banner ${b.size === "s" || s.level === 2 ? "s" : ""} pk`}
        style={{ "--bb": b.bg } as CSSProperties}
      >
        <b>
          <T>{b.title}</T>
        </b>
        <span>
          <T>{b.desc}</T>
        </span>
        <div className="pic">
          <Food item={item} big />
        </div>
      </Btn>
    );
  }
  if (s.level > 1) return null;
  const items = b.itemIds?.length
    ? b.itemIds.flatMap((id) => menu.item(id) ?? [])
    : (menu.categories[0]?.items ?? []).slice(0, 3);
  return (
    <div className="pick pk">
      <h3>
        <T>{b.title}</T>
      </h3>
      <div>
        {items.map((i) => (
          <Btn
            key={i.itemId}
            disabled={!i.active || menu.soldOut(s.sold, i)}
            a="item"
            v={i.itemId}
            className="card"
          >
            <Art item={i} />
            <span>
              <b>
                <T>{i.name}</T>
              </b>
              <br />
              <span className="price">
                {priceText(i.priceWon, menu.varies(i), 1)}
              </span>
            </span>
          </Btn>
        ))}
      </div>
    </div>
  );
}

export function MenuScreen() {
  const { s, menu } = useView(),
    cats = menu.categories;
  if (s.level === 3)
    return (
      <>
        <Top a="kinds" label="음식 종류" />
        <div className="q">
          <T>{cats[s.category]?.easyName ?? ""}</T>
        </div>
        <div className="blocks">
          <Grid />
        </div>
        <CartBar />
        <Util />
      </>
    );
  if (s.level === 4)
    return (
      <>
        <Top a="kinds" />
        <div className="q">
          <T>어떤 걸로 드릴까요?</T>
        </div>
        <Grid />
        <Util />
      </>
    );
  const { tpl, blocks } = s.layout!;
  const tabs = cats.map((c, i) => (
    <Btn
      key={c.categoryId}
      a="cat"
      v={String(i)}
      className={i === s.category ? "on" : ""}
    >
      {tpl !== "top" && <Art item={c.items[0]!} />}
      <T>{c.name}</T>
    </Btn>
  ));
  const body = (
    <div className="blocks" id="blocks">
      {blocks.map((b) => (
        <Block key={b.id} b={b} />
      ))}
    </div>
  );
  return (
    <>
      <Head step={1} />
      {tpl === "side" ? (
        <div className="side">
          <div className="rail">{tabs}</div>
          {body}
        </div>
      ) : (
        <>
          <div className={tpl === "list" ? "ptabs" : "tabs"}>{tabs}</div>
          {body}
        </>
      )}
      <CartBar />
      <Util />
    </>
  );
}
function Tool({
  a,
  icon,
  label,
  on,
}: {
  a: string;
  icon: IconName;
  label: string;
  on?: boolean;
}) {
  return (
    <Btn
      a={a}
      className={
        [icon === "mic" ? "mic" : "", on ? "on" : ""].join(" ").trim() ||
        undefined
      }
    >
      <Icon name={icon} />
      <T>{label}</T>
    </Btn>
  );
}
/** 도움 막대: 어느 매장에서나 같은 자리. 결제가 끝난 화면(end)에는 화면 낮추기와 직원 부르기만 둔다 */
export function Util({ end }: { end?: boolean }) {
  const { s } = useView();
  const call = (
    <Tool
      a="staff"
      icon="bell"
      label={
        s.help
          ? s.help === "coming"
            ? "직원이 가요"
            : "직원 불렀어요"
          : "직원 부르기"
      }
      on={!!s.help}
    />
  );
  const low = (
    <Tool
      a="low"
      icon="low"
      label={s.low ? "원래대로" : "화면 낮추기"}
      on={s.low}
    />
  );
  if (end)
    return (
      <div className="util">
        {low}
        {call}
      </div>
    );
  return (
    <>
      <div className="util">
        <Tool a="home" icon="home" label="처음으로" />
        <Tool a="levels" icon="text" label="글자 크기" />
        {s.voice && <Tool a="mic" icon="mic" label="말로 주문" />}
        {low}
        {s.level < 3 && (
          <Tool a="hc" icon="eye" label="검은 바탕" on={s.contrast} />
        )}
        {call}
      </div>
    </>
  );
}

const STEPS = ["매장 · 포장", "메뉴 고르기", "주문 확인", "결제"];
export function Head({ step }: { step: number }) {
  const { menu } = useView(),
    { name, branch } = menu.catalog;
  return (
    <>
      <div className="head">
        <Btn a="home" className="home">
          처음으로
        </Btn>
        <div className="logo">
          <T>{name}</T>
          <small>
            <T>{branch}</T>
          </small>
        </div>
        <div className="left">
          <T>{"남은 시간 "}</T>
          <b id="left">120</b>초
        </div>
      </div>
      <div className="steps">
        {STEPS.map((t, i) => [
          i ? <em key={"e" + i} /> : null,
          <span key={t} className={i === step ? "now" : ""}>
            <i>{i < step ? "✓" : i + 1}</i>
            <T>{t}</T>
          </span>,
        ])}
      </div>
    </>
  );
}

function Top({ label = "이전" }: { a: string; label?: string }) {
  const { menu, s } = useView();
  return (
    <div className="top3">
      <Btn a="kinds" className="ghost back">{`← ${label}`}</Btn>
      <span className="st">
        {menu.catalog.name} · {s.takeout ? "포장" : "먹고 가기"}
      </span>
    </div>
  );
}
function Qty({ id, n, max }: { id: string; n: number; max: number }) {
  return (
    <div className="qty">
      <Btn a="dec" v={id} aria-label="하나 빼기">
        −
      </Btn>
      <span>{n}</span>
      <Btn a="inc" v={id} disabled={n >= max} aria-label="하나 더">
        +
      </Btn>
    </div>
  );
}
const Sum = () => {
  const {
    s: { cart },
  } = useView();
  return cart.itemCount ? (
    <>
      <T>{`담은 메뉴 ${cart.itemCount}개`}</T>
      <b>{won(cart.totalWon)}</b>
    </>
  ) : (
    <T>담은 메뉴가 없어요</T>
  );
};
/** 담은 메뉴와 ‘주문 확인하기’. ‘기본’은 줄마다 고칠 수 있고, 나머지는 개수와 금액만 보인다 */
export function CartBar() {
  const { s } = useView(),
    { cart } = s,
    none = !cart.lines.length,
    tpl = s.layout!.tpl;
  const pay = (label: string) => (
    <Btn a="review" className="cta" disabled={none}>
      {label}
    </Btn>
  );
  if (s.level >= 3)
    return (
      <div className="bar" id="cart">
        <div className="see">
          <Sum />
        </div>
        {pay("주문 확인하기")}
      </div>
    );
  if (s.level === 2)
    return (
      <div className="bar" id="cart">
        <Btn a="review" className="see" disabled={none}>
          <Sum />
        </Btn>
        {pay("주문 확인하기")}
      </div>
    );
  const lines = cart.lines.map((l) => ({ l, item: l.item })).reverse();
  const del = (l: Line) => (
    <Btn a="del" v={l.key} className="x" aria-label="삭제">
      ×
    </Btn>
  );
  const clear = (cls: string) => (
    <Btn a="clear" className={cls} disabled={none}>
      전체 취소
    </Btn>
  );
  if (tpl === "side")
    return (
      <div className="strip" id="cart">
        <div className="top">
          <span>
            <T>{`담은 메뉴 ${cart.itemCount}개`}</T>
          </span>
          <b>{won(cart.totalWon)}</b>
        </div>
        <div className="items">
          {none ? (
            <p>
              <T>메뉴를 누르면 여기에 담겨요</T>
            </p>
          ) : (
            lines.map(({ l, item }) => (
              <div className="it" key={l.key}>
                <div className="art">
                  <Food item={item} options={l.options} />
                </div>
                <b>
                  <T>{item.name}</T>
                </b>
                <Qty id={l.key} n={l.quantity} max={item.maxQuantity} />
                {del(l)}
              </div>
            ))
          )}
        </div>
        <div className="btns">
          {clear("no")}
          {pay("주문 확인하기")}
        </div>
      </div>
    );
  return (
    <div className="cart" id="cart">
      <div className="list">
        <div className="th">
          <span style={{ textAlign: "left" }}>
            <T>담은 메뉴</T>
          </span>
          <span>수량</span>
          <span>가격</span>
          <span />
        </div>
        {none ? (
          <div className="empty">
            <T>메뉴를 누르면 여기에 담겨요</T>
          </div>
        ) : (
          lines.map(({ l, item }) => (
            <div className="li" key={l.key}>
              <span>
                <b>
                  <T>{item.name}</T>
                </b>
                <small>
                  <T>{l.labels.join(" · ")}</T>
                </small>
              </span>
              <Qty id={l.key} n={l.quantity} max={item.maxQuantity} />
              <span className="price">
                {(l.quantity * l.price).toLocaleString("ko-KR")}
              </span>
              {del(l)}
            </div>
          ))
        )}
      </div>
      <div className="sum">
        <div>
          <span>{`${cart.itemCount}개`}</span>
          <b className="price">{won(cart.totalWon)}</b>
        </div>
        {clear("clr")}
        {pay("주문 확인")}
      </div>
    </div>
  );
}
