import { useState, type CSSProperties } from "react";
import { won } from "../common";
import { Food, useView, type Item } from "./view";
import { T } from "./Text";
import { groups, quote, normalize, mergeLines, type Line } from "./trial";

export function Options({
  item,
  editing,
  close,
  save,
}: {
  item: Item;
  editing?: Line;
  close: () => void;
  save: (lines: Line[]) => void;
}) {
  const { s, menu } = useView();
  const [input, change] = useState(editing?.options ?? {}),
    [n, set] = useState(editing?.quantity ?? 1);
  const options = normalize(menu, item, s.sold, input);
  const visible = groups(menu, item, options);
  const line = quote(menu, item, s.sold, options, n);
  const next = line && mergeLines(s.cart.lines, line, editing?.key);
  const missing = visible.find((g) => options[g.groupId]?.length < g.min);
  const big = s.level > 2;
  const warning = missing
    ? missing.easyName + " 선택이 필요해요"
    : !line
      ? "판매 여부를 확인해 주세요"
      : !next
        ? "같은 선택은 " + item.maxQuantity + "개까지 담을 수 있어요"
        : null;
  return (
    <div
      className="pop"
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
      }}
    >
      <div className="sheetfull" role="dialog" aria-label="메뉴 옵션">
        <div className="oh">
          <div className="art">
            <Food item={item} options={options} big />
          </div>
          <div>
            <h2>
              <T>{big ? item.easyName : item.name}</T>
            </h2>
            {line && (
              <p>
                <T>{line.labels.join(" · ")}</T>
              </p>
            )}
            <span className="price">
              {line ? won(line.price * n) : won(item.priceWon * n) + "부터"}
            </span>
          </div>
        </div>
        <div className="opts">
          {visible.map((g) => {
            const id = g.groupId,
              selected = options[id] ?? [];
            return (
              <div key={id}>
                <h3>
                  <T>{g.easyName}</T>{" "}
                  <em className={g.min ? "rq" : ""}>
                    {g.min ? "필수" : "선택"}
                    {g.max > 1 && " · " + g.min + "~" + g.max + "개"}
                  </em>
                </h3>
                <div
                  className="og"
                  style={
                    {
                      "--n": Math.min(big ? 2 : 3, g.options.length) || 1,
                    } as CSSProperties
                  }
                >
                  {g.options.map((o) => {
                    const on = selected.includes(o.optionId),
                      sold = s.sold.has("option:" + id + ":" + o.optionId);
                    const photo =
                      o.photoId &&
                      menu.catalog.photos.find((p) => p.photoId === o.photoId);
                    return (
                      <button
                        key={o.optionId}
                        type="button"
                        className={
                          "opt " + (photo ? "" : "tx ") + (on ? "on" : "")
                        }
                        disabled={
                          sold || (!on && g.max > 1 && selected.length >= g.max)
                        }
                        aria-pressed={on}
                        onClick={() => {
                          const picked = on
                            ? selected.filter((v) => v !== o.optionId)
                            : g.max === 1
                              ? [o.optionId]
                              : [...selected, o.optionId];
                          change(
                            normalize(menu, item, s.sold, {
                              ...options,
                              [id]: picked,
                            }),
                          );
                        }}
                      >
                        {photo && (
                          <div className="art">
                            <img className="food" src={photo.url400} alt="" />
                          </div>
                        )}
                        <span>
                          <T>{big ? o.easyName : o.name}</T>
                        </span>
                        {sold ? (
                          <small>다 팔렸어요</small>
                        ) : (
                          o.priceDeltaWon !== 0 && (
                            <span className="p">
                              {o.priceDeltaWon > 0 ? "+" : ""}
                              {won(o.priceDeltaWon)}
                            </span>
                          )
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
        {warning && (
          <div className="problem" role="status">
            {warning}
          </div>
        )}
        <div className={"of" + (item.hideQuantity ? " one" : "")}>
          {!item.hideQuantity && (
            <div className="qty">
              <button
                type="button"
                disabled={n <= 1}
                aria-label="하나 빼기"
                onClick={() => set(n - 1)}
              >
                −
              </button>
              <span>{n}</span>
              <button
                type="button"
                disabled={n >= item.maxQuantity}
                aria-label="하나 더"
                onClick={() => set(n + 1)}
              >
                +
              </button>
            </div>
          )}
          <button type="button" className="ghost" onClick={close}>
            취소
          </button>
          <button
            type="button"
            className="cta"
            disabled={!next}
            onClick={() => next && save(next)}
          >
            {line && won(line.price * n) + " "}
            {editing ? "바꾸기" : "담기"}
          </button>
        </div>
      </div>
    </div>
  );
}
