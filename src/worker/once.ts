// 같은 요청이 두 번 와도 한 번만 한다. D1 만 바꾸는 API 에 쓴다 (주문에 관한 것은 src/hub/receipts.ts)
import type { Env } from '../env'
import { ApiError, fail, httpStatus, type ErrorExtra } from '../lib/errors'
import type { ErrorCode } from '../generated/schema'
import { DAY, SECOND } from '../lib/time'
import type { Answer } from './handler'

interface RequestKey { actorId: string; op: string; key: string; /** 요청 내용을 줄인 값 */ mark: string }
type Saved = Answer | { error: ErrorCode; extra: ErrorExtra }

/** 이만큼 지나도 답이 없으면 하다가 멈춘 것으로 보고 다시 한다 */
const GIVE_UP_MS = 30 * SECOND
/** 먼저 온 것이 끝나기를 25초까지 기다린다. AI 를 부르는 일은 20초까지 걸린다. 처음에는 자주, 나중에는 가끔 본다 */
const WAITS = [...Array<number>(12).fill(250), ...Array<number>(22).fill(SECOND)]

export async function once(env: Env, { actorId, op, key, mark }: RequestKey, now: number, work: () => Promise<Answer>): Promise<Answer> {
  const where = 'actor_id = ?1 AND op = ?2 AND key = ?3'
  /* 하기 전에 먼저 적는다. 둘이 동시에 오면 먼저 적은 쪽만 일을 한다 */
  const [, claimed] = await env.DB.batch([
    env.DB.prepare('DELETE FROM write_receipts WHERE created_at <= ?').bind(now - DAY),
    env.DB.prepare(
      `INSERT INTO write_receipts (actor_id, op, key, mark, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT (actor_id, op, key) DO UPDATE SET created_at = ?5 WHERE reply IS NULL AND mark = ?4 AND created_at <= ?6`,
    ).bind(actorId, op, key, mark, now, now - GIVE_UP_MS),
  ])
  if (!claimed!.meta.changes) {
    for (const wait of WAITS) {
      const old = await env.DB.prepare(`SELECT mark, reply FROM write_receipts WHERE ${where}`).bind(actorId, op, key).first<{ mark: string; reply: string | null }>()
      if (!old) break
      if (old.mark !== mark) fail('KEY_REUSED')
      if (old.reply !== null) {
        const saved = JSON.parse(old.reply) as Saved
        return 'error' in saved ? fail(saved.error, saved.extra) : saved
      }
      await new Promise(done => setTimeout(done, wait))
    }
    return fail('INTERNAL')
  }

  const save = (reply: Saved) => env.DB.prepare(`UPDATE write_receipts SET reply = ?4 WHERE ${where}`).bind(actorId, op, key, JSON.stringify(reply)).run()
  try {
    const answer = await work()
    await save(answer)
    return answer
  } catch (e) {
    if (e instanceof ApiError && httpStatus(e.code) < 500) await save({ error: e.code, extra: e.extra })
    /* 서버 쪽 문제였으면 잊는다. 다시 보내면 처음부터 한다 */
    else await env.DB.prepare(`DELETE FROM write_receipts WHERE ${where}`).bind(actorId, op, key).run()
    throw e
  }
}
