import { Dropdown } from "./Dropdown";
import { useEffect, useState, useRef } from "react";
import {
  MonitorSmartphone,
  Tablet,
  Monitor,
  RefreshCw,
  Printer,
  RotateCw,
} from "lucide-react";
import { type Model, useData, useSave, session, useShop } from "./api";
import {
  Modal,
  ErrorBox,
  Wait,
  shopTime,
  won,
  problem,
  Toggle,
} from "./common";

type Device = Model["Device"];
type Order = Model["Order"];
type Operation = "pause" | "restart" | "reprint";
const titles = {
  pause: "새 주문 받기 설정",
  restart: "화면 다시 켜기",
  reprint: "번호표 다시 뽑기",
};
const icons = {
  KIOSK: MonitorSmartphone,
  DISPLAY: Monitor,
  STAFF_TABLET: Tablet,
};
const names = {
  KIOSK: "키오스크",
  DISPLAY: "번호판",
  STAFF_TABLET: "주방 화면",
};
const tips = {
  OFFLINE:
    "전원과 네트워크 연결을 확인해 주세요. 연결 후 상태 보고가 도착하면 자동으로 바뀌어요.",
  TERMINAL: "카드 단말기의 전원과 키오스크 연결을 확인해 주세요.",
  PRINTER: "프린터 전원과 연결 상태, 용지 걸림을 확인해 주세요.",
  PAPER_OUT:
    "프린터 덮개를 열고 표시 방향에 맞춰 용지를 넣은 뒤 덮개를 닫아 주세요.",
  PAPER_LOW:
    "새 용지를 준비해 주세요. 용지가 다 떨어지면 번호표를 뽑을 수 없어요.",
  QR: "QR 인식 부분을 가리는 물건이 있는지 확인해 주세요.",
  NFC: "NFC 리더 연결을 확인하고 휴대폰을 다시 대 보세요.",
  NONE: "",
};
const stamp = (value: string | number) =>
  new Date(value).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" });
const offline = (d: Device) => problem(d) === "연결 끊김";
const available = (d: Device) => d.kind === "KIOSK" && !d.paused && !offline(d);

export function DevicePanel({
  list,
  now,
  refresh,
  refreshing,
  updated,
  error,
  edit,
}: {
  list: Device[];
  now: number;
  refresh: () => void;
  refreshing: boolean;
  updated: number;
  error: Error | null;
  edit?: (device: Device) => void;
}) {
  const [filter, choose] = useState("all");
  const [target, select] = useState<{ device: Device; op: Operation }>();
  const [receipt, report] = useState("");
  useEffect(() => {
    if (!receipt) return;
    const timer = setTimeout(() => report(""), 5500);
    return () => clearTimeout(timer);
  }, [receipt]);
  const issues = list.filter(problem);
  const paused = list.filter((d) => d.paused);
  const active = list.filter(available);
  const filters = [
    ["all", "전체", list.length],
    ["issue", "점검 필요", issues.length],
    ["paused", "주문 중지", paused.length],
  ] as const;
  const shown =
    filter === "issue"
      ? issues
      : filter === "paused"
        ? paused
        : [...list].sort((a, b) => Number(!!problem(b)) - Number(!!problem(a)));
  function open(device: Device, op: Operation) {
    report("");
    select({ device, op });
  }
  return (
    <>
      <div className="row">
        <small>조회 {stamp(updated)} · 30초마다 갱신</small>
        <button disabled={refreshing} onClick={refresh}>
          <RefreshCw />
          상태 새로고침
        </button>
      </div>
      {error && (
        <p className="warning" role="alert">
          최신 상태를 가져오지 못했어요. 마지막으로 확인한 정보예요.
        </p>
      )}
      {list.length > 0 && (
        <div className="actions" role="group" aria-label="기기 상태">
          {filters.map(([id, label, count]) => (
            <button
              key={id}
              aria-pressed={filter === id}
              onClick={() => choose(id)}
            >
              {label} {count}대
            </button>
          ))}
        </div>
      )}
      {receipt && (
        <p className="device-receipt" role="status">
          {receipt}
        </p>
      )}
      {list.length > 0 && !shown.length && (
        <section>해당하는 기기가 없어요.</section>
      )}
      <div className="grid2">
        {shown.map((d) => {
          const Icon = icons[d.kind],
            issue = problem(d),
            lost = offline(d);
          const elapsed = d.lastSeenAt
            ? Math.max(0, Math.floor((now - Date.parse(d.lastSeenAt)) / 60000))
            : null;
          return (
            <section
              key={d.deviceId}
              aria-label={d.label}
              className="device-card"
            >
              <div className="row">
                <div>
                  <small className="device-kind">
                    <Icon />
                    {names[d.kind]}
                  </small>
                  <h2>{d.label}</h2>
                </div>
                <span
                  className={
                    "device-badge " + (lost ? "lost" : issue ? "issue" : "")
                  }
                >
                  {lost ? "연결 끊김" : issue ? "점검 필요" : "연결됨"}
                </span>
              </div>
              <small>
                {d.place || "위치 미등록"} ·{" "}
                {elapsed === null
                  ? "상태 보고 없음"
                  : elapsed === 0
                    ? "방금 확인"
                    : elapsed < 60
                      ? elapsed + "분 전 확인"
                      : stamp(d.lastSeenAt!) + " 확인"}
              </small>
              {issue && (
                <div className="warning">
                  <b>{issue}</b>
                  <p>{tips[lost ? "OFFLINE" : d.problem]}</p>
                </div>
              )}
              <details>
                <summary>기기 상세</summary>
                <dl>
                  <dt>기기 ID</dt>
                  <dd>{d.deviceId}</dd>
                  <dt>앱 버전</dt>
                  <dd>{d.appVersion || "확인 전"}</dd>
                  {d.kind === "KIOSK" && (
                    <>
                      <dt>단말기 번호</dt>
                      <dd>{d.terminalId || "미등록"}</dd>
                    </>
                  )}
                  <dt>마지막 확인</dt>
                  <dd>{d.lastSeenAt ? stamp(d.lastSeenAt) : "보고 없음"}</dd>
                </dl>
              </details>
              {d.kind === "KIOSK" && (
                <>
                  <div className="row line">
                    <b>{d.paused ? "새 주문 중지됨" : "새 주문 받기"}</b>
                    <Toggle
                      on={!d.paused}
                      label={d.label + " 새 주문 받기"}
                      toggle={() => open(d, "pause")}
                    />
                  </div>
                  <div className="actions">
                    <button onClick={() => open(d, "restart")}>
                      <RotateCw />
                      화면 다시 켜기
                    </button>
                    <button onClick={() => open(d, "reprint")}>
                      <Printer />
                      번호표 다시 뽑기
                    </button>
                  </div>
                </>
              )}
              {edit && (
                <button className="line" onClick={() => edit(d)}>
                  기기 정보 수정
                </button>
              )}
            </section>
          );
        })}
      </div>
      {target && (
        <Control
          device={target.device}
          op={target.op}
          last={active.length === 1 && available(target.device)}
          close={() => select(undefined)}
          done={(msg) => {
            report(msg);
            select(undefined);
          }}
        />
      )}
    </>
  );
}

