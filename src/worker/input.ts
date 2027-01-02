// 들어온 요청이 계약의 모양인지 본다. 틀리면 어느 칸이 왜 틀렸는지 모두 알려 준다
import type { Context } from 'hono'
import { contract, type Operation } from '../lib/contract'
import { fail } from '../lib/errors'
import { check, coerce, type FieldError } from '../lib/validate'

/** 가린 카드번호. 앞 여섯 자리와 뒤 네 자리까지만 보이고 그 사이는 가렸다. 모르면 null 이고 빈 글자는 안 된다 */
const MASKED_CARD = /^\d{0,6}[*xX●•]{4,}[\d*xX●•]{0,4}$/

export interface Input { query: Record<string, unknown>; body: unknown; key: string | null; revision: number | null; client: string }

export async function readInput(c: Context, op: Operation, params: Record<string, string>): Promise<Input> {
  const errors: FieldError[] = [], query: Record<string, unknown> = {}, { schemas } = contract
  const no = (field: string, message: string) => void errors.push({ field, code: 'INVALID_REQUEST', message })

  for (const p of op.params) {
    const raw = p.in === 'path' ? params[p.name] : p.in === 'query' ? c.req.query(p.name) : c.req.header(p.name)
    if (raw === undefined) {
      if (p.required) no(p.name, '빠졌어요')
      continue
    }
    const value = coerce(p.schema, raw, schemas)
    errors.push(...check(p.schema, value, schemas, p.name))
    if (p.in === 'query') query[p.name] = value
  }

  let body: unknown = null
  if (op.body) {
    const text = await c.req.text()
    try {
      /* CSV 는 글 그대로 넘긴다 */
      body = !text ? null : op.body.type === 'text/csv' ? text : JSON.parse(text)
    } catch {
      fail('INVALID_REQUEST', { errors: [...errors, { field: '', code: 'INVALID_REQUEST', message: 'JSON 이 아니에요' }] })
    }
    if (body === null) {
      if (op.body.required) no('', '본문이 없어요')
    } else errors.push(...check(op.body.schema, body, schemas))
  }

  const key = op.params.some(p => p.name === 'Idempotency-Key') ? c.req.header('idempotency-key') ?? null : null
  /* 5, "5", W/"5" 를 모두 받는다 */
  const match = op.params.some(p => p.name === 'If-Match') ? /^(?:W\/)?"?(\d{1,15})"?$/.exec(c.req.header('if-match') ?? '') : undefined
  if (match === null && !errors.some(e => e.field === 'If-Match')) no('If-Match', '읽었을 때의 버전(숫자)을 적어 주세요')
  if (!errors.length) {
    if (op.id === 'changeCart' && (body as { actionId: string }).actionId !== key) no('Idempotency-Key', 'actionId 와 같은 값이어야 해요')
    /* 전체 카드번호는 저장하기 전에, 요청을 기억하기도 전에 거절한다 */
    const pan = op.id === 'reportPaymentResult' ? (body as { maskedPan?: string | null }).maskedPan : null
    if (pan != null && !MASKED_CARD.test(pan.replace(/[- ]/g, ''))) no('maskedPan', '가린 카드번호만 받아요')
  }
  if (errors.length) fail('INVALID_REQUEST', { errors: errors.slice(0, 20) })
  return { query, body, key, revision: match ? Number(match[1]) : null, client: c.req.header('x-client') ?? '' }
}
