import { PreviewProvider } from "./previewState";
import { LayoutGrid } from "lucide-react";
import { useLeaveGuard, discard } from "./dirty";
import { Dropdown } from "./Dropdown";
import { Pause } from "./Hours";
import { useEffect, useState, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import {
  createBrowserRouter,
  RouterProvider,
  NavLink,
  Link,
  Routes,
  Route,
  Navigate,
  useLocation,
} from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  Home as House,
  PanelsTopLeft,
  Coffee,
  CreditCard,
  Settings2,
  MonitorSmartphone,
  LogOut,
  RefreshCw,
  Store,
} from "lucide-react";
import {
  queries,
  session,
  scheduleRefresh,
  login,
  verify,
  logout,
  useShop,
  useData,
} from "./api";
import { paused, Wait, shopTime, won, problem, useClock } from "./common";
const Management = lazy(() => import("./Management"));
const Menu = lazy(() => import("./Catalog").then((m) => ({ default: m.Menu }))),
  Editor = lazy(() => import("./Catalog").then((m) => ({ default: m.Editor })));
import { Settings, Devices, Payments } from "./Operations";
import "./style.css";
const logo = (
  <img
    src={import.meta.env.BASE_URL + "assets/ordernow.svg"}
    className="logo"
    alt="Order Now"
  />
);
function Login() {
  const [phone, setPhone] = useState(""),
    [challenge, setChallenge] = useState(""),
    [code, setCode] = useState(""),
    [err, setErr] = useState(""),
    [busy, setBusy] = useState(false);
  const [demo, setDemo] = useState<{ ownerPhone: string; smsCode: string }>();
  useEffect(() => {
    if (import.meta.env.DEV)
      fetch("/ordernow.json")
        .then((r) => r.json())
        .then((d) => {
          if (d.dummy && d.demo) setDemo(d.demo);
        })
        .catch(() => {});
  }, []);
  async function enter(number: string, example?: string) {
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      const id = challenge || (await login(number)).challengeId;
      if (!challenge && !example) {
        setChallenge(id);
        return;
      }
      const { tokens, me } = await verify(id, example || code);
      const stores = me.memberships.filter(
        (m) => m.role === "OWNER" || m.role === "MANAGER",
      );
      if (!stores.length) throw Error("관리할 수 있는 매장이 없어요.");
      session.setState({
        stores,
        token: tokens.accessToken,
        current: stores[0],
      });
      scheduleRefresh(tokens);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="login">
      <section className="stack">
        {logo}
        <h1>매장 관리</h1>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            enter(phone);
          }}
        >
          <label>
            휴대폰 번호
            <input
              type="tel"
              required
              autoComplete="tel"
              readOnly={!!challenge}
              pattern="01[0-9]{8,9}"
              placeholder="01012345678"
              value={phone}
              onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))}
            />
          </label>
          {challenge && (
            <label>
              인증번호
              <input
                autoFocus
                required
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                inputMode="numeric"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </label>
          )}
          {err && (
            <p role="alert" className="danger">
              {err}
            </p>
          )}
          <button className="primary" disabled={busy}>
            {challenge ? "로그인" : "인증번호 받기"}
          </button>
          {challenge && (
            <button
              type="button"
              onClick={() => {
                setChallenge("");
                setCode("");
              }}
            >
              다른 번호로 인증하기
            </button>
          )}
        </form>
        {demo && (
          <div className="demo stack">
            <small>연습 서버 · 실제 개인정보를 입력하지 마세요.</small>
            <button
              disabled={busy}
              onClick={() => {
                if (!challenge) enter(demo.ownerPhone, demo.smsCode);
                else setCode(demo.smsCode);
              }}
            >
              {challenge ? "연습용 인증번호 입력" : "점주 계정으로 체험하기"}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
function Home() {
  const store = useShop(),
    accepting = useData("accepting", (a) => a.accepting()),
    settings = useData("settings", (a) => a.settings()),
    dev = useData("devices", (a) => a.devices()),
    stock = useData("stock", (a) => a.stock()),
    catalog = useData("catalog", (a) => a.catalog()),
    un = useData("unresolved", (a) => a.unresolved()),
    now = useClock();
  if (!settings.data || !dev.data || !stock.data || !catalog.data || !un.data)
    return <Wait list={[settings, dev, stock, catalog, un]} />;
  const s = settings.data,
    { businessDate } = shopTime(s, now),
    status = accepting.isError ? undefined : accepting.data,
    reason = !status
      ? accepting.isError
        ? "접수 상태를 확인할 수 없어요"
        : "접수 상태 확인 중…"
      : status.open
        ? ""
        : status.reason === "STORE_PAUSED"
          ? "매장 주문 접수를 멈췄어요"
          : status.reason === "CLOSED_DATE"
            ? "오늘은 쉬는 날이에요"
            : status.reason === "OUT_OF_HOURS"
              ? "영업시간이 아니에요"
              : "주문 접수가 중단됐어요",
    devices = dev.data.devices,
    k = devices.filter((d) => d.kind === "KIOSK"),
    count = k.filter((d) => !d.paused && problem(d) !== "연결 끊김").length;
  const bad = devices.filter(problem),
    sold = stock.data.stock.filter((x) => x.soldOut),
    pending =
      un.data.unaccepted.length +
      un.data.attempts.length +
      un.data.conflicts.length +
      un.data.failedRefunds.length;
  return (
    <>
      <h1>{store.storeLabel}</h1>
      {pending > 0 && (
        <Link aria-live="polite" className="warning row" to="/manage/alerts">
          접수 대기 {un.data.unaccepted.length}건 · 결제 확인{" "}
          {pending - un.data.unaccepted.length}건 ›
        </Link>
      )}
      {bad.length > 0 && (
        <Link className="warning row" to="/devices">
          <strong>확인할 기기 {bad.length}대</strong>
          {bad[0].label} · {problem(bad[0])} ›
        </Link>
      )}
      <section className="row">
        <div>
          <h2 aria-live="polite">{reason || "주문을 받고 있어요"}</h2>
          {accepting.isError && (
            <button onClick={() => accepting.refetch()}>
              접수 상태 다시 확인
            </button>
          )}
          {status && !status.open && (
            <p>
              {status.nextOpenAt
                ? "다음 접수 예정 · " +
                  new Date(status.nextOpenAt).toLocaleString("ko-KR", {
                    timeZone: "Asia/Seoul",
                    month: "long",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                    hour12: false,
                  }) +
                  " (한국 시각)"
                : "다음 접수 시각이 정해지지 않았어요."}
            </p>
          )}
          <small>
            {k.length
              ? "키오스크 " + k.length + "대 중 " + count + "대 연결·가동 중"
              : "등록된 키오스크가 없어요."}
          </small>
        </div>
        <div className="actions">
          <Link
            className="btn"
            to={reason ? "/settings" : count ? "/editor" : "/devices"}
          >
            {reason ? "매장 설정" : count ? "화면 미리보기" : "기기 관리"}
          </Link>
          {store.role === "OWNER" && <Pause key={s.revision} s={s} now={now} />}
        </div>
      </section>
      <Report
        date={businessDate}
        start={s.businessDayStart}
        pending={pending - un.data.unaccepted.length}
      />
      <div className="grid2">
        <section>
          <h2>품절 {sold.length}개</h2>
          {sold.slice(0, 5).map((x) => (
            <p className="line" key={x.targetKey}>
              {catalog.data.items.find(
                (i) => "item:" + i.itemId === x.targetKey,
              )?.name || x.targetKey}
            </p>
          ))}
          <Link to="/menu">품절 관리하기 ›</Link>
        </section>
        <section>
          <h2>기기 {devices.length}대</h2>
          {devices.map((d) => (
            <div key={d.deviceId} className="row line">
              {d.label}
              <small>{problem(d) || (d.paused ? "멈춤" : "정상")}</small>
            </div>
          ))}
          <Link to="/devices">기기 관리로 가기 ›</Link>
        </section>
      </div>
    </>
  );
}
function Report({
  date,
  start,
  pending,
}: {
  date: string;
  start: string;
  pending: number;
}) {
  const q = useData("report" + date, (a) => a.report(date)),
    o = useData("active" + date, (a) => a.orders("ACTIVE", date));
  const d = q.data;
  if (!d || !o.data) return <Wait list={[q, o]} />;
  return (
    <section>
      <h2>
        오늘 <small>{date} 영업일</small>
      </h2>
      <div className="stats">
        {[
          ["주문", d.orders + "건"],
          ["판매", won(d.cardWon + d.cashWon - d.refundedWon)],
          ["진행 중", o.data.orders.length + "건"],
        ].map(([t, x]) => (
          <div key={t}>
            <small>{t}</small>
            <strong>{x}</strong>
          </div>
        ))}
      </div>
      <div className="row">
        <small>하루는 {start}에 새로 시작해요.</small>
        <Link to="/manage/stats">매출·운영 통계 ›</Link>
      </div>
      <div className="row line">
        <b>확인할 결제 {pending}건</b>
        <Link className="btn" to="/payments">
          결제 관리
        </Link>
      </div>
    </section>
  );
}
const nav = [
  ["home", "홈", House, Home],
  ["editor", "화면 꾸미기", PanelsTopLeft, Editor],
  ["menu", "메뉴 관리", Coffee, Menu],
  ["payments", "결제 관리", CreditCard, Payments],
  ["settings", "매장 설정", Settings2, Settings],
  ["devices", "기기 관리", MonitorSmartphone, Devices],
] as const;
function Shell() {
  useLeaveGuard();
  const { stores, current, set } = session(),
    now = useClock(),
    loc = useLocation(),
    issues = useData("unresolved", (a) => a.unresolved()),
    settings = useData("settings", (a) => a.settings()),
    devices = useData("devices", (a) => a.devices());
  useEffect(() => {
    window.scrollTo(0, 0);
    document.querySelector("main")?.focus({ preventScroll: true });
  }, [loc.pathname]);
  return (
    <>
      <aside>
        {logo}
        <nav>
          {nav.map(([path, title, Icon]) => (
            <NavLink to={"/" + path} key={path} aria-label={title}>
              <Icon />
              <span>
                {path === "settings" ? (
                  <>
                    <i>매장 </i>설정
                  </>
                ) : (
                  title.split(" ")[0]
                )}
                <i>
                  {path === "settings"
                    ? ""
                    : title.includes(" ")
                      ? title.slice(title.indexOf(" "))
                      : ""}
                </i>
              </span>
              {path === "payments" &&
                issues.data &&
                !!(
                  issues.data.attempts.length +
                  issues.data.conflicts.length +
                  issues.data.failedRefunds.length +
                  issues.data.unaccepted.length
                ) && <em aria-label="확인 필요" />}
              {path === "devices" && devices.data?.devices.some(problem) && (
                <em />
              )}
            </NavLink>
          ))}
        </nav>
        <NavLink to="/manage" aria-label="운영 관리" className="more-link">
          <LayoutGrid />
          <span>운영 관리</span>
        </NavLink>
        <div className="account">
          <small>
            <Store size={15} /> {current?.role === "OWNER" ? "점주" : "매니저"}
          </small>
          <Dropdown
            aria-label="매장 선택"
            value={current?.storeId}
            onChange={(e) => {
              if (
                confirm(
                  "매장을 바꾸면 저장하지 않은 입력은 사라져요. 이동할까요?",
                )
              )
                set({
                  current: stores.find((s) => s.storeId === e.target.value),
                });
            }}
          >
            {stores.map((s) => (
              <option key={s.storeId} value={s.storeId}>
                {s.storeLabel}
              </option>
            ))}
          </Dropdown>
        </div>
        <button
          onClick={() => {
            if (discard()) logout();
          }}
          aria-label="로그아웃"
        >
          <LogOut />
          <span>로그아웃</span>
        </button>
      </aside>
      <main tabIndex={-1} className="stack">
        <button
          className="sync"
          onClick={() => queries.invalidateQueries()}
          aria-label="새로고침"
        >
          <RefreshCw />
        </button>
        {settings.data &&
          paused(settings.data, now) &&
          loc.pathname !== "/home" && (
            <Link className="warning" to="/home">
              주문 받기를 멈췄어요 · 홈에서 확인하기 ›
            </Link>
          )}
        <PreviewProvider>
          <Suspense fallback={<section>불러오는 중…</section>}>
            <Routes>
              <Route path="/manage/:page?" element={<Management />} />
              {nav.map(([path, , , Page]) => (
                <Route key={path} path={"/" + path} element={<Page />} />
              ))}
              <Route path="*" element={<Navigate to="/home" replace />} />
            </Routes>
          </Suspense>
        </PreviewProvider>
      </main>
    </>
  );
}
function App() {
  const current = session((s) => s.current);
  return current ? <Shell key={current.storeId} /> : <Login />;
}
const router = createBrowserRouter([{ path: "/*", element: <App /> }], {
  basename: "/manager",
});
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queries}>
    <RouterProvider router={router} />
  </QueryClientProvider>,
);
