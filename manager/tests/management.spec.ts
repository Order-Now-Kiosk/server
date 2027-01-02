import { test, expect } from "@playwright/test";
test("운영 관리, 기본정보 저장과 나머지 미리보기", async ({ page: p }) => {
  test.setTimeout(90000);
  p.setDefaultTimeout(5000);
  const errors: string[] = [],
    writes: string[] = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("request", (r) => {
    if (
      r.method() !== "GET" &&
      r.url().includes("/v1/") &&
      !r.url().includes("/auth/")
    )
      writes.push(r.url());
  });
  let profile = {
    name: "모은커피",
    branch: "시청점",
    phone: null,
    businessNo: "111-11-11111",
    address: null,
    addressDetail: null,
    lat: null,
    lng: null,
    revision: 7,
  };
  const puts: { match: string | undefined; body: typeof profile }[] = [];
  await p.route("**/accepting", (r) =>
    r.fulfill({
      json: {
        open: false,
        reason: "CLOSED_DATE",
        nextOpenAt: "2027-02-02T23:30:00Z",
      },
    }),
  );
  await p.route("**/profile", (r) => {
    const req = r.request();
    if (req.method() === "PUT") {
      const body = req.postDataJSON();
      puts.push({ match: req.headers()["if-match"], body });
      if (puts.length === 1)
        return r.fulfill({
          status: 400,
          json: {
            code: "INVALID_REQUEST",
            errors: [
              { field: "businessNo", message: "번호를 확인하세요" },
              { field: "phone", message: "전화번호 오류" },
            ],
          },
        });
      if (puts.length === 2) {
        profile = { ...profile, revision: 8 };
        return r.fulfill({
          status: 409,
          json: { code: "DRAFT_CHANGED", currentRevision: 8 },
        });
      }
      profile = { ...body, revision: 9 };
    }
    return r.fulfill({ json: profile });
  });
  await p.route("**/reports/daily?*", (r) => {
    const day = new URL(r.request().url()).searchParams.get("businessDate")!,
      n = (Number(day.slice(-2)) % 7) + 1;
    return r.fulfill({
      json: {
        businessDate: day,
        cardWon: n * 45000,
        cashWon: 27000,
        refundedWon: 7500,
        orders: n * 6,
        cancelled: 1,
        helpRequests: 3,
        averageOrderSec: 67,
      },
    });
  });
  await p.route("**/payments/unresolved", (r) =>
    r.fulfill({
      json: {
        attempts: [],
        conflicts: [],
        failedRefunds: [],
        unaccepted: [
          {
            orderId: "test",
            ticket: { number: 128 },
            totalWon: 7500,
            createdAt: new Date().toISOString(),
          },
        ],
      },
    }),
  );
  const link = (name: string) =>
    p.getByRole("link", { name, exact: true }).first().click();
  const btn = (name: string) =>
    p.getByRole("button", { name, exact: true }).first();
  const shot = async (name: string) => {
    await p.screenshot({ path: ".local/ops-" + name + ".png" });
    expect(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      name,
    ).toBeTruthy();
  };
  await p.setViewportSize({ width: 360, height: 800 });
  await p.goto("/manager/");
  await p.getByLabel("휴대폰 번호").fill("01000000000");
  await btn("인증번호 받기").click();
  await p.getByLabel("인증번호", { exact: true }).fill("123456");
  await btn("로그인").click();
  await expect(p.getByText("오늘은 쉬는 날이에요")).toBeVisible();
  await expect(p.getByText(/다음 접수 예정.*2월 3일.*08:30/)).toBeVisible();
  const open = async (title: string) => {
    await link("운영 관리");
    await p.locator(".hub-links a").filter({ hasText: title }).click();
    await p.getByRole("heading", { name: title, exact: true }).waitFor();
  };
  await link("운영 관리");
  await p.locator(".hub-links").first().waitFor();
  await shot("hub");
  await open("매출·운영 통계");
  await expect(p.locator(".figure")).toContainText("원");
  await shot("stats");
  await btn("주문 수").click();
  await expect(p.locator(".figure")).toContainText("건");
  await p.locator(".bars button").first().click();
  const day = (await p
    .locator(".bars button")
    .first()
    .getAttribute("aria-label"))!.split(" ")[0];
  await p.getByText("결제 내역 보기 ›").click();
  await expect(p.getByLabel("영업일", { exact: true })).toHaveValue(day);
  await open("알림센터");
  await shot("alerts");
  await btn("모두 읽음").click();
  await btn("안 읽음").click();
  await expect(p.getByText("표시할 알림이 없어요")).toBeVisible();
  await open("매장 기본정보");
  await expect(p.getByLabel("지점명")).toHaveValue("시청점");
  await p.getByLabel("지점명").fill("역삼점");
  await p.getByLabel("사업자등록번호").fill("1");
  await expect(btn("기본정보 저장")).toBeDisabled();
  await p.getByLabel("사업자등록번호").fill("123-45-67890");
  await expect(p.getByText(/지난 주문의 영수증/)).toBeVisible();
  await shot("profile");
  await btn("기본정보 저장").click();
  await expect(p.getByText("번호를 확인하세요", { exact: true })).toBeVisible();
  await expect(p.getByText("전화번호 오류", { exact: true })).toBeVisible();
  await p.getByLabel("매장 전화번호").fill("1588-1234");
  await btn("기본정보 저장").click();
  await expect(btn("최신 정보 불러오기")).toBeVisible();
  await expect(p.getByLabel("지점명")).toHaveValue("역삼점");
  p.once("dialog", (d) => d.accept());
  await btn("최신 정보 불러오기").click();
  await expect(p.getByLabel("지점명")).toHaveValue("시청점");
  await p.getByLabel("지점명").fill("역삼점");
  await p.getByText("위치 좌표 (선택)").click();
  await p.getByLabel("위도", { exact: true }).fill("0");
  await expect(btn("기본정보 저장")).toBeDisabled();
  await p.getByLabel("경도", { exact: true }).fill("127");

  await btn("기본정보 저장").click();
  await expect(p.getByText("매장 정보를 저장했어요.")).toBeVisible();
  expect(puts.map((x) => x.match)).toEqual(["7", "7", "8"]);
  expect(puts[2].body).toEqual({
    ...profile,
    revision: 8,
    lat: 0,
    lng: 127,
    branch: "역삼점",
    address: null,
    phone: null,
  });
  await open("비활성 직원");
  await expect(p.getByText(/010-\*+/)).toHaveCount(0);
  await btn("직원 복구").click();
  await p.getByRole("combobox", { name: "복구할 권한" }).click();
  await p.getByRole("option", { name: "매니저" }).click();
  await btn("미리보기에서 복구").click();
  await expect(p.getByText("김다온 · 매니저")).toBeVisible();
  await open("로그인 기기");
  await shot("sessions");
  await btn("다른 기기 모두 로그아웃").click();
  await btn("종료 미리보기").click();
  await expect(p.getByText("다른 접속이 없어요")).toBeVisible();
  await open("연동 품절 관리");
  await btn("연결 추가").click();
  await p.getByRole("combobox", { name: "기준 메뉴" }).click();
  await p.getByRole("option").nth(1).click();
  await p.getByRole("checkbox").first().check();
  await shot("link");
  await btn("미리보기에 연결").click();
  await expect(btn("게시된 연결로 초기화")).toBeVisible();
  await open("메뉴판 변경 이력");
  await btn("이전 버전 복원").click();
  await btn("초안 복원 미리보기").click();
  await btn("예시 초안에 복원").click();
  await expect(p.getByText(/예시 초안에 버전/)).toBeVisible();
  await open("작업 기록");
  await p.getByLabel("작업 검색").fill("김다온");
  await shot("audit");
  await p.getByRole("button", { name: /김다온 복구/ }).click();
  await expect(p.getByRole("dialog")).toContainText("매니저");
  await btn("닫기").click();
  for (const width of [320, 390, 768, 1280]) {
    await p.setViewportSize({ width, height: 900 });
    await link("운영 관리");
    await p.locator(".hub-links").first().waitFor();
    await shot(width + "-hub");
    for (const [i, name] of [
      "매출·운영 통계",
      "알림센터",
      "메뉴판 변경 이력",
      "연동 품절 관리",
      "매장 기본정보",
      "비활성 직원",
      "로그인 기기",
      "작업 기록",
    ].entries()) {
      await open(name);
      if (i === 0) await expect(p.locator(".figure")).toContainText("원");
      await shot(width + "-" + i);
      if (i === 2) {
        await btn("이전 버전 복원").click();
        await shot(width + "-versions");
      }
    }
  }
  await open("매출·운영 통계");
  let fail = true;
  await p.route("**/reports/daily?*", (r) => {
    if (fail) {
      fail = false;
      return r.fulfill({ status: 503, json: { message: "일시 오류" } });
    }
    return r.fallback();
  });
  await btn("이전 7일").click();
  await expect(p.locator(".figure")).toContainText("합계 확인 필요");
  await btn("다시 불러오기").click();
  await expect(p.locator(".figure")).toContainText("원");
  await open("매장 기본정보");
  await expect(p.getByLabel("지점명")).toHaveValue("역삼점");
  await p.getByLabel("지점명").fill("수정 중");
  const dialog = p.waitForEvent("dialog");
  const click = p.locator(".back").click();
  await (await dialog).dismiss();
  await click;
  await expect(p.getByLabel("지점명")).toHaveValue("수정 중");
  expect(errors).toEqual([]);
  expect(writes).toEqual(Array(3).fill(expect.stringMatching(/\/profile$/)));
});
