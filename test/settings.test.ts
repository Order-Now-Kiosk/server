// 매장 설정을 읽고 고치고, 키오스크에 바로 전해지는지
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session, StoreSettings } from '../src/generated/schema'
import { Caller, kiosk, member, pass, tablet } from './lib/world'

const MINUTE = 60_000, HOUR = 60 * MINUTE
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }) })
afterEach(() => { vi.useRealTimers() })

const read = (who: Caller, storeId = 'coffee') => who.call<StoreSettings>('GET', `/v1/stores/${storeId}/settings`)
const save = (who: Caller, s: StoreSettings, change: Partial<StoreSettings>, storeId = 'coffee', ifMatch = String(s.revision)) =>
  who.raw<StoreSettings>('PUT', `/v1/stores/${storeId}/settings`, { ...s, ...change }, { headers: { 'if-match': ifMatch } })
const everyDay = (...hours: [string, string][]) => Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map(day => [day, hours]))

describe('저장', () => {
  it('점장은 보기만 하고 점주가 고친다. 읽은 뒤에 바뀌었으면 거절한다', async () => {
    const owner = await member(), manager = await member('MANAGER'), first = await read(manager)
    expect((await save(manager, first, { pickupLabel: '1번 창구' })).status).toBe(403)
    const saved = await save(owner, first, { pickupLabel: ' 1번 창구 ' })
    expect(saved.body).toEqual({ ...first, pickupLabel: '1번 창구', revision: first.revision + 1 })
    expect(await read(manager)).toEqual(saved.body)
    const late = await save(owner, first, { paused: true })
    expect([late.status, (late.body as unknown as { currentRevision: number }).currentRevision]).toEqual([412, first.revision + 1])
    expect((await read(owner)).paused).toBe(false)
  })

  it('버전은 따옴표가 있어도 없어도 받고, 숫자가 아니면 거절한다', async () => {
    const owner = await member()
    for (const wrap of [(n: number) => `${n}`, (n: number) => `"${n}"`, (n: number) => `W/"${n}"`]) {
      const s = await read(owner)
      expect((await save(owner, s, {}, 'coffee', wrap(s.revision))).status).toBe(200)
    }
    expect((await save(owner, await read(owner), {}, 'coffee', '*')).status).toBe(400)
  })

  it('동시에 저장하면 하나만 된다', async () => {
    const owner = await member(), s = await read(owner), replies = await Promise.all(Array.from({ length: 6 }, (_, i) => save(owner, s, { pickupLabel: `${i}번 창구` })))
    expect(replies.filter(r => r.status === 200)).toHaveLength(1)
    expect(replies.filter(r => r.status === 412)).toHaveLength(5)
  })

  it('지난 쉬는 날은 빼고, 없는 날짜와 시각은 거절한다', async () => {
    vi.setSystemTime(Date.parse('2027-03-10T03:00:00Z'))
    const owner = await member(), s = await read(owner)
    expect((await save(owner, s, { closedDates: ['2027-05-05', '2027-03-09', '2027-03-10'] })).body.closedDates).toEqual(['2027-03-10', '2027-05-05'])
    const now = await read(owner), errors = async (change: Partial<StoreSettings>) => ((await save(owner, now, change)).body as unknown as { errors: { field: string }[] }).errors.map(e => e.field)
    expect(await errors({ closedDates: ['2027-02-30'] })).toEqual(['closedDates[0]'])
    expect(await errors({ businessDayStart: '29:00' })).toEqual(['businessDayStart'])
    expect(await errors({ hours: { mon: [['09:00', '25:00']] } })).toEqual(['hours.mon[0][1]'])
    await save(owner, now, { closedDates: [] })
  })
})

describe('화면에 바로 전하기', () => {
  it('매장을 멈추면 손님을 받지 않고, 키오스크와 직원 화면에 알린다', async () => {
    const owner = await member(), k = await kiosk(), t = await tablet(), heard = await k.listen('coffee'), desk = await t.listen('coffee')
    await save(owner, await read(owner), { paused: true })
    expect((await heard.waitFor('accepting.changed')).data).toEqual({ open: false, reason: 'STORE_PAUSED', nextOpenAt: null })
    await desk.waitFor('accepting.changed', e => !e.data.open)
    await k.fails('STORE_CLOSED', 'POST', '/v1/sessions', { storeId: 'coffee', channel: 'KIOSK' })
    await save(owner, await read(owner), { paused: false })
    await heard.waitFor('accepting.changed', e => e.data.open)
    expect(heard.of('flags.changed')).toEqual([])
  })

  it('기능을 켜면 알린다. 서버가 아직 못 하는 기능은 켜도 꺼진 것으로 답한다', async () => {
    const owner = await member(), k = await kiosk(), heard = await k.listen('coffee'), s = await read(owner)
    const saved = await save(owner, s, { flags: { voice: true, handoff: true, camera: true, newLayout: true }, cashEnabled: false, preorderEnabled: true })
    expect(saved.body.flags.voice).toBe(true)
    expect((await heard.waitFor('flags.changed')).data).toEqual({ voice: false, handoff: false, camera: true, newLayout: true })
    const session = await k.call<Session>('POST', '/v1/sessions', { storeId: 'coffee', channel: 'KIOSK' })
    expect(session.capabilities).toMatchObject({ voice: false, handoff: false, camera: true, newLayout: true, preorder: false, appPayment: false, cash: false })
  })

  it('여는 때와 닫는 때가 되면 저절로 알린다', async () => {
    vi.setSystemTime(Date.parse('2027-03-10T03:00:00Z')) // 한국 낮 12시
    const owner = await member(), k = await kiosk('burger'), heard = await k.listen('burger')
    await save(owner, await read(owner, 'burger'), { hours: everyDay(['09:00', '13:00'], ['14:00', '20:00']) }, 'burger')
    await pass(HOUR, 'burger')
    expect((await heard.waitFor('accepting.changed', e => !e.data.open)).data).toEqual({ open: false, reason: 'OUT_OF_HOURS', nextOpenAt: '2027-03-10T05:00:00.000Z' })
    /* 한 시간이 지나 토큰이 끝났다. 키오스크처럼 새 토큰으로 다시 붙는다 */
    const again = await (await k.login()).listen('burger')
    await pass(HOUR, 'burger')
    expect((await again.waitFor('accepting.changed', e => e.data.open && e.at === '2027-03-10T05:00:00.000Z')).entityId).toBe(k.id)
  })
})
