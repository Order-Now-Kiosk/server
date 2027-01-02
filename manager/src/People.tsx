import { useState } from "react";
import { Link } from "react-router-dom";
import {
  MapPin,
  Monitor,
  Smartphone,
  Tablet,
  Store,
  ArrowRight,
  ShieldCheck,
} from "lucide-react";
import { useShop } from "./api";
import { Modal, koreaTime } from "./common";
import { usePreview } from "./previewState";
import { useDirty, discard } from "./dirty";
import { Dropdown } from "./Dropdown";
import { PreviewNote, Empty } from "./PanelParts";

export function Profile() {
  const owner = useShop().role === "OWNER";
  const { profile, setProfile, log } = usePreview(),
    [form, set] = useState(profile),
    [saved, mark] = useState(false);
  const dirty = JSON.stringify(form) !== JSON.stringify(profile);
  useDirty(dirty);
  const geo = (v: string, n: number) =>
    /^-?\d+(\.\d+)?$/.test(v) && Math.abs(Number(v)) <= n;
  const errors = {
    name: !form.name.trim() ? "매장명을 입력해 주세요." : "",
    business:
      form.business && !/^\d{3}-?\d{2}-?\d{5}$/.test(form.business)
        ? "숫자 10자리를 입력해 주세요."
        : "",
    phone:
      form.phone && !/^0[0-9]{8,10}$/.test(form.phone.replace(/[- ]/g, ""))
        ? "지역번호를 포함해 입력해 주세요."
        : "",
    lat:
      (form.lat || form.lng) && !geo(form.lat, 90)
        ? "위도는 -90에서 90 사이예요."
        : "",
    lng:
      (form.lat || form.lng) && !geo(form.lng, 180)
        ? "경도는 -180에서 180 사이예요."
        : "",
  };
  function field(
    key: keyof typeof form,
    label: string,
    placeholder: string,
    max = 60,
  ) {
    const error = errors[key as keyof typeof errors];
    return (
      <label>
        {label}
        <input
          maxLength={max}
          value={form[key]}
          placeholder={placeholder}
          aria-invalid={!!error}
          disabled={!owner}
          onChange={(e) => {
            set({ ...form, [key]: e.target.value });
            mark(false);
          }}
        />
        {error && (
          <small role="alert" className="danger">
            {error}
          </small>
        )}
      </label>
    );
  }
  const title = [form.name, form.branch].filter(Boolean).join(" ");
  return (
    <>
      <PreviewNote>
        현재 표시 이름을 바탕으로 채웠어요. 매장명과 지점명을 확인해 주세요.
      </PreviewNote>
      <form
        className="report-panes"
        onSubmit={(e) => {
          e.preventDefault();
          if (!owner || !dirty || Object.values(errors).some(Boolean)) return;
          const cleaned = Object.fromEntries(
            Object.entries(form).map(([k, v]) => [k, v.trim()]),
          ) as typeof form;
          log(
            "매장",
            "매장 기본정보 수정",
            [profile.name, profile.branch].join(" "),
            [cleaned.name, cleaned.branch].join(" "),
          );
          setProfile(cleaned);
          set(cleaned);
          mark(true);
        }}
      >
        <div className="stack">
          <section>
            <h2>기본정보</h2>
            <div className="fields">
              {field("name", "매장명", "예) 모은커피", 40)}
              {field("branch", "지점명", "예) 시청점", 30)}
              {field("phone", "매장 전화번호", "02-000-0000", 15)}
              {field("business", "사업자등록번호", "000-00-00000", 12)}
            </div>
          </section>
          <section>
            <h2>위치</h2>
            {field(
              "address",
              "도로명 주소",
              "도로명과 건물번호를 입력하세요",
              120,
            )}
            {field("detail", "상세 주소", "예) 1층 101호")}
            <details>
              <summary>위치 좌표 (선택)</summary>
              <div className="fields">
                {field("lat", "위도", "37.5665", 16)}
                {field("lng", "경도", "126.9780", 16)}
              </div>
            </details>
          </section>
        </div>
        <section className="summary-card">
          <h2>손님에게 보이는 정보</h2>
          <div className="store-sample">
            <Store />
            <strong>{title || "매장명"}</strong>
            <span>
              <MapPin />
              {form.address
                ? [form.address, form.detail].join(" ")
                : "주소 미입력"}
            </span>
            <small>{form.phone || "전화번호 미입력"}</small>
          </div>
          <small>사업자등록번호와 위치 좌표는 이 카드에 표시하지 않아요.</small>
          {owner ? (
            <>
              <div className="actions">
                <button
                  type="button"
                  disabled={!dirty}
                  onClick={() => {
                    if (discard(dirty)) set(profile);
                  }}
                >
                  변경 취소
                </button>
                <button
                  className="primary"
                  disabled={!dirty || Object.values(errors).some(Boolean)}
                >
                  미리보기에 적용
                </button>
              </div>
              <small role="status">
                {saved
                  ? "이 창에만 적용했어요."
                  : dirty
                    ? "아직 적용하지 않은 변경이 있어요."
                    : "매장을 전환하거나 새로고침하면 초기화돼요."}
              </small>
            </>
          ) : (
            <small>점주만 정보를 바꿀 수 있어요.</small>
          )}
        </section>
      </form>
    </>
  );
}

