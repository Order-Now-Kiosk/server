// CSV 읽기. 쉼표나 줄바꿈이 든 칸은 "…" 로 감싸고, 그 안의 따옴표는 두 번 적는다
export interface CsvRow { /** 파일에서 이 줄이 시작하는 자리. 첫 줄이 1 이다 */ line: number; cells: string[] }

/** 빈 줄은 뺀다. 따옴표가 안 닫혔으면 그 줄 번호를 준다 */
export function parseCsv(text: string): { rows: CsvRow[]; unclosed: number | null } {
  const rows: CsvRow[] = []
  let cells: string[] = [], cell = '', quoted = false, line = 1, start = 1
  const endRow = () => {
    cells.push(cell.trim())
    if (cells.some(Boolean)) rows.push({ line: start, cells })
    cells = []
    cell = ''
  }
  /* 엑셀은 맨 앞에 보이지 않는 표시(BOM)를 붙인다 */
  const s = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!
    if (c === '\n') line++
    if (quoted) {
      if (c !== '"') cell += c
      else if (s[i + 1] === '"') {
        cell += '"'
        i++
      } else quoted = false
    } else if (c === '"' && !cell.trim()) {
      cell = ''
      quoted = true
    } else if (c === ',') {
      cells.push(cell.trim())
      cell = ''
    } else if (c === '\n') {
      endRow()
      start = line
    } else cell += c
  }
  endRow()
  return { rows, unclosed: quoted ? start : null }
}
