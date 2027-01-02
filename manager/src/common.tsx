import { useEffect, useState, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { queries, type Model, type SettingsData } from "./api";
export const won = (n: number) => n.toLocaleString("ko-KR") + "원";
export function ErrorBox({ error }: { error: Error | null }) {
  return error ? (
    <p className="danger" role="alert">
      {error.message}
    </p>
  ) : null;
}
export function Wait({ list }: { list: { error: Error | null }[] }) {
  const err = list.find((x) => x.error)?.error;
  return (
    <section>
      {err ? (
        <>
          <ErrorBox error={err} />
          <button onClick={() => queries.invalidateQueries()}>
            다시 불러오기
          </button>
        </>
      ) : (
        <span role="status" className="loading">불러오는 중…</span>
      )}
    </section>
  );
}
export function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog.Root
      open
      onOpenChange={(o) => {
        if (!o) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="shade" />
        <Dialog.Content
          className="modal stack"
          aria-describedby={undefined}
          onEscapeKeyDown={(e) => {
            if (document.querySelector(".choices")) e.preventDefault();
          }}
        >
          <div className="row">
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close aria-label="닫기">
              <X />
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export const days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export const koreaTime = (ms: number) =>
  new Date(ms + 540 * 60000).toISOString().slice(0, 16);
export const paused = (s: SettingsData, now: number) =>
  s.paused && (!s.pausedUntil || Date.parse(s.pausedUntil) > now);
export const shopTime = (s: SettingsData, now = Date.now()) => {
  const date = new Date(now + 540 * 60000),
    today = date.toISOString().slice(0, 10),
    time = date.toISOString().slice(11, 16),
    day = (date.getUTCDay() + 6) % 7;
  const prior = new Date(+date - 86400000).toISOString().slice(0, 10);
  const slots = (d: string, i: number) =>
    s.specialHours?.find((x) => x.date === d)?.hours ?? s.hours[days[i]] ?? [];
  const current = slots(today, day),
    previous = slots(prior, (day + 6) % 7);
  const active =
    current.some(([a, b]) => a <= time && (b <= a || time < b)) ||
    (!s.closedDates.includes(prior) &&
      previous.some(([a, b]) => a >= b && time < b));
  return {
    businessDate: time < s.businessDayStart ? prior : today,
    reason: paused(s, now)
      ? "주문 받기를 멈췄어요"
      : s.closedDates.includes(today) || (!current.length && !active)
        ? "오늘은 쉬는 날이에요"
        : active
          ? ""
          : "지금은 영업시간이 아니에요",
  };
};
export function useClock() {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => set(Date.now()), 10000);
    return () => clearInterval(id);
  }, []);
  return now;
}
export function problem(d: Model["Device"]) {
  if (
    d.problem === "OFFLINE" ||
    !d.lastSeenAt ||
    Date.now() - Date.parse(d.lastSeenAt) >= 180000
  )
    return "연결 끊김";
  return (
    {
      NONE: "",
      TERMINAL: "단말기 확인",
      PRINTER: "프린터 확인",
      PAPER_OUT: "용지 없음",
      PAPER_LOW: "용지 부족",
      NFC: "NFC 확인",
      QR: "QR 확인",
    }[d.problem] || ""
  );
}
export function Toggle({
  label,
  on,
  toggle,
  disabled = false,
}: {
  label: string;
  on: boolean;
  toggle: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="toggle"
      aria-label={label}
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={toggle}
    >
      <span />
    </button>
  );
}
