// 같은 요청이 두 번 와도 한 번만 한다.
// 인터넷이 끊겨 답을 못 받은 화면은 같은 Idempotency-Key 로 다시 보낸다. 그러면 처음에 한 답을 그대로 준다
import { isApp } from '../auth/actor'
import type { ErrorCode } from '../generated/schema'
import { fail, type ErrorExtra } from '../lib/errors'
import type { AppRefs, HubContext } from './context'
import { findHelp } from './help'

/** StoreHub 의 답. 오류도 값으로 돌려준다 */
export type HubReply = { status: number; body?: unknown; refs?: AppRefs[] } | { error: ErrorCode; extra: ErrorExtra }
export interface RequestKey { op: string; key: string; /** 요청 내용을 줄인 값 */ mark: string }

type WithHelp = { helpId: string; askedText: string | null }
const isHelp = (body: unknown): body is WithHelp => !!body && typeof body === 'object' && 'helpId' in body && 'askedText' in body

/** 전에 한 답. 처음 보는 요청이면 null */
export function recall(x: HubContext, r: RequestKey): HubReply | null {
  /* 비회원으로 보내고 답을 못 받은 채 로그인해 다시 보낼 수 있다 */
  const ids = isApp(x.actor) ? x.actor.owners ?? [x.actor.id] : [x.actor.id]
  const old = x.sql.one<{ mark: string; reply: string }>('SELECT mark, reply FROM command_receipts WHERE actor_id IN (SELECT value FROM json_each(?)) AND op = ? AND key = ?', JSON.stringify(ids), r.op, r.key)
  if (!old) return null
  if (old.mark !== r.mark) fail('KEY_REUSED')
  const reply = JSON.parse(old.reply) as HubReply
  /* 손님이 한 말은 기억하지 않았다. 아직 안 끝난 요청이면 거기 남은 말을 넣어 준다 */
  if ('body' in reply && isHelp(reply.body) && x.actor.kind === 'STAFF') reply.body.askedText = findHelp(x, reply.body.helpId)?.asked_text ?? null
  return reply
}

export function remember(x: HubContext, r: RequestKey, reply: HubReply): void {
  const kept = 'body' in reply && isHelp(reply.body) ? { ...reply, body: { ...reply.body, askedText: null } } : reply
  x.sql.insert('command_receipts', { actor_id: x.actor.id, op: r.op, key: r.key, mark: r.mark, reply: JSON.stringify(kept), created_at: x.now })
}
