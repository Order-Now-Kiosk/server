// 지금 새 주문을 받는지는 여기서만 정한다.
// 매장 멈춤 → 쉬는 날 → 영업시간 → 이 키오스크 멈춤 순서로 보고, 먼저 맞는 것이 까닭이다
import type { Accepting } from '../generated/schema'
import { dateOf, dayOf, dayStart, DAY, iso, MINUTE, minutesOf } from '../lib/time'
import type { HubContext, StoreSettings } from './context'

const WEEK = ['thu', 'fri', 'sat', 'sun', 'mon', 'tue', 'wed'] // 1970-01-01 이 목요일이다
const LOOK_AHEAD_DAYS = 366

const isClosedDate = (s: StoreSettings, day: number) => s.closedDates.includes(dateOf(day))

/** 그날 문을 여는 시간들. 닫는 시각이 여는 시각보다 이르거나 같으면 다음 날 그 시각까지다 */
function shifts(s: StoreSettings, day: number): [from: number, to: number][] {
  if (isClosedDate(s, day)) return []
  return (s.hours[WEEK[day % 7]!] ?? []).map(([open, close]) => {
    const from = dayStart(day) + minutesOf(open) * MINUTE, to = dayStart(day) + minutesOf(close) * MINUTE
    return [from, to > from ? to : to + DAY]
  })
}
function nextOpen(s: StoreSettings, now: number): number | null {
  for (let day = dayOf(now), end = day + LOOK_AHEAD_DAYS; day <= end; day++) {
    const later = shifts(s, day).map(([from]) => from).filter(from => from > now)
    if (later.length) return Math.min(...later)
  }
  return null
}

/** device 를 주면 그 키오스크가 받는지까지 본다 */
export function accepting(x: HubContext, device?: { paused: boolean }): Accepting {
  const s = x.store.settings, today = dayOf(x.now)
  const no = (reason: NonNullable<Accepting['reason']>, at: number | null = null): Accepting => ({ open: false, reason, nextOpenAt: iso(at) })
  if (s.paused) return no('STORE_PAUSED')
  if (isClosedDate(s, today)) return no('CLOSED_DATE', nextOpen(s, x.now))
  /* 어제 연 가게가 새벽까지 열려 있을 수 있다 */
  const isOpen = [...shifts(s, today - 1), ...shifts(s, today)].some(([from, to]) => from <= x.now && x.now < to)
  if (!isOpen) return no('OUT_OF_HOURS', nextOpen(s, x.now))
  if (device?.paused) return no('DEVICE_PAUSED')
  return { open: true, reason: null, nextOpenAt: null }
}