const people = [
  {
    id: "a",
    name: "김다온",
    role: "직원",
    phone: "010-****-1234",
    date: "2026.12.28",
  },
  {
    id: "b",
    name: "이하람",
    role: "매니저",
    phone: "010-****-5612",
    date: "2026.11.15",
  },
  {
    id: "c",
    name: "박여름",
    role: "직원",
    phone: "010-****-9087",
    date: "2026.10.08",
  },
];
export function Inactive() {
  const owner = useShop().role === "OWNER";
  const { restored, setRestored, log } = usePreview();
  const [target, pick] = useState<(typeof people)[number]>(),
    [role, change] = useState("직원"),
    [term, search] = useState(""),
    [show, filter] = useState(false);
  const list = people.filter(
    (p) =>
      !!restored[p.id] === show &&
      [p.name, p.phone].some((x) => x.includes(term.trim())),
  );
  return (
    <>
      <PreviewNote>예시 직원으로 복구 과정을 확인할 수 있어요.</PreviewNote>
      <section>
        <div className="row">
          <div className="switcher">
            <button aria-pressed={!show} onClick={() => filter(false)}>
              비활성 {people.length - Object.keys(restored).length}
            </button>
            <button aria-pressed={show} onClick={() => filter(true)}>
              복구됨 {Object.keys(restored).length}
            </button>
          </div>
          <input
            aria-label="직원 검색"
            placeholder="이름 또는 번호 끝 네 자리"
            value={term}
            onChange={(e) => search(e.target.value)}
          />
        </div>
        {!owner && <small>점주만 복구할 수 있어요.</small>}
        {!list.length && (
          <Empty
            title="표시할 직원이 없어요"
            detail={
              term ? "검색어를 확인해 주세요." : "다른 목록에서 확인해 보세요."
            }
          />
        )}
        {list.map((p) => (
          <div key={p.id} className="row line person-line">
            <div className="identity">
              <span className="symbol">{p.name[0]}</span>
              <span>
                <b>
                  {p.name} · {restored[p.id] || p.role}
                </b>
                <small>
                  {p.phone} · {p.date} 비활성화
                </small>
              </span>
            </div>
            {show ? (
              <span className="tag">복구됨</span>
            ) : (
              owner && (
                <button
                  onClick={() => {
                    pick(p);
                    change(p.role);
                  }}
                >
                  직원 복구
                </button>
              )
            )}
          </div>
        ))}
        <Link to="/settings">활동 중인 직원 관리 ›</Link>
      </section>
      {target && (
        <Modal title="직원 복구" close={() => pick(undefined)}>
          <b>
            {target.name} · {target.phone}
          </b>
          <label>
            복구할 권한
            <Dropdown value={role} onChange={(e) => change(e.target.value)}>
              <option value="직원">직원</option>
              <option value="매니저">매니저</option>
            </Dropdown>
          </label>
          <p>
            {role === "매니저"
              ? "매니저는 매장관리 웹에 로그인하고 결제와 환불을 관리할 수 있어요."
              : "직원은 직원용 화면에서 주문을 처리할 수 있어요."}
          </p>
          <small>예시 목록만 변경되며 실제 계정은 활성화되지 않아요.</small>
          <button
            className="primary"
            onClick={() => {
              setRestored({ ...restored, [target.id]: role });
              log("직원", target.name + " 복구", "비활성", role);
              filter(true);
              search("");
              pick(undefined);
            }}
          >
            미리보기에서 복구
          </button>
        </Modal>
      )}
    </>
  );
}

