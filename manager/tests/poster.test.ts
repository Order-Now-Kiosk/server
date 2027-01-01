import { expect, test } from "vitest";
import { posterIssue, type Poster } from "../src/kiosk/poster";

const sample: Poster = {
  title: "123456789\n123456789",
  small: "",
  desc: "",
  itemId: "latte",
  bg: "#123456",
};
test("포스터 제목은 글자가 있는 한두 줄만 허용한다", () => {
  expect(posterIssue(sample)).toBe("");
  for (const title of ["", "  ", "1234567890", "하나\n둘\n셋", "한 줄\n "])
    expect(posterIssue({ ...sample, title })).toContain("제목");
});
test("흰 글자 대비가 4.5 미만인 배경은 거른다", () => {
  expect(posterIssue({ ...sample, bg: "#767676" })).toBe("");
  expect(posterIssue({ ...sample, bg: "#777777" })).toContain("어둡게");
  expect(posterIssue({ ...sample, bg: "#xyz" })).toContain("배경색");
});
