// Order-Now-Kiosk/kiosk 69f3558 · Review, Pay, After 화면의 미리보기
import { Head, Util } from "./Menu";
import { Food, Icon, iconPath, useView, type Item, type Menu } from "./view";
import { T } from "./Text";
import { won } from "../common";

export const screens = { review: "주문 확인", pay: "결제", done: "주문 완료" };
export type Step = keyof typeof screens | "card" | "cash" | "cashDone";

// 필수 선택은 기본값부터 채우고 품절된 선택은 제외한다.
export function sample(menu: Menu, item: Item, sold: Set<string>) {
  if (menu.soldOut(sold, item)) return [];
  const options: ReturnType<Menu["defaults"]> = {};
  let price = item.priceWon;
  const labels: string[] = [];
  for (const id of item.groupIds) {
    const group = menu.catalog.groups.find((g) => g.groupId === id);
    if (!group) return [];
    const defaults =
      item.defaultOptions?.[id] ??
      (group.defaultOptionId ? [group.defaultOptionId] : []);
    const available = group.options.filter(
      (o) => !sold.has("option:" + id + ":" + o.optionId),
    );
    if (available.length < group.min) return [];
    const choices = available
      .filter((o) => defaults.includes(o.optionId))
      .slice(0, group.max);
    for (const o of available)
      if (choices.length < group.min && !choices.includes(o)) choices.push(o);
    options[id] = choices.map((o) => o.optionId);
    for (const o of choices) {
      price += o.priceDeltaWon;
      labels.push(o.name);
    }
  }
  return [{ item, options, price, labels }];
}

