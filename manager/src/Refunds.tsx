import { Dropdown } from "./Dropdown";
import { useRef, useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  api,
  queries,
  PinError,
  RefundClosed,
  useData,
  type SettingsData,
  useShop,
  session,
  type Model,
  type RefundBody,
} from "./api";
import { Modal, won, ErrorBox, shopTime, useClock } from "./common";

type Order = Model["Order"];
export const methods = {
  CASH: "현금",
  TERMINAL_CARD: "단말기 카드",
  APP_CARD: "앱 카드",
};
export const refundLabel = {
  PENDING: "환불 처리 중",
  FAILED: "환불 실패",
  SUCCEEDED: "환불 완료",
};
const reasons = {
  CUSTOMER_REQUEST: "고객 요청",
  OUT_OF_STOCK: "품절",
  WRONG_ORDER: "주문 오류",
  STORE_CLOSED: "영업 종료",
  OTHER: "기타",
} satisfies Record<RefundBody["reason"], string>;
const states = {
  PAYMENT_PENDING: "결제 대기",
  ACCEPTANCE_PENDING: "접수 확인 중",
  ACCEPTED: "조리 중",
  READY: "준비 완료",
  PICKED_UP: "수령 완료",
  CANCELLED: "주문 취소",
};

export function actionFor(o: Order, settings?: SettingsData, at = Date.now()) {
  const p = o.payment,
    r = o.refund;
  if (
    !p ||
    p.status !== "SUCCEEDED" ||
    p.orderId !== o.orderId ||
    p.amountWon !== o.totalWon ||
    o.totalWon <= 0
  )
    return;
  if (!r && o.status === "PICKED_UP")
    return settings &&
      Number.isFinite(Date.parse(o.createdAt)) &&
      shopTime(settings, Date.parse(o.createdAt)).businessDate ===
        shopTime(settings, at).businessDate
      ? "refund"
      : undefined;
  if (!r)
    return ["ACCEPTANCE_PENDING", "ACCEPTED", "READY"].includes(o.status)
      ? "refund"
      : undefined;
  if (
    o.status !== "CANCELLED" ||
    r.orderId !== o.orderId ||
    r.attemptId !== p.attemptId ||
    r.amountWon !== o.totalWon ||
    !Object.hasOwn(reasons, r.reason)
  )
    return;
  if (r.status === "FAILED") return "retry";
  if (r.status === "PENDING" && p.method === "CASH") return "cash";
}
export function RefundDialog({
  target,
  close,
}: {
  target: { id: string; refundId?: string };
  close: () => void;
}) {
  const { storeId, role } = useShop(),
    client = api(storeId);
  const [busy, setBusy] = useState(false),
    lock = useRef(false);
  const [error, setError] = useState<Error | null>(null),
    [until, block] = useState(0);
  const [submitted, mark] = useState<string>();
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    if (!until) return;
    const timer = setInterval(() => {
      const t = Date.now();
      tick(t);
      if (t >= until) block(0);
    }, 1000);
    return () => clearInterval(timer);
  }, [until]);
  const order = useQuery({
    queryKey: [storeId, "order", target.id],
    queryFn: () => client.order(target.id),
    staleTime: 0,
    refetchOnMount: "always",
    refetchInterval: (q) =>
      q.state.data?.refund?.status === "PENDING" ? 5000 : 30000,
  });
  const o = order.data;
  const settings = useData("settings", (a) => a.settings()),
    clock = useClock();
  const action =
    o && actionFor(o, settings.error ? undefined : settings.data, clock);
  const mismatch = target.refundId && target.refundId !== o?.refund?.refundId;
  const version = [o?.orderId, o?.refund?.refundId, action].join(":");
  const uncertain = submitted === version;
  const allowed =
    !!o &&
    !mismatch &&
    !!action &&
    !order.error &&
    !uncertain &&
    !(error instanceof RefundClosed) &&
    (role === "OWNER" || role === "MANAGER");
  async function submit(form: HTMLFormElement) {
    if (
      !allowed ||
      !o ||
      !action ||
      order.isFetching ||
      lock.current ||
      until > Date.now()
    )
      return;
    const data = new FormData(form);
    const cash = action === "cash";
    const pin = form.elements.namedItem("pin") as HTMLInputElement | null;
    if (pin) pin.value = "";
    lock.current = true;
    setBusy(true);
    setError(null);
    let sent = false;
    try {
      const latest = await client.order(target.id);
      if (
        session.getState().current?.storeId !== storeId ||
        latest.revision !== o.revision ||
        latest.status !== o.status ||
        latest.payment?.attemptId !== o.payment?.attemptId ||
        latest.payment?.method !== o.payment?.method ||
        latest.totalWon !== o.totalWon ||
        latest.refund?.refundId !== o.refund?.refundId ||
        actionFor(latest, settings.data) !== action
      )
        throw Error("주문 상태가 바뀌었어요. 최신 내용을 확인해 주세요.");
      sent = true;
      if (cash) await client.cashReturned(latest.refund!.refundId);
      else
        await client.refund(o.orderId, {
          attemptId: o.payment!.attemptId,
          amountWon: o.totalWon,
          reason: data.get("reason") as RefundBody["reason"],
          note: String(data.get("note") ?? "").trim(),
          pin: String(data.get("pin")),
        });
      mark(version);
    } catch (e) {
      if (e instanceof PinError) {
        tick(Date.now());
        block(e.seconds ? Date.now() + e.seconds * 1000 : 0);
      } else if (sent && !(e instanceof RefundClosed)) mark(version);
      setError(
        e instanceof TypeError
          ? Error(
              "연결이 끊겼어요. 다시 요청하기 전에 처리 상태를 확인해 주세요.",
            )
          : (e as Error),
      );
    } finally {
      await queries.invalidateQueries({ queryKey: [storeId] });
      lock.current = false;
      setBusy(false);
    }
  }
  const r = o?.refund;
  const wait = Math.ceil((until - now) / 1000);
  return (
    <Modal
      title="주문 상세"
      close={() => {
        if (!lock.current) close();
      }}
    >
      <ErrorBox error={order.error} />
      {!o && !order.error && <p>주문을 확인하고 있어요…</p>}
      {o && (
        <>
          <div>
            <b>
              {o.storeLabel} · {o.ticket ? o.ticket.number + "번 · " : ""}
              {states[o.status]}
            </b>
            <br />
            <small>
              {new Date(o.createdAt).toLocaleString("ko-KR")} · {o.orderId}
            </small>
          </div>
          {o.lines.map((l) => (
            <div key={l.lineNo} className="row">
              <div>
                {l.name} × {l.quantity}
                <br />
                <small>{l.optionLabels.join(" · ")}</small>
              </div>
              <b>{won(l.lineAmountWon)}</b>
            </div>
          ))}
          <div className="row line">
            <b>
              {o.payment ? methods[o.payment.method] : "결제 정보 없음"}{" "}
              {o.payment?.approvalNo && "· 승인 " + o.payment.approvalNo}
            </b>
            <strong>{won(o.totalWon)}</strong>
          </div>
          {o.payment?.method === "APP_CARD" && (
            <small>앱 카드 환불은 단말기 조작 없이 자동 처리돼요.</small>
          )}
          {r && (
            <div className="stack line" role="status">
              <b>
                {refundLabel[r.status]} · {won(r.amountWon)}
              </b>
              <small>
                {Object.hasOwn(reasons, r.reason)
                  ? reasons[r.reason as keyof typeof reasons]
                  : r.reason}{" "}
                ·{" "}
                {new Date(r.finishedAt ?? r.createdAt).toLocaleString("ko-KR")}
              </small>
              {r.status === "PENDING" && (
                <p>
                  {action === "cash"
                    ? "이미 돌려드렸는지 먼저 확인하세요. 현금을 직접 돌려드린 뒤 아래에 기록해 주세요."
                    : "결과가 도착하면 자동으로 갱신돼요. 중복으로 환불하지 마세요."}
                </p>
              )}
            </div>
          )}
          {mismatch && (
            <p className="warning">
              목록의 환불과 현재 주문의 환불이 달라요. 거래 내역을 다시 확인해
              주세요.
            </p>
          )}
          {o.status === "PICKED_UP" && (
            <small>
              수령 완료된 주문은 주문한 영업일에만 전액 환불할 수 있어요.
            </small>
          )}
          {allowed && (
            <form
              key={o.revision + ":" + version}
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                void submit(e.currentTarget);
              }}
            >
              {action !== "cash" && (
                <>
                  <p className="warning">
                    {action === "retry"
                      ? "앞선 환불이 실패했어요. 이미 환불된 거래가 아닌지 확인해 주세요."
                      : "요청이 접수되면 주문이 즉시 취소되고 번호판에서 내려가요. 전액만 환불할 수 있어요."}
                  </p>
                  <label>
                    환불 사유
                    <Dropdown required name="reason" defaultValue="">
                      <option value="">사유 선택</option>
                      {Object.entries(reasons).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </Dropdown>
                  </label>
                  <label>
                    메모 (선택)
                    <input
                      name="note"
                      maxLength={100}
                      autoComplete="off"
                      placeholder="개인정보를 입력하지 마세요"
                    />
                  </label>
                  <label>
                    직원 PIN
                    <input
                      name="pin"
                      type="password"
                      autoComplete="off"
                      inputMode="numeric"
                      required
                      maxLength={6}
                      pattern="[0-9]{6}"
                      disabled={busy || wait > 0}
                    />
                  </label>
                  {wait > 0 && (
                    <small>{wait}초 후 다시 입력할 수 있어요.</small>
                  )}
                </>
              )}
              <label className="refund-confirm">
                <input type="checkbox" required />
                {action === "cash"
                  ? won(o.totalWon) + "을 현금으로 직접 돌려드렸어요."
                  : "주문과 환불 금액을 확인했어요."}
              </label>
              <button
                className="primary"
                disabled={busy || wait > 0 || order.isFetching}
              >
                {busy
                  ? "처리 중…"
                  : action === "cash"
                    ? "현금 반환 기록"
                    : won(o.totalWon) +
                      (action === "retry" ? " 환불 재요청" : " 전액 환불 요청")}
              </button>
            </form>
          )}
        </>
      )}
      <ErrorBox error={error} />
      {uncertain && !busy && (
        <p role="status">
          요청 결과를 확인해 주세요. 주문이 바뀌지 않았다면 창을 닫고 다시 열어
          확인하세요.
        </p>
      )}
      <button
        disabled={busy || order.isFetching}
        onClick={() => void order.refetch()}
      >
        처리 상태 새로고침
      </button>
    </Modal>
  );
}
