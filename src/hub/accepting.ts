// 지금 새 주문을 받는지는 여기서만 정한다.
// 매장 멈춤 → 쉬는 날 → 영업시간 → 이 키오스크 멈춤 순서로 보고, 먼저 맞는 것이 까닭이다
import type { Accepting } from '../generated/schema'
import { dateOf, dayOf, dayStart, DAY, iso, MINUTE, minutesOf } from '../lib/time'
import type { HubContext, StoreSettings } from './context'
import type { Sql } from './sql'

const WEEK = ['thu', 'fri', 'sat', 'sun', 'mon', 'tue', 'wed'] as const // 1970-01-01 이 목요일이다
const LOOK_AHEAD_DAYS = 366

const isClosedDate = (s: StoreSettings, day: number) => s.closedDates.includes(dateOf(day))

/** 그날 문을 여는 시간들. 닫는 시각이 여는 시각보다 이르거나 같으면 다음 날 그 시각까지다 */
function shifts(s: StoreSettings, day: number): [from: number, to: number][] {
  if (isClosedDate(s, day)) return []
  const special = s.specialHours?.find(d => d.date === dateOf(day))
  return (special?.hours ?? s.hours[WEEK[day % 7]!] ?? []).map(([open, close]) => {
    const from = dayStart(day) + minutesOf(open!) * MINUTE, to = dayStart(day) + minutesOf(close!) * MINUTE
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

/** 그때 영업시간 안인지. 어제 연 가게가 새벽까지 열려 있을 수 있다 */
function isOpenAt(s: StoreSettings, at: number): boolean {
  const day = dayOf(at)
  return !isClosedDate(s, day) && [...shifts(s, day - 1), ...shifts(s, day)].some(([from, to]) => from <= at && at < to)
}
/** 정한 시각이 지났으면 아무도 켜지 않아도 다시 연 것이다 */
export const isPaused = (s: Pick<StoreSettings, 'paused' | 'pausedUntil'>, now: number) => s.paused && !(s.pausedUntil && Date.parse(s.pausedUntil) <= now)

function decide(s: StoreSettings, device: { paused: boolean } | undefined, now: number): Accepting {
  const today = dayOf(now)
  const no = (reason: NonNullable<Accepting['reason']>, at: number | null = null): Accepting => ({ open: false, reason, nextOpenAt: iso(at) })
  if (isPaused(s, now)) {
    const until = s.pausedUntil ? Date.parse(s.pausedUntil) : null
    return no('STORE_PAUSED', until === null || isOpenAt(s, until) ? until : nextOpen(s, until))
  }
  if (isClosedDate(s, today)) return no('CLOSED_DATE', nextOpen(s, now))
  if (!isOpenAt(s, now)) return no('OUT_OF_HOURS', nextOpen(s, now))
  if (device?.paused) return no('DEVICE_PAUSED')
  return { open: true, reason: null, nextOpenAt: null }
}
/** 매장 설정만 보고 답한다. StoreHub 밖에서 여러 매장을 한꺼번에 볼 때 쓴다 */
export const acceptingOf = (settings: StoreSettings, now: number): Accepting => decide(settings, undefined, now)
/** device 를 주면 그 키오스크가 받는지까지 본다 */
export const accepting = (x: HubContext, device?: { paused: boolean }): Accepting => decide(x.store.settings, device, x.now)

/* ── 바뀌면 알리기 ── */
/** 가만히 두어도 답이 바뀌는 다음 때. 여는 때, 닫는 때, 쉬는 날의 자정, 멈춘 매장을 다시 여는 때를 살펴본다. 없으면 null */
function nextChange(s: StoreSettings, now: number): number | null {
  const value = (at: number) => JSON.stringify(decide(s, undefined, at)), current = value(now), today = dayOf(now)
  const times = [nextOpen(s, now) ?? 0, s.pausedUntil ? Date.parse(s.pausedUntil) : 0]
  for (let day = today - 1; day <= today + 7; day++) times.push(...shifts(s, day).flat())
  for (const date of s.closedDates) {
    const day = dayOf(Date.parse(date))
    times.push(dayStart(day), dayStart(day + 1))
  }
  /* 앞뒤 날의 영업이 그날에 걸칠 수 있다 */
  for (const { date } of s.specialHours ?? []) {
    const day = dayOf(Date.parse(date))
    for (const d of [day - 1, day, day + 1]) times.push(dayStart(d), ...shifts(s, d).flat())
  }
  return times.filter(at => at > now).sort((a, b) => a - b).find(at => value(at) !== current) ?? null
}
/** 다음에 알릴 때를 적어 둔다. jobs.ts 가 그때 tellAccepting 을 부른다 */
export const planAccepting = (sql: Sql, s: StoreSettings, now: number) => sql.setMeta('acceptingAt', String(nextChange(s, now) ?? ''))

/** 매장이나 기기가 바뀌었거나, 여는 때나 닫는 때가 됐다. 전에 알려 준 것과 답이 달라진 기기에만 제 답을 보낸다 */
export function tellAccepting(x: HubContext): void {
  const devices = x.store.devices.filter(d => d.kind !== 'DISPLAY')
  x.sql.run('DELETE FROM accepting_told WHERE device_id NOT IN (SELECT value FROM json_each(?))', JSON.stringify(devices.map(d => d.deviceId)))
  for (const d of devices) {
    const now = accepting(x, d), value = JSON.stringify(now)
    if (x.sql.one('SELECT 1 FROM accepting_told WHERE device_id = ? AND value = ?', d.deviceId, value)) continue
    x.sql.run('INSERT INTO accepting_told (device_id, value) VALUES (?1, ?2) ON CONFLICT (device_id) DO UPDATE SET value = ?2', d.deviceId, value)
    x.emit('accepting.changed', d.deviceId, null, [d.kind === 'KIOSK' ? `kiosk:${d.deviceId}` : `staff:${d.deviceId}`], now)
  }
  planAccepting(x.sql, x.store.settings, x.now)
}
