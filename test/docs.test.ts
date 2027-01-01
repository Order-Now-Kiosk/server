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
})
