// 시간이 지나면 저절로 일어나는 일. 할 때를 저장된 시각에서 셈하므로, StoreHub 가 잠들었다 깨도 밀린 것을 차례로 한다
import { DAY, HOUR, SECOND } from '../lib/time'
import { tellAccepting } from './accepting'
import type { HubContext } from './context'
import { OFFLINE_MS, setProblem, type DeviceStateRow } from './device'
import { closePending, type HandoffRow } from './handoff'
import { nudgeStaff } from './order'
import { findOrder, type AttemptRow, type OrderRow } from './order-store'
import { loseResult } from './payment'
import { closeSession, SESSION_MS } from './session'
import type { SessionRow } from './session-store'
import type { Sql } from './sql'
import { changeStock } from './stock'

/** 카드를 읽고 결과를 기다리는 시간 */
const RESULT_WAIT = 30 * SECOND

export interface Job { at: number; run: (x: HubContext) => void }
/** 이런 일 가운데 가장 먼저 할 것. 없으면 null */
export type NextJob = (sql: Sql) => Job | null

const KEEP_EVENTS = 3 * DAY, KEEP_RECEIPTS = DAY

const jobs: NextJob[] = [
  /* 30분 동안 안 쓴 세션을 닫는다. 키오스크로 넘긴 것은 키오스크 쪽을 먼저 닫아 장바구니를 휴대폰으로 돌려준다 */
  sql => {
    const s = sql.one<SessionRow>("SELECT * FROM sessions WHERE status = 'ACTIVE' ORDER BY last_active_at, device_id IS NULL LIMIT 1")
    return s && { at: s.last_active_at + SESSION_MS, run: x => closeSession(x, s, 'EXPIRED', 'IDLE') }
  },
  /* 휴대폰에서 넘긴 것을 키오스크가 60초 동안 받지 않았다 */
  sql => {
    const h = sql.one<HandoffRow>("SELECT * FROM handoffs WHERE status = 'PENDING' ORDER BY expires_at LIMIT 1")
    return h && { at: h.expires_at, run: x => closePending(x, h, 'expired_60s', 'EXPIRED') }
  },
  /* 카드를 읽었는데 30초 동안 결과가 없으면 '모름'으로 둔다 */
  sql => {
    const a = sql.one<AttemptRow>("SELECT * FROM payment_attempts WHERE status = 'PROCESSING' ORDER BY read_at LIMIT 1")
    return a && { at: a.read_at! + RESULT_WAIT, run: x => void loseResult(x, findOrder(x, a.order_id)!, a) }
  },
  /* 직원 화면이 아직 못 받은 주문을 다시 알린다 */
  sql => {
    const o = sql.one<OrderRow>("SELECT * FROM orders WHERE status = 'ACCEPTANCE_PENDING' ORDER BY nudge_at LIMIT 1")
    return o && { at: o.nudge_at!, run: x => nudgeStaff(x, o) }
  },
  /* 품절을 푼다 */
  sql => {
    const s = sql.one<{ target_key: string; until: number }>('SELECT * FROM stock WHERE sold_out = 1 AND until IS NOT NULL ORDER BY until LIMIT 1')
    return s && { at: s.until, run: x => void changeStock(x, s.target_key, false, null) }
  },
  /* 기기가 3분 동안 조용하면 꺼진 것으로 본다 */
  sql => {
    const d = sql.one<DeviceStateRow>("SELECT * FROM device_state WHERE problem <> 'OFFLINE' ORDER BY last_seen_at LIMIT 1")
    return d && { at: d.last_seen_at + OFFLINE_MS, run: x => setProblem(x, d, 'OFFLINE') }
  },
  /* 여는 때나 닫는 때가 됐다 */
  sql => {
    const at = sql.meta('acceptingAt')
    return at ? { at: Number(at), run: tellAccepting } : null
  },
  /* 오래된 기록을 지운다: 알림 3일, 같은 요청 기억 24시간. 한 시간에 한 번만 몰아서 한다 */
  sql => {
    const event = sql.one<{ at: number }>('SELECT at FROM events WHERE seq < (SELECT MAX(seq) FROM events) ORDER BY seq LIMIT 1')
    const receipt = sql.one<{ created_at: number }>('SELECT created_at FROM command_receipts ORDER BY created_at LIMIT 1')
    if (!event && !receipt) return null
    return {
      at: Math.min(event ? event.at + KEEP_EVENTS : Infinity, receipt ? receipt.created_at + KEEP_RECEIPTS : Infinity) + HOUR,
      run: x => {
        /* 마지막 알림은 남긴다. 다음 번호(seq)와 이어지는지 볼 때 쓴다 */
        x.sql.run('DELETE FROM events WHERE at <= ? AND seq < (SELECT MAX(seq) FROM events)', x.now - KEEP_EVENTS)
        x.sql.run('DELETE FROM command_receipts WHERE created_at <= ?', x.now - KEEP_RECEIPTS)
      },
    }
  },
]

/** 다음에 할 일. more 는 모의 결제와 모의 직원처럼 더 넣는 일 */
export function nextJob(sql: Sql, more: NextJob[]): Job | null {
  let first: Job | null = null
  for (const find of [...jobs, ...more]) {
    const job = find(sql)
    if (job && (!first || job.at < first.at)) first = job
  }
  return first
}
