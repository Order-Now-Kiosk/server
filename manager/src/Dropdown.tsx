import {
  Children,
  isValidElement,
  useState,
  useRef,
  useId,
  useLayoutEffect,
  type ReactNode,
  type ComponentProps,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

type Props = {
  children: ReactNode;
  value?: string | number;
  defaultValue?: string;
  name?: string;
  required?: boolean;
  disabled?: boolean;
  "aria-label"?: string;
  onChange?: (event: { target: { value: string } }) => void;
};
export function Dropdown(props: Props) {
  const items = Children.toArray(props.children).flatMap((child) =>
    isValidElement<ComponentProps<"option">>(child)
      ? [{ ...child.props, value: String(child.props.value ?? "") }]
      : [],
  );
  const [local, set] = useState(props.defaultValue ?? ""),
    value = String(props.value ?? local);
  const current = Math.max(
    0,
    items.findIndex((x) => x.value === value),
  );
  const [active, highlight] = useState(-1),
    open = active >= 0;
  const trigger = useRef<HTMLButtonElement>(null),
    menu = useRef<HTMLDivElement>(null),
    id = useId();
  const close = () => highlight(-1);
  function choose(i: number) {
    const option = items[i];
    if (!option || option.disabled) return;
    close();
    trigger.current?.focus({ preventScroll: true });
    set(option.value);
    props.onChange?.({ target: { value: option.value } });
  }
  function show() {
    highlight(
      items[current]?.disabled ? items.findIndex((x) => !x.disabled) : current,
    );
  }
  useLayoutEffect(() => {
    const el = trigger.current!;
    if (!props.required) return;
    const validate = (e: Event) => {
      if (!value && !el.matches(":disabled")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        el.focus();
        show();
      }
    };
    const form = el.form;
    form?.addEventListener("submit", validate, true);
    return () => form?.removeEventListener("submit", validate, true);
  });
  useLayoutEffect(() => {
    if (!open) return;
    const el = trigger.current!,
      box = menu.current!;
    function position() {
      const r = el.getBoundingClientRect(),
        below = innerHeight - r.bottom - 14,
        above = r.top - 14;
      const up = below < Math.min(300, box.scrollHeight + 2) && above > below;
      const w = Math.min(innerWidth - 24, Math.max(180, r.width));
      Object.assign(box.style, {
        width: w + "px",
        left: Math.max(12, Math.min(innerWidth - 12 - w, r.left)) + "px",
        maxHeight: Math.min(300, Math.max(60, up ? above : below)) + "px",
        top: up ? "auto" : r.bottom + 6 + "px",
        bottom: up ? innerHeight - r.top + 6 + "px" : "auto",
      });
    }
    if (typeof box.showPopover === "function") box.showPopover();
    position();
    const outside = (e: Event) => {
      if (!box.contains(e.target as Node) && !el.contains(e.target as Node))
        close();
    };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [open]);
  useLayoutEffect(() => {
    const box = menu.current,
      row = box?.children[active] as HTMLElement | undefined;
    if (box && row) {
      if (row.offsetTop < box.scrollTop) box.scrollTop = row.offsetTop;
      else if (
        row.offsetTop + row.offsetHeight >
        box.scrollTop + box.clientHeight
      )
        box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight;
    }
  }, [active]);
  return (
    <>
      <button
        ref={trigger}
        className="dropdown"
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-activedescendant={open ? id + active : undefined}
        aria-required={props.required}
        aria-label={props["aria-label"]}
        data-value={value}
        disabled={props.disabled || !items.length}
        onClick={() => (open ? close() : show())}
        onKeyDown={(e) => {
          if (e.key === "Tab") {
            close();
            return;
          }
          if (e.key === "Escape" && open) {
            e.preventDefault();
            e.stopPropagation();
            close();
            return;
          }
          if (["Enter", " "].includes(e.key)) {
            e.preventDefault();
            open ? choose(active) : show();
            return;
          }
          if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
          e.preventDefault();
          const step = ["ArrowUp", "End"].includes(e.key) ? -1 : 1;
          let n =
            e.key === "Home"
              ? -1
              : e.key === "End"
                ? items.length
                : open
                  ? active
                  : current;
          do {
            n += step;
          } while (items[n]?.disabled);
          if (items[n]) highlight(n);
          else if (!open) show();
        }}
      >
        <span>{items[current]?.children ?? "선택"}</span>
        <ChevronDown />
      </button>
      {props.name && <input type="hidden" name={props.name} value={value} />}
      {open &&
        createPortal(
          <div
            popover="manual"
            id={id}
            role="listbox"
            className="choices"
            ref={menu}
            onMouseDown={(e) => e.preventDefault()}
          >
            {items.map((x, i) => (
              <div
                key={i}
                id={id + i}
                role="option"
                data-value={x.value}
                aria-selected={i === current}
                aria-disabled={!!x.disabled}
                className={active === i ? "highlight" : ""}
                onClick={() => choose(i)}
              >
                {x.children}
                {i === current && <Check />}
              </div>
            ))}
          </div>,
          trigger.current?.closest(".modal") ?? document.body,
        )}
    </>
  );
}
