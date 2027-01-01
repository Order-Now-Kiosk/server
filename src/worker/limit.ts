// 정해진 시간에 몇 번까지만 하게 한다
import type { Env } from '../env'
import { fail } from '../lib/errors'
import { DAY } from '../lib/time'

/** 한 번 셈한다. max 번을 넘으면 RATE_LIMITED. 먼저 세고 나서 일을 하므로 한꺼번에 여러 번 보내도 넘을 수 없다 */
export async function countOrFail(env: Env, name: string, max: number, windowMs: number, now: number): Promise<void> {
  const [, row] = await env.DB.batch<{ started_at: number; count: number }>([
    env.DB.prepare('DELETE FROM rate_limits WHERE started_at <= ?').bind(now - DAY),
    env.DB.prepare(
      `INSERT INTO rate_limits (name, started_at, count) VALUES (?1, ?2, 1)
       ON CONFLICT (name) DO UPDATE SET
         count = CASE WHEN started_at <= ?3 THEN 1 ELSE count + 1 END,
         started_at = CASE WHEN started_at <= ?3 THEN ?2 ELSE started_at END
       RETURNING started_at, count`,
    ).bind(name, now, now - windowMs),
  ])
  const { started_at, count } = row!.results[0]!
  if (count > max) fail('RATE_LIMITED', { retryAfterSec: Math.max(1, Math.ceil((started_at + windowMs - now) / 1000)) })
}

/** 잘된 것은 도로 뺀다. 틀린 것만 세고 싶을 때 쓴다 */
export async function uncount(env: Env, name: string): Promise<void> {
  await env.DB.prepare('UPDATE rate_limits SET count = count - 1 WHERE name = ? AND count > 0').bind(name).run()
}
