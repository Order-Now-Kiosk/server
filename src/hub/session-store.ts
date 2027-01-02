import type { HubContext } from './context'

export interface SessionRow {
  session_id: string; cart_id: string; channel: 'KIOSK' | 'APP'; device_id: string | null; owner_id: string | null; at_store: number | null; catalog_version: number; layout_version: number
  status: 'ACTIVE' | 'ENDED' | 'EXPIRED'; created_at: number; last_active_at: number
}

export const findSession = (x: HubContext, sessionId: string) => x.sql.one<SessionRow>('SELECT * FROM sessions WHERE session_id = ?', sessionId)
export function sessionOf(x: HubContext, sessionId: string): SessionRow {
  const s = findSession(x, sessionId)
  if (!s) throw new Error(`세션이 없습니다: ${sessionId}`)
  return s
}
/** 손님이 쓰고 있다. 30분을 다시 센다. 키오스크로 넘긴 동안에는 휴대폰과 키오스크의 세션이 같은 장바구니를 쓰므로 함께 센다 */
export const touch = (x: HubContext, sessionId: string) =>
  x.sql.run("UPDATE sessions SET last_active_at = ? WHERE status = 'ACTIVE' AND cart_id = (SELECT cart_id FROM sessions WHERE session_id = ?)", x.now, sessionId)