const devices = [
  { name: "Chrome · Windows", time: "10분 전", icon: Monitor },
  { name: "Safari · iPhone", time: "어제 18:24", icon: Smartphone },
  { name: "Chrome · Android 태블릿", time: "12월 30일 09:12", icon: Tablet },
];
export function Logins() {
  const shop = useShop();
  const { ended, setEnded, log } = usePreview(),
    [target, pick] = useState("");
  const active = devices.filter((x) => !ended.includes(x.name));
  return (
    <>
      <PreviewNote>다른 기기는 예시예요. 현재 로그인은 유지돼요.</PreviewNote>
      <section>
        <h2>현재 사용 중</h2>
        <div className="identity">
          <span className="symbol">
            <ShieldCheck />
          </span>
          <span>
            <b>이 브라우저</b>
            <small>{shop.storeLabel} · 현재 접속 중</small>
          </span>
        </div>
      </section>
      <section>
        <div className="row">
          <h2>다른 기기 {active.length}대</h2>
          <button disabled={!active.length} onClick={() => pick("all")}>
            다른 기기 모두 로그아웃
          </button>
        </div>
        {active.map(({ name, icon: Icon, time }) => (
          <div key={name} className="row line person-line">
            <div className="identity">
              <span className="symbol">
                <Icon />
              </span>
              <span>
                <b>{name}</b>
                <small>마지막 활동 · {time}</small>
              </span>
            </div>
            <button onClick={() => pick(name)}>접속 종료</button>
          </div>
        ))}
        {!active.length && (
          <Empty
            title="다른 접속이 없어요"
            detail="현재 브라우저만 남아 있어요."
          />
        )}
      </section>
      {target && (
        <Modal title="다른 기기 로그아웃" close={() => pick("")}>
          <p>
            {target === "all" ? "다른 기기 " + active.length + "대" : target}의
            접속을 종료할까요?
          </p>
          <small>이 화면의 예시 목록에서만 사라져요.</small>
          <button
            className="primary"
            onClick={() => {
              const names =
                target === "all" ? active.map((x) => x.name) : [target];
              setEnded([...ended, ...names]);
              log("계정", "다른 기기 로그아웃", names.join(", "), "접속 종료");
              pick("");
            }}
          >
            종료 미리보기
          </button>
        </Modal>
      )}
    </>
  );
}
const examples = [
  {
    title: "메뉴 가격 변경",
    who: "이하람 · 매니저",
    kind: "메뉴",
    time: "2026-12-29T04:38:00Z",
    before: "카페라떼 · 4,300원",
    after: "카페라떼 · 4,500원",
  },
  {
    title: "영업시간 수정",
    who: "김가온 · 점주",
    kind: "매장",
    time: "2026-12-29T01:05:00Z",
    before: "월요일 09:00–19:00",
    after: "월요일 09:00–20:00",
  },
  {
    title: "직원 비활성화",
    who: "김가온 · 점주",
    kind: "직원",
    time: "2026-12-28T02:00:00Z",
    before: "김다온 · 직원",
    after: "김다온 · 비활성",
  },
];
export function Audit() {
  const { events } = usePreview(),
    [term, search] = useState(""),
    [kind, filter] = useState("전체"),
    [date, day] = useState(""),
    [item, pick] = useState<(typeof examples)[number]>();
  const list = [...events, ...examples].filter(
    (e) =>
      (kind === "전체" || kind === e.kind) &&
      koreaTime(Date.parse(e.time)).startsWith(date) &&
      [e.title, e.who, e.before, e.after].some((t) => t.includes(term.trim())),
  );
  return (
    <>
      <PreviewNote>
        예시 내역과 이 창에서 직접 연습한 작업만 보여요.
      </PreviewNote>
      <section>
        <div className="actions filters">
          <input
            placeholder="담당자 또는 변경 내용"
            aria-label="작업 검색"
            value={term}
            onChange={(e) => search(e.target.value)}
          />
          <Dropdown
            aria-label="작업 종류"
            value={kind}
            onChange={(e) => filter(e.target.value)}
          >
            {["전체", "매장", "메뉴", "직원", "계정"].map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </Dropdown>
          <input
            type="date"
            aria-label="작업 날짜"
            value={date}
            onChange={(e) => day(e.target.value)}
          />
          <button
            onClick={() => {
              search("");
              filter("전체");
              day("");
            }}
          >
            초기화
          </button>
        </div>
        <small>총 {list.length}건 · 한국 시각</small>
        {list.map((x, i) => (
          <button key={i} className="record" onClick={() => pick(x)}>
            <span>
              <b>{x.title}</b>
              <small>
                {x.who} · {koreaTime(Date.parse(x.time)).replace("T", " ")}
              </small>
            </span>
            <ArrowRight />
          </button>
        ))}
        {!list.length && (
          <Empty
            title="일치하는 작업이 없어요"
            detail="검색어나 날짜를 바꿔 보세요."
          />
        )}
      </section>
      {item && (
        <Modal title={item.title} close={() => pick(undefined)}>
          <small>
            {item.who} · {koreaTime(Date.parse(item.time)).replace("T", " ")}
          </small>
          <div className="compare">
            <p>
              <small>변경 전</small>
              {item.before}
            </p>
            <ArrowRight />
            <p>
              <small>변경 후</small>
              {item.after}
            </p>
          </div>
          <small>미리보기 기록</small>
        </Modal>
      )}
    </>
  );
}
