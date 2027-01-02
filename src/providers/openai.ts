// OpenAI 부르기. 매장이 넣은 키를 쓰므로 돈도 그 매장이 낸다. 키와 받은 오류 글은 기록에 남기지 않는다(오류 글에 키의 일부가 들어 있다)
import { fail } from '../lib/errors'
import type { JsonSchema } from '../lib/contract'
import { SECOND } from '../lib/time'

export const MODEL = 'gpt-6-luna'
/** 30초가 지나면 같은 요청을 다시 받으므로(once.ts) 그 전에 그만둔다 */
const TIMEOUT = 20 * SECOND

/** 키를 고쳐야 풀리는 문제. 그 밖의 문제는 PROVIDER_ERROR 다 */
export class BadKey extends Error {}

interface Ask { instructions: string; input: string; schema: JsonSchema; maxTokens: number }
interface Reply { status?: string; output?: { type: string; content?: { type: string; text?: string }[] }[] }

/** 정한 모양의 답을 받는다. 답을 못 하겠다고 했거나 모양이 틀리면 PROVIDER_ERROR */
export async function askOpenAi(key: string, { instructions, input, schema, maxTokens }: Ask): Promise<unknown> {
  try {
    const r = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST', signal: AbortSignal.timeout(TIMEOUT), headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: MODEL, store: false, reasoning: { effort: 'low' }, max_output_tokens: maxTokens,
        input: [{ role: 'system', content: instructions }, { role: 'user', content: input }], text: { format: { type: 'json_schema', name: 'answer', strict: true, schema } },
      }),
    })
    if (!r.ok) throw await problemOf(r)
    const reply = await r.json<Reply>(), text = reply.output?.filter(o => o.type === 'message').flatMap(o => o.content ?? []).filter(c => c.type === 'output_text').map(c => c.text).join('')
    if (reply.status === 'completed' && text) return JSON.parse(text)
  } catch (e) {
    if (e instanceof BadKey) throw e
  }
  return fail('PROVIDER_ERROR')
}

async function problemOf(r: Response): Promise<Error> {
  const body = await r.json<{ error?: { code?: string | null; type?: string | null } } | null>().catch(() => null), error = body?.error, code = `${error?.code} ${error?.type}`
  if (r.status === 401) return new BadKey('키가 맞지 않아요. OpenAI 에서 다시 복사해 주세요')
  if (r.status === 429 && /insufficient_quota|credit_balance|(spend|usage)_limit/.test(code)) return new BadKey('이 키로 쓸 수 있는 돈이 없어요. OpenAI 의 결제 화면을 봐 주세요')
  /* 나라가 막힌 것은 키 탓이 아니다 */
  if ((r.status === 403 && !/unsupported_country/.test(code)) || /model_not_found/.test(code)) return new BadKey(`이 키로는 ${MODEL} 을 쓸 수 없어요. OpenAI 에서 키의 권한을 봐 주세요`)
  return new Error('openai')
}
