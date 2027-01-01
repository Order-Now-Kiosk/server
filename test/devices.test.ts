// 매장 관리에서 기기를 넣고, 멈추고, 끊고, 일을 시키기
import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Device, Session } from '../src/generated/schema'
import { accept, Caller, display, kiosk, member, P256, paid, staff, tablet } from './lib/world'

const SECOND = 1000, MINUTE = 60 * SECOND
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  /* 시험마다 시계가 처음으로 돌아가므로 앞 시험이 센 것을 지운다 */
  await env.DB.prepare('DELETE FROM rate_limits').run()
})
afterEach(() => { vi.useRealTimers() })

type Code = { code: string; expiresAt: string }
const CODES = '/v1/stores/coffee/device-codes'
const publicKeyJwk = async () => {
  const pair = await crypto.subtle.generateKey(P256, true, ['sign', 'verify']) as CryptoKeyPair
  const { kty, crv, x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey) as JsonWebKey
  return { kty, crv, x, y }
}
const register = async (code: string) => new Caller(null).raw<Device>('POST', '/v1/devices', { code, publicKeyJwk: await publicKeyJwk(), appVersion: '1.0.0' })
const list = async (who: Caller, storeId = 'coffee') => (await who.call<{ devices: Device[] }>('GET', `/v1/stores/${storeId}/devices`)).devices
const find = async (who: Caller, id: string) => (await list(who)).find(d => d.deviceId === id)

describe('등록 번호', () => {
  it('점주가 만든 번호로 한 대만 등록한다', async () => {
    const owner = await member(), { code, expiresAt } = await owner.call<Code>('POST', CODES, { kind: 'KIOSK', label: '입구 키오스크', place: '입구 왼쪽', terminalId: 'T123' })
    expect(Date.parse(expiresAt) - Date.now()).toBe(10 * MINUTE)
    const first = await register(code)
    expect(first.body).toMatchObject({ kind: 'KIOSK', label: '입구 키오스크', place: '입구 왼쪽', terminalId: 'T123', storeId: 'coffee' })
    expect((await register(code)).status).toBe(401)
    expect(await find(owner, first.body.deviceId)).toMatchObject({ label: '입구 키오스크', problem: 'NONE', paused: false })
    await owner.fails('INVALID_REQUEST', 'POST', CODES, { kind: 'KIOSK', label: '입구 키오스크' })
  })

  it('창을 닫았다 다시 열면 같은 번호를, 내용을 고치면 새 번호를 준다', async () => {
    const owner = await member(), body = { kind: 'DISPLAY', label: '번호판 1' }, first = await owner.call<Code>('POST', CODES, body)
    vi.setSystemTime(Date.now() + 3 * MINUTE)
    expect(await owner.call<Code>('POST', CODES, body)).toEqual(first)
    const changed = await owner.call<Code>('POST', CODES, { ...body, place: '계산대 위' })
    expect(changed.code).not.toBe(first.code)
    expect((await register(first.code)).status).toBe(401)
    vi.setSystemTime(Date.now() + 10 * MINUTE)
    expect((await register(changed.code)).status).toBe(401)
    expect((await owner.call<Code>('POST', CODES, body)).code).not.toBe(changed.code)
  })

  it('점주만 만들고, 마구 눌러 보면 막는다', async () => {
    await (await member('MANAGER')).fails('FORBIDDEN', 'POST', CODES, { kind: 'KIOSK', label: '몰래' })
    for (let i = 0; i < 20; i++) expect((await register(String(90000000 + i))).status).toBe(401)
    const blocked = await register('11111111')
    expect([blocked.status, (blocked.body as unknown as { retryAfterSec: number }).retryAfterSec]).toEqual([429, 600])
    vi.setSystemTime(Date.now() + 10 * MINUTE)
    for (let i = 0; i < 25; i++) expect((await register('11111111')).status).toBe(201)
  })

  it('답을 못 받아 다시 보내면 처음 답을 그대로 준다', async () => {
    const owner = await member(), key = 'device-code-key-01', body = { kind: 'KIOSK', label: '다시 보내기' }, first = await owner.call<Code>('POST', CODES, body, { key })
    await register(first.code)
    expect(await owner.call('POST', CODES, body, { key })).toEqual(first)
    await owner.fails('KEY_REUSED', 'POST', CODES, { ...body, label: '다른 것' }, { key })
    const replies = await Promise.all(Array.from({ length: 5 }, () => owner.call<Code>('POST', CODES, { kind: 'KIOSK', label: '동시에' }, { key: 'device-code-key-02' })))
    expect(new Set(replies.map(r => r.code)).size).toBe(1)
  })
})

