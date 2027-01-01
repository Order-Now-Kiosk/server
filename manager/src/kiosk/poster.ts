import type { Model } from "../api";
export type Poster = Model["Layout"]["poster"];
export function posterIssue(p: Poster) {
  const lines = p.title.split("\n");
  if (
    lines.length > 2 ||
    lines.some((l) => !l.trim() || Array.from(l).length > 9)
  )
    return "제목을 한 줄에 9자씩, 빈 줄 없이 두 줄까지 입력해 주세요.";
  return backgroundIssue(p.bg, "포스터");
}
export function backgroundIssue(bg: string, label: string) {
  if (!/^#[0-9a-f]{6}$/i.test(bg)) return "배경색을 확인해 주세요.";
  // src/worker/menu-check.ts의 흰 글자 대비 기준
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(bg.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  if (1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05) < 4.5)
    return `흰 글자가 잘 보이도록 ${label} 배경을 더 어둡게 해 주세요.`;
  return "";
}
