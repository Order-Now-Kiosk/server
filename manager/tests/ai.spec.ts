import { test, expect } from "@playwright/test";
test("AI 키 관리와 별칭 추천, 직접 입력 보호", async ({ page: p }) => {
  p.setDefaultTimeout(5000);
  const keys: (string | null)[] = [];
  let last4: string | null = null;
  await p.route("**/ai-key", (r) => {
    if (r.request().method() === "PUT") {
      const { key } = r.request().postDataJSON();
      keys.push(key);
      if (key === "invalid")
        return r.fulfill({
          status: 400,
          json: {
            code: "INVALID_REQUEST",
            errors: [{ field: "key", message: "키가 올바르지 않아요." }],
          },
        });
      last4 = key?.slice(-4) ?? null;
    }
    return r.fulfill({ json: { registered: !!last4, last4, updatedAt: null } });
  });
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const calls: Record<string, unknown>[] = [];
  await p.route("**/aliases/suggest", async (r) => {
    const body = r.request().postDataJSON();
    calls.push(body);
    if (calls.length === 1) await hold;
    if (calls.length === 3)
      return r.fulfill({
        status: 409,
        json: {
          code: "AI_KEY_REQUIRED",
          errors: [{ message: "키가 필요해요." }],
        },
      });
    return r.fulfill({ json: { aliases: [body.groupId ? "차갑게" : "라테"] } });
  });
  const btn = (name: string) =>
    p.getByRole("button", { name, exact: true }).first();
  const go = (name: string) =>
    p.getByRole("link", { name, exact: true }).first().click();
  await p.setViewportSize({ width: 360, height: 800 });
  await p.goto("/manager/");
  await p.getByLabel("휴대폰 번호").fill("01000000000");
  await btn("인증번호 받기").click();
  await p.getByLabel("인증번호", { exact: true }).fill("123456");
  await btn("로그인").click();
  await go("매장 설정");
  await btn("키 등록").click();
  const input = p.getByLabel("OpenAI API 키");
  await input.fill("invalid");
  await btn("등록 확인").click();
  await expect(p.getByText("키가 올바르지 않아요.")).toBeVisible();
  await expect(input).toHaveValue("");
  await p.screenshot({ path: ".local/ai-key.png" });
  await input.fill("sk-test-1234");
  await btn("등록 확인").click();
  await expect(p.getByText(/•••• 1234/)).toBeVisible();
  await btn("키 교체").click();
  await input.fill("sk-test-4321");
  await btn("교체 확인").click();
  await expect(p.getByText(/•••• 4321/)).toBeVisible();
  await btn("키 삭제").click();
  await btn("삭제 확인").click();
  await expect(p.getByText("미등록", { exact: true }).first()).toBeVisible();
  expect(keys).toEqual(["invalid", "sk-test-1234", "sk-test-4321", null]);
  await go("메뉴 관리");
  await btn("메뉴 등록").click();
  await p.getByLabel("메뉴 이름", { exact: true }).fill("연습 라떼");
  await btn("+ AI").click();
  await expect(p.getByText(/최대 20초/)).toBeVisible();
  await p.getByLabel("말로 부르는 다른 이름").fill("우유 커피");
  release();
  await btn("+ 라테").click();
  await expect(p.getByLabel("말로 부르는 다른 이름")).toHaveValue(
    "우유 커피, 라테",
  );
  await p.screenshot({ path: ".local/ai-alias.png" });
  p.once("dialog", (d) => d.accept());
  await btn("닫기").click();
  await btn("옵션 관리").click();
  await btn("옵션 그룹 등록").click();
  await p.getByLabel("선택지 1", { exact: true }).fill("아이스");
  await btn("+ AI").click();
  await btn("+ 차갑게").click();
  await expect(p.getByLabel("말로 부르는 다른 이름")).toHaveValue("차갑게");
  expect(calls[0]).toMatchObject({ name: "연습 라떼", aliases: [] });
  expect(calls[0]).not.toHaveProperty("itemId");
  expect(calls[1]).toMatchObject({
    name: "아이스",
    groupId: expect.any(String),
  });
  await btn("+ AI").click();
  await expect(
    p.getByRole("link", { name: "매장 설정에서 키 확인" }),
  ).toHaveAttribute("href", /settings#ai-key/);
  await p.getByLabel("말로 부르는 다른 이름").fill("직접 입력");
  expect(calls[2].aliases).toEqual(["차갑게"]);
});
