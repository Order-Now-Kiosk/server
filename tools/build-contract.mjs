// 계약 파일(contracts/)을 서버가 바로 읽을 수 있는 모양으로 바꾼다. `npm run contract`
//   src/generated/contract.json  주소, 역할, 요청 모양, 오류, 상태 변화
//   src/generated/schema.ts      TypeScript 타입
//   src/generated/openapi.json   설명과 예시까지 모두 담은 것. API 문서 화면(/docs)이 쓴다
//   test/generated/answers.json  시험이 답의 모양을 확인할 때 쓰는 것
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { parse } from 'yaml'

const root = new URL('..', import.meta.url)
const read = path => readFileSync(new URL(path, root), 'utf8')
const write = (path, text) => {
  mkdirSync(new URL('.', new URL(path, root)), { recursive: true })
  writeFileSync(new URL(path, root), text)
}

const api = parse(read('contracts/openapi.yaml'))
const { schemas, parameters } = api.components
const nameOf = ref => ref.split('/').at(-1)

/** 설명과 예시를 뺀다. 이름이 title 이나 description 인 칸(properties 안)은 그대로 둔다 */
const NOTES = new Set(['description', 'example', 'examples', 'title', 'summary'])
const bare = (value, insideProperties = false) => {
  if (Array.isArray(value)) return value.map(v => bare(v))
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => insideProperties || !NOTES.has(key))
    .map(([key, v]) => [key, bare(v, key === 'properties')]))
}

const operations = Object.entries(api.paths).flatMap(([path, methods]) => Object.entries(methods).map(([method, op]) => {
  const body = Object.entries(op.requestBody?.content ?? {})[0]
  return {
    id: op.operationId,
    method: method.toUpperCase(),
    path,
    roles: op['x-roles'],
    errors: op['x-errors'],
    params: (op.parameters ?? [])
      .map(p => (p.$ref ? parameters[nameOf(p.$ref)] : p))
      .map(p => ({ name: p.name, in: p.in, required: !!p.required, schema: bare(p.schema) })),
    body: body ? { required: !!op.requestBody.required, type: body[0], schema: bare(body[1].schema) } : null,
  }
}))

const errors = Object.fromEntries(JSON.parse(read('contracts/errors.json')).errors.map(e => [e.code, { http: e.http, screen: e.screen }]))
const machines = JSON.parse(read('contracts/states.json')).machines
const states = Object.fromEntries(Object.entries(machines)
  .filter(([name]) => name !== 'kioskScreen')
  .map(([name, m]) => [name, m.transitions.map(t => ({ from: [t.from].flat(), event: t.event, to: t.to }))]))

const bareSchemas = Object.fromEntries(Object.entries(schemas).map(([name, s]) => [name, bare(s)]))
write('src/generated/contract.json', JSON.stringify({ operations, schemas: bareSchemas, errors, states }))
write('src/generated/openapi.json', JSON.stringify(api))

const answers = Object.fromEntries(Object.entries(api.paths).flatMap(([, methods]) => Object.values(methods).map(op => [
  op.operationId,
  Object.fromEntries(Object.entries(op.responses)
    .filter(([status]) => status !== 'default')
    .map(([status, r]) => [status, bare(Object.values(r.content ?? {})[0]?.schema ?? null)])),
])))
const events = Object.fromEntries(JSON.parse(read('contracts/events.json')).realtime.map(e => [e.type, bare(e.data)]))
write('test/generated/answers.json', JSON.stringify({ answers, events }))

/* ── TypeScript 타입 ── */
const keyOf = k => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k))
function typeOf(s, pad = '') {
  if (!s || typeof s !== 'object') return 'unknown'
  if (s.$ref) return nameOf(s.$ref) === 'Error' ? 'ErrorBody' : nameOf(s.$ref)
  if ('const' in s) return JSON.stringify(s.const)
  if (s.enum) return s.enum.map(v => JSON.stringify(v)).join(' | ')
  if (s.allOf) return s.allOf.map(x => typeOf(x, pad)).join(' & ')
  const any = s.anyOf ?? s.oneOf
  if (any) return any.map(x => typeOf(x, pad)).join(' | ')
  return [s.type].flat().map(t => {
    if (t === 'integer' || t === 'number') return 'number'
    if (t === 'array') return `Array<${typeOf(s.items, pad)}>`
    if (t !== 'object') return t ?? 'unknown'
    const properties = Object.entries(s.properties ?? {}), required = new Set(s.required ?? [])
    if (!properties.length) return `Record<string, ${typeof s.additionalProperties === 'object' ? typeOf(s.additionalProperties, pad) : 'unknown'}>`
    const lines = properties.map(([k, v]) => {
      const note = v.description ? `${pad}  /** ${v.description.replaceAll('*/', '* /').replaceAll('\n', ' ')} */\n` : ''
      return `${note}${pad}  ${keyOf(k)}${required.has(k) ? '' : '?'}: ${typeOf(v, pad + '  ')}`
    })
    return `{\n${lines.join('\n')}\n${pad}}`
  }).join(' | ')
}
const types = Object.entries(schemas).map(([name, s]) =>
  `${s.description ? `/** ${s.description.replaceAll('\n', ' ')} */\n` : ''}export type ${name === 'Error' ? 'ErrorBody' : name} = ${typeOf(s)}\n`)
types.push(`/** errors.json 의 코드 */\nexport type ErrorCode = ${Object.keys(errors).map(c => JSON.stringify(c)).join(' | ')}\n`)
write('src/generated/schema.ts', `// contracts/openapi.yaml 에서 만든 파일입니다. 손으로 고치지 않습니다. \`npm run contract\`\n\n${types.join('\n')}`)

console.log(`계약을 읽었습니다: API ${operations.length}개, 자료 모양 ${Object.keys(schemas).length}개, 오류 ${Object.keys(errors).length}개, 이벤트 ${Object.keys(events).length}개`)
