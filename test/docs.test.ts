// API 문서 화면(/docs). 체험용(DEMO=on)에서만 열린다
import { env, exports } from 'cloudflare:workers'
import { afterEach, describe, expect, it } from 'vitest'
import { contract } from '../src/lib/contract'
import { NOT_READY } from '../src/worker/docs'

interface Operation { operationId: string; summary: string; description: string }
const get = (path: string) => exports.default.fetch(`https://api.test${path}`)
const operations = async () => {
  const doc = await (await get('/openapi.json')).json<{ paths: Record<string, Record<string, Operation>> }>()
  return Object.entries(doc.paths).flatMap(([path, methods]) => Object.entries(methods).map(([method, op]) => ({ ...op, path, method: method.toUpperCase() })))
}
afterEach(() => { env.DEMO = 'on' })

describe('API 문서', () => {
  it('계약의 API 를 빠짐없이 보여 준다', async () => {
    expect((await operations()).map(o => o.operationId).sort()).toEqual(contract.operations.map(o => o.id).sort())
  })
  it('준비 중이라고 적은 것과 정말로 안 되는 것이 같다', async () => {
    for (const o of await operations()) {
      const r = await exports.default.fetch(`https://api.test${o.path.replace(/\{\w+\}/g, 'x')}`, { method: o.method })
      const missing = r.headers.get('x-ordernow-note')?.startsWith('not-implemented-yet') ?? false
      expect(o.summary.startsWith(NOT_READY), `${o.operationId} ${r.status}`).toBe(missing)
    }
  })
  it('누가 부를 수 있는지 적는다', async () => {
    const start = (await operations()).find(o => o.operationId === 'startSession')!
    expect(start.description).toContain('키오스크')
  })
  it('운영에서는 없는 주소다', async () => {
    expect((await get('/docs')).headers.get('content-type')).toContain('text/html')
    env.DEMO = 'off'
    for (const path of ['/docs', '/openapi.json', '/ordernow.json']) expect((await get(path)).status).toBe(404)
  })
})
