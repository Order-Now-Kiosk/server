import { choose } from "./choose";
import { expect, test } from "@playwright/test";

test("직원 관리 권한과 PIN, 비활성화", async ({ page: p }) => {
  test.setTimeout(60000);
  p.setDefaultTimeout(6500);
  const click = (name: string) =>
    p.getByRole("button", { name, exact: true }).click();
  const panel = p.getByRole("region", { name: "직원 관리" });
  const dialog = p.getByRole("dialog");
  const enter = async () => {
    await p.goto("/manager/");
    await p.getByLabel("휴대폰 번호").fill("01000000000");
    await click("인증번호 받기");
    await p.getByLabel("인증번호", { exact: true }).fill("123456");
    await click("로그인");
    await p.getByRole("link", { name: "매장 설정", exact: true }).click();
    await expect(panel).toBeVisible();
  };
  let manager = false;
  const member = {
    staffId: "stf_01KDT4QZ8M0000000000000001",
    displayName: "김점주",
    role: "OWNER",
  };
  let staff = [member];
  const writes: Record<string, unknown>[] = [];
  const keys = new Set<string>();
  await p.route("**/v1/auth/phone/verify", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    json.me.memberships = [
      {
        storeId: "coffee",
        storeLabel: "모은커피 시청점",
        staffId: member.staffId,
        role: member.role,
      },
    ];
    await route.fulfill({ response: res, json });
  });
  await p.route(
    /\/v1\/(stores\/coffee\/staff|staff\/[^/]+)$/,
    async (route) => {
      const req = route.request();
      if (req.method() === "GET") return route.fulfill({ json: { staff } });
      expect(manager).toBe(false);
      expect(req.headers()["x-client"]).toContain("manager/");
      expect(req.headers()["idempotency-key"]).toBeTruthy();
      keys.add(req.headers()["idempotency-key"]);
      const body = req.postDataJSON();
      writes.push(body);
      if (req.method() === "POST") {
        const staffId = "stf_01KDT4QZ8M0000000000000002";
        staff.push({ staffId, displayName: body.displayName, role: body.role });
        return route.fulfill({ status: 201, json: { staffId } });
      }
      expect(req.method()).toBe("PATCH");
      const target = staff.find((x) => req.url().endsWith("/" + x.staffId))!;
      if (target === member && body.active === false)
        return route.fulfill({
          status: 400,
          json: {
            code: "INVALID_REQUEST",
            errors: [
              { message: "로그인할 수 있는 점주가 한 명은 있어야 해요" },
            ],
          },
        });
      if (body.active === false) staff = staff.filter((s) => s !== target);
      if (body.displayName) target.displayName = body.displayName;
      if (body.role) target.role = body.role;
      return route.fulfill({ status: 204 });
    },
  );
  await enter();
  await click("직원 추가");
  await dialog.getByLabel("직원 이름").fill(" 한직원 ");
  await dialog.getByLabel("휴대폰 번호").fill("010-0000-1111");
  const pin = dialog.getByLabel("새 PIN (숫자 6자리)");
  const repeat = dialog.getByLabel("PIN 확인");
  await pin.fill("012345");
  await repeat.fill("123456");
  await click("직원 등록");
  await expect(dialog).toContainText("서로 달라요");
  expect(writes).toHaveLength(0);
  await repeat.fill("012345");
  await click("직원 등록");
  await expect(panel.getByText("한직원", { exact: true })).toBeVisible();
  expect(writes[0]).toEqual({
    displayName: "한직원",
    role: "STAFF",
    pin: "012345",
    phone: "01000001111",
  });
  await click("한직원 이름·권한 수정");
  await choose(
    dialog.getByRole("combobox", { name: "권한", exact: true }),
    "MANAGER",
  );
  await click("변경 저장");
  expect(writes).toHaveLength(1);
  await dialog.getByRole("checkbox").check();
  await click("변경 저장");
  await expect(panel.getByText("매니저", { exact: true })).toBeVisible();
  expect(writes[1]).toEqual({ role: "MANAGER" });
  await p.setViewportSize({ width: 390, height: 844 });
  await panel.scrollIntoViewIfNeeded();
  await p.screenshot({ path: ".local/staff-mobile.png" });
  await click("한직원 PIN 변경");
  await expect(pin).toHaveValue("");
  await pin.fill("222222");
  await repeat.fill("222222");
  await click("변경 저장");
  await expect(dialog).toHaveCount(0);
  expect(writes[2]).toEqual({ pin: "222222" });
  await click("한직원 직원 비활성화");
  await dialog.getByRole("checkbox").check();
  await click("비활성화 확인");
  await expect(dialog).toHaveCount(0);
  await expect(panel.getByText("한직원", { exact: true })).toHaveCount(0);
  expect(writes[3]).toEqual({ active: false });
  await click("김점주 직원 비활성화");
  await dialog.getByRole("checkbox").check();
  await click("비활성화 확인");
  await expect(dialog).toContainText("점주가 한 명은");
  await click("취소");
  expect(keys.size).toBe(writes.length);
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true);
  await p.setViewportSize({ width: 1280, height: 850 });
  staff.push({
    ...member,
    staffId: "stf_01KDT4QZ8M0000000000000003",
    displayName: "다른점주",
  });
  await click("김점주 이름·권한 수정");
  await choose(
    dialog.getByRole("combobox", { name: "권한", exact: true }),
    "MANAGER",
  );
  await expect(dialog).toContainText("로그아웃");
  await dialog.getByRole("checkbox").check();
  await click("변경 저장");
  await expect(p.getByLabel("휴대폰 번호")).toBeVisible();
  expect(member.role).toBe("MANAGER");
  manager = true;
  await enter();
  await expect(panel).toContainText("점주만");
  await expect(panel.getByRole("button")).toHaveCount(0);
});
