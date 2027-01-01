// 들어온 값이 계약(openapi.yaml)의 모양인지 본다. 계약이 쓰는 만큼만 하는 JSON Schema 검사
import type { JsonSchema } from './contract'

export interface FieldError { field: string; code: string; message: string }
type Schemas = Record<string, JsonSchema>

const typeName = (v: unknown) =>
  v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v
const join = (at: string, key: string) => (at ? `${at}.${key}` : key)
const resolve = (s: JsonSchema, schemas: Schemas): JsonSchema => (s.$ref ? schemas[s.$ref.split('/').at(-1)!]! : s)

const patterns = new Map<string, RegExp>()
function patternOf(text: string): RegExp {
  let r = patterns.get(text)
  if (!r) patterns.set(text, (r = new RegExp(text, 'u')))
  return r
}

/** 2월 30일처럼 달력에 없는 날은 날짜가 아니다 */
const isDate = (s: string) => /^\d{4}-\d\d-\d\d$/.test(s) && new Date(Date.parse(s) || 0).toISOString().startsWith(s)

/** 틀린 곳을 모두 돌려준다. 빈 배열이면 맞다 */
export function check(schema: JsonSchema, value: unknown, schemas: Schemas, at = ''): FieldError[] {
  const s = resolve(schema, schemas), kind = typeName(value), errors: FieldError[] = []
  const no = (message: string, field = at) => void errors.push({ field, code: 'INVALID_REQUEST', message })

  if (s.type) {
    const allowed = [s.type].flat()
    if (!allowed.includes(kind) && !(kind === 'integer' && allowed.includes('number'))) {
      no(`${allowed.join('/')} 여야 하는데 ${kind} 이에요`)
      return errors
    }
  }
  if ('const' in s && s.const !== value) no(`${JSON.stringify(s.const)} 여야 해요`)
  if (s.enum && !s.enum.includes(value)) no('정해진 값이 아니에요')

  if (typeof value === 'string') {
    const length = [...value].length
    if (s.minLength !== undefined && length < s.minLength) no(`${s.minLength}자보다 짧아요`)
    if (s.maxLength !== undefined && length > s.maxLength) no(`${s.maxLength}자를 넘어요`)
    if (s.pattern && !patternOf(s.pattern).test(value)) no(`모양이 달라요 (${s.pattern})`)
    if (s.format === 'date-time' && !(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(value) && !Number.isNaN(Date.parse(value)))) no('UTC 시각이 아니에요')
    if (s.format === 'date' && !isDate(value)) no('날짜가 아니에요')
  }
  if (typeof value === 'number') {
    if (s.minimum !== undefined && value < s.minimum) no(`${s.minimum} 보다 작아요`)
    if (s.maximum !== undefined && value > s.maximum) no(`${s.maximum} 보다 커요`)
  }
  if (Array.isArray(value)) {
    if (s.minItems !== undefined && value.length < s.minItems) no(`${s.minItems}개보다 적어요`)
    if (s.maxItems !== undefined && value.length > s.maxItems) no(`${s.maxItems}개보다 많아요`)
    if (s.uniqueItems && new Set(value.map(v => JSON.stringify(v))).size < value.length) no('같은 것이 두 번 있어요')
    if (s.items) value.forEach((v, i) => errors.push(...check(s.items!, v, schemas, `${at}[${i}]`)))
  }
  if (kind === 'object') {
    const object = value as Record<string, unknown>
    for (const key of s.required ?? []) if (!Object.hasOwn(object, key)) no('빠졌어요', join(at, key))
    for (const [key, v] of Object.entries(object)) {
      const known = s.properties && Object.hasOwn(s.properties, key) ? s.properties[key] : undefined
      if (known) errors.push(...check(known, v, schemas, join(at, key)))
      else if (s.additionalProperties === false) no('계약에 없는 칸이에요', join(at, key))
      else if (typeof s.additionalProperties === 'object') errors.push(...check(s.additionalProperties, v, schemas, join(at, key)))
    }
  }

  for (const part of s.allOf ?? []) errors.push(...check(part, value, schemas, at))
  const choices = s.oneOf ?? s.anyOf
  if (choices) errors.push(...checkChoices(s, choices, value, schemas, at))
  return errors
}

/** 여러 모양 가운데 하나. 장바구니 명령(op)이나 배치의 블록(type)처럼 종류를 적는 칸이 있으면 그 종류로만 본다 */
function checkChoices(s: JsonSchema, choices: JsonSchema[], value: unknown, schemas: Schemas, at: string): FieldError[] {
  const object = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const tag = s.discriminator?.propertyName ?? ('op' in object ? 'op' : 'type'), tagValue = object[tag]
  const picked = tagValue === undefined ? undefined : choices.find(c => {
    const p = resolve(c, schemas).properties?.[tag]
    return p && (p.const ?? p.enum?.[0]) === tagValue
  })
  if (picked) return check(picked, value, schemas, at)
  const results = choices.map(c => check(c, value, schemas, at))
  return results.some(r => !r.length) ? [] : results.sort((a, b) => a.length - b.length)[0]!
}

/** 주소 줄의 글자를 계약의 자료형으로. '18' → 18 */
export function coerce(schema: JsonSchema, text: string, schemas: Schemas): unknown {
  const types = [resolve(schema, schemas).type ?? 'string'].flat()
  if ((types.includes('integer') || types.includes('number')) && /^-?\d+(\.\d+)?$/.test(text)) return Number(text)
  if (types.includes('boolean') && /^(true|false)$/.test(text)) return text === 'true'
  return text
}
