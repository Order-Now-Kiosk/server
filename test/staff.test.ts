// 점주가 직원을 더하고, 고치고, 내보낸다
import { describe, expect, it } from 'vitest'
import { member, staff, tablet, type Caller } from './lib/world'
import { env } from 'cloudflare:workers'
import type { Me } from '../src/generated/schema'

interface Person { staffId: string; displayName: string; role: string }
const PATH = '/v1/stores/coffee/staff'
const people = async (who: Caller) => (await who.call<{ staff: Person[] }>('GET', PATH)).staff
const add = async (owner: Caller, more: Record<string, unknown> = {}) =>
  (await owner.call<{ staffId: string }>('POST', PATH, { displayName: '이새봄', role: 'STAFF', pin: '482913', ...more })).staffId
const edit = (owner: Caller, staffId: string, body: Record<string, unknown>) => owner.call('PATCH', `/v1/staff/${staffId}`, body)
const unlock = (staffId: string, pin: string) => ['POST', '/v1/staff/unlock', { staffId, pin }] as const
const ownerId = async (owner: Caller) => (await people(owner)).find(p => p.role === 'OWNER')!.staffId

describe('더하기', () => {
  it('더한 직원이 태블릿에 나오고 자기 PIN 으로 연다', async () => {
    const owner = await member(), t = await tablet(), staffId = await add(owner, { displayName: ' 이새봄 ' })
    expect(await people(t)).toContainEqual({ staffId, displayName: '이새봄', role: 'STAFF' })
    await t.fails('PIN_REJECTED', ...unlock(staffId, '000000'))
    expect(await t.call(...unlock(staffId, '482913'))).toMatchObject({ displayName: '이새봄', role: 'STAFF' })
  })
  it('전화번호를 적으면 그 지점만 매장 관리에 로그인한다', async () => {
    const owner = await member()
    await add(owner, { role: 'MANAGER', phone: '010-1234-0001' })
    const { memberships } = await (await member('MANAGER', '01012340001')).call<Me>('GET', '/v1/me')
    expect(memberships.map(m => [m.storeId, m.role])).toEqual([['coffee', 'MANAGER']])
  })
  it('같은 번호는 한 지점에 한 번만. 그만둔 사람의 번호는 다시 쓴다', async () => {
    const owner = await member(), first = await add(owner, { phone: '01012340002' })
    await owner.fails('INVALID_REQUEST', 'POST', PATH, { displayName: '둘째', role: 'STAFF', pin: '111111', phone: '01012340002' })
    await edit(owner, first, { active: false })
    await add(owner, { phone: '01012340002' })
  })
  it('빈 이름, 틀린 번호는 받지 않고, 같은 요청은 한 번만 한다', async () => {
    const owner = await member(), body = { displayName: '한번만', role: 'STAFF', pin: '111111' }
    await owner.fails('INVALID_REQUEST', 'POST', PATH, { ...body, displayName: '  ' })
    await owner.fails('INVALID_REQUEST', 'POST', PATH, { ...body, phone: '02-123-4567' })
    const key = crypto.randomUUID(), a = await owner.call('POST', PATH, body, { key })
    expect(await owner.call('POST', PATH, body, { key })).toEqual(a)
    expect((await people(owner)).filter(p => p.displayName === '한번만')).toHaveLength(1)
  })
})

describe('고치기와 내보내기', () => {
  it('내보내면 열려 있던 화면도 바로 막히고, 다시 부를 수 있다', async () => {
    const owner = await member(), t = await tablet(), staffId = await add(owner)
    const { tokens } = await t.call<{ tokens: { accessToken: string } }>(...unlock(staffId, '482913'))
    const s = await staff(t)
    s.token = tokens.accessToken
    await s.call('GET', '/v1/stores/coffee/orders?status=ACTIVE')
    await edit(owner, staffId, { active: false })
    await s.fails('UNAUTHENTICATED', 'GET', '/v1/stores/coffee/orders?status=ACTIVE')
    await t.fails('PIN_REJECTED', ...unlock(staffId, '482913'))
    expect((await people(owner)).some(p => p.staffId === staffId)).toBe(false)
    await edit(owner, staffId, { active: true })
    await t.call(...unlock(staffId, '482913'))
  })
  it('이름과 역할을 바꾸고, PIN 을 새로 정하면 막힌 것도 풀린다', async () => {
    const owner = await member(), t = await tablet(), staffId = await add(owner)
    await edit(owner, staffId, { displayName: '이한봄', role: 'MANAGER' })
    for (let i = 0; i < 5; i++) await t.fails('PIN_REJECTED', ...unlock(staffId, '999999'))
    await t.fails('PIN_REJECTED', ...unlock(staffId, '482913'))
    await edit(owner, staffId, { pin: '555555' })
    expect(await t.call(...unlock(staffId, '555555'))).toMatchObject({ displayName: '이한봄', role: 'MANAGER' })
    await owner.fails('INVALID_REQUEST', 'PATCH', `/v1/staff/${staffId}`, { displayName: '가'.repeat(21) })
  })
  it('로그인할 수 있는 마지막 점주는 내보내거나 낮추지 못한다', async () => {
    const owner = await member(), me = await ownerId(owner)
    await owner.fails('INVALID_REQUEST', 'PATCH', `/v1/staff/${me}`, { active: false })
    await owner.fails('INVALID_REQUEST', 'PATCH', `/v1/staff/${me}`, { role: 'STAFF' })
    /* 전화번호가 없는 점주는 로그인할 수 없으므로 세지 않는다 */
    await add(owner, { role: 'OWNER' })
    await owner.fails('INVALID_REQUEST', 'PATCH', `/v1/staff/${me}`, { active: false })
    await add(owner, { role: 'OWNER', phone: '01012340003' })
    await edit(owner, me, { role: 'MANAGER' })
    await edit(await member('OWNER', '01012340003'), me, { role: 'OWNER' })
  })
})

it('점주만 할 수 있고, 남의 지점 직원은 없는 것으로 보인다', async () => {
  const owner = await member(), manager = await member('MANAGER'), staffId = await add(owner)
  await manager.fails('FORBIDDEN', 'POST', PATH, { displayName: '몰래', role: 'OWNER', pin: '111111' })
  await manager.fails('FORBIDDEN', 'PATCH', `/v1/staff/${staffId}`, { role: 'OWNER' })
  await add(owner, { role: 'OWNER', phone: '01012340004' })
  const other = await member('OWNER', '01012340004'), burger = await env.DB.prepare("SELECT staff_id FROM staff_members WHERE store_id = 'burger' LIMIT 1").first<string>('staff_id')
  await other.fails('NOT_FOUND', 'PATCH', `/v1/staff/${burger}`, { active: false })
})

it('PIN 과 전화번호는 그대로 남지 않는다', async () => {
  await add(await member(), { pin: '739184', phone: '01098761234' })
  for (const table of ['staff_members', 'write_receipts']) {
    const text = JSON.stringify((await env.DB.prepare(`SELECT * FROM ${table}`).all()).results)
    expect(text).not.toContain('739184')
    expect(text).not.toContain('01098761234')
  }
})
