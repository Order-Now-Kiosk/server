import { Link, useParams, Navigate } from "react-router-dom";
import {
  Bell,
  ChartColumn,
  History,
  Store,
  Users,
  Link2,
  ClipboardList,
  MonitorSmartphone,
  ChevronRight,
  ChevronLeft,
} from "lucide-react";
import { useShop } from "./api";
import { Stats, Alerts } from "./Monitor";
import { Profile, Inactive, Logins, Audit } from "./People";
import { Versions, StockLinks } from "./MenuTools";
import "./management.css";

const pages = [
  [
    "stats",
    "매출·운영 통계",
    "일별 매출과 주문, 환불, 직원 호출",
    ChartColumn,
    Stats,
  ],
  ["alerts", "알림센터", "접수 대기와 결제·기기 문제", Bell, Alerts],
  [
    "versions",
    "메뉴판 변경 이력",
    "게시본 비교와 이전 버전 복원",
    History,
    Versions,
  ],
  ["links", "연동 품절 관리", "함께 품절되는 메뉴와 옵션", Link2, StockLinks],
  [
    "profile",
    "매장 기본정보",
    "상호, 지점명, 주소와 사업자 정보",
    Store,
    Profile,
  ],
  ["inactive", "비활성 직원", "권한 확인과 직원 복구", Users, Inactive],
  [
    "sessions",
    "로그인 기기",
    "접속 내역과 다른 기기 로그아웃",
    MonitorSmartphone,
    Logins,
  ],
  ["audit", "작업 기록", "담당자와 작업별 변경 내역", ClipboardList, Audit],
] as const;
export default function Management() {
  const { page } = useParams(),
    shop = useShop(),
    current = pages.find((x) => x[0] === page);
  if (page && !current) return <Navigate to="/manage" replace />;
  if (!current)
    return (
      <div className="manage stack">
        <h1>운영 관리</h1>
        <p className="intro">
          {shop.storeLabel} · {shop.role === "OWNER" ? "점주" : "매니저"}
        </p>
        {["매장 운영", "메뉴판", "매장과 계정"].map((title, i) => (
          <section key={title} className="hub-block">
            <h2>{title}</h2>
            <div className="hub-links">
              {pages
                .slice([0, 2, 4][i], [2, 4, 8][i])
                .map(([key, label, desc, Icon]) => (
                  <Link key={key} to={"/manage/" + key}>
                    <span className="symbol">
                      <Icon />
                    </span>
                    <span>
                      <b>{label}</b>
                      <small>{desc}</small>
                    </span>
                    <ChevronRight />
                  </Link>
                ))}
            </div>
          </section>
        ))}
        <small>
          매출과 알림은 매장 데이터를 사용해요. 서버 연결 전인 기능은 화면에
          미리보기로 표시해요.
        </small>
      </div>
    );
  const [, title, , , Page] = current;
  return (
    <div className="manage stack" key={page}>
      <Link className="back" to="/manage">
        <ChevronLeft />
        운영 관리
      </Link>
      <h1>{title}</h1>
      <Page />
    </div>
  );
}
