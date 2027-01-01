// 누가 무엇을 할 수 있는지: 등록, 토큰, PIN, 지점과 기기 사이의 벽
import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Cart, Device, Order } from '../src/generated/schema'
import { Caller, CODES, kiosk, ordered, P256, staff, start, tablet } from './lib/world'

const MINUTE = 60_000
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }) })
afterEach(() => { vi.useRealTimers() })

const newKey = async () => {
  const pair = await crypto.subtle.generateKey(P256, true, ['sign', 'verify']) as CryptoKeyPair
  const { kty, crv, x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey) as JsonWebKey
  return { kty, crv, x, y }
}
const code = (value: string, more: { expires?: number; label?: string } = {}) =>
  env.DB.prepare("INSERT INTO device_codes (code, store_id, kind, label, place, terminal_id, reusable, expires_at) VALUES (?, 'coffee', 'KIOSK', ?, '입구 왼쪽', 't7', 0, ?)")
    .bind(value, more.label ?? null, more.expires ?? Date.now() + 10 * MINUTE).run()

describe('기기 등록', () => {
  it('한 번 쓴 번호는 닫힌다. 열 대가 동시에 눌러도 한 대만 된다', async () => {
    await code('55550001', { label: '3번 키오스크' })
    const anyone = new Caller(null), keys = await Promise.all(Array.from({ length: 10 }, newKey))
    const replies = await Promise.all(keys.map(publicKeyJwk => anyone.raw<Device>('POST', '/v1/devices', { code: '55550001', publicKeyJwk, appVersion: '1.0.0' })))
    const made = replies.filter(r => r.status === 201)
    expect(made).toHaveLength(1)
    expect(made[0]!.body).toMatchObject({ label: '3번 키오스크', place: '입구 왼쪽', terminalId: 't7', storeId: 'coffee', kind: 'KIOSK' })
  })

  it('답을 못 받아 같은 요청을 다시 보내면 같은 기기를 준다', async () => {
    await code('55550002')
    const anyone = new Caller(null), body = { code: '55550002', publicKeyJwk: await newKey(), appVersion: '1.0.0' }, key = 'register-key-000001'
    const first = await anyone.call<Device>('POST', '/v1/devices', body, { key })
    expect((await anyone.call<Device>('POST', '/v1/devices', body, { key })).deviceId).toBe(first.deviceId)
    await anyone.fails('KEY_REUSED', 'POST', '/v1/devices', { ...body, appVersion: '2.0.0' }, { key })
  })

  it('없는 번호, 지난 번호, 엉뚱한 열쇠는 거절한다', async () => {
    await code('55550003', { expires: Date.now() - 1 })
    const anyone = new Caller(null), publicKeyJwk = await newKey()
    for (const c of ['00000000', '55550003', "' OR 1=1 --"]) await anyone.fails('CODE_REJECTED', 'POST', '/v1/devices', { code: c, publicKeyJwk, appVersion: '1.0.0' })
    await anyone.fails('INVALID_REQUEST', 'POST', '/v1/devices', { code: CODES.coffee, publicKeyJwk: { kty: 'RSA' }, appVersion: '1.0.0' })
    await anyone.fails('INVALID_REQUEST', 'POST', '/v1/devices', { code: CODES.coffee, publicKeyJwk: { ...publicKeyJwk, x: 'AAAA' }, appVersion: '1.0.0' })
  })
})

describe('기기 토큰', () => {
  it('서명이 틀렸거나, 오래됐거나, 두 번 쓴 것이면 거절한다', async () => {
    const k = await kiosk(), other = await kiosk(), url = `/v1/devices/${k.id}/token`, good = await k.signed()
    await k.call('POST', url, good)
    await k.fails('UNAUTHENTICATED', 'POST', url, good)
    await k.fails('UNAUTHENTICATED', 'POST', url, await other.signed())
    await k.fails('UNAUTHENTICATED', 'POST', url, { ...await k.signed(), signature: '%%%' })
    await k.fails('UNAUTHENTICATED', 'POST', url, await k.signed(new Date(Date.now() - 61_000).toISOString()))
    await k.fails('DEVICE_REVOKED', 'POST', '/v1/devices/dev_00000000000000000000000000/token', good)
  })

  it('15분이 지나면 끝나고, 고친 토큰은 통하지 않는다', async () => {
    const k = await kiosk(), token = k.token!, [head, body, mark] = token.split('.') as [string, string, string]
    const claims = JSON.parse(atob(body.replaceAll('-', '+').replaceAll('_', '/')))
    const forged = btoa(JSON.stringify({ ...claims, storeId: 'burger' })).replace(/=+$/, '')
    for (const bad of ['', 'abc', `${head}.${forged}.${mark}`, `${head}.${body}.`, `${btoa('{"alg":"none"}')}.${body}.`]) {
      await new Caller(bad).fails('UNAUTHENTICATED', 'GET', '/v1/stores/coffee/stock')
    }
    vi.setSystemTime(Date.now() + 15 * MINUTE + 1000)
    await k.fails('UNAUTHENTICATED', 'GET', '/v1/stores/coffee/stock')
    await k.login()
    await k.call('GET', '/v1/stores/coffee/stock')
  })

  it('끊은 기기는 바로 막힌다', async () => {
    const k = await kiosk()
    await env.DB.prepare('UPDATE devices SET revoked_at = ? WHERE device_id = ?').bind(Date.now(), k.id).run()
    await k.fails('DEVICE_REVOKED', 'POST', '/v1/sessions', { storeId: 'coffee', channel: 'KIOSK' })
    await k.fails('UNAUTHENTICATED', 'GET', '/v1/stores/coffee/stock')
    await k.fails('DEVICE_REVOKED', 'POST', `/v1/devices/${k.id}/token`, await k.signed())
  })
})

