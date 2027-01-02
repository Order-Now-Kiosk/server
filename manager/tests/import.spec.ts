import { test, expect } from "@playwright/test";
test("CSV 검사·저장 분리, 별칭 검사와 이탈 방지", async ({ page: p }) => {
  p.setDefaultTimeout(6000);
  const calls: string[] = [];
  const text = "itemId,name,priceWon\r\nlatte,카페라떼,4500\r\n";
  await p.route("**/items/import?*", async (route) => {
    const r = route.request(),
      dry = new URL(r.url()).searchParams.get("dryRun")!;
    calls.push(dry);
    expect(r.headers()["content-type"]).toContain("text/csv");
    expect(r.headers()["idempotency-key"]).toBeTruthy();
    expect(r.postData()).toBe(text);
    await route.fulfill({
      json: {
        added: 1,
        changed: 0,
        problems:
          calls.length === 1
            ? [{ line: 2, field: "name", message: "이름 확인" }]
            : [],
      },
    });
  });
  const btn = (name: string) => p.getByRole("button", { name, exact: true });
  const go = (name: string) =>
    p.getByRole("link", { name, exact: true }).first().click();
  await p.setViewportSize({ width: 360, height: 780 });
  await p.goto("/manager/");
  await p.getByLabel("휴대폰 번호").fill("01000000000");
  await btn("인증번호 받기").click();
  await p.getByLabel("인증번호", { exact: true }).fill("123456");
  await btn("로그인").click();
  await go("메뉴 관리");
  const row = {
    sourceKey: "category:coffee",
    sourceName: "음료",
    revision: 3,
    label: null as string | null,
    aliases: [],
    reviewStatus: "NEEDS_REVIEW",
    conflictsWith: [],
  };
  await p.route("**/easy-names", (r) => r.fulfill({ json: { labels: [row] } }));
  await p.route("**/easy-names/*", (r) => {
    const req = r.request();
    expect(req.headers()["if-match"]).toBe("3");
    expect(req.postDataJSON()).toEqual({ label: "마실 것" });
    expect(req.url()).toContain("category%3Acoffee");
    row.label = "마실 것";
    row.revision++;
    row.reviewStatus = "APPROVED";
    return r.fulfill({ json: row });
  });
  await btn("쉬운 이름").click();
  await btn("확인 필요 1").click();
  await p.getByRole("button", { name: /음료/ }).click();
  await p.getByLabel("표시할 쉬운 이름").fill("마실 것");
  await btn("이름 저장").click();
  await expect(btn("확인 필요 0")).toBeVisible();
  await btn("닫기").click();
  await btn("CSV 등록").click();
  const input = p.getByLabel("메뉴 CSV 파일"),
    select = (buffer: Buffer) =>
      input.setInputFiles({ name: "menu.csv", mimeType: "text/csv", buffer });
  await select(Buffer.alloc(65537));
  await expect(p.getByRole("alert")).toContainText("64KB");
  await select(Buffer.from([255]));
  await expect(p.getByRole("alert")).toContainText("UTF-8");
  await select(Buffer.from(text));
  await expect(p.getByRole("alert")).toContainText("2행 name");
  await expect(btn("메뉴 초안에 저장")).toHaveCount(0);
  await select(Buffer.from(text));
  await expect(btn("메뉴 초안에 저장")).toBeEnabled();
  expect(calls).toEqual(["true", "true"]);
  await p.screenshot({ path: ".local/csv.png" });
  await btn("메뉴 초안에 저장").click();
  await expect(p.getByText(/초안 저장 완료/)).toBeVisible();
  expect(calls).toEqual(["true", "true", "false"]);
  await btn("목록으로").click();
  await btn("메뉴 등록").click();
  await p.getByLabel("메뉴 이름", { exact: true }).fill("새 메뉴");
  await p.getByLabel("말로 부르는 다른 이름").fill("카드 결제");
  await expect(p.getByRole("alert")).toContainText("주문할 때");
  p.once("dialog", (d) => d.dismiss());
  await btn("닫기").click();
  await expect(p.getByRole("dialog")).toBeVisible();
  p.once("dialog", (d) => d.accept());
  await btn("닫기").click();
  await go("매장 설정");
  await p.getByLabel("음식 받는 곳").fill("수정 중");
  const leave = async (accept: boolean) => {
    const event = p.waitForEvent("dialog");
    const click = go("홈");
    const dialog = await event;
    expect(dialog.message()).toContain("저장하지 않은");
    if (accept) await dialog.accept();
    else await dialog.dismiss();
    await click;
  };
  await leave(false);
  await expect(p.getByLabel("음식 받는 곳")).toHaveValue("수정 중");
  await leave(true);
  await expect(p).toHaveURL(/home$/);
  for (const width of [360, 768, 1024]) {
    await p.setViewportSize({ width, height: 860 });
    for (const name of [
      "홈",
      "메뉴 관리",
      "화면 꾸미기",
      "매장 설정",
      "기기 관리",
      "결제 관리",
    ]) {
      await go(name);
      await expect(p).toHaveURL(
        new RegExp(
          "/" +
            (
              {
                홈: "home",
                "메뉴 관리": "menu",
                "화면 꾸미기": "editor",
                "매장 설정": "settings",
                "기기 관리": "devices",
                "결제 관리": "payments",
              } as Record<string, string>
            )[name] +
            "$",
        ),
      );
      await p.locator("main h1").first().waitFor();
      if (width === 768 && name === "메뉴 관리")
        await p.screenshot({ path: ".local/tablet-menu.png" });
      expect(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        name + " " + width,
      ).toBe(true);
    }
  }
});
