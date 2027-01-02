import { choose } from "./choose";
import { test, expect } from "@playwright/test";
test("전액 환불, PIN 오류, 현금 반환과 처리 상태 확인", async ({ page: p }) => {
  test.setTimeout(60000);
  const click = (name: string) =>
    p.getByRole("button", { name, exact: true }).click();
  const orderId = "ord_01KDT4QZ8M0000000000000009",
    attemptId = "att_01KDT4QZ8M0000000000000001",
    refundId = "ref_01KDT4QZ8M0000000000000001";
  const createdAt = "2027-01-02T03:00:00.000Z";
  const refund = {
    refundId,
    attemptId,
    orderId,
    amountWon: 4500,
    reason: "CUSTOMER_REQUEST",
    createdAt,
    status: "PENDING",
    finishedAt: null,
  };
  const o = {
    orderId,
    storeId: "coffee",
    storeLabel: "모은커피 시청점",
    createdAt,
    ticket: { number: 128 },
    lines: [
      {
        lineNo: 1,
        name: "카페라테",
        quantity: 1,
        lineAmountWon: 4500,
        optionLabels: ["아이스"],
      },
    ],
    status: "ACCEPTED",
    revision: 1,
    totalWon: 4500,
    payment: {
      orderId,
      attemptId,
      status: "SUCCEEDED",
      method: "CASH",
      amountWon: 4500,
    },
    refund: null as typeof refund | null,
  };
  let calls = 0,
    returned = 0;
  const keys = new Set<string>();
  await p.route("**/v1/stores/coffee/orders**", (route) =>
    route.fulfill({ json: { orders: [o] } }),
  );
  await p.route("**/v1/stores/coffee/payments/unresolved", (route) =>
    route.fulfill({
      json: {
        attempts: [],
        conflicts: [],
        unaccepted: [],
        failedRefunds: o.refund ? [o.refund] : [],
      },
    }),
  );
  await p.route("**/v1/orders/" + orderId, (route) =>
    route.fulfill({ json: o }),
  );
  await p.route("**/v1/orders/*/refunds", async (route) => {
    const req = route.request(),
      body = req.postDataJSON();
    expect(req.method()).toBe("POST");
    expect(req.url()).toContain(orderId);
    expect(body).toMatchObject({
      attemptId,
      amountWon: 4500,
      reason: "CUSTOMER_REQUEST",
    });
    expect(req.headers()["idempotency-key"]).toBeTruthy();
    keys.add(req.headers()["idempotency-key"]);
    calls++;
    if (calls === 1)
      return route.fulfill({ status: 401, json: { code: "PIN_REJECTED" } });
    await new Promise((resolve) => setTimeout(resolve, 250));
    o.status = "CANCELLED";
    o.revision++;
    o.refund = {
      ...refund,
      refundId: calls === 2 ? refundId : refundId.slice(0, -1) + "2",
    };
    if (calls === 4) return route.abort("connectionreset");
    await route.fulfill({ status: 202, json: o.refund });
  });
  await p.route("**/v1/refunds/*/result", (route) => {
    expect(route.request().postDataJSON()).toEqual({ result: "CASH_RETURNED" });
    returned++;
    o.refund!.status = "SUCCEEDED";
    return route.fulfill({ json: o.refund });
  });
  await p.goto("/manager/");
  await p.getByLabel("휴대폰 번호").fill("01000000000");
  await click("인증번호 받기");
  await p.getByLabel("인증번호", { exact: true }).fill("123456");
  await click("로그인");
  await p.getByRole("link", { name: "결제 관리", exact: true }).first().click();
  await click("주문 상세");
  const dialog = p.getByRole("dialog"),
    pin = dialog.getByLabel("직원 PIN");
  const check = dialog.getByRole("checkbox");
  await choose(dialog.getByLabel("환불 사유"), "CUSTOMER_REQUEST");
  await pin.fill("123456");
  await click("4,500원 전액 환불 요청");
  expect(calls).toBe(0);
  await check.check();
  await click("4,500원 전액 환불 요청");
  await expect(dialog.getByRole("alert")).toContainText("일치하지");
  await expect(pin).toHaveValue("");
  await p.setViewportSize({ width: 390, height: 844 });
  await p.screenshot({ path: ".local/refund-pin.png" });
  await pin.fill("654321");
  await dialog.locator("form").evaluate((f) => {
    (f as HTMLFormElement).requestSubmit();
    (f as HTMLFormElement).requestSubmit();
  });
  await expect(dialog).toContainText("환불 처리 중");
  expect(calls).toBe(2);
  expect(keys.size).toBe(2);
  await click("현금 반환 기록");
  expect(returned).toBe(0);
  await check.check();
  await click("현금 반환 기록");
  await expect(dialog).toContainText("환불 완료");
  expect(returned).toBe(1);
  await expect(dialog.locator("form")).toHaveCount(0);
  await click("닫기");
  o.payment.method = "TERMINAL_CARD";
  o.refund!.status = "FAILED";
  await click("주문 상세");
  await choose(dialog.getByLabel("환불 사유"), "CUSTOMER_REQUEST");
  await pin.fill("654321");
  await check.check();
  await click("4,500원 환불 재요청");
  await expect(dialog).toContainText("환불 처리 중");
  await expect(dialog.locator("form")).toHaveCount(0);
  await expect(p.getByText(/환불 지연 1건/)).toBeVisible();
  expect(calls).toBe(3);
  await click("닫기");
  o.refund = null;
  o.status = "ACCEPTED";
  o.revision++;
  await click("주문 상세");
  await choose(dialog.getByLabel("환불 사유"), "CUSTOMER_REQUEST");
  await pin.fill("654321");
  await check.check();
  o.createdAt = "2020-01-01T00:00:00Z";
  o.status = "PICKED_UP";
  o.revision++;
  await click("4,500원 전액 환불 요청");
  await expect(dialog).toContainText("수령 완료된 주문");
  await expect(dialog.locator("form")).toHaveCount(0);
  expect(calls).toBe(3);
  await click("닫기");
  o.createdAt = new Date().toISOString();
  o.revision++;
  await click("주문 상세");
  await choose(dialog.getByLabel("환불 사유"), "CUSTOMER_REQUEST");
  await pin.fill("654321");
  await check.check();
  await click("4,500원 전액 환불 요청");
  await expect(dialog).toContainText("연결이 끊겼어요");
  await expect(dialog).toContainText("환불 처리 중");
  await click("처리 상태 새로고침");
  await expect(dialog.locator("form")).toHaveCount(0);
  expect(calls).toBe(4);
});
