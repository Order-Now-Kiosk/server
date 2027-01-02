// 매장이 넣은 AI 키. 넣을 때 정말 되는지 한 번 불러 본다. 넣은 뒤에는 누구에게도 다시 보여 주지 않는다
import { seal, unseal } from '../auth/seal'
import type { Env } from '../env'
import type { AiKey } from '../generated/schema'
import { fail, invalid } from '../lib/errors'
import { HOUR, iso } from '../lib/time'
import { askOpenAi, BadKey } from '../providers/openai'
import type { WorkerHandler } from './handler'
import { countOrFail } from './limit'

const read = async (env: Env, storeId: string): Promise<AiKey> => {
  const row = await env.DB.prepare('SELECT last4, updated_at FROM ai_keys WHERE store_id = ?').bind(storeId).first<{ last4: string; updated_at: number }>()
  return { registered: !!row, last4: row?.last4 ?? null, updatedAt: iso(row?.updated_at ?? null) }
}

export const getAiKey: WorkerHandler = async ({ env, params }) => ({ status: 200, body: await read(env, params.storeId!) })

const TRIES_PER_HOUR = 10
export const saveAiKey: WorkerHandler = async ({ env, params, body, now }) => {
  const storeId = params.storeId!, { key } = body as { key: string | null }
  if (key === null) await env.DB.prepare('DELETE FROM ai_keys WHERE store_id = ?').bind(storeId).run()
  else {
    await countOrFail(env, `ai-key:${storeId}`, TRIES_PER_HOUR, HOUR, now)
    const sealed = await seal(env.KEYS_SECRET, storeId, key)
    try {
      await askOpenAi(key, { instructions: 'ok 에 true 를 적는다.', input: '확인', maxTokens: 500, schema: { type: 'object', additionalProperties: false, required: ['ok'], properties: { ok: { type: 'boolean' } } } })
    } catch (e) {
      if (e instanceof BadKey) invalid('key', e.message)
      throw e
    }
    await env.DB.prepare('INSERT INTO ai_keys (store_id, sealed, last4, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (store_id) DO UPDATE SET sealed = excluded.sealed, last4 = excluded.last4, updated_at = excluded.updated_at')
      .bind(storeId, sealed, key.slice(-4), now).run()
  }
  return { status: 200, body: await read(env, storeId) }
}

const noKey = (message: string) => fail('AI_KEY_REQUIRED', { errors: [{ field: 'key', code: 'AI_KEY_REQUIRED', message }] })

/** 매장의 키로 일을 한다. 키가 없거나 더는 쓸 수 없으면 AI_KEY_REQUIRED */
export async function withAiKey<T>(env: Env, storeId: string, work: (key: string) => Promise<T>): Promise<T> {
  const sealed = await env.DB.prepare('SELECT sealed FROM ai_keys WHERE store_id = ?').bind(storeId).first<string>('sealed')
  if (!sealed) return noKey('아직 키를 넣지 않았어요')
  const key = await unseal(env.KEYS_SECRET, storeId, sealed)
  if (!key) return noKey('키를 다시 넣어 주세요')
  try {
    return await work(key)
  } catch (e) {
    return e instanceof BadKey ? noKey(e.message) : Promise.reject(e)
  }
}
