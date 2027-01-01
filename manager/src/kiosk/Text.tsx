// Order-Now-Kiosk/kiosk e29e371 · 메뉴 미리보기용으로 연결부만 조정
import { createElement, type ReactNode } from "react";

/* 줄바꿈: 한 줄에 안 들어가면 다음 문장을 통째로 내리고, 떨어지면 뜻이 끊기는 말은 붙여 둔다.
   PRE 는 뒷말과, POST 는 앞말과 붙는다. 문구는 그대로 두고 그릴 때만 감싼다 */
const PRE =
  /^(안|못|더|덜|다|꼭|잘|곧|또|한|두|세|네|몇|첫|이|그|저|큰|외|총|다시|먼저|바로|모두|아직|담은|다른|:|\d(?:[\d,.]*\d)?)$/;
const POST =
  /^(\(.*|[·+:]|(있어요|있을|있는|있게|있고|있으면|있으세요|없어요|없이|없는|없으면|주세요|주시면|주시거나|주면|줘|드려요|드릴게요|드릴까요|드렸어요|보세요|않아요|않았어요|않고|마세요|돼요|됐어요|할게요|할까요|수|것|거|게|건|곳|때|때는|뒤|뒤에|전|전에|전이에요|중|중이에요|동안|양|양이에요|개|쪽|mL|번째|되면|아래에|위에|안에|옆에|뺀|우린|부은|만든)[.?!,…”’"')]*)$/;
/** 닫는 따옴표와 조사 사이 */
const QUOTE = /[”’][가-힣]/;
const JOINED = 14;

interface Chunk {
  text: string;
  space: string;
}
function sentences(text: string): { out: Chunk[][]; plain: boolean } {
  const words = text.split(/([ \n]+)/),
    out: Chunk[][] = [[]];
  let last: Chunk | null = null,
    tied = false;
  for (let i = 0; i < words.length; i += 2) {
    const word = words[i],
      before = words[i - 2];
    if (!word) continue;
    const space = words[i - 1] ?? "",
      newline = space.includes("\n");
    if (
      before &&
      !newline &&
      /[.?!…][”’"')]?$/.test(before) &&
      !/^\d/.test(before)
    ) {
      out.push([]);
      last = null;
    }
    if (
      last &&
      !newline &&
      before &&
      (PRE.test(before) || POST.test(word)) &&
      last.text.length + word.length < JOINED
    ) {
      last.text += " " + word;
      tied = true;
    } else {
      const line = out.at(-1)!;
      last = { text: word, space: line.length ? space : "" };
      line.push(last);
    }
  }
  return {
    out,
    plain: out.length < 2 && !tied && !/[,·] /.test(text) && !QUOTE.test(text),
  };
}

let key = 0;
const box = (tag: "on-t" | "on-s" | "on-n", kids: ReactNode[]) =>
  createElement(tag, { key: key++ }, ...kids.filter((k) => k !== ""));
const one = (c: Chunk) =>
  c.text.includes(" ") || QUOTE.test(c.text) ? box("on-n", [c.text]) : c.text;
const row = (chunks: Chunk[]) =>
  chunks.flatMap((c, i) => [i ? c.space : "", one(c)]);
/** 쉼표와 가운뎃점으로 나열한 것은 덩어리째 넘긴다 */
function sentence(chunks: Chunk[]): ReactNode[] {
  const parts: Chunk[][] = [[]];
  for (const c of chunks) {
    parts.at(-1)!.push(c);
    if (/[,·]$/.test(c.text)) parts.push([]);
  }
  const full = parts.filter((p) => p.length);
  return full.flatMap((p) => {
    const whole =
      full.length > 1 &&
      p.length > 1 &&
      !p.slice(1).some((c) => c.space.includes("\n"));
    return [p[0]!.space, ...(whole ? [box("on-s", row(p))] : row(p))];
  });
}

/** 화면에 나오는 글. 띄어쓰기가 있는 글은 모두 이것으로 그린다 */
export function T({ children }: { children: string }) {
  if (!children.trim().includes(" ")) return children;
  const { out, plain } = sentences(children);
  if (plain) return children;
  const [head] = children.match(/^\s*/)!,
    [tail] = children.match(/\s*$/)!;
  return box("on-t", [
    head,
    ...out.flatMap((s, i) =>
      out.length < 2 ? sentence(s) : [i ? " " : "", box("on-s", sentence(s))],
    ),
    tail,
  ]);
}