export function Checkout({
  step,
  line,
  count,
  setCount,
  takeout,
  flip,
  go,
  cash,
  pickup,
  finish,
}: {
  step: Step;
  line?: ReturnType<typeof sample>[number];
  count: number;
  setCount: (n: number) => void;
  takeout: boolean;
  flip: () => void;
  go: (step: Step | null) => void;
  cash: boolean;
  pickup: string;
  finish: () => void;
}) {
  const { s, menu } = useView(),
    small = s.level < 3,
    slow = s.level === 4;
  const place = takeout ? "포장" : "먹고 가기";
  const top = (click: () => void, label = "이전") => (
    <div className="top3">
      <button type="button" className="ghost back" onClick={click}>
        ← {label}
      </button>
      <span className="st">
        <T>{menu.catalog.name + " · " + place}</T>
      </span>
    </div>
  );
  const more = () => go(null);
  const review = () => go("review");
  const pay = () => go("pay");
  if (!line || !count)
    return (
      <>
        {small ? <Head step={2} /> : top(more, "메뉴 고르기")}
        <div className="none0">
          <b>담은 메뉴가 없어요</b>
          <span>
            {line ? "드실 메뉴를 골라 주세요" : "판매 가능한 메뉴가 없어요"}
          </span>
        </div>
        <div className="two">
          <button type="button" className="cta" onClick={more}>
            메뉴 고르기
          </button>
        </div>
        <Util />
      </>
    );
  const { item, price, options, labels } = line,
    total = won(price * count);
  if (step === "review")
    return (
      <>
        {small ? (
          <Head step={2} />
        ) : slow ? (
          <div className="top3">
            <span className="st" style={{ margin: 0 }}>
              {menu.catalog.name} · {place}
            </span>
          </div>
        ) : (
          top(more, "메뉴 더 고르기")
        )}
        {slow ? (
          <div className="q">
            <T>더 드실 거 있으세요?</T>
            <small>
              지금까지 {count}개, {total}이에요
            </small>
          </div>
        ) : (
          <div className="h2">
            <T>
              {small ? "주문하신 메뉴를 확인해 주세요" : "이대로 주문할까요?"}
            </T>
            <small>
              <T>결제한 뒤에는 메뉴를 바꿀 수 없어요</T>
            </small>
          </div>
        )}
        <div className={slow ? "rv l4" : "rv"}>
          <div className="ln">
            <div className="art">
              <Food item={item} options={options} />
            </div>
            <div>
              <b>
                <T>{small ? item.name : item.easyName}</T>
              </b>
              {labels.length > 0 && (
                <small>
                  <T>{labels.join(" · ")}</T>
                </small>
              )}
            </div>
            <div className="rt">
              <div className="qty">
                <button
                  type="button"
                  aria-label="하나 빼기"
                  onClick={() => setCount(count - 1)}
                >
                  −
                </button>
                <span>
                  {count}
                  {!small && (item.unit || "개")}
                </span>
                <button
                  type="button"
                  aria-label="하나 더"
                  disabled={count >= item.maxQuantity}
                  onClick={() => setCount(count + 1)}
                >
                  +
                </button>
              </div>
              <span className="price">{total}</span>
            </div>
          </div>
        </div>
        {!slow && (
          <div className="tt">
            <span>
              {place} · {count}개
            </span>
            <button type="button" className="flip" onClick={flip}>
              {takeout ? "먹고 가기로" : "포장으로"} 바꾸기
            </button>
            <b className="price">{total}</b>
          </div>
        )}
        <div className={small ? "two h" : "two"} style={{ paddingTop: 26 }}>
          {small && (
            <button type="button" className="ghost" onClick={more}>
              메뉴 더 고르기
            </button>
          )}
          <button type="button" className="cta" onClick={pay}>
            {slow
              ? "아니요, 결제할게요"
              : small
                ? "결제하기"
                : total + " 결제하기"}
          </button>
          {slow && (
            <button type="button" className="ghost" onClick={more}>
              네, 더 고를래요
            </button>
          )}
        </div>
        <Util />
      </>
    );
  if (step === "done" || step === "cashDone") {
    const paidCash = step === "cashDone";
    const last = (pickup.charCodeAt(pickup.length - 1) - 0xac00) % 28;
    return (
      <>
        <div className="done">
          <h1>
            <T>{takeout ? "포장 주문이 들어갔어요" : "주문이 들어갔어요"}</T>
          </h1>
          <div className="no">
            <small>주문 번호</small>
            <b>128</b>
          </div>
          <p>
            <T>
              {"매장 번호판에 128번이 뜨면\n" +
                pickup +
                (last === 0 || last === 8 ? "로" : "으로") +
                " 오세요."}
            </T>
          </p>
          <p style={{ fontSize: 44, color: "var(--sub)" }}>
            <T>
              {paidCash
                ? "번호는 번호표에도 있어요."
                : "번호표와 카드를 챙겨 주세요."}
            </T>
            <br />
            <T>화면은 그대로 두고 가셔도 돼요.</T>
          </p>
        </div>
        <div className="two">
          <button
            type="button"
            className="cta"
            style={{ background: "var(--ink)" }}
            onClick={finish}
          >
            마치기
          </button>
        </div>
        <Util end />
      </>
    );
  }
  if (step === "cash" && cash)
    return (
      <>
        <div className="done sad">
          <h1>
            <T>{"직원이 현금을\n받으러 와요"}</T>
          </h1>
          <p className="safe">
            <T>{total + "을 준비하시고\n여기서 기다려 주세요."}</T>
          </p>
          <p>
            <T>{"직원에게 알렸어요.\n담은 메뉴는 그대로 있어요."}</T>
          </p>
        </div>
        <div className="two">
          <button type="button" className="ghost" onClick={pay}>
            카드로 낼게요
          </button>
        </div>
        <Util end />
      </>
    );
  if (step === "card")
    return (
      <>
        {small ? <Head step={3} /> : top(pay)}
        <div className="cardin">
          <div>
            <h1>카드를 꽂아 주세요</h1>
            <div className="amt">
              결제할 금액<b>{total}</b>
            </div>
          </div>
          <div className="dev">
            <Reader />
          </div>
          <div className="cb">
            <button type="button" className="ghost" disabled>
              직원 부르기
            </button>
            <button type="button" className="ghost" onClick={pay}>
              다른 방법으로 낼게요
            </button>
          </div>
          <div className="down">
            <i>↓</i>
            <T>카드 넣는 곳은 화면 바로 아래에 있어요</T>
            <i>↓</i>
          </div>
        </div>
      </>
    );
  const back = top(review);
  if (s.level > 2)
    return (
      <>
        {back}
        <div className="q">
          <T>카드로 내시겠어요?</T>
          <small>
            <T>{`내실 돈 ${total}`}</T>
          </small>
        </div>
        <div className="big two-ways">
          <button type="button" onClick={() => go("card")} className="r payc">
            <div className="art payic">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="#fff"
                strokeWidth="1.500"
              >
                <path d={iconPath("card")} />
              </svg>
            </div>
            <span>
              <b>
                <T>네, 카드로 낼게요</T>
              </b>
              <small>
                <T>아래에 카드를 바로 꽂으셔도 돼요</T>
              </small>
            </span>
            <span className="ar">›</span>
          </button>
          {cash && (
            <button type="button" onClick={() => go("cash")} className="r">
              <div className="art payic cash">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#16181d"
                  strokeWidth="1.500"
                >
                  <path d={iconPath("won")} />
                </svg>
              </div>
              <span>
                <b>
                  <T>현금으로 낼게요</T>
                </b>
                <small>
                  <T>직원이 받으러 와요</T>
                </small>
              </span>
              <span className="ar">›</span>
            </button>
          )}
        </div>
        <Util />
      </>
    );
  return (
    <>
      <Head step={3} />
      <div className="h2">
        <T>어떻게 결제하시겠어요?</T>
      </div>
      <div className="pays two-ways">
        <button type="button" onClick={() => go("card")} className="wide">
          <Icon name="card" />
          <span>
            <T>카드 · 삼성페이 · 애플페이</T>
            <small>
              <T>누르지 않고 아래에 바로 꽂거나 대셔도 돼요</T>
            </small>
          </span>
        </button>
        {cash && (
          <button
            type="button"
            onClick={() => go("cash")}
            className="wide cash"
          >
            <Icon name="won" />
            <span>
              현금
              <small>
                <T>직원이 받으러 와요</T>
              </small>
            </span>
          </button>
        )}
      </div>
      <div style={{ flex: 1 }} />
      <div className="tt">
        <span>
          <T>결제할 금액</T>
        </span>
        <b className="price">{total}</b>
      </div>
      <div className="two" style={{ paddingTop: 20 }}>
        <button type="button" onClick={review} className="ghost sm">
          이전
        </button>
      </div>
      <Util />
    </>
  );
}

const Reader = () => (
  <svg viewBox="0 0 400 400">
    <rect x="50" y="24" width="300" height="196" rx="26" fill="#2a2e37" />
    <rect x="82" y="50" width="236" height="76" rx="10" fill="#cfe3ff" />
    <path d="M182 88h36M200 72v32" stroke="#2a2e37" strokeWidth="0" />
    <rect
      x="104"
      y="160"
      width="192"
      height="32"
      rx="16"
      fill="#000"
      stroke="#6ef0a1"
      strokeWidth="6"
    />
    <g style={{ clipPath: "inset(176px 0 0 0)" }}>
      <rect width="400" height="400" fill="none" />
      <g className="slot">
        <rect x="137" y="126" width="126" height="200" rx="14" fill="#2f45ff" />
        <rect x="184" y="146" width="32" height="38" rx="6" fill="#f2c65c" />
        <path
          d="M156 288h50M156 304h32"
          stroke="#fff"
          strokeWidth="7"
          strokeLinecap="round"
          opacity=".8"
        />
      </g>
    </g>
  </svg>
);