describe('기기 상태', () => {
  it('고장과 꺼짐을 나누어 보여 준다', async () => {
    const owner = await member(), k = await kiosk(), beat = (more = {}) => k.call('POST', `/v1/devices/${k.id}/heartbeat`, { appVersion: '1.2.0', ...more })
    await beat({ printer: 'PAPER_LOW' })
    expect(await find(owner, k.id)).toMatchObject({ problem: 'PAPER_LOW', appVersion: '1.2.0', lastSeenAt: new Date().toISOString() })
    const seen = Date.now()
    vi.setSystemTime(seen + 3 * MINUTE)
    expect(await find(owner, k.id)).toMatchObject({ problem: 'OFFLINE', lastSeenAt: new Date(seen).toISOString() })
    await k.login()
    await beat()
    expect((await find(owner, k.id))!.problem).toBe('NONE')
  })

  it('등록만 하고 한 번도 연락이 없는 기기도 꺼진 것으로 본다', async () => {
    const owner = await member(), d = await display()
    expect((await find(owner, d.id))!.problem).toBe('NONE')
    vi.setSystemTime(Date.now() + 3 * MINUTE)
    expect((await find(owner, d.id))!.problem).toBe('OFFLINE')
  })
})

describe('멈추기와 고치기', () => {
  it('키오스크 한 대만 멈추고, 그 기기에만 바로 알린다', async () => {
    const manager = await member('MANAGER'), a = await kiosk(), b = await kiosk(), heard = await a.listen('coffee'), other = await b.listen('coffee')
    const body = { storeId: 'coffee', channel: 'KIOSK' }, session = await a.call<Session>('POST', '/v1/sessions', body)
    expect(await manager.call('PATCH', `/v1/devices/${a.id}`, { paused: true })).toMatchObject({ paused: true })
    expect((await heard.waitFor('accepting.changed')).data).toEqual({ open: false, reason: 'DEVICE_PAUSED', nextOpenAt: null })
    /* 주문하던 손님은 끝까지 한다 */
    await a.call('GET', `/v1/carts/${session.cartId}`)
    await a.call('DELETE', `/v1/sessions/${session.sessionId}?reason=DONE`)
    await a.fails('STORE_CLOSED', 'POST', '/v1/sessions', body)
    await b.call('POST', '/v1/sessions', body)
    await manager.call('PATCH', `/v1/devices/${a.id}`, { paused: false })
    await heard.waitFor('accepting.changed', e => e.data.open)
    await a.call('POST', '/v1/sessions', body)
    expect(other.of('accepting.changed').filter(e => e.entityId === a.id)).toEqual([])
  })

  it('이름과 자리는 점주만 고치고, 같은 이름은 안 된다', async () => {
    const owner = await member(), manager = await member('MANAGER'), a = await kiosk(), b = await kiosk(), t = await tablet()
    await manager.fails('FORBIDDEN', 'PATCH', `/v1/devices/${a.id}`, { label: '내 것' })
    await manager.fails('FORBIDDEN', 'PATCH', `/v1/devices/${a.id}`, { paused: true, place: '안쪽' })
    await manager.fails('INVALID_REQUEST', 'PATCH', `/v1/devices/${t.id}`, { paused: true })
    await owner.fails('INVALID_REQUEST', 'PATCH', `/v1/devices/${a.id}`, { label: b.label })
    await owner.fails('INVALID_REQUEST', 'PATCH', `/v1/devices/${a.id}`, { label: '   ' })
    expect(await owner.call('PATCH', `/v1/devices/${a.id}`, { label: '창가', place: '창가 오른쪽', terminalId: 'T9' })).toMatchObject({ label: '창가', place: '창가 오른쪽', terminalId: 'T9', paused: false })
    expect(await owner.call('PATCH', `/v1/devices/${a.id}`, { place: null })).toMatchObject({ label: '창가', place: null, terminalId: 'T9' })
    await owner.fails('NOT_FOUND', 'PATCH', '/v1/devices/dev_00000000000000000000000000', { paused: true })
  })
})