function Control({
  device: d,
  op,
  last,
  close,
  done,
}: {
  device: Device;
  op: Operation;
  last: boolean;
  close: () => void;
  done: (msg: string) => void;
}) {
  const save = useSave(),
    lock = useRef(false),
    { storeId } = useShop();
  const [picked, pick] = useState<Order>();
  const [unknown, uncertain] = useState(false);
  const label =
    op === "pause"
      ? d.paused
        ? "새 주문 다시 받기"
        : "새 주문 중지"
      : titles[op];
  function send() {
    if (
      unknown ||
      lock.current ||
      save.isPending ||
      (op === "reprint" && !picked)
    )
      return;
    lock.current = true;
    save.mutate(
      async (a) => {
        const fresh = (await a.devices()).devices;
        const latest = fresh.find((x) => x.deviceId === d.deviceId);
        if (
          !latest ||
          latest.storeId !== storeId ||
          latest.kind !== "KIOSK" ||
          latest.label !== d.label ||
          latest.place !== d.place ||
          latest.paused !== d.paused ||
          offline(latest) !== offline(d) ||
          (op === "pause" &&
            !last &&
            available(latest) &&
            fresh.filter(available).length === 1)
        )
          throw Error("기기 정보가 달라졌어요. 창을 닫고 다시 확인해 주세요.");
        if (picked) {
          const order = await a.order(picked.orderId);
          if (
            !order.ticket ||
            order.ticket.number !== picked.ticket?.number ||
            order.status !== picked.status ||
            order.revision !== picked.revision
          )
            throw Error("주문 상태가 달라졌어요. 번호표를 다시 선택해 주세요.");
        }
        if (session.getState().current?.storeId !== storeId)
          throw Error("매장이 바뀌었어요.");
        try {
          if (op === "pause")
            return await a.update(d.deviceId, { paused: !d.paused });
          return await a.command(d.deviceId, picked?.orderId);
        } catch (error) {
          if (error instanceof TypeError) {
            uncertain(true);
            throw Error(
              "응답을 받지 못했어요. 창을 닫고 기기에서 먼저 확인해 주세요.",
            );
          }
          throw error;
        }
      },
      {
        onSuccess: () =>
          done(
            d.label +
              " · " +
              (op === "pause"
                ? d.paused
                  ? "새 주문을 받도록 설정했어요."
                  : "새 주문을 중지했어요. 진행 중인 주문은 계속할 수 있어요."
                : (picked
                    ? picked.ticket!.number + "번 재출력"
                    : "화면 재시작") +
                  " 요청을 접수했어요. 실행 여부는 기기에서 확인해 주세요."),
          ),
        onSettled: () => {
          lock.current = false;
        },
      },
    );
  }
  return (
    <Modal
      title={label}
      close={() => {
        if (!lock.current) close();
      }}
    >
      <b>
        {d.label} · {d.place || "위치 미등록"}
      </b>
      {op === "pause" ? (
        <p>
          {d.paused
            ? "이 키오스크에서 새 주문을 다시 받도록 설정할까요?"
            : (last
                ? "연결된 키오스크 중 새 주문을 받는 마지막 기기예요. "
                : "") +
              "진행 중인 주문은 유지하고 다음 손님부터 주문을 받지 않아요."}
        </p>
      ) : (
        <>
          {offline(d) && (
            <p className="warning">
              기기 연결이 끊겼어요. 2분 안에 다시 연결되면 요청이 전달되고,
              이후에는 만료돼요.
            </p>
          )}
          {op === "restart" ? (
            <p>
              키오스크의 화면 프로그램만 다시 켜요. 결제 중이라면 결제 결과를
              저장한 뒤 다시 켜요.
            </p>
          ) : (
            <>
              {["PRINTER", "PAPER_OUT", "PAPER_LOW"].includes(d.problem) && (
                <p className="warning">{tips[d.problem]}</p>
              )}
              <TicketSearch
                picked={picked}
                pick={pick}
                disabled={save.isPending}
              />
            </>
          )}
        </>
      )}
      <ErrorBox error={save.error} />
      {save.error && !unknown && (
        <small>
          요청 결과가 불분명하면 다시 보내기 전에 기기에서 확인해 주세요.
        </small>
      )}
      <div className="actions">
        <button disabled={save.isPending} onClick={close}>
          취소
        </button>
        <button
          className="primary"
          disabled={unknown || save.isPending || (op === "reprint" && !picked)}
          onClick={send}
        >
          {save.isPending
            ? "요청 중…"
            : picked
              ? picked.ticket!.number + "번 재출력 요청"
              : label + " 요청"}
        </button>
      </div>
    </Modal>
  );
}

