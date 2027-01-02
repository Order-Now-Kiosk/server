import { RefundDialog, refundLabel, methods } from "./Refunds";
import { Link } from "react-router-dom";
import { useState } from "react";
import { type Model, useShop, useData, useSave } from "./api";
import {
  ErrorBox,
  Wait,
  Modal,
  Toggle,
  shopTime,
  days,
  won,
  problem,
  useClock,
} from "./common";

export function Settings() {
  const q = useData("settings", (a) => a.settings()),
    save = useSave(),
    owner = useShop().role === "OWNER";
  const [draft, set] = useState<Model["StoreSettings"]>(),
    [date, setDate] = useState("");
  const s = draft || q.data;
  if (!s) return <Wait list={[q]} />;
  const change = (diff: Partial<typeof s>) => set({ ...s, ...diff });
  const switches = ["voice", "handoff", "camera", "newLayout"] as const;
  const changed = draft && q.data?.revision !== draft.revision;
  return (
    <>
      <h1>매장 설정</h1>
      <div className="row">
        <small>
          {owner
            ? "저장하면 같은 매장 기기에 반영돼요."
            : "점주만 설정을 바꿀 수 있어요."}
        </small>
        {owner && (
          <div className="actions">
            <button
              disabled={!draft || save.isPending}
              onClick={() => {
                set(undefined);
                save.reset();
              }}
            >
              변경 취소
            </button>
            <button
              className="primary"
              disabled={!draft || changed || save.isPending}
              onClick={() =>
                save.mutate((a) => a.saveSettings(s), {
                  onSuccess: () => set(undefined),
                })
              }
            >
              저장하기
            </button>
          </div>
        )}
      </div>
      {changed && (
        <p className="warning">
          다른 곳에서 설정이 바뀌었어요. 변경 취소를 누르면 최신 설정을 볼 수
          있어요.
        </p>
      )}
      <ErrorBox error={save.error} />
      {save.isSuccess && !draft && <p role="status">저장했어요.</p>}
      <fieldset className="grid2" disabled={!owner || save.isPending}>
        <section>
          <h2>영업시간</h2>
          <small>한국 시각 기준 · 시작과 끝이 같으면 24시간 영업해요.</small>
          {days.map((key, i) => {
            const slots = s.hours[key] || [],
              day = "월화수목금토일"[i] + "요일";
            function update(next: string[][]) {
              const hours = { ...s!.hours };
              if (next.length) hours[key] = next;
              else delete hours[key];
              change({ hours });
            }
            return (
              <div className="line" key={key}>
                <div className="row">
                  <b>{day}</b>
                  <Toggle
                    label={day + " 영업"}
                    on={!!slots.length}
                    toggle={() =>
                      update(slots.length ? [] : [["09:00", "21:00"]])
                    }
                  />
                  {!slots.length ? (
                    <small>쉬는 날</small>
                  ) : (
                    <button
                      disabled={slots.length >= 4}
                      onClick={() => update([...slots, ["18:00", "22:00"]])}
                    >
                      시간 추가
                    </button>
                  )}
                </div>
                {slots.map((pair, n) => (
                  <div className="time" key={n}>
                    {pair.map((value, j) => (
                      <input
                        key={j}
                        type="time"
                        aria-label={day + (n + 1) + (j ? " 마감" : " 시작")}
                        value={value}
                        onChange={(e) => {
                          if (!e.target.value) return;
                          const next = structuredClone(slots);
                          next[n][j] = e.target.value;
                          update(next);
                        }}
                      />
                    ))}
                    {slots.length > 1 && (
                      <button
                        onClick={() => update(slots.filter((_, l) => l !== n))}
                      >
                        삭제
                      </button>
                    )}
                  </div>
                ))}
              </div>
            );
          })}
        </section>
        <div className="stack">
          <section>
            <h2>휴무일과 하루 시작</h2>
            <div className="actions">
              <input
                aria-label="휴무일"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
              <button
                disabled={!date || s.closedDates.includes(date)}
                onClick={() => {
                  change({ closedDates: [...s.closedDates, date].sort() });
                  setDate("");
                }}
              >
                휴무일 추가
              </button>
            </div>
            {s.closedDates.map((d) => (
              <button
                key={d}
                onClick={() =>
                  change({ closedDates: s.closedDates.filter((x) => x !== d) })
                }
              >
                {d} ×
              </button>
            ))}
            <label>
              영업일 시작 시각
              <input
                type="time"
                value={s.businessDayStart}
                onChange={(e) =>
                  e.target.value && change({ businessDayStart: e.target.value })
                }
              />
            </label>
            <label>
              음식 받는 곳
              <input
                value={s.pickupLabel || ""}
                onChange={(e) =>
                  change({ pickupLabel: e.target.value || null })
                }
              />
            </label>
          </section>
          <section>
            <h2>손님 화면</h2>
            <label>
              처음 글자 크기
              <select
                value={s.baseLevel}
                onChange={(e) => change({ baseLevel: +e.target.value })}
              >
                {["기본", "편안하게", "크게", "천천히"].map((l, i) => (
                  <option key={l} value={i + 1}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            {switches.map((k, i) => {
              const t = [
                "말로 주문",
                "휴대폰 주문 받기",
                "카메라로 화면 추천",
                "새 화면 먼저 보기",
              ][i];
              return (
                <div key={k} className="row line">
                  {t}
                  <Toggle
                    label={t}
                    on={s.flags[k]}
                    toggle={() =>
                      change({ flags: { ...s.flags, [k]: !s.flags[k] } })
                    }
                  />
                </div>
              );
            })}
          </section>
          <section>
            <h2>주문과 결제</h2>
            {(
              ["appPaymentEnabled", "cashEnabled", "preorderEnabled"] as const
            ).map((k, i) => {
              const t = ["앱 결제", "현금 결제", "방문 전 주문"][i];
              return (
                <div className="row line" key={k}>
                  {t}
                  <Toggle
                    label={t}
                    on={s[k]}
                    toggle={() => change({ [k]: !s[k] })}
                  />
                </div>
              );
            })}
          </section>
        </div>
      </fieldset>
    </>
  );
}

type Device = Model["Device"];
const types = {
  KIOSK: "키오스크",
  STAFF_TABLET: "주방 화면",
  DISPLAY: "번호판",
};
export function Devices() {
  const q = useData("devices", (a) => a.devices()),
    save = useSave(),
    owner = useShop().role === "OWNER",
    now = useClock();
  const [editing, setEdit] = useState<Device | "new">(),
    [codes, setCodes] = useState<
      { code: string; label: string; expiresAt: string }[]
    >([]),
    [msg, say] = useState("");
  const [kind, setKind] = useState<Device["kind"]>("KIOSK");
  if (!q.data) return <Wait list={[q]} />;
  const list = [...q.data.devices].sort(
    (a, b) => Number(!!problem(b)) - Number(!!problem(a)),
  );
  const d = editing === "new" ? undefined : editing;
  function edit(x?: Device) {
    setKind(x?.kind || "KIOSK");
    setEdit(x || "new");
    save.reset();
  }
  return (
    <>
      <h1>기기 관리</h1>
      <div className="row">
        <small>등록된 기기 {list.length}대</small>
        {owner && (
          <button className="primary" onClick={() => edit()}>
            기기 넣기
          </button>
        )}
      </div>
      <ErrorBox error={save.error} />
      {msg && <p role="status">{msg}</p>}
      {codes
        .filter((c) => +new Date(c.expiresAt) > now)
        .map((c) => (
          <section key={c.code}>
            <h2>{c.label} 등록 번호</h2>
            <strong className="code">
              {c.code.slice(0, 4)} {c.code.slice(4)}
            </strong>
            <small>
              한 번만 사용할 수 있어요.{" "}
              {new Date(c.expiresAt).toLocaleTimeString("ko-KR")} 만료
            </small>
          </section>
        ))}
      {!list.length && (
        <section>
          <h2>아직 등록된 기기가 없어요.</h2>
          <p>기기 넣기에서 번호를 발급하고 새 기기에서 입력해 주세요.</p>
        </section>
      )}
      <div className="grid2">
        {list.map((x) => (
          <section key={x.deviceId}>
            <div className="row">
              <h2>{x.label}</h2>
              <small>{types[x.kind]}</small>
            </div>
            <p>{[x.place, x.terminalId].filter(Boolean).join(" · ")}</p>
            <small>
              {x.lastSeenAt
                ? "마지막 확인 " +
                  new Date(x.lastSeenAt).toLocaleString("ko-KR")
                : "아직 상태 보고가 없어요"}
            </small>
            {problem(x) && (
              <p className="warning">
                {problem(x)}
                {x.problem.startsWith("PAPER")
                  ? " · 프린터 덮개를 열고 표시 방향에 맞춰 용지를 넣은 후 덮개를 닫아 주세요."
                  : ""}
              </p>
            )}
            {x.kind === "KIOSK" && (
              <>
                <div className="row line">
                  새 주문 받기
                  <Toggle
                    disabled={save.isPending}
                    label={x.label + " 새 주문 받기"}
                    on={!x.paused}
                    toggle={() => {
                      if (
                        x.paused ||
                        confirm(
                          (list.filter(
                            (k) =>
                              k.kind === "KIOSK" &&
                              !k.paused &&
                              problem(k) !== "연결 끊김",
                          ).length === 1
                            ? "마지막 키오스크예요. "
                            : "") + "진행 중인 주문이 끝나면 멈출까요?",
                        )
                      )
                        save.mutate((a) =>
                          a.update(x.deviceId, { paused: !x.paused }),
                        );
                    }}
                  />
                </div>
                <button
                  disabled={save.isPending}
                  onClick={() =>
                    confirm("화면을 다시 켤까요?") &&
                    save.mutate((a) => a.command(x.deviceId), {
                      onSuccess: () => say("화면 재시작 요청을 보냈어요."),
                    })
                  }
                >
                  화면 다시 켜기
                </button>
                <button
                  disabled={save.isPending}
                  onClick={() => {
                    const id = prompt("다시 뽑을 주문 ID를 입력해 주세요.");
                    if (id)
                      save.mutate((a) => a.command(x.deviceId, id), {
                        onSuccess: () => say("재출력 요청을 보냈어요."),
                      });
                  }}
                >
                  번호표 다시 뽑기
                </button>
              </>
            )}
            {owner && <button onClick={() => edit(x)}>기기 정보</button>}
          </section>
        ))}
      </div>
      {editing && (
        <Modal
          title={d ? "기기 정보" : "기기 넣기"}
          close={() => setEdit(undefined)}
        >
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget),
                name = String(f.get("label")).trim(),
                place = String(f.get("place")).trim(),
                terminal = String(f.get("terminal") || "").trim();
              if (!name) return;
              save.mutate(
                async (a) => {
                  if (d)
                    return a.update(d.deviceId, {
                      label: name,
                      place: place || null,
                      terminalId: terminal || null,
                    });
                  const result = await a.register(kind, name, place, terminal);
                  setCodes((prev) => [...prev, { ...result, label: name }]);
                },
                { onSuccess: () => setEdit(undefined) },
              );
            }}
          >
            <label>
              기기 종류
              <select
                value={kind}
                disabled={!!d}
                onChange={(e) => setKind(e.target.value as Device["kind"])}
              >
                {Object.entries(types).map(([k, t]) => (
                  <option key={k} value={k}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label>
              기기 이름
              <input
                name="label"
                required
                maxLength={20}
                defaultValue={d?.label}
              />
            </label>
            <label>
              놓은 자리
              <input
                name="place"
                maxLength={20}
                defaultValue={d?.place || ""}
              />
            </label>
            {kind === "KIOSK" && (
              <label>
                단말기 번호
                <input name="terminal" defaultValue={d?.terminalId || ""} />
              </label>
            )}
            <ErrorBox error={save.error} />
            <button className="primary" disabled={save.isPending}>
              {d ? "저장하기" : "번호 받기"}
            </button>
            {d && (
              <button
                type="button"
                disabled={save.isPending}
                onClick={() =>
                  confirm("이 기기의 연결을 해제할까요?") &&
                  save.mutate((a) => a.remove(d.deviceId), {
                    onSuccess: () => setEdit(undefined),
                  })
                }
              >
                기기 지우기
              </button>
            )}
          </form>
        </Modal>
      )}
    </>
  );
}
export function Payments() {
  const settings = useData("settings", (a) => a.settings()),
    now = useClock();
  const [date, setDate] = useState("");
  if (!settings.data) return <Wait list={[settings]} />;
  const day = date || shopTime(settings.data, now).businessDate;
  return (
    <>
      <h1>결제 관리</h1>
      <div className="row">
        <input
          type="date"
          aria-label="영업일"
          value={day}
          onChange={(e) => setDate(e.target.value)}
        />
        <Link to="/settings">결제 수단 설정 ›</Link>
      </div>
      <Details key={day} day={day} />
    </>
  );
}
function Details({ day }: { day: string }) {
  const q = useData("report" + day, (a) => a.report(day)),
    u = useData("unresolved", (a) => a.unresolved()),
    save = useSave();
  const [status, setStatus] = useState<"ACTIVE" | "PICKED_UP" | "CANCELLED">(
      "ACTIVE",
    ),
    orders = useData(status + day, (a) => a.orders(status, day));
  const [detail, show] = useState<{ id: string; refundId?: string }>();
  const [check, setCheck] = useState<Model["PaymentAttempt"]>();
  if (!q.data || !u.data || !orders.data) return <Wait list={[q, u, orders]} />;
  const report = q.data;
  return (
    <>
      <section>
        <h2>영업일 결제 내역</h2>
        <div className="stats">
          <div>
            카드<strong>{won(report.cardWon)}</strong>
          </div>
          <div>
            현금<strong>{won(report.cashWon)}</strong>
          </div>
          <div>
            환불<strong>{won(report.refundedWon)}</strong>
          </div>
        </div>
      </section>
      <section>
        <h2>확인할 결제 · 전체 기간</h2>
        <small>
          결과 미확인 {u.data.attempts.length}건 · 충돌{" "}
          {u.data.conflicts.length}건 · 환불 실패{" "}
          {u.data.failedRefunds.filter((r) => r.status === "FAILED").length}건 ·
          환불 지연{" "}
          {u.data.failedRefunds.filter((r) => r.status === "PENDING").length}건
        </small>
        {u.data.failedRefunds.map((r) => (
          <div key={r.refundId} className="row line">
            <div>
              <b className="danger">
                {r.status === "FAILED" ? "환불 실패" : "환불 지연"}
              </b>{" "}
              · {won(r.amountWon)}
              <br />
              <small>
                {new Date(r.createdAt).toLocaleString("ko-KR")} · {r.orderId}
              </small>
            </div>
            <button
              onClick={() => show({ id: r.orderId, refundId: r.refundId })}
            >
              환불 확인
            </button>
          </div>
        ))}
        {u.data.attempts.map((p) => (
          <div className="row line" key={p.attemptId}>
            {new Date(p.createdAt).toLocaleString("ko-KR")} · {won(p.amountWon)}
            <button
              disabled={p.status !== "UNKNOWN"}
              onClick={() => {
                save.reset();
                setCheck(p);
              }}
            >
              결과 확인
            </button>
          </div>
        ))}
      </section>
      <section>
        <div className="row">
          <h2>주문 {orders.data.orders.length}건</h2>
          <select
            aria-label="주문 상태"
            value={status}
            onChange={(e) => setStatus(e.target.value as typeof status)}
          >
            <option value="ACTIVE">진행 중</option>
            <option value="PICKED_UP">수령 완료</option>
            <option value="CANCELLED">취소</option>
          </select>
        </div>
        {orders.data.orders.map((o) => (
          <div className="line" key={o.orderId}>
            <div className="row">
              <b>
                {o.ticket ? o.ticket.number + "번 · " : ""}
                {o.lines.map((l) => l.name + " × " + l.quantity).join(", ")}
              </b>
              {won(o.totalWon)}
            </div>
            <div className="row">
              <div>
                <small>{o.orderId}</small>
                <br />
                {o.payment && methods[o.payment.method]}{" "}
                {o.refund && (
                  <b className={o.refund.status === "FAILED" ? "danger" : ""}>
                    {" "}
                    · {refundLabel[o.refund.status]}
                  </b>
                )}
              </div>
              <button onClick={() => show({ id: o.orderId })}>주문 상세</button>
            </div>
          </div>
        ))}
      </section>
      {detail && <RefundDialog target={detail} close={() => show(undefined)} />}
      {check && (
        <Modal title="단말기 내역 확인" close={() => setCheck(undefined)}>
          <b>
            {won(check.amountWon)} · {check.terminalId}
          </b>
          <small>{check.orderId}</small>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              if (confirm("확인한 결과를 저장할까요?"))
                save.mutate(
                  (a) =>
                    a.resolve(
                      check,
                      f.get("outcome") as "SUCCEEDED" | "FAILED",
                      String(f.get("note")),
                      String(f.get("pin")),
                      String(f.get("tx")),
                    ),
                  { onSuccess: () => setCheck(undefined) },
                );
            }}
          >
            <select name="outcome" required defaultValue="">
              <option value="">처리 결과 선택</option>
              <option value="SUCCEEDED">승인됐어요</option>
              <option value="FAILED">결제 안 됨</option>
            </select>
            <label>
              단말기 거래 번호
              <input name="tx" />
            </label>
            <label>
              확인 근거
              <input required name="note" />
            </label>
            <label>
              직원 PIN
              <input type="password" required pattern="[0-9]{6}" name="pin" />
            </label>
            <ErrorBox error={save.error} />
            <button className="primary" disabled={save.isPending}>
              결과 저장
            </button>
          </form>
        </Modal>
      )}
    </>
  );
}
