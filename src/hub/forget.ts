// 탈퇴한 손님을 이 지점에서 잊는다. 주문과 돈의 기록은 남기고, 누가 했는지만 지운다
import { closeSession } from './session'
import type { SessionRow } from './session-store'
import type { HubContext } from './context'

const MINE = 'owner_id IN (SELECT value FROM json_each(?))'

/** 아직 끝나지 않은 주문이 있다. 결제 중이거나, 돈을 냈는데 음식을 받지 않았거나, 환불 결과를 기다린다 */
export const isBusy = (x: HubContext, owners: string[]): boolean => x.sql.one(
  `SELECT 1 FROM orders o WHERE o.${MINE} AND (o.status IN ('ACCEPTANCE_PENDING', 'ACCEPTED', 'READY')
     OR EXISTS (SELECT 1 FROM payment_attempts a WHERE a.order_id = o.order_id AND a.status IN ('AWAITING_CARD', 'AWAITING_CASH', 'PROCESSING', 'UNKNOWN'))
     OR EXISTS (SELECT 1 FROM refunds r WHERE r.order_id = o.order_id AND r.status = 'PENDING')) LIMIT 1`, JSON.stringify(owners),
) !== null

/** 여러 번 불러도 결과가 같다 */
export function forget(x: HubContext, owners: string[]): void {
  const ids = JSON.stringify(owners)
  for (const s of x.sql.all<SessionRow>(`SELECT * FROM sessions WHERE ${MINE} AND status = 'ACTIVE'`, ids)) closeSession(x, s, 'ENDED', 'LEFT')
  x.sql.run(`UPDATE sessions SET owner_id = NULL WHERE ${MINE}`, ids)
  x.sql.run(`UPDATE orders SET owner_id = NULL WHERE ${MINE}`, ids)
  /* 이 칸은 비울 수 없어 빈 글자를 넣는다. 빈 글자는 누구의 것도 아니다 (HubContext.mine) */
  x.sql.run(`UPDATE handoffs SET owner_id = '' WHERE ${MINE}`, ids)
  x.sql.run('DELETE FROM command_receipts WHERE actor_id IN (SELECT value FROM json_each(?))', ids)
}