describe('끊기', () => {
  it('바로 연결이 닫히고 목록에서 사라진다', async () => {
    const owner = await member(), k = await kiosk(), heard = await k.listen('coffee')
    await k.call('POST', `/v1/devices/${k.id}/heartbeat`, { appVersion: '1.0.0' })
    await (await member('MANAGER')).fails('FORBIDDEN', 'DELETE', `/v1/devices/${k.id}`)
    await owner.call('DELETE', `/v1/devices/${k.id}`)
    await vi.waitFor(() => expect(heard.closed).toEqual({ code: 4401, reason: 'DEVICE_REVOKED' }))
    await k.fails('DEVICE_REVOKED', 'POST', `/v1/devices/${k.id}/token`, await k.signed())
    expect(await find(owner, k.id)).toBeUndefined()
    await owner.fails('NOT_FOUND', 'DELETE', `/v1/devices/${k.id}`)
    /* 지운 기기가 꺼졌다고 알리지 않는다 */
    const t = await tablet(), listening = await t.listen('coffee')
    vi.setSystemTime(Date.now() + 5 * MINUTE)
    await list(await member())
    expect(listening.of('device.health').filter(e => e.data.deviceId === k.id)).toEqual([])
  })
})

describe('시키기', () => {
  it('번호가 나온 주문만 다시 뽑고, 그 키오스크에만 간다', async () => {
    const k = await kiosk(), next = await kiosk(), t = await tablet(), worker = await staff(t), { order } = await paid(k), heard = await k.listen('coffee'), other = await next.listen('coffee')
    const url = `/v1/devices/${k.id}/commands`
    await worker.fails('INVALID_REQUEST', 'POST', url, { type: 'REPRINT' })
    await worker.fails('ORDER_STATE', 'POST', url, { type: 'REPRINT', orderId: order.orderId })
    await accept(t, order)
    await worker.call('POST', url, { type: 'REPRINT', orderId: order.orderId })
    expect((await heard.waitFor('device.command')).data).toMatchObject({ type: 'REPRINT', orderId: order.orderId })
    await worker.call('POST', url, { type: 'RESTART' })
    await heard.waitFor('device.command', e => e.data.type === 'RESTART' && e.data.orderId === null)
    expect(other.of('device.command')).toEqual([])
    await worker.fails('INVALID_REQUEST', 'POST', `/v1/devices/${t.id}/commands`, { type: 'RESTART' })
    await (await staff(await tablet('burger'))).fails('NOT_FOUND', 'POST', url, { type: 'RESTART' })
  })

  it('끊겨 있던 기기는 2분 안에 붙으면 받고, 넘으면 받지 않는다', async () => {
    const k = await kiosk(), worker = await member('STAFF'), heard = await k.listen('coffee'), { seq } = await heard.waitFor('snapshot')
    heard.socket.close()
    await worker.call('POST', `/v1/devices/${k.id}/commands`, { type: 'RESTART' })
    vi.setSystemTime(Date.now() + MINUTE)
    await (await k.listen('coffee', seq)).waitFor('device.command')
    vi.setSystemTime(Date.now() + MINUTE + SECOND)
    const late = await k.listen('coffee', seq)
    await worker.call('PUT', '/v1/stores/coffee/stock/item:ame', { soldOut: false })
    await late.waitFor('stock.changed')
    expect(late.of('device.command')).toEqual([])
  })
})

it('요청을 기억하는 표에 PIN 도 번호도 그대로 남지 않는다', async () => {
  const { results } = await env.DB.prepare('SELECT mark FROM write_receipts').all<{ mark: string }>()
  for (const { mark } of results) expect(mark).toMatch(/^[0-9a-f]{64}$/)
})
