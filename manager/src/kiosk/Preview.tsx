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
}: {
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
      lower(false);
      change(a === "startbig" ? 3 : baseLevel);
      onIdle(false);
    }
    if (a === "home") onIdle(true);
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
    <section className="preview">
      <h2>{idle ? "대기" : "메뉴"} 화면 미리보기</h2>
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
        </div>
      )}
      <div className="screen" ref={box}>
        {root &&
          createPortal(
            <>
              <style>{css}</style>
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
        {idle
          ? "먹고 가기나 포장하기를 눌러 메뉴로 이동해 보세요. 기기 기능은 설정에 따른 예시예요."
          : "게시된 메뉴에 편집 중인 배치를 적용했어요. 주문은 접수되지 않아요."}
      </small>
    </section>
  );
}
