import { useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  ChevronLeft,
  ChevronRight,
  CreditCard,
  MonitorSmartphone,
  CookingPot,
  Check,
} from "lucide-react";
import { api, useShop, useData } from "./api";
import { won, Wait, shopTime, useClock, problem, koreaTime } from "./common";
import { Empty } from "./PanelParts";
import { usePreview } from "./previewState";

export function moveDay(day: string, offset: number) {
  return new Date(Date.parse(day + "T00:00:00Z") + offset * 86400000)
    .toISOString()
    .slice(0, 10);
}
export function Stats() {
  const s = useData("settings", (a) => a.settings()),
    now = useClock();
  if (!s.data) return <Wait list={[s]} />;
  return (
    <Week
      today={shopTime(s.data, now).businessDate}
      start={s.data.businessDayStart}
    />
  );
}
function Week({ today, start }: { today: string; start: string }) {
  const { storeId } = useShop(),
    [end, set] = useState(""),
    [index, pick] = useState(6),
    [orders, metric] = useState(false);
  const last = end || today;
  const days = Array.from({ length: 7 }, (_, i) => moveDay(last, i - 6));
  const rows = useQueries({
    queries: days.map((day) => ({
      queryKey: [storeId, "report" + day],
      queryFn: () => api(storeId).report(day),
      refetchInterval: day === today ? 30000 : false,
      staleTime: day === today ? 5000 : 60000,
    })),
  });
  function change(day: string) {
    if (day && day <= today && day >= "2000-01-07") {
      set(day === today ? "" : day);
      pick(6);
    }
  }
  const data = rows.flatMap((x) => (!x.isError && x.data ? [x.data] : []));
  const values = data.map((x) =>
    orders ? x.orders : x.cardWon + x.cashWon - x.refundedWon,
  );
  const high = Math.max(...values, 0),
    low = Math.min(...values, 0),
    range = high - low || 1;
  const detail = rows[index].data;
  const sum = values.reduce((a, b) => a + b, 0);
  const failed = rows.some((x) => x.isError);
  return (
    <>
      <div className="row period">
        <div className="actions">
          <button
            aria-label="이전 7일"
            disabled={last < "2000-01-14"}
            onClick={() => change(moveDay(last, -7))}
          >
            <ChevronLeft />
          </button>
          <b>
            {days[0].replaceAll("-", ".")} – {last.slice(5).replace("-", ".")}
          </b>
          <button
            aria-label="다음 7일"
            disabled={last >= today}
            onClick={() =>
              change(moveDay(last, 7) > today ? today : moveDay(last, 7))
            }
          >
            <ChevronRight />
          </button>
        </div>
        <div className="actions">
          <label>
            종료일
            <input
              type="date"
              min="2000-01-07"
              max={today}
              value={last}
              onChange={(e) => change(e.target.value)}
            />
          </label>
          <button onClick={() => change(today)}>최근 7일</button>
        </div>
      </div>
      {failed && (
        <div role="alert" className="row warning">
          일부 날짜를 확인할 수 없어 합계를 숨겼어요.
          <button
            onClick={() =>
              rows.filter((x) => x.isError).forEach((x) => void x.refetch())
            }
          >
            다시 불러오기
          </button>
        </div>
      )}
      <div className="report-panes">
        <section>
          <div className="row">
            <h2>7일 추이</h2>
            <div className="switcher">
              {["순매출", "주문 수"].map((t, i) => (
                <button
                  key={t}
                  aria-pressed={orders === !!i}
                  onClick={() => metric(!!i)}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
          <strong className="figure">
            {failed
              ? "합계 확인 필요"
              : data.length !== 7
                ? "집계 중…"
                : orders
                  ? sum.toLocaleString() + "건"
                  : won(sum)}
          </strong>
          <div className="bars" aria-label="날짜별 실적">
            {days.map((day, i) => {
              const d = rows[i].isError ? undefined : rows[i].data,
                v = d
                  ? orders
                    ? d.orders
                    : d.cardWon + d.cashWon - d.refundedWon
                  : 0;
              const val = d
                ? orders
                  ? v + "건"
                  : won(v)
                : rows[i].isError
                  ? "오류"
                  : "…";
              return (
                <button
                  key={day}
                  aria-pressed={i === index}
                  aria-label={day + " " + val}
                  title={val}
                  onClick={() => pick(i)}
                >
                  <span className="track">
                    {low < 0 && (
                      <span
                        className="zero"
                        style={{ bottom: (-low * 100) / range + "%" }}
                      />
                    )}
                    <i
                      style={{
                        bottom: 100 * ((Math.min(0, v) - low) / range) + "%",
                        height: (Math.abs(v) * 100) / range + "%",
                      }}
                      className={v < 0 ? "negative" : !v ? "zero-value" : ""}
                    />
                  </span>
                  <span>{d ? day.slice(5).replace("-", "/") : val}</span>
                  <small>{"일월화수목금토"[new Date(day).getUTCDay()]}</small>
                </button>
              );
            })}
          </div>
          <div className="row daily-value" aria-live="polite">
            <span>
              {days[index].slice(5).replace("-", "/")} ·{" "}
              {orders ? "주문 수" : "순매출"}
            </span>
            <b>
              {detail && !rows[index].isError
                ? orders
                  ? detail.orders.toLocaleString() + "건"
                  : won(detail.cardWon + detail.cashWon - detail.refundedWon)
                : "—"}
            </b>
          </div>
          <small>
            한국 시각 {start}에 영업일이 시작돼요. 순매출은 카드와 현금
            결제액에서 환불액을 뺀 금액이에요.
          </small>
        </section>
        <section aria-live="polite">
          <h2>{days[index]} 상세</h2>
          {detail && !rows[index].isError ? (
            <>
              <div className="row net">
                <b>순매출</b>
                <strong>
                  {won(detail.cardWon + detail.cashWon - detail.refundedWon)}
                </strong>
              </div>
              <dl className="pairs">
                {[
                  ["카드 결제", won(detail.cardWon)],
                  ["현금 결제", won(detail.cashWon)],
                  ["환불", won(detail.refundedWon)],
                  ["주문", detail.orders + "건"],
                  ["취소", detail.cancelled + "건"],
                  ["직원 호출", detail.helpRequests + "건"],
                  [
                    "평균 주문 시간",
                    detail.averageOrderSec == null
                      ? "—"
                      : detail.averageOrderSec + "초",
                  ],
                ].map(([key, v]) => (
                  <div key={key}>
                    <dt>{key}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
              <Link to={"/payments?day=" + days[index]}>결제 내역 보기 ›</Link>
            </>
          ) : (
            <small>
              {rows[index].isError ? "조회하지 못했어요." : "불러오는 중…"}
            </small>
          )}
        </section>
      </div>
    </>
  );
}

export function Alerts() {
  const u = useData("unresolved", (a) => a.unresolved()),
    d = useData("devices", (a) => a.devices());
  const [tab, pick] = useState("전체"),
    { seen, setSeen } = usePreview();
  useClock();
  if (!u.data || !d.data) return <Wait list={[u, d]} />;
  const a = u.data;
  const list = [
    ...a.unaccepted.map((o) => ({
      id: "order" + o.orderId,
      kind: "접수",
      title: "주문 접수 대기",
      text: (o.ticket ? o.ticket.number + "번 · " : "") + won(o.totalWon),
      date: o.createdAt,
    })),
    ...a.conflicts.map((c) => ({
      id: "conflict" + c.conflictId,
      kind: "결제",
      title: "결제 충돌",
      text: c.terminalId + " · " + won(c.amountWon),
      date: c.receivedAt,
    })),
    ...a.attempts.map((x) => ({
      id: "payment" + x.attemptId,
      kind: "결제",
      title: "결제 결과 확인",
      text: won(x.amountWon),
      date: x.createdAt,
    })),
    ...a.failedRefunds.map((r) => ({
      id: r.refundId + r.status,
      kind: "결제",
      title: r.status === "FAILED" ? "환불 실패" : "환불 지연",
      text: won(r.amountWon),
      date: r.createdAt,
    })),
    ...d.data.devices.filter(problem).map((x) => ({
      id: x.deviceId + problem(x),
      kind: "기기",
      title: problem(x),
      text: x.label,
      date: x.lastSeenAt,
    })),
  ].sort((x, y) => (y.date ?? "").localeCompare(x.date ?? ""));
  const shown = list.filter(
    (x) =>
      tab === "전체" ||
      tab === x.kind ||
      (tab === "안 읽음" && !seen.includes(x.id)),
  );
  const unread = list.filter((x) => !seen.includes(x.id));
  return (
    <section>
      <div className="row">
        <h2>확인할 일 {list.length}건</h2>
        <button
          disabled={!unread.length}
          onClick={() => setSeen(list.map((x) => x.id))}
        >
          <Check />
          모두 읽음
        </button>
      </div>
      <small>
        30초마다 갱신 · 읽음 표시는 이 화면에서만 유지되며 처리 상태는 바뀌지
        않아요.
      </small>
      {(u.error || d.error) && (
        <p role="alert" className="warning">
          최근 조회에 실패해 마지막 정보를 표시해요.
        </p>
      )}
      <div className="switcher">
        {["전체", "안 읽음", "접수", "결제", "기기"].map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => pick(t)}>
            {t}
          </button>
        ))}
      </div>
      {!shown.length && !u.error && !d.error && (
        <Empty
          title="표시할 알림이 없어요"
          detail={
            tab === "전체"
              ? "새로운 문제가 생기면 여기에 표시돼요."
              : "다른 분류를 선택해 보세요."
          }
        />
      )}
      {shown.map((x) => {
        const Icon =
          x.kind === "기기"
            ? MonitorSmartphone
            : x.kind === "접수"
              ? CookingPot
              : CreditCard;
        return (
          <div className="row line alert-row" key={x.id}>
            <Link
              className="alert-link"
              to={x.kind === "기기" ? "/devices" : "/payments"}
              onClick={() => {
                if (!seen.includes(x.id)) setSeen([...seen, x.id]);
              }}
            >
              <span className="symbol">
                <Icon />
              </span>
              <span>
                <b>{x.title}</b>
                <small>
                  {x.text}
                  {x.date && (
                    <span className="stamp">
                      {x.kind === "기기" ? "마지막 연결 " : ""}
                      {koreaTime(Date.parse(x.date)).replace("T", " ")}
                    </span>
                  )}
                </small>
              </span>
            </Link>
            <button
              aria-pressed={seen.includes(x.id)}
              aria-label={
                x.title +
                (seen.includes(x.id) ? " 읽지 않음으로 표시" : " 읽음으로 표시")
              }
              onClick={() =>
                setSeen(
                  seen.includes(x.id)
                    ? seen.filter((id) => id !== x.id)
                    : [...seen, x.id],
                )
              }
            >
              {seen.includes(x.id) ? "읽음" : "안 읽음"}
            </button>
          </div>
        );
      })}
    </section>
  );
}
