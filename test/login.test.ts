// 휴대폰 번호로 로그인하고, 지점마다 정해진 역할만큼만 하는지
import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Me, Order, Tokens } from '../src/generated/schema'
import { ApiError } from '../src/lib/errors'
import { startPhoneLogin } from '../src/worker/login'
import { Caller, kiosk, member, ordered, PHONES, SMS_CODE } from './lib/world'

const SECOND = 1000, MINUTE = 60 * SECOND, DAY = 24 * 60 * MINUTE
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }) })
afterEach(() => { vi.useRealTimers() })

type Login = { tokens: Tokens; me: Me }
const web = () => new Caller(null, 'manager/1.0.0')
const begin = async (phone: string = PHONES.OWNER) => (await web().call<{ challengeId: string }>('POST', '/v1/auth/phone', { phone })).challengeId
const finish = (challengeId: string, code = SMS_CODE, key?: string) => web().raw<Login>('POST', '/v1/auth/phone/verify', { challengeId, code }, key ? { key } : {})
const refresh = (refreshToken: string | undefined) => web().raw<Tokens>('POST', '/v1/auth/refresh', { refreshToken })

describe('문자 번호', () => {
  it('점주는 한 번 로그인해서 자기 지점을 모두 본다', async () => {
    const { body: { tokens, me } } = await finish(await begin())
    expect(me).toMatchObject({ guest: false, screenLevel: null })
    expect(me.memberships.map(m => [m.storeId, m.storeLabel, m.role])).toEqual([
      ['coffee', '모은커피 시청점', 'OWNER'], ['burger', '모은버거 강남역점', 'OWNER'], ['korean', expect.any(String), 'OWNER'],
    ])
    const owner = new Caller(tokens.accessToken, 'manager/1.0.0')
    expect(await owner.call('GET', '/v1/me')).toEqual(me)
    for (const { storeId } of me.memberships) await owner.call('GET', `/v1/stores/${storeId}/orders`)
    /* 다시 로그인해도 같은 사람이다 */
    expect((await finish(await begin())).body.me.userId).toBe(me.userId)
  })

  it('다섯 번 틀리거나 3분이 지나거나 이미 쓴 번호면 거절한다', async () => {
    const wrong = await begin(), late = await begin(), used = await begin()
    for (let i = 0; i < 5; i++) expect((await finish(wrong, '000000')).status).toBe(401)
    expect((await finish(wrong)).status).toBe(401)
    expect((await finish(used)).status).toBe(200)
    expect((await finish(used)).status).toBe(401)
    expect((await finish('chl_없는것')).status).toBe(401)
    vi.setSystemTime(Date.now() + 3 * MINUTE)
    expect((await finish(late)).status).toBe(401)
  })

  it('같은 번호를 열 곳에서 동시에 눌러도 한 곳만 로그인된다', async () => {
    const id = await begin(), replies = await Promise.all(Array.from({ length: 10 }, () => finish(id)))
    expect(replies.filter(r => r.status === 200)).toHaveLength(1)
  })

  it('답을 못 받아 다시 보내면 문자도 로그인도 한 번이다', async () => {
    const key = 'start-key-00000001', phone = { phone: PHONES.OWNER }, first = await web().call<{ challengeId: string }>('POST', '/v1/auth/phone', phone, { key })
    expect(await web().call('POST', '/v1/auth/phone', phone, { key })).toEqual(first)
    await web().fails('KEY_REUSED', 'POST', '/v1/auth/phone', { phone: PHONES.STAFF }, { key })
    /* 받지 못한 첫 답의 토큰은 버려지고, 나중 것만 쓸 수 있다 */
    const lost = await finish(first.challengeId, SMS_CODE, 'verify-key-0000001'), got = await finish(first.challengeId, SMS_CODE, 'verify-key-0000001')
    expect(got.status).toBe(200)
    expect((await refresh(lost.body.tokens.refreshToken)).status).toBe(401)
    expect((await refresh(got.body.tokens.refreshToken)).status).toBe(200)
  })

  it('전화번호와 토큰을 그대로 적어 두지 않는다', async () => {
    const { body: { tokens } } = await finish(await begin('01098765432'))
    const rows = await Promise.all(['users', 'auth_challenges', 'refresh_tokens', 'rate_limits', 'staff_members'].map(t => env.DB.prepare(`SELECT * FROM ${t}`).all()))
    const all = JSON.stringify(rows.map(r => r.results))
    for (const secret of ['01098765432', PHONES.OWNER, `"${SMS_CODE}"`, tokens.refreshToken!]) expect(all).not.toContain(secret)
  })

  it('운영 서버는 문자 회사를 정하기 전까지 로그인을 받지 않고, 한 시간에 다섯 번까지만 보낸다', async () => {
    const send = (now = Date.now()) => startPhoneLogin({
      env: { ...env, DEMO: 'off' }, actor: null, params: {}, query: {}, token: undefined, body: { phone: '01011112222' }, key: crypto.randomUUID(), revision: null, ip: '203.0.113.7', origin: '', later: () => {}, now,
    }).catch((e: ApiError) => e)
    const before = await env.DB.prepare('SELECT COUNT(*) AS n FROM auth_challenges').first('n')
    for (let i = 0; i < 5; i++) expect(await send()).toMatchObject({ code: 'PROVIDER_ERROR' })
    expect(await send()).toMatchObject({ code: 'RATE_LIMITED', extra: { retryAfterSec: 3600 } })
    expect(await send(Date.now() + 60 * MINUTE)).toMatchObject({ code: 'PROVIDER_ERROR' })
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM auth_challenges').first('n')).toBe(before)
  })
})