type Picker = { picked?: Order; pick: (o?: Order) => void; disabled: boolean };
function TicketSearch(props: Picker) {
  const settings = useData("settings", (a) => a.settings());
  if (!settings.data) return <Wait list={[settings]} />;
  return <Tickets {...props} today={shopTime(settings.data).businessDate} />;
}
function Tickets({
  today,
  picked,
  pick,
  disabled,
}: Picker & { today: string }) {
  const [date, setDate] = useState(today),
    [status, setStatus] = useState<"ACTIVE" | "PICKED_UP" | "CANCELLED">(
      "ACTIVE",
    ),
    [search, setSearch] = useState("");
  const day = date || today;
  const q = useData(status + day, (a) => a.orders(status, day));
  const orders =
    q.data?.orders.filter(
      (o) =>
        o.ticket &&
        (!search.trim() ||
          (/^[0-9]+$/.test(search.trim())
            ? String(o.ticket.number).includes(search.trim())
            : o.orderId.includes(search.trim()))),
    ) ?? [];
  return (
    <>
      <fieldset disabled={disabled} className="stack">
        <div className="row">
          <label>
            영업일
            <input
              type="date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                pick();
              }}
            />
          </label>
          <label>
            주문 상태
            <Dropdown
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as typeof status);
                pick();
              }}
            >
              <option value="ACTIVE">진행 중</option>
              <option value="PICKED_UP">수령 완료</option>
              <option value="CANCELLED">취소</option>
            </Dropdown>
          </label>
        </div>
        <label>
          주문 번호 또는 ID
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              pick();
            }}
          />
        </label>
        {!date ? (
          <small>영업일을 선택해 주세요.</small>
        ) : !q.data ? (
          <Wait list={[q]} />
        ) : orders.length ? (
          <div className="ticket-options">
            {orders.map((o) => (
              <button
                key={o.orderId}
                aria-pressed={picked?.orderId === o.orderId}
                onClick={() => pick(o)}
              >
                <b>
                  {o.ticket!.number}번 · {won(o.totalWon)}
                </b>
                <small>
                  {new Date(o.createdAt).toLocaleTimeString("ko-KR", {
                    timeZone: "Asia/Seoul",
                  })}{" "}
                  · {o.lines.map((l) => l.name + " × " + l.quantity).join(", ")}
                </small>
              </button>
            ))}
          </div>
        ) : (
          <small>이 조건에 맞는 번호표가 없어요.</small>
        )}
      </fieldset>
      {picked && (
        <p className="warning">
          {picked.status === "CANCELLED" ? "취소된 주문이에요. " : ""}
          {picked.ticket!.number}번 번호표와 영수증을 다시 뽑아요. 결제는 다시
          하지 않아요.
        </p>
      )}
    </>
  );
}
