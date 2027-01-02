// 휴대폰 앱의 비회원: 로그인 없이 시작하고, 나중에 회원이 된다
import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Me, Tokens } from '../src/generated/schema'
import { newId } from '../src/lib/ids'
import { Caller, member, SMS_CODE } from './lib/world'

const MINUTE = 60_000, CLIENT = 'android/1.0.0'
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }) })
afterEach(() => { vi.useRealTimers() })

const nobody = new Caller(null, CLIENT)
const installation = () => newId('ins', Date.now())
const begin = (installationId = installation()) => nobody.call<Tokens>('POST', '/v1/auth/guest', { installationId, platform: 'ANDROID' })
const as = (t: Tokens) => new Caller(t.accessToken, CLIENT)
const me = (c: Caller) => c.call<Me>('GET', '/v1/me')
const challenge = async (phone: string) => (await nobody.call<{ challengeId: string }>('POST', '/v1/auth/phone', { phone })).challengeId
const verify = (c: Caller, challengeId: string, key: string = crypto.randomUUID()) => c.raw<{ tokens: Tokens; me: Me }>('POST', '/v1/auth/phone/verify', { challengeId, code: SMS_CODE }, { key })
const idOf = async (t: Tokens) => (JSON.parse(atob(t.accessToken.split('.')[1]!)) as { sub: string }).sub

describe('비회원', () => {
  it('로그인 없이 시작해 메뉴판을 보고, 화면 단계를 저장한다', async () => {
    const g = as(await begin())
    expect(await me(g)).toEqual({ userId: null, guest: true, screenLevel: null, memberships: [] })
    await g.call('GET', '/v1/stores/coffee/catalog')
    await g.call('GET', '/v1/stores/coffee/stock')
    expect(await g.call('PATCH', '/v1/me', { screenLevel: 3 })).toMatchObject({ screenLevel: 3 })
    await g.fails('INVALID_REQUEST', 'PATCH', '/v1/me', { screenLevel: 5 })
    expect(await g.call('PATCH', '/v1/me', { screenLevel: null })).toMatchObject({ screenLevel: null })
  })
  it('같은 앱은 같은 비회원이고, 다른 앱은 다른 비회원이다', async () => {
    const mine = installation(), first = await begin(mine)
    await as(first).call('PATCH', '/v1/me', { screenLevel: 2 })
    expect((await me(as(await begin(mine)))).screenLevel).toBe(2)
    expect((await me(as(await begin()))).screenLevel).toBeNull()
    const both = await Promise.all([begin('ins_01KDT4QZ8M0000000000000001'), begin('ins_01KDT4QZ8M0000000000000001')])
    expect(await idOf(both[0])).toBe(await idOf(both[1]))
  })
  it('토큰을 새로 받아도 비회원이고, 훔친 토큰을 쓰면 모두 끊긴다', async () => {
    const t = await begin(), next = await nobody.call<Tokens>('POST', '/v1/auth/refresh', { refreshToken: t.refreshToken })
    expect((await me(as(next))).guest).toBe(true)
    await nobody.call('POST', '/v1/auth/refresh', { refreshToken: next.refreshToken })
    await nobody.fails('UNAUTHENTICATED', 'POST', '/v1/auth/refresh', { refreshToken: t.refreshToken })
    await as(next).fails('UNAUTHENTICATED', 'GET', '/v1/me')
  })
  it('답을 못 받아 다시 보내면 앞의 토큰은 버리고, 같은 키로 다른 앱을 보내면 거절한다', async () => {
    const body = { installationId: installation(), platform: 'ANDROID' }, key = crypto.randomUUID()
    const lost = await nobody.call<Tokens>('POST', '/v1/auth/guest', body, { key }), got = await nobody.call<Tokens>('POST', '/v1/auth/guest', body, { key })
    await nobody.fails('UNAUTHENTICATED', 'POST', '/v1/auth/refresh', { refreshToken: lost.refreshToken })
    await nobody.call('POST', '/v1/auth/refresh', { refreshToken: got.refreshToken })
    await nobody.fails('KEY_REUSED', 'POST', '/v1/auth/guest', { ...body, installationId: installation() }, { key })
  })
  it('매장 일은 할 수 없다', async () => {
    const g = as(await begin())
    await g.fails('FORBIDDEN', 'GET', '/v1/stores/coffee/orders')
    await g.fails('FORBIDDEN', 'GET', '/v1/stores/coffee/staff')
    await g.fails('FORBIDDEN', 'GET', '/v1/stores/coffee/settings')
  })
  it('설치 번호와 토큰을 그대로 적어 두지 않는다', async () => {
    const mine = installation(), t = await begin(mine)
    await verify(as(t), await challenge('01055550009'))
    for (const table of ['users', 'refresh_tokens', 'rate_limits', 'write_receipts']) {
      const text = JSON.stringify((await env.DB.prepare(`SELECT * FROM ${table}`).all()).results)
      for (const secret of [mine, t.refreshToken!, t.accessToken]) expect(text).not.toContain(secret)
    }
  })
})

