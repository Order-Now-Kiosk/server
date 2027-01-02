// Order-Now-Kiosk/kiosk e29e371 · 메뉴 미리보기용으로 연결부만 조정
import { createContext, useContext, type ComponentProps } from "react";
import type { Model } from "../api";
import { T } from "./Text";
export type Item = Model["Item"];
export type Layout = Model["Layout"];
type Category = Model["Category"];
type Catalog = Model["Catalog"];
type Options = Model["Options"];
type OptionGroup = Model["OptionGroup"];
const one = (g: OptionGroup) => g.max === 1;
export type State = {
  category: number;
  level: number;
  itemAt: number;
  layout: Layout;
  low: boolean;
  contrast: boolean;
  voice: boolean;
  help: null;
  sold: Set<string>;
  cart: ReturnType<typeof import("./trial").totals>;
  takeout: boolean;
};
export class Menu {
  readonly catalog: Catalog;
  private readonly items: Map<string, Item>;
  constructor(catalog: Catalog) {
    this.catalog = catalog;
    this.items = new Map(catalog.items.map((i) => [i.itemId, i]));
  }
  item(id: string): Item | undefined {
    return this.items.get(id);
  }
  /** 팔고 있는 메뉴가 있는 종류만 */
  get categories(): Array<Category & { items: Item[] }> {
    return this.catalog.categories
      .map((c) => ({
        ...c,
        items: c.itemIds
          .flatMap((id) => this.items.get(id) ?? [])
          .filter((i) => i.active),
      }))
      .filter((c) => c.items.length);
  }

  private groupsOf(item: Item) {
    return this.catalog.groups.filter((g) => item.groupIds.includes(g.groupId));
  }
  defaults(item: Item): Options {
    const all: Options = {};
    for (const g of this.groupsOf(item)) {
      const id =
        item.defaultOptions?.[g.groupId]?.[0] ??
        g.defaultOptionId ??
        (g.min ? g.options[0]?.optionId : null);
      if (id && one(g)) all[g.groupId] = [id];
    }
    return all;
  }
  varies(item: Item): boolean {
    return this.groupsOf(item).some(
      (g) => g.min && g.options.some((o) => o.priceDeltaWon),
    );
  }
  heat(item: Item): string {
    return ["", "조금 매워요", "매워요"][item.facts.hot ?? 0] ?? "";
  }
  otherTemp(item: Item): string {
    if (!item.groupIds.includes("temp")) return "";
    return this.defaults(item)["temp"]?.[0] === "hot"
      ? "차가운 것도 있어요"
      : "따뜻한 것도 있어요";
  }
  soldOut(sold: ReadonlySet<string>, item: { itemId: string }): boolean {
    return sold.has("item:" + item.itemId);
  }
  oldName(x: { name: string; easyName: string }): string {
    const k = (t: string) => t.replace(/[\s·]|와|과/g, ""),
      a = k(x.name),
      b = k(x.easyName);
    return a.includes(b) || b.includes(a) ? "" : x.name;
  }
  photos(item: Item, options?: Options) {
    const values = { ...this.defaults(item), ...options };
    const rule = item.photoWhen.find((r) =>
      r.when.every(
        (w) =>
          !item.groupIds.includes(w.groupId) ||
          values[w.groupId]?.some((id) => w.optionIds.includes(id)),
      ),
    );
    const layers = rule?.layers ?? [
      { photoId: item.photoId, groupId: undefined },
    ];
    const photos = layers.flatMap((layer) => {
      const group = this.catalog.groups.find(
        (g) => g.groupId === layer.groupId,
      );
      const choice =
        group?.options.find((o) =>
          values[group.groupId]?.includes(o.optionId),
        ) ?? group?.options[0];
      const id = layer.photoId ?? choice?.photoId;
      return this.catalog.photos.find((p) => p.photoId === id) ?? [];
    });
    const large = rule?.when.some(
      (w) => w.optionIds.indexOf(values[w.groupId]?.[0] ?? "") > 0,
    );
    return { photos, large };
  }
}
type View = {
  menu: Menu;
  s: State;
  act: (action: string, value?: string) => void;
};
export const Context = createContext<View | null>(null);
export const useView = () => useContext(Context)!;
const PATHS = {
  home: "M4 11 12 4l8 7M6 10v10h12V10",
  text: "M3 19 8 6l5 13M5 14h6M14 19l3.500-9 3.500 9M15 16h5",
  low: "M5 3h14v18H5zM12 7v8M8.500 12l3.500 3.500 3.500-3.500",
  mic: "M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5.500 11a6.500 6.500 0 0 0 13 0M12 17.500V21",
  eye: "M12 3a9 9 0 1 0 0 18zM12 3a9 9 0 0 1 0 18",
  bell: "M5 17h14M7 17v-5a5 5 0 0 1 10 0v5M12 7V4M10 20h4",
  seat: "M4 10h16M6 10v10M18 10v10M8 6h8M12 6v4",
  bag: "M5 8h14l-1 13H6zM9 8V6a3 3 0 0 1 6 0v2",
  phone:
    "M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2",
  card: "M3 6h18v12H3zM3 10h18M6.500 14.500h4",
  won: "M4 6l4 12 4-10 4 10 4-12M3 11h18",
};
export type IconName = keyof typeof PATHS;
export const iconPath = (name: IconName) => PATHS[name];
export const Icon = ({ name }: { name: IconName }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d={PATHS[name]} />
  </svg>
);

export function Btn({
  a,
  v,
  children,
  ...props
}: ComponentProps<"button"> & { a: string; v?: string }) {
  const { act } = useView();
  const enabled = [
    "item",
    "review",
    "clear",
    "inc",
    "dec",
    "del",
    "start",
    "startbig",
    "cat",
    "page",
    "low",
    "hc",
    "levels",
    "home",
    "kinds",
  ].includes(a);
  return (
    <button
      type="button"
      {...props}
      disabled={props.disabled || !enabled}
      onClick={() => act(a, v)}
    >
      {typeof children === "string" ? <T>{children}</T> : children}
    </button>
  );
}
export function Food({
  item,
  big,
  options,
}: {
  item: Item;
  big?: boolean;
  options?: Options;
}) {
  const { menu } = useView();
  const { photos, large } = menu.photos(item, options);
  if (!photos.length) return <b>{item.easyName}</b>;
  const images = photos.map((p) => (
    <img
      className="food"
      key={p.photoId}
      src={big ? p.url1200 : p.url400}
      alt=""
    />
  ));
  return images.length === 1 ? (
    images[0]
  ) : (
    <div className={"food setpic" + (large ? " big" : "")}>{images}</div>
  );
}
export const Art = ({ item }: { item: Item }) => (
  <div className="art">
    <Food item={item} />
  </div>
);
