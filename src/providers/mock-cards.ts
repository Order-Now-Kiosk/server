// 모의 카드 등록 (MOCK_PAYMENT=on). 결제사 화면 대신 안내 화면을 열고, 3초 뒤 체험카드를 등록한다.
// 더미 서버처럼 두 번째 카드는 늘 거절되는 카드다. 거절된 화면을 시험할 때 쓴다
import type { Env } from '../env'
import { SECOND } from '../lib/time'

const REGISTER = 3 * SECOND
/** 끝 네 자리가 이것이면 결제가 거절된다 (src/providers/mock-payment.ts) */
export const DECLINED_LAST4 = '0002'

/** 때가 된 등록을 마친다. 조회할 때마다 부른다. 한 묶음으로 하므로 두 번 불러도 카드는 하나다 */
export async function finishMockRegistrations(env: Env, userId: string, now: number): Promise<void> {
  const due = now - REGISTER
  const { results } = await env.DB.prepare("SELECT registration_id AS id FROM card_registrations WHERE user_id = ? AND status = 'PENDING' AND created_at <= ? ORDER BY created_at, registration_id").bind(userId, due).all<{ id: string }>()
  for (const { id } of results) {
    const last4 = String(1000 + crypto.getRandomValues(new Uint16Array(1))[0]! % 9000)
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO cards (payment_method_id, user_id, card_name, last4, is_default, created_at)
         SELECT r.payment_method_id, r.user_id, IIF(n.count = 1, '거절되는 카드', '체험카드'), IIF(n.count = 1, ?2, ?3), n.count = 0, ?4
         FROM card_registrations r, (SELECT COUNT(*) AS count FROM cards WHERE user_id = ?5) n
         WHERE r.registration_id = ?1 AND r.status = 'PENDING'`).bind(id, DECLINED_LAST4, last4, now, userId),
      env.DB.prepare("UPDATE card_registrations SET status = 'SUCCEEDED' WHERE registration_id = ? AND status = 'PENDING'").bind(id),
    ])
  }
}

export const MOCK_CARD_PAGE = `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>카드 등록 연습</title>
<style>body{font:18px/1.6 system-ui,sans-serif;max-width:32rem;margin:0 auto;padding:3rem 1.5rem;word-break:keep-all}</style>
<h1>카드 등록 연습</h1><p>진짜 서비스에서는 여기에 결제사 화면이 열립니다. 지금은 카드 번호를 적지 않습니다.</p><p><b>3초 뒤 체험카드가 저절로 등록됩니다.</b></p><p>앱으로 돌아가 주세요.</p></html>`
