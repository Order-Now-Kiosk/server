// 시각. 저장은 늘 1970년부터 센 밀리초, 내보낼 때는 UTC ISO 8601. 매장은 모두 한국에 있다
export const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR
const KST = 9 * HOUR

export function iso(ms: number): string
export function iso(ms: number | null): string | null
export function iso(ms: number | null) {
  return ms === null ? null : new Date(ms).toISOString()
}

/** 한국 시각을 그대로 적은 글. 2027-01-01T12:34:56.000Z 모양이지만 시각은 한국 것이다 */
export const koreanTime = (ms: number) => new Date(ms + KST).toISOString()

/** '05:30' → 그날 0시부터 센 분 */
export function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return h! * 60 + m!
}

/* 한국의 날짜를 1970-01-01 부터 센 날 수로 바꿔 셈한다 */
export const dayOf = (ms: number) => Math.floor((ms + KST) / DAY)
export const dayStart = (day: number) => day * DAY - KST
export const dateOf = (day: number) => new Date(day * DAY).toISOString().slice(0, 10)

/** 영업일. 새벽 5시에 바뀌므로 새벽 2시 주문은 어제 것이다 */
export const businessDate = (ms: number, startsAt: string) => dateOf(dayOf(ms - minutesOf(startsAt) * MINUTE))
/** '2027-01-01' 영업일이 시작하는 때와 끝나는 때 */
export const businessDaySpan = (date: string, startsAt: string): [from: number, until: number] => {
  const from = Date.parse(`${date}T00:00:00Z`) - KST + minutesOf(startsAt) * MINUTE
  return [from, from + DAY]
}
/** 이 영업일이 끝나는 때 */
export const businessDayEnd = (ms: number, startsAt: string) => {
  const shift = minutesOf(startsAt) * MINUTE
  return dayStart(dayOf(ms - shift) + 1) + shift
}