describe('토큰 새로 받기', () => {
  it('한 번 쓰면 바뀌고, 답을 놓쳤으면 60초 안에 한 번 더 준다', async () => {
    const { body: { tokens } } = await finish(await begin())
    const lost = await refresh(tokens.refreshToken), again = await refresh(tokens.refreshToken)
    expect([lost.status, again.status]).toEqual([200, 200])
    await new Caller(again.body.accessToken, 'manager/1.0.0').call('GET', '/v1/me')
    vi.setSystemTime(Date.now() + 15 * MINUTE)
    expect((await refresh(again.body.refreshToken)).status).toBe(200)
  })

  it('이미 쓴 토큰이 또 오면 그 로그인을 모두 끊는다', async () => {
    const { body: { tokens } } = await finish(await begin()), next = (await refresh(tokens.refreshToken)).body, last = (await refresh(next.refreshToken)).body
    await new Caller(last.accessToken).call('GET', '/v1/me')
    expect((await refresh(tokens.refreshToken)).status).toBe(401)
    expect((await refresh(last.refreshToken)).status).toBe(401)
    await new Caller(last.accessToken).fails('UNAUTHENTICATED', 'GET', '/v1/me')
  })

  it('동시에 여러 번 보내도 살아 있는 새 토큰은 하나다', async () => {
    const { body: { tokens, me } } = await finish(await begin('01055556666'))
    await Promise.all(Array.from({ length: 8 }, () => refresh(tokens.refreshToken)))
    const { results } = await env.DB.prepare('SELECT * FROM refresh_tokens WHERE user_id = ? AND used_at IS NULL').bind(me.userId).all()
    expect(results).toHaveLength(1)
  })

  it('점주는 30일, 손님은 90일 동안 안 쓰면 끝난다', async () => {
    const owner = (await finish(await begin())).body.tokens, guest = (await finish(await begin('01033334444'))).body.tokens
    vi.setSystemTime(Date.now() + 30 * DAY)
    expect((await refresh(owner.refreshToken)).status).toBe(401)
    expect((await refresh(guest.refreshToken)).status).toBe(200)
    expect((await refresh('없는 토큰')).status).toBe(401)
  })
})

describe('지점과 역할', () => {
  it('일하는 지점이 없는 사람은 매장 일을 못 하고 메뉴판만 본다', async () => {
    const someone = await member('OWNER', '01077778888')
    expect((await someone.call<Me>('GET', '/v1/me')).memberships).toEqual([])
    await someone.fails('FORBIDDEN', 'GET', '/v1/stores/coffee/orders')
    await someone.call('GET', '/v1/stores/coffee/catalog')
    await someone.call('GET', '/v1/stores/coffee/stock')
    await someone.fails('NOT_FOUND', 'GET', '/v1/stores/nowhere/stock')
  })

  it('주소에 지점이 없는 주문도 어느 지점 것인지 찾는다', async () => {
    const owner = await member(), { order } = await ordered(await kiosk('burger'), 'burger', { itemId: 'bul', options: { pack: ['one'] }, quantity: 1 })
    expect((await owner.call<Order>('GET', `/v1/orders/${order.orderId}`)).storeId).toBe('burger')
    await owner.fails('NOT_FOUND', 'GET', '/v1/orders/ord_00000000000000000000000000')
  })

  it('그만둔 직원은 토큰이 남아 있어도 바로 막힌다', async () => {
    const manager = await member('MANAGER')
    await manager.call('GET', '/v1/stores/coffee/orders')
    await env.DB.prepare("UPDATE staff_members SET active = 0 WHERE store_id = 'coffee' AND role = 'MANAGER'").run()
    await manager.fails('FORBIDDEN', 'GET', '/v1/stores/coffee/orders')
    await manager.call('GET', '/v1/stores/burger/orders')
  })
})
