import { test, expect } from "@playwright/test";
test("모바일 설정 위치 유지, 날짜별 시간과 주문 재개", async ({ page: p }) => {
  await p.setViewportSize({ width: 360, height: 780 });
  let data: any;
  await p.route("**/v1/stores/coffee/settings", async (route) => {
    if (!data)
      data = {
        ...(await (await route.fetch()).json()),
        paused: false,
        pausedUntil: null,
        specialHours: [],
      };
    if (route.request().method() === "PUT")
      data = { ...route.request().postDataJSON(), revision: data.revision + 1 };
    await route.fulfill({ json: data });
  });
  const click = (name: string) =>
    p.getByRole("button", { name, exact: true }).click();
  const go = (name: string) =>
    p.getByRole("link", { name, exact: true }).first().click();
  await p.goto("/manager/");
  await p.getByLabel("휴대폰 번호").fill("01000000000");
  await click("인증번호 받기");
  await p.getByLabel("인증번호", { exact: true }).fill("123456");
  await click("로그인");
  await go("매장 설정");
  await expect(p.getByText("준비 중", { exact: true })).toHaveCount(2);
  for (const label of [
    "월요일 영업",
    "목요일 영업",
    "휴대폰 주문 받기",
    "현금 결제",
  ]) {
    const el = p.getByRole("switch", { name: label });
    await el.evaluate((e) => e.scrollIntoView({ block: "center" }));
    const pos = () =>
      el.evaluate((e) => [
        e.getBoundingClientRect().x,
        e.getBoundingClientRect().y,
        scrollY,
        document.body.scrollHeight,
      ]);
    const before = await pos();
    await el.click();
    await expect.poll(pos).toEqual(before);
    await el.click();
    expect(await pos()).toEqual(before);
  }
  const field = p.getByRole("combobox", { name: "처음 글자 크기" });
  await field.evaluate((e) => e.scrollIntoView({ block: "center" }));
  await field.click();
  await expect(p.getByRole("listbox")).toBeVisible();
  await p.screenshot({ path: ".local/dropdown.png" });
  await p.keyboard.press("End");
  await p.keyboard.press("Enter");
  await expect(field).toHaveText("천천히");
  await p.getByLabel("특별 영업일").fill("2030-12-25");
  await click("날짜 추가");
  await p.getByLabel("2030-12-25 1 마감").fill("14:00");
  await click("저장하기");
  await expect(p.getByText("저장했어요.")).toBeVisible();
  expect(data.specialHours[0].hours).toEqual([["09:00", "14:00"]]);
  await go("홈");
  await click("잠시 멈추기");
  const time = new Date(Date.now() + 10 * 3600000).toISOString().slice(0, 16);
  await p.getByLabel("자동 재개 시각").fill(time);
  await click("새 주문 멈추기");
  await expect(p.getByText(/중지 해제 예정/)).toBeVisible();
  expect(data.pausedUntil).toBe(new Date(time + ":00+09:00").toISOString());
  await click("다시 받기");
  await click("지금 중지 해제");
  await expect(p.getByText("잠시 멈추기")).toBeVisible();
  expect(data.pausedUntil).toBeNull();
  for (const name of [
    "홈",
    "메뉴 관리",
    "결제 관리",
    "기기 관리",
    "매장 설정",
  ]) {
    await go(name);
    await p.locator("main section").first().waitFor();
    expect(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      name,
    ).toBeTruthy();
  }
});
