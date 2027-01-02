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
import { Checkout, sample, screens, type Step } from "./Checkout";
import checkoutCss from "./checkout.css?raw";
import { won } from "../common";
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
  const [selection, selectItem] = useState(""),
    [quantity, setQuantity] = useState(1),
    [takeout, setTakeout] = useState(false);
  const samples = step
    ? Array.from(new Set(cats.flatMap((c) => c.items))).flatMap((item) =>
        sample(menu, item, sold),
      )
    : [];
  const line = samples.find((l) => l.item.itemId === selection) ?? samples[0];
  const count = Math.min(quantity, line?.item.maxQuantity ?? 0);
  function finish() {
    selectItem("");
    setQuantity(1);
    setTakeout(false);

    onIdle(true);
  }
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
      setTakeout(v === "TAKEOUT");
      setQuantity(1);

      lower(false);
      change(a === "startbig" ? 3 : baseLevel);
      onIdle(false);
    }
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
    cart: { lines: [] },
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
              <select
                value={level}
                onChange={(e) => change(Number(e.target.value))}
              >
                {["기본", "편안하게", "크게", "천천히"].map((t, i) => (
                  <option key={t} value={i + 1}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            {!step && (
              <label>
                메뉴 종류
                <select
                  value={cats[category]?.categoryId ?? ""}
                  onChange={(e) => select(e.target.value)}
                >
                  {cats.map((c) => (
                    <option value={c.categoryId} key={c.categoryId}>
                      {level > 2 ? c.easyName : c.name}
                    </option>
                  ))}
                </select>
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
                    <div className="main">
                      {idle ? (
                        <Idle camera={camera} phone={phone} />
                      ) : step ? (
                        <Checkout
                          step={step}
                          line={line}
                          count={count}
                          setCount={setQuantity}
                          takeout={takeout}
                          flip={() => setTakeout(!takeout)}
                          go={go}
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
                  </div>
                </Context>
              </>,
              root,
            )}
        </div>
        <small>
          {step
            ? "연습 화면이에요. 주문, 결제, 직원 호출은 전송되지 않아요."
            : idle
              ? "먹고 가기나 포장하기를 눌러 메뉴로 이동해 보세요. 기기 기능은 설정에 따른 예시예요."
              : "게시된 메뉴에 편집 중인 배치를 적용했어요. 주문은 접수되지 않아요."}
        </small>
      </section>
      {step && (
        <section>
          <div className="stack">
            <h2>주문 예시</h2>
            <p>
              게시한 메뉴 한 가지로 확인해요. 기본 옵션과 필수 선택을 포함한
              예시 금액이며 매장에는 저장되지 않아요.
            </p>
            {line ? (
              <>
                <label>
                  예시 메뉴
                  <select
                    value={line.item.itemId}
                    onChange={(e) => {
                      selectItem(e.target.value);
                      setQuantity(1);

                      go("review");
                    }}
                  >
                    {samples.map((l) => (
                      <option key={l.item.itemId} value={l.item.itemId}>
                        {l.item.name} · {won(l.price)}
                      </option>
                    ))}
                  </select>
                </label>
                {count ? (
                  <>
                    <strong>
                      {takeout ? "포장" : "먹고 가기"} · {count}개 ·{" "}
                      {won(line.price * count)}
                    </strong>
                    {(step === "card" || (step === "cash" && cash)) && (
                      <button
                        className="primary"
                        onClick={() => {
                          go(step === "cash" ? "cashDone" : "done");
                        }}
                      >
                        결제 완료로 가정하기
                      </button>
                    )}
                    <small>
                      카드 단말기는 정상으로 가정해요. 현금 결제는 매장 설정에
                      따라 표시해요. 주문 번호 128은 예시예요.
                    </small>
                  </>
                ) : (
                  <button
                    onClick={() => {
                      setQuantity(1);
                      go("review");
                    }}
                  >
                    다시 담기
                  </button>
                )}
              </>
            ) : (
              <p>
                판매 가능한 메뉴와 필수 옵션이 있어야 주문을 확인할 수 있어요.
              </p>
            )}
            <button
              onClick={() => {
                setQuantity(1);
                setTakeout(false);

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