describe('직원 PIN', () => {
  it('다섯 번 틀리면 10분 막고, 그동안은 맞는 번호도 안 된다', async () => {
    const t = await tablet(), { staff: people } = await t.call<{ staff: { staffId: string; role: string }[] }>('GET', '/v1/stores/coffee/staff')
    expect(JSON.stringify(people)).not.toMatch(/pin|hash/i)
    const { staffId } = people.find(p => p.role === 'MANAGER')!, unlock = (pin: string) => ['POST', '/v1/staff/unlock', { staffId, pin }] as const
    for (let i = 0; i < 4; i++) expect((await t.fails('PIN_REJECTED', ...unlock('999999'))).retryAfterSec).toBeUndefined()
    expect((await t.fails('PIN_REJECTED', ...unlock('999999'))).retryAfterSec).toBe(600)
    expect((await t.fails('PIN_REJECTED', ...unlock('000000'))).retryAfterSec).toBeLessThanOrEqual(600)
    vi.setSystemTime(Date.now() + 10 * MINUTE)
    await t.call(...unlock('000000'))
  })

  it('한꺼번에 스무 번 보내도 다섯 번까지만 맞혀 볼 수 있다', async () => {
    const t = await tablet('burger'), { staff: people } = await t.call<{ staff: { staffId: string }[] }>('GET', '/v1/stores/burger/staff'), { staffId } = people[0]!
    await Promise.all(Array.from({ length: 20 }, (_, i) => t.raw('POST', '/v1/staff/unlock', { staffId, pin: String(100000 + i) })))
    expect((await t.fails('PIN_REJECTED', 'POST', '/v1/staff/unlock', { staffId, pin: '000000' })).retryAfterSec).toBeGreaterThan(0)
  })

  it('다른 지점 직원으로는 열 수 없다', async () => {
    const t = await tablet('korean'), { staff: others } = await (await tablet()).call<{ staff: { staffId: string }[] }>('GET', '/v1/stores/coffee/staff')
    await t.fails('PIN_REJECTED', 'POST', '/v1/staff/unlock', { staffId: others[0]!.staffId, pin: '000000' })
  })
})

describe('남의 것은 보이지 않는다', () => {
  it('다른 키오스크, 다른 지점, 역할이 모자란 사람', async () => {
    const mine = await kiosk(), next = await kiosk(), far = await kiosk('burger'), { order, cart, session } = await ordered(mine)
    for (const other of [next, far]) {
      await other.fails('NOT_FOUND', 'GET', `/v1/orders/${order.orderId}`)
      await other.fails('NOT_FOUND', 'GET', `/v1/carts/${cart.cartId}`)
      await other.fails('NOT_FOUND', 'DELETE', `/v1/sessions/${session.sessionId}?reason=HOME`)
      await other.fails('NOT_FOUND', 'POST', `/v1/orders/${order.orderId}/payments`, { method: 'CASH', expectedAmountWon: order.totalWon })
    }
    await far.fails('FORBIDDEN', 'GET', '/v1/stores/coffee/stock')
    await mine.fails('FORBIDDEN', 'POST', '/v1/sessions', { storeId: 'burger', channel: 'KIOSK' })
    await mine.fails('FORBIDDEN', 'GET', '/v1/stores/coffee/orders')
    await mine.fails('FORBIDDEN', 'POST', `/v1/orders/${order.orderId}/acceptance`, { revision: 1 })
    await mine.fails('FORBIDDEN', 'POST', `/v1/devices/${next.id}/heartbeat`, { appVersion: '1.0.0' })
    await new Caller(null).fails('UNAUTHENTICATED', 'GET', `/v1/orders/${order.orderId}`)
  })

  it('직원은 우리 지점 주문만 본다', async () => {
    const k = await kiosk(), { order } = await ordered(k), here = await staff(await tablet()), there = await staff(await tablet('korean'))
    expect((await here.call<Order>('GET', `/v1/orders/${order.orderId}`)).orderId).toBe(order.orderId)
    await there.fails('NOT_FOUND', 'GET', `/v1/orders/${order.orderId}`)
  })
})

describe('요청의 모양', () => {
  it('어느 칸이 틀렸는지 알려 준다', async () => {
    const k = await kiosk(), fields = async (...a: Parameters<Caller['raw']>) => (await k.fails('INVALID_REQUEST', ...a)).errors!.map(e => e.field)
    expect(await fields('POST', '/v1/sessions', { storeId: 'coffee', channel: 'TV', more: 1 })).toEqual(['channel', 'more'])
    expect(await fields('POST', '/v1/sessions', { storeId: 'coffee', channel: 'KIOSK' }, { key: 'short' })).toEqual(['Idempotency-Key'])
    expect(await fields('POST', '/v1/sessions', { storeId: 'coffee', channel: 'KIOSK' }, { headers: { 'x-client': 'me' } })).toEqual(['X-Client'])
    expect(await fields('GET', '/v1/stores/coffee/catalog?version=new')).toEqual(['version'])
    await k.fails('NOT_FOUND', 'GET', '/v1/stores/coffee/catalog?version=99999')
    await k.fails('UPGRADE_REQUIRED', 'POST', '/v1/sessions', { storeId: 'coffee', channel: 'KIOSK' }, { headers: { 'x-client': 'kiosk/0.9.0' } })
    const s = await start(k), cart = await k.call<Cart>('GET', `/v1/carts/${s.cartId}`)
    expect(cart.lines).toEqual([])
  })
})
