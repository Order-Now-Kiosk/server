import { choose } from "./choose";
import { test, expect } from "@playwright/test";
test("매장 전환과 관리 API", async ({ page: p }) => {
  test.setTimeout(90000);
  p.setDefaultTimeout(7000);
  const errors: string[] = [];
  const mockAccepting = () =>
    p.route("**/accepting", (r) =>
      r.fulfill({ json: { open: true, reason: null, nextOpenAt: null } }),
    );
  await mockAccepting();
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("response", (r) => {
    if (r.status() >= 400) console.log(r.status(), r.url());
  });
  p.on("console", (m) => {
    if (["error", "warning"].includes(m.type()))
      errors.push(m.text().slice(0, 150));
  });
  await p.setViewportSize({ width: 1440, height: 930 });
  const click = (name: string) =>
    p.getByRole("button", { name, exact: true }).first().click();
  const go = (name: string) =>
    p.getByRole("link", { name, exact: true }).first().click();
  const shot = async (name: string) => {
    await p.waitForTimeout(300);
    console.log(name, (await p.locator("body").innerText()).slice(-105));
    await p.screenshot({ path: ".local/" + name + ".png" });
    expect(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBeTruthy();
  };
  p.on("dialog", (d) => d.accept());
  await p.goto("/manager/");
  await expect(p.locator("img.logo").first()).toHaveAttribute(
    "src",
    "/manager/assets/ordernow.svg",
  );
  await expect(p.locator('link[rel="icon"]')).toHaveAttribute(
    "href",
    "/manager/favicon.svg",
  );
  await p.evaluate(() => document.fonts.ready.then(() => true));
  expect(
    await p.evaluate(() =>
      Array.from(document.fonts).some(
        (f) => f.family === "Pretendard" && f.status === "loaded",
      ),
    ),
  ).toBe(true);
  await expect(p).toHaveTitle("Order Now 매장 관리");
  await p.getByLabel("휴대폰 번호").waitFor();
  expect(
    await p.evaluate(() =>
      performance
        .getEntriesByType("resource")
        .map((r) => new URL(r.name).pathname),
    ),
  ).toContain("/manager/assets/font/PretendardVariable.woff2");
  await shot("login");
  await p.getByLabel("휴대폰 번호").fill("01000000000");
  await click("인증번호 받기");
  await p.getByLabel("인증번호", { exact: true }).fill("123456");
  await click("로그인");
  await expect(
    p.getByRole("heading", { name: "모은커피 시청점" }),
  ).toBeVisible();
  await shot("home");
  await choose(p.getByLabel("매장 선택"), "burger");
  await expect(
    p.getByRole("heading", { name: "모은버거 강남역점" }),
  ).toBeVisible();
  await choose(p.getByLabel("매장 선택"), "coffee");
  await go("메뉴 관리");
  await p.getByRole("switch").first().waitFor();
  await expect(p).toHaveURL(/\/manager\/menu$/);
  await expect(p.locator(".open img").first()).toHaveJSProperty(
    "complete",
    true,
  );
  expect(
    await p
      .locator(".open img")
      .first()
      .evaluate((el) => (el as HTMLImageElement).naturalWidth),
  ).toBeGreaterThan(0);
  await shot("menu");
  const sw = p.getByRole("switch").first(),
    was = await sw.getAttribute("aria-checked");
  await sw.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const stockPosition = () =>
    sw.evaluate((el) => [
      el.getBoundingClientRect().x,
      el.getBoundingClientRect().y,
      scrollY,
    ]);
  const origin = await stockPosition();
  await sw.click();
  await expect(sw).not.toHaveAttribute("aria-checked", was!);
  expect(await stockPosition()).toEqual(origin);
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", was!);
  await p.locator(".open").first().click();
  await p.getByLabel("가격 (원)").fill("3600");
  await click("초안 저장");
  await click("손님 화면에 내보내기");
  await click("확인하고 내보내기");
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await click("메뉴 등록");
  await p.getByLabel("메뉴 이름", { exact: true }).fill("테스트 메뉴");
  await p.getByLabel("가격 (원)").fill("1200");
  await p
    .locator("dialog input[type=checkbox], [role=dialog] input[type=checkbox]")
    .first()
    .check();
  await click("초안 저장");
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await expect(p.getByText("테스트 메뉴", { exact: true })).toBeVisible();
  await click("옵션 관리");
  await click("옵션 그룹 등록");
  await p.getByLabel("그룹 이름").fill("시럽 종류");
  await p.getByLabel("최소 선택 수").fill("1");
  await p
    .getByRole("textbox", { name: "선택지 1", exact: true })
    .fill("바닐라 시럽");
  await p.getByLabel("추가 금액 (원)").fill("500");
  await click("선택지 추가");
  await p
    .getByRole("textbox", { name: "선택지 2", exact: true })
    .fill("바닐라 시럽");
  await expect(p.getByText("선택지 이름이 겹쳐요.")).toBeVisible();
  await p.getByRole("button", { name: "선택지 빼기" }).last().click();
  await click("옵션 초안 저장");
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await click("시럽 종류 그룹 수정");
  await expect(p.getByLabel("추가 금액 (원)")).toHaveValue("500");
  await p.getByLabel("추가 금액 (원)").fill("600");
  await click("옵션 초안 저장");
  await click("메뉴 목록");
  await p.locator(".open").filter({ hasText: "테스트 메뉴" }).click();
  await p.getByLabel("시럽 종류", { exact: true }).check();
  await click("초안 저장");
  await click("손님 화면에 내보내기");
  await expect(p.getByText(/옵션 변경 · 시럽 종류/)).toContainText("600원");
  await click("확인하고 내보내기");
  await click("옵션 관리");
  const syrup = p.getByRole("switch", { name: "시럽 종류 바닐라 시럽 판매" });
  await syrup.click();
  await expect(syrup).toHaveAttribute("aria-checked", "false");
  await click("메뉴 목록");
  await click("시럽 종류 필수 옵션 품절 · 옵션 보기");
  await syrup.click();
  await expect(syrup).toHaveAttribute("aria-checked", "true");
  await p.setViewportSize({ width: 390, height: 844 });
  await click("시럽 종류 그룹 수정");
  await shot("option-editor");
  await click("닫기");
  await p.setViewportSize({ width: 1440, height: 930 });
  await click("메뉴 목록");
  await p.locator(".open").filter({ hasText: "테스트 메뉴" }).click();
  await p.getByLabel("가격 (원)").fill("120");
  await click("초안 저장");
  await click("손님 화면에 내보내기");
  await click("가격 수정");
  await p.getByLabel("가격 (원)").fill("1200");
  await click("초안 저장");
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await p.unroute("**/accepting");
  await checkPhotos(p);
  await mockAccepting();
  await go("화면 꾸미기");
  await p.locator(".screen").waitFor();
  await shot("editor");
  await click("대기 화면");
  const poster = p.getByLabel("포스터 제목");
  const oldTitle = await poster.inputValue();
  await poster.fill("1234567890");
  await expect(p.getByRole("button", { name: "초안 저장" })).toBeDisabled();
  await poster.fill("따뜻한 커피\n한 잔 어때요?");
  await expect(p.locator(".poster h1")).toContainText("따뜻한 커피");
  await p.locator(".screen").screenshot({ path: ".local/idle.png" });
  await p.locator(".screen").getByRole("button", { name: "먹고 가기" }).click();
  await click("대기 화면");
  await expect(poster).toHaveValue("따뜻한 커피\n한 잔 어때요?");
  await click("변경 취소");
  await expect(poster).toHaveValue(oldTitle);
  await poster.fill("따뜻한 커피");
  await click("메뉴 화면");
  const screen = p.locator(".screen");
  const tpl = p.getByRole("combobox", { name: "메뉴 배치", exact: true });
  const initial = (await tpl.getAttribute("data-value"))!;
  const mode = p.getByRole("combobox", { name: "글자 크기", exact: true });
  await choose(tpl, "top");
  await expect(screen.locator(".tabs button").first()).toBeVisible();
  await screen.locator(".tabs button").nth(1).click();
  await expect(screen.locator(".tabs button").nth(1)).toHaveClass("on");
  for (const [name, cols] of [
    ["top", 4],
    ["side", 3],
    ["list", 1],
  ] as const) {
    await choose(tpl, name);
    await expect(screen.locator("#grid")).toHaveCSS(
      "grid-template-columns",
      new RegExp("^([^ ]+ ){" + (cols - 1) + "}[^ ]+$"),
    );
    await screen.screenshot({ path: ".local/menu-" + name + ".png" });
  }
  await choose(tpl, initial);
  for (const level of ["2", "3", "4", "1"]) {
    await choose(mode, level);
    await expect(screen.locator(".l" + level)).toHaveCount(1);
    await expect(screen.locator("#grid button").first()).toBeVisible();
    if (level === "4") {
      await screen.locator("#pager button").last().click();
      await expect(screen.locator("#pager button").first()).toBeEnabled();
    }
  }
  await p.setViewportSize({ width: 390, height: 844 });
  await screen
    .locator(".util [type=button]")
    .filter({ hasText: "화면 낮추기" })
    .click();
  await expect(screen.locator(".k.low")).toHaveCount(1);
  await expect(screen.locator(".banner")).toHaveCount(0);
  await screen.getByRole("button", { name: "원래대로" }).click();
  await screen.getByRole("button", { name: "검은 바탕" }).click();
  await expect(screen.locator(".k.hc")).toHaveCount(1);
  await screen.getByRole("button", { name: "검은 바탕" }).click();
  await shot("mobile-preview");
  await p.setViewportSize({ width: 1440, height: 930 });
  const banners = screen.locator(".banner");
  const n = await banners.count();
  await click("광고 배너 추가");
  await expect(p.getByRole("button", { name: "초안 저장" })).toBeDisabled();
  await p.getByLabel("문구", { exact: true }).last().fill("오늘의 추천");
  const connected = p.getByRole("combobox", { name: "연결 메뉴" }).last();
  await choose(connected, { index: 2 });
  await choose(p.getByRole("combobox", { name: "배너 크기" }).last(), "s");
  await expect(banners).toHaveCount(n + 1);
  await expect(banners.last()).toHaveClass(/\bs\b/);
  await choose(connected, { index: 2 });
  await expect(banners.last()).toContainText("오늘의 추천");
  await p.getByRole("button", { name: "배너 지우기" }).last().click();
  await expect(banners).toHaveCount(n);
  await click("추천 메뉴 추가");
  const cards = screen.locator(".pick .card");
  await expect(cards).toHaveCount(3);
  await click("추천 영역 삭제");
  await expect(cards).toHaveCount(0);
  await click("추천 메뉴 추가");
  await choose(p.getByRole("combobox", { name: "직접 고르기" }), { index: 1 });
  await expect(cards).toHaveCount(1);
  const more = p.getByRole("combobox", { name: "추천에 더하기" });
  await choose(more, { index: 1 });
  await choose(more, { index: 1 });
  await expect(more).toHaveCount(0);
  const names = await cards.locator("span b").allTextContents();
  await click("추천 2 위로");
  await expect(cards.nth(0)).toContainText(names[1]);
  await click("추천 3 빼기");
  await expect(cards).toHaveCount(2);
  await choose(mode, "2");
  await expect(cards).toHaveCount(0);
  await choose(mode, "1");
  await screen.screenshot({ path: ".local/picks.png" });
  await click("안내 문구 추가");
  const firstNote = p.getByLabel("안내 1", { exact: true });
  await expect(firstNote).toBeFocused();
  await firstNote.fill("테스트 안내");
  await click("안내 문구 추가");
  await expect(
    p.getByRole("button", { name: "안내 문구 추가" }),
  ).toBeDisabled();
  const secondNote = p.getByLabel("안내 2", { exact: true });
  await secondNote.fill("포장 주문은 오른쪽에서 받으세요");
  await expect(screen.locator(".notice")).toHaveCount(2);
  await click("대기 화면");
  const notice = screen.locator(".notice.big1");
  await expect(notice).toHaveText("테스트 안내");
  await firstNote.fill("  ");
  await expect(notice).toContainText("포장 주문");
  await firstNote.fill("테스트 안내");
  await p.locator(".notice-line summary").last().click();
  await click("안내 2 위로");
  await expect(notice).toContainText("포장 주문");
  await p.setViewportSize({ width: 390, height: 844 });
  await p.locator(".notice-editor").scrollIntoViewIfNeeded();
  await shot("notice-edit");
  await p.setViewportSize({ width: 1440, height: 930 });
  await click("안내 1 삭제");
  await expect(notice).toHaveText("테스트 안내");
  await click("메뉴 화면");
  await click("안내 수정");
  await expect(firstNote).toBeFocused();
  await click("초안 저장");
  await expect(p.getByText("서버에 반영했어요.")).toBeVisible();
  await click("손님 화면에 내보내기");
  await expect(p.getByText("서버에 반영했어요.")).toBeVisible();
  await click("대기 화면");
  await expect(poster).toHaveValue("따뜻한 커피");
  await click("메뉴 화면");
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText(names[1]);
  const writes: string[] = [];
  const watch = (req: import("@playwright/test").Request) => {
    if (!["GET", "OPTIONS", "HEAD"].includes(req.method()))
      writes.push(req.url());
  };
  p.on("request", watch);
  await click("주문 확인 화면");
  await choose(mode, "1");
  await expect(p.locator(".notice-editor")).toBeHidden();
  const example = p.getByRole("combobox", { name: "예시 메뉴" });
  await choose(example, { index: 1 });
  await choose(example, { index: 0 });
  await expect(screen.locator(".qty button").first()).toHaveText("−");
  await click("하나 빼기");
  await expect(screen.getByText("담은 메뉴가 없어요")).toBeVisible();
  await click("다시 담기");
  await click("하나 더");
  await click("포장으로 바꾸기");
  await expect(screen.locator(".tt")).toContainText("포장 · 2개");
  const amount = await screen.locator(".tt .price").innerText();
  await screen.screenshot({ path: ".local/review.png" });
  await click("결제하기");
  await expect(screen.locator(".tt .price")).toHaveText(amount);
  await screen.screenshot({ path: ".local/pay.png" });
  await screen.locator(".wide.cash").click();
  await expect(screen.locator(".safe")).toContainText(amount);
  await click("결제 완료로 가정하기");
  await expect(screen.locator(".done")).toContainText(
    "번호는 번호표에도 있어요.",
  );
  await expect(
    p.getByRole("button", { name: "주문 완료 화면" }),
  ).toHaveAttribute("aria-pressed", "true");
  await click("결제 화면");
  await click("이전");
  await choose(mode, "4");
  await click("아니요, 결제할게요");
  await screen.screenshot({ path: ".local/pay-big.png" });
  await screen.locator(".payc").click();
  await expect(screen.locator(".amt")).toContainText(amount);
  await click("결제 완료로 가정하기");
  await expect(screen.locator(".done")).toContainText("포장 주문이 들어갔어요");
  await expect(screen.locator(".no b")).toHaveText("128");
  await screen.screenshot({ path: ".local/done.png" });
  await click("마치기");
  await expect(screen.locator(".idle")).toBeVisible();
  await p.setViewportSize({ width: 390, height: 844 });
  await click("결제 화면");
  await choose(mode, "2");
  await screen.locator(".wide").first().click();
  await shot("card-mobile");
  await click("다른 방법으로 낼게요");
  await choose(mode, "3");
  await click("주문 완료 화면");
  await expect(screen.locator(".done")).toContainText("주문이 들어갔어요");
  await p.setViewportSize({ width: 1440, height: 930 });
  await click("마치기");
  await screen.getByRole("button", { name: "포장하기" }).click();
  await choose(mode, "1");
  await choose(tpl, "top");
  const products = screen.locator("#grid button:enabled");
  const add = screen.locator(".of .cta");
  await products.first().click();
  await screen.screenshot({ path: ".local/order-options.png" });
  await add.click();
  await products.first().click();
  await add.click();
  await expect(screen.locator(".li")).toHaveCount(1);
  await expect(screen.locator(".li .qty span")).toHaveText("2");
  await products.first().click();
  await screen
    .locator(".og")
    .first()
    .locator("button[aria-pressed=false]:enabled")
    .first()
    .click();
  await add.click();
  await expect(screen.locator(".li")).toHaveCount(2);
  await products.nth(1).click();
  await add.click();
  await expect(screen.locator(".li")).toHaveCount(3);
  const sum = await screen.locator(".sum .price").innerText();
  await screen.screenshot({ path: ".local/order-cart.png" });
  await choose(tpl, "side");
  await expect(screen.locator(".strip .it")).toHaveCount(3);
  await screen.locator("#cart .cta").click();
  await expect(screen.locator(".rv .ln")).toHaveCount(3);
  await expect(screen.locator(".tt")).toContainText("포장 · 4개");
  await screen.locator(".fix").first().click();
  await screen.locator(".of .ghost").click();
  await expect(screen.locator(".tt .price")).toHaveText(sum);
  await screen.screenshot({ path: ".local/order-review.png" });
  await screen.locator(".fix").nth(1).click();
  await screen
    .locator(".og")
    .first()
    .getByRole("button", { name: "아이스" })
    .click();
  await add.click();
  await expect(screen.locator(".rv .ln")).toHaveCount(2);
  await expect(screen.locator(".rv .qty span").first()).toHaveText("3");
  await click("결제하기");
  await expect(screen.locator(".tt .price")).toHaveText(sum);
  await screen.locator(".wide").first().click();
  await click("결제 완료로 가정하기");
  await click("마치기");
  await screen.getByRole("button", { name: "먹고 가기" }).click();
  await choose(mode, "1");
  await expect(screen.locator("#cart .cta")).toBeDisabled();
  await choose(mode, "4");
  await products.first().click();
  await screen.screenshot({ path: ".local/order-slow.png" });
  await add.click();
  await expect(screen.locator(".rv .ln")).toHaveCount(1);
  await click("네, 더 고를래요");
  await choose(mode, "1");
  await choose(tpl, initial);
  p.off("request", watch);
  expect(writes).toEqual([]);
  // Route interception changes upload headers in Chromium. Enable it after checkPhotos.
  await p.route("**/ai-key", (r) =>
    r.fulfill({ json: { registered: false, last4: null, updatedAt: null } }),
  );
  await go("매장 설정");
  await p.getByLabel("음식 받는 곳").fill("1번 창구");
  await click("저장하기");
  await expect(p.getByText("저장했어요.")).toBeVisible();
  await go("결제 관리");
  await expect(p.getByText("영업일 결제 내역")).toBeVisible();
  await go("기기 관리");
  await click("기기 넣기");
  await p.getByLabel("기기 이름").fill("키오스크 1");
  await p.getByLabel("단말기 번호").fill("T123");
  await click("번호 받기");
  await expect(p.locator(".code")).toHaveText(/\d{4} \d{4}/);
  await p.setViewportSize({ width: 402, height: 873 });
  await go("홈");
  await shot("mobile");
  await go("메뉴 관리");
  await expect(p.getByRole("button", { name: "옵션 관리" })).toBeInViewport({
    ratio: 1,
  });
  await shot("small-menu");
  await click("로그아웃");
  await expect(p.getByLabel("휴대폰 번호")).toBeVisible();
  const direct = await p.goto("/manager/menu");
  expect(direct?.ok()).toBe(true);
  await p.reload();
  await expect(p.getByLabel("휴대폰 번호")).toBeVisible();
  expect(errors).toEqual([]);
});

async function checkPhotos(p: import("@playwright/test").Page) {
  const click = (name: string) =>
    p.getByRole("button", { name, exact: true }).first().click();
  const menu = p.locator(".open").first();
  const picker = p.getByLabel("메뉴 사진");
  const picture = p.locator(".photo-edit img");
  const saving = p.getByRole("button", { name: "초안 저장", exact: true });
  const file = async (type: string, opaque = false) => {
    const base64 = await p.evaluate(
      ({ type, opaque }) => {
        const c = document.createElement("canvas");
        c.width = 1200;
        c.height = 800;
        const ctx = c.getContext("2d")!;
        ctx.fillStyle = "#bb7822";
        ctx.fillRect(0, 0, opaque ? 1200 : 700, 800);
        return c.toDataURL(type).split(",")[1];
      },
      { type, opaque },
    );
    return {
      name: type === "image/png" ? "cup.png" : "cup.webp",
      mimeType: type,
      buffer: Buffer.from(base64, "base64"),
    };
  };
  await menu.click();
  const old = await picture.getAttribute("src");
  expect(old).toBeTruthy();
  await picker.setInputFiles("public/assets/food/latte.png");
  await expect(p.getByText(/긴 변이 1,200px/)).toBeVisible();
  await expect(saving).toBeDisabled();
  await picker.setInputFiles({
    name: "bad.png",
    mimeType: "image/png",
    buffer: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  });
  await expect(p.getByText(/사진을 읽지 못/)).toBeVisible();
  await picker.setInputFiles(await file("image/png", true));
  await expect(p.getByText(/배경은 투명하고/)).toBeVisible();
  await click("선택 취소");
  await expect(picture).toHaveAttribute("src", old!);
  const png = await file("image/png");
  await picker.setInputFiles(png);
  await p.getByLabel(/컵 높이/).fill("128");
  await p.setViewportSize({ width: 390, height: 844 });
  await p.locator(".photo-edit").scrollIntoViewIfNeeded();
  await p.screenshot({ path: ".local/photo-edit.png" });
  await expect(p.locator(".photo-edit")).toHaveJSProperty(
    "scrollWidth",
    await p.locator(".photo-edit").evaluate((e) => e.clientWidth),
  );
  await p.route(
    "**/v1/photos/*/complete",
    async (route) => {
      const res = await route.fetch();
      await route.fulfill({
        response: res,
        json: {
          ...(await res.json()),
          status: "REJECTED",
          rejectReason: "검사 거절",
        },
      });
    },
    { times: 1 },
  );
  await click("사진 올리기");
  await expect(p.getByText("검사 거절")).toBeVisible();
  await click("선택 취소");
  await expect(picture).toHaveAttribute("src", old!);
  await picker.setInputFiles(await file("image/webp"));
  await click("사진 올리기");
  await p.getByText(/서버에서 사진을 확인/).waitFor();
  await click("선택 취소");
  await expect(picture).toHaveAttribute("src", old!);
  await picker.setInputFiles(png);
  await p.getByLabel(/컵 높이/).fill("128");
  const sent = p.waitForRequest(
    (r) => r.method() === "PUT" && r.url().includes("/__dummy/uploads/"),
  );
  await click("사진 올리기");
  const put = await sent;
  expect(put.headers().authorization).toBeUndefined();
  expect(await put.headerValue("content-length")).toBe(
    String(png.buffer.length),
  );
  expect(put.headers()["content-type"]).toBe("image/png");
  await expect(p.getByText(/사진을 올렸어요/)).toBeVisible({ timeout: 10000 });
  await expect(picture).toHaveAttribute("src", /^data:image/);
  await click("초안 저장");
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await p.setViewportSize({ width: 1440, height: 930 });
  await expect(menu.locator("img")).toHaveAttribute("src", /^data:image/);
  await click("손님 화면에 내보내기");
  await expect(p.getByText(/사진 변경/)).toBeVisible();
  await click("확인하고 내보내기");
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await menu.click();
  await click("사진 제거");
  await expect(picture).toHaveCount(0);
  await click("사진 되돌리기");
  await expect(picture).toHaveAttribute("src", /^data:image/);
  await click("사진 제거");
  await click("초안 저장");
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await expect(menu.locator("img")).toHaveCount(0);
}