describe('비회원에서 회원으로', () => {
  it('비회원을 회원에게 잇고, 비회원의 토큰은 모두 끝난다', async () => {
    const mine = installation(), t = await begin(mine), g = as(t)
    await g.call('PATCH', '/v1/me', { screenLevel: 4 })
    const { body } = await verify(g, await challenge('01055550001'))
    expect(body.me).toMatchObject({ guest: false, screenLevel: 4 })
    expect(await env.DB.prepare('SELECT merged_into FROM users WHERE user_id = ?').bind(await idOf(t)).first('merged_into')).toBe(body.me.userId)
    await g.fails('UNAUTHENTICATED', 'GET', '/v1/me')
    await nobody.fails('UNAUTHENTICATED', 'POST', '/v1/auth/refresh', { refreshToken: t.refreshToken })
    /* 로그아웃하고 다시 시작하면 앞사람과 이어지지 않는 새 비회원이다 */
    expect(await idOf(await begin(mine))).not.toBe(await idOf(t))
  })
  it('회원이 정해 둔 화면 단계가 먼저다', async () => {
    const m = await member('OWNER', '01055550002')
    await m.call('PATCH', '/v1/me', { screenLevel: 1 })
    const g = as(await begin())
    await g.call('PATCH', '/v1/me', { screenLevel: 4 })
    expect((await verify(g, await challenge('01055550002'))).body.me.screenLevel).toBe(1)
  })
  it('답을 못 받아 다시 보내도 된다', async () => {
    const g = as(await begin()), id = await challenge('01055550003'), key = crypto.randomUUID()
    const first = await verify(g, id, key), again = await verify(g, id, key)
    expect([first.status, again.status]).toEqual([200, 200])
    expect(again.body.me).toEqual(first.body.me)
  })
  it('비회원 토큰이 끝났으면 알려 주고, 문자 번호는 그대로 쓸 수 있다', async () => {
    const t = await begin()
    vi.setSystemTime(Date.now() + 14 * MINUTE)
    const id = await challenge('01055550004')
    vi.setSystemTime(Date.now() + 2 * MINUTE)
    expect((await verify(as(t), id)).status).toBe(401)
    const fresh = await nobody.call<Tokens>('POST', '/v1/auth/refresh', { refreshToken: t.refreshToken })
    expect((await verify(as(fresh), id)).body.me.guest).toBe(false)
  })
  it('한 비회원으로 두 번호에 동시에 로그인하면 한 명에게만 옮긴다', async () => {
    const g = as(await begin())
    await g.call('PATCH', '/v1/me', { screenLevel: 4 })
    const [a, b] = [await challenge('01055550010'), await challenge('01055550011')]
    const both = await Promise.all([verify(g, a), verify(g, b)])
    expect(both.filter(r => r.status === 200 && r.body.me.screenLevel === 4)).toHaveLength(1)
  })
  it('로그인과 시작이 겹쳐도 회원이 된 비회원의 토큰은 살아나지 않는다', async () => {
    for (let i = 0; i < 10; i++) {
      const mine = installation(), t = await begin(mine), old = await idOf(t), id = await challenge(`0105556${String(i).padStart(4, '0')}`)
      const [again] = await Promise.all([begin(mine), verify(as(t), id)])
      const r = await as(again).raw('GET', '/v1/me')
      expect(r.status).toBe(await idOf(again) === old ? 401 : 200)
      if (await idOf(again) === old) await nobody.fails('UNAUTHENTICATED', 'POST', '/v1/auth/refresh', { refreshToken: again.refreshToken })
    }
  })
  it('끊긴 비회원 토큰으로 로그인하면 조용히 넘어가지 않고 알려 준다', async () => {
    const t = await begin(), next = await nobody.call<Tokens>('POST', '/v1/auth/refresh', { refreshToken: t.refreshToken })
    await nobody.call('POST', '/v1/auth/refresh', { refreshToken: next.refreshToken })
    await nobody.fails('UNAUTHENTICATED', 'POST', '/v1/auth/refresh', { refreshToken: t.refreshToken })
    expect((await verify(as(next), await challenge('01055550012'))).status).toBe(401)
  })
  it('번호가 틀리면 비회원은 그대로다', async () => {
    const g = as(await begin()), id = await challenge('01055550005')
    await g.fails('CODE_REJECTED', 'POST', '/v1/auth/phone/verify', { challengeId: id, code: '999999' })
    expect((await me(g)).guest).toBe(true)
  })
  it('직원 토큰이나 엉터리 토큰을 붙여도 로그인은 된다', async () => {
    expect((await verify(await member('MANAGER'), await challenge('01055550006'))).status).toBe(200)
    expect((await verify(new Caller('a.b.c', CLIENT), await challenge('01055550007'))).status).toBe(200)
  })
})
