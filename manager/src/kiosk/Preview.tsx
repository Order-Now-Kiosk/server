import { Dropdown } from "../Dropdown";
import {
  useMemo,
  useState,
  useRef,
  useLayoutEffect,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { Context, Menu, type Layout } from "./view";
import { MenuScreen } from "./Menu";
import { type Model } from "../api";
import { Idle } from "./Idle";
import { Checkout, screens, type Step } from "./Checkout";
import checkoutCss from "./checkout.css?raw";
import { won } from "../common";
import { Options } from "./Options";
import { normalize, quote, totals, type Line } from "./trial";
import optionCss from "./options.css?raw";
import css from "./menu.css?raw";

export function Preview({
  catalog,
  layout,
  sold,
  voice,
  idle,
  onIdle,
  phone,
  camera,
  baseLevel,
  step,
  go,
  cash,
  pickup,
}: {
  step: Step | null;
  go: (step: Step | null) => void;
  cash: boolean;
  pickup: string;
  idle: boolean;
  onIdle: (idle: boolean) => void;
  phone: boolean;
  camera: boolean;
  baseLevel: number;
  catalog: Model["Catalog"];
  layout: Layout;
  sold: Set<string>;
  voice: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [root, mount] = useState<ShadowRoot>();
  const [level, size] = useState(1),
    [low, lower] = useState(false),
    [contrast, darken] = useState(false);
  const [categoryId, choose] = useState(""),
    [itemAt, page] = useState(0);
  const menu = useMemo(() => new Menu(catalog), [catalog]);
  const cats = menu.categories;
  const [basket, store] = useState<Line[] | null>(null);
  const [draft, open] = useState<{
    itemId: string;
    editing?: Line;
    from: Step | null;
  }>();
  const [removed, undo] = useState<Line[]>();
  const [takeout, setTakeout] = useState(false);
  const samples =
    step && basket === null
      ? Array.from(new Set(cats.flatMap((c) => c.items))).flatMap(
          (item) =>
            quote(menu, item, sold, normalize(menu, item, sold, {}, true)) ??
            [],
        )
      : [];
  const [example, pickExample] = useState("");
  const lines =
    basket ??
    (samples.length
      ? [samples.find((l) => l.itemId === example) ?? samples[0]]
      : []);
  const cart = totals(lines);
  const item =
    draft && draft.from === step && !idle ? menu.item(draft.itemId) : undefined;
  function replace(next: Line[]) {
    undo(undefined);
    store(next);
  }
  function setCount(key: string, n: number) {
    const target = lines.find((l) => l.key === key);
    if (!target || n < 0 || n > target.item.maxQuantity) return;
    if (!n) undo(lines);
    else undo(undefined);
    store(
      lines.flatMap((l) =>
        l.key !== key
          ? l
          : n > 0 && n <= l.item.maxQuantity
            ? { ...l, quantity: n }
            : [],
      ),
    );
  }
  function reset() {
    pickExample("");
    store(null);
    undo(undefined);
    open(undefined);
    setTakeout(false);
  }
  function finish() {
    reset();
    onIdle(true);
  }
  useLayoutEffect(() => {
    open(undefined);
  }, [step, idle]);
  const stockKey = JSON.stringify([...sold].sort());
  useLayoutEffect(() => {
    store(null);
    undo(undefined);
    open(undefined);
  }, [catalog, stockKey]);
  const category = Math.max(
    0,
    cats.findIndex((c) => c.categoryId === categoryId),
  );
  useLayoutEffect(() => {
    const el = box.current!;
    mount(el.shadowRoot ?? el.attachShadow({ mode: "open" }));
    const resize = new ResizeObserver(([b]) =>
      el.style.setProperty("--scale", String(b.contentRect.width / 1080)),
    );
    resize.observe(el);
    return () => resize.disconnect();
  }, []);
  function select(id: string) {
    choose(id);
    page(0);
  }
  function change(n: number) {
    size(n);
    page(0);
    darken(false);
  }
  function act(a: string, v?: string) {
    if (a === "start" || a === "startbig") {
      select("");
      reset();
      setTakeout(v === "TAKEOUT");

      lower(false);
      change(a === "startbig" ? 3 : baseLevel);
      onIdle(false);
    }
    if (a === "item" && v) open({ itemId: v, from: null });
    if (a === "review" && cart.itemCount) go("review");
    if (a === "clear") {
      undo(lines);
      store([]);
    }
    const current = lines.find((l) => l.key === v);
    if (current && ["inc", "dec", "del"].includes(a))
      setCount(
        current.key,
        a === "del" ? 0 : current.quantity + (a === "inc" ? 1 : -1),
      );
    if (a === "home") finish();
    if (a === "cat") select(cats[Number(v)].categoryId);
    if (a === "page") page(Number(v));
    if (a === "levels") change((level % 4) + 1);
    if (a === "low") lower(!low);
    if (a === "hc") darken(!contrast);
    if (a === "home" || a === "kinds") select("");
  }
  const s = {
    category,
    itemAt,
    level,
    low,
    contrast,
    voice,
    layout,
    sold,
    cart,
    takeout,
    help: null,
  };
  return (
    <>
      <section className="preview">
        <h2>
          {idle
            ? "대기"
            : step
              ? screens[
                  step === "cashDone"
                    ? "done"
                    : step === "card" || step === "cash"
                      ? "pay"
                      : step
                ]
              : "메뉴"}{" "}
          화면 미리보기
        </h2>
        {!idle && (
          <div className="preview-fields">
            <label>
              글자 크기
              <Dropdown
                value={level}
                onChange={(e) => change(Number(e.target.value))}
              >
                {["기본", "편안하게", "크게", "천천히"].map((t, i) => (
                  <option key={t} value={i + 1}>
                    {t}
                  </option>
                ))}
              </Dropdown>
            </label>
            {!step && (
              <label>
                메뉴 종류
                <Dropdown
                  value={cats[category]?.categoryId ?? ""}
                  onChange={(e) => select(e.target.value)}
                >
                  {cats.map((c) => (
                    <option value={c.categoryId} key={c.categoryId}>
                      {level > 2 ? c.easyName : c.name}
                    </option>
                  ))}
                </Dropdown>
              </label>
            )}
          </div>
        )}
        <div className="screen" ref={box}>
          {root &&
            createPortal(
              <>
                <style>
                  {css}
                  {optionCss}
                  {checkoutCss}
                </style>
                <Context value={{ menu, s, act }}>
                  <div
                    className={
                      idle
                        ? "k l1 idle"
                        : `k l${level}${low ? " low" : ""}${contrast ? " hc" : ""}`
                    }
                    data-low={catalog.name + "\n아래 화면에서 주문해 주세요"}
                    style={
                      {
                        "--b": layout.color,
                        "--deep": `color-mix(in srgb,${layout.color} 68%,#000)`,
                        transform: "scale(var(--scale,0))",
                      } as CSSProperties
                    }
                  >
                    <div className="main" inert={!!item}>
                      {idle ? (
                        <Idle camera={camera} phone={phone} />
                      ) : step ? (
                        <Checkout
                          step={step}
                          edit={(l) =>
                            open({ itemId: l.itemId, editing: l, from: step })
                          }
                          setCount={setCount}
                          takeout={takeout}
                          flip={() => setTakeout(!takeout)}
                          go={(next) => {
                            if (next === null && basket === null)
                              replace(lines);
                            go(next);
                          }}
                          cash={cash}
                          pickup={pickup}
                          finish={finish}
                        />
                      ) : cats.length ? (
                        <MenuScreen />
                      ) : (
                        <div className="q">판매 중인 메뉴가 없어요</div>
                      )}
                    </div>
                    {item && (
                      <Options
                        item={item}
                        editing={draft?.editing}
                        close={() => open(undefined)}
                        save={(next) => {
                          replace(next);
                          open(undefined);
                          if (level === 4) go("review");
                        }}
                      />
                    )}
                  </div>
                </Context>
              </>,
              root,
            )}
        </div>
        {removed && !idle && (
          <button onClick={() => replace(removed)}>다시 담기</button>
        )}
        <small>
          {step
            ? "연습 화면이에요. 주문, 결제, 직원 호출은 전송되지 않아요."
            : idle
              ? "먹고 가기나 포장하기를 눌러 메뉴로 이동해 보세요. 기기 기능은 설정에 따른 예시예요."
              : "메뉴를 눌러 주문을 연습해 보세요. 실제 주문은 접수되지 않아요."}
        </small>
      </section>
      {step && (
        <section>
          <div className="stack">
            <h2>{basket === null ? "주문 예시" : "담은 메뉴"}</h2>
            {samples.length > 0 && (
              <label>
                예시 메뉴
                <Dropdown
                  value={lines[0]?.itemId}
                  onChange={(e) => {
                    pickExample(e.target.value);
                    go("review");
                  }}
                >
                  {samples.map((l) => (
                    <option key={l.key} value={l.itemId}>
                      {l.item.name} · {won(l.price)}
                    </option>
                  ))}
                </Dropdown>
              </label>
            )}
            {lines.map((l) => (
              <div key={l.key}>
                <strong>
                  {l.item.name} × {l.quantity}
                </strong>{" "}
                · {won(l.price * l.quantity)}
                <br />
                <small>{l.labels.join(" · ")}</small>
              </div>
            ))}
            {cart.itemCount > 0 ? (
              <>
                <strong>
                  {takeout ? "포장" : "먹고 가기"} · {cart.itemCount}개 ·{" "}
                  {won(cart.totalWon)}
                </strong>
                {(step === "card" || (step === "cash" && cash)) && (
                  <button
                    className="primary"
                    onClick={() => go(step === "cash" ? "cashDone" : "done")}
                  >
                    결제 완료로 가정하기
                  </button>
                )}
                <small>
                  카드 단말기는 정상으로 가정해요. 현금 결제는 매장 설정에 따라
                  표시해요. 주문 번호 128은 예시예요.
                </small>
              </>
            ) : (
              <p>판매 중인 메뉴를 골라 주세요.</p>
            )}
            <button
              onClick={() => {
                replace([]);
                go(null);
              }}
            >
              새 주문 연습하기
            </button>
            <button
              onClick={() => {
                reset();
                go("review");
              }}
            >
              주문 예시 초기화
            </button>
          </div>
        </section>
      )}
    </>
  );
}
