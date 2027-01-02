import { test, expect } from "@playwright/test";
test("AI 미리보기는 실제 키를 받지 않고 선택한 별칭만 입력한다", async ({
  page: p,
}) => {
  p.setDefaultTimeout(5000);
  const calls: string[] = [];
  p.on("request", (r) => {
    if (/ai-key|aliases\/suggest/.test(r.url())) calls.push(r.url());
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
  await btn("키 등록 미리보기").click();
  await expect(p.getByLabel("OpenAI API 키")).toBeDisabled();
  await p.screenshot({ path: ".local/ai-key.png" });
  await btn("예시 키 등록 확인").click();
  await expect(p.getByText(/7xQ2/)).toBeVisible();
  await btn("키 교체 미리보기").click();
  await btn("예시 키 교체 확인").click();
  await expect(p.getByText(/9yA4/)).toBeVisible();
  await btn("예시 키 삭제").click();
  await btn("예시 키 삭제 확인").click();
  await go("메뉴 관리");
  await btn("메뉴 등록").click();
  await p.getByLabel("메뉴 이름", { exact: true }).fill("연습 라떼");
  await btn("+ AI").click();
  await btn("+ 라테").click();
  await expect(p.getByLabel("말로 부르는 다른 이름")).toHaveValue("라테");
  await p.screenshot({ path: ".local/ai-alias.png" });
  p.once("dialog", (d) => d.accept());
  await btn("닫기").click();
  await btn("옵션 관리").click();
  await btn("옵션 그룹 등록").click();
  await p.getByLabel("선택지 1", { exact: true }).fill("아이스");
  await btn("+ AI").click();
  await btn("+ 차갑게").click();
  await expect(p.getByLabel("말로 부르는 다른 이름")).toHaveValue("차갑게");
  expect(calls).toEqual([]);
});
