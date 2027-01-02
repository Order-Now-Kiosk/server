import { test, expect } from "@playwright/test";
test("기기 상태와 원격 요청", async ({ page: p }) => {
  test.setTimeout(60000);
  const click = (name: string) =>
    p.getByRole("button", { name, exact: true }).click();
  const kiosk = {
    deviceId: "dev_1",
    label: "입구 키오스크",
    storeId: "coffee",
    place: "출입문 왼쪽",
    kind: "KIOSK",
    appVersion: "1.4.1",
    terminalId: "T100",
    lastSeenAt: new Date().toISOString(),
    paused: false,
    problem: "PAPER_LOW",
  };
  const offline = {
    ...kiosk,
    deviceId: "dev_2",
    label: "창가 키오스크",
    place: "창가",
    terminalId: "T200",
    lastSeenAt: new Date(Date.now() - 240000).toISOString(),
    problem: "NONE",
  };
  const tablet = {
    ...kiosk,
    deviceId: "dev_3",
    label: "주방 태블릿",
    place: null,
    kind: "STAFF_TABLET",
    terminalId: null,
    problem: "NONE",
  };
  const devices = [kiosk, offline, tablet];
  const order = {
    orderId: "ord_01KDT4QZ8M0000000000000009",
    storeId: "coffee",
    revision: 2,
    status: "ACCEPTED",
    ticket: { number: 128 },
    createdAt: new Date().toISOString(),
    totalWon: 5200,
    lines: [{ name: "카페라테", quantity: 1 }],
  };
  const commands: unknown[] = [];
  await p.route("**/v1/stores/coffee/devices", (r) =>
    r.fulfill({ json: { devices } }),
  );
  await p.route("**/v1/stores/coffee/orders**", (r) =>
    r.fulfill({
      json: { orders: [order, { ...order, ticket: null, orderId: "ord_2" }] },
    }),
  );
  await p.route("**/v1/orders/" + order.orderId, (r) =>
    r.fulfill({ json: order }),
  );
  await p.route("**/v1/devices/*/commands", async (r) => {
    const req = r.request();
    expect(req.headers()["idempotency-key"]).toBeTruthy();
    commands.push([new URL(req.url()).pathname, req.postDataJSON()]);
    await new Promise((resolve) => setTimeout(resolve, 150));
    await r.fulfill({ status: 202, body: "" });
  });
  await p.route("**/v1/devices/dev_1", (r) => {
    expect(r.request().method()).toBe("PATCH");
    expect(r.request().postDataJSON()).toEqual({ paused: true });
    kiosk.paused = true;
    return r.fulfill({ json: kiosk });
  });
  await p.goto("/manager/");
  await p.getByLabel("휴대폰 번호").fill("01000000000");
  await click("인증번호 받기");
  await p.getByLabel("인증번호", { exact: true }).fill("123456");
  await click("로그인");
  await p.getByRole("link", { name: "기기 관리", exact: true }).click();
  const card = p.getByRole("region", { name: kiosk.label });
  const lost = p.getByRole("region", { name: offline.label });
  const dialog = p.getByRole("dialog");
  await expect(lost).toContainText("연결 끊김");
  await expect(card).toContainText("용지 부족");
  await expect(
    p.getByRole("region", { name: tablet.label }).getByRole("switch"),
  ).toHaveCount(0);
  await card.locator("summary").click();
  await expect(card).toContainText("1.4.1");
  await expect(card).toContainText("T100");
  await p.screenshot({ path: ".local/devices-wide.png" });
  await click("점검 필요 2대");
  await expect(p.locator(".device-card")).toHaveCount(2);
  await lost.getByText("화면 다시 켜기").click();
  await expect(dialog).toContainText("2분");
  await click("화면 다시 켜기 요청");
  await expect(p.getByRole("status")).toContainText("화면 재시작 요청을 접수");
  const toggle = card.getByRole("switch");
  await toggle.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const position = () =>
    toggle.evaluate((el) => [
      el.getBoundingClientRect().x,
      el.getBoundingClientRect().y,
      scrollY,
    ]);
  const before = await position();
  await toggle.click();
  await expect(dialog).toContainText("마지막 기기");
  await click("새 주문 중지 요청");
  await expect(card.getByRole("switch")).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await expect(dialog).toHaveCount(0);
  expect(await position()).toEqual(before);
  await click("주문 중지 1대");
  await expect(p.locator(".device-card")).toHaveCount(1);
  await p.setViewportSize({ width: 390, height: 844 });
  await click("번호표 다시 뽑기");
  await dialog.getByLabel("주문 번호 또는 ID").fill("999");
  await expect(dialog).toContainText("번호표가 없어요");
  await dialog.getByLabel("주문 번호 또는 ID").fill("128");
  await expect(dialog.locator(".ticket-options button")).toHaveCount(1);
  await dialog.locator(".ticket-options button").click();
  await p.screenshot({ path: ".local/devices-reprint.png" });
  order.revision++;
  await click("128번 재출력 요청");
  await expect(dialog).toContainText("주문 상태가 달라졌어요");
  expect(commands).toHaveLength(1);
  await click("취소");
  await click("번호표 다시 뽑기");
  await dialog.locator(".ticket-options button").click();
  await dialog.getByText("128번 재출력 요청").evaluate((b) => {
    (b as HTMLElement).click();
    (b as HTMLElement).click();
  });
  await expect(p.getByRole("status")).toContainText("128번 재출력 요청을 접수");
  expect(commands).toEqual([
    ["/v1/devices/dev_2/commands", { type: "RESTART" }],
    ["/v1/devices/dev_1/commands", { type: "REPRINT", orderId: order.orderId }],
  ]);
  kiosk.problem = "NONE";
  await click("상태 새로고침");
  await expect(card).toContainText("연결됨");
  await expect(card).toContainText("새 주문 중지됨");
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true);
  await p.route("**/v1/devices/*/commands", (route) =>
    route.abort("connectionreset"),
  );
  await click("화면 다시 켜기");
  await click("화면 다시 켜기 요청");
  await expect(dialog).toContainText("응답을 받지 못했어요");
  await expect(
    dialog.getByRole("button", { name: "화면 다시 켜기 요청" }),
  ).toBeDisabled();
});
