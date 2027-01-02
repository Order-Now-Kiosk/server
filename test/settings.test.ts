// 매장 설정을 읽고 고치고, 키오스크에 바로 전해지는지
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session, StoreSettings } from '../src/generated/schema'
import { Caller, kiosk, member, pass, query, tablet } from './lib/world'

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
    expect((await save(owner, s, { closedDates: ['2027-05-05', '2027-03-08', '2027-03-10', '2027-03-09'] })).body.closedDates).toEqual(['2027-03-09', '2027-03-10', '2027-05-05'])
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
    expect((await heard.waitFor('flags.changed')).data).toEqual({ voice: false, handoff: true, camera: true, newLayout: true })
    const session = await k.call<Session>('POST', '/v1/sessions', { storeId: 'coffee', channel: 'KIOSK' })
    expect(session.capabilities).toMatchObject({ voice: false, handoff: true, camera: true, newLayout: true, preorder: false, appPayment: false, cash: false })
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

/** 한국 시각으로 시계를 맞춘다. 2027-03-10 은 수요일 */
const at = (kst: string) => vi.setSystemTime(Date.parse(`${kst}+09:00`))
const utc = (kst: string) => new Date(Date.parse(`${kst}+09:00`)).toISOString()
const DAYTIME = { hours: everyDay(['09:00', '22:00']), closedDates: [], specialHours: [], paused: false, pausedUntil: null }
const errorsOf = (r: { body: unknown }) => (r.body as { errors: { field: string }[] }).errors.map(e => e.field)
/** 지금 키오스크가 듣는 답 */
async function accepting(storeId: string) {
  const k = await kiosk(storeId)
  return (await k.call<{ accepting: { open: boolean; reason: string | null; nextOpenAt: string | null } }>('POST', `/v1/devices/${k.id}/heartbeat`, { appVersion: '1.0.0' })).accepting
}

describe('정한 시각에 저절로 다시 열기', () => {
  it('그 시각이 되면 열고 알린다. 버전은 그대로라 열어 둔 화면이 그대로 저장된다', async () => {
    at('2027-03-10T12:00:00')
    const owner = await member(), until = utc('2027-03-10T12:10:00')
    await save(owner, await read(owner, 'burger'), DAYTIME, 'burger')
    const k = await kiosk('burger'), heard = await k.listen('burger'), old = (await save(owner, await read(owner, 'burger'), { paused: true, pausedUntil: until }, 'burger')).body
    expect(old).toMatchObject({ paused: true, pausedUntil: until })
    expect((await heard.waitFor('accepting.changed', e => !e.data.open)).data).toEqual({ open: false, reason: 'STORE_PAUSED', nextOpenAt: until })
    /* 알림을 기다리는 동안 시계가 조금 움직이므로 시각을 바로 맞춘다 */
    at('2027-03-10T12:09:59.999')
    await k.fails('STORE_CLOSED', 'POST', '/v1/sessions', { storeId: 'burger', channel: 'KIOSK' })
    await pass(1, 'burger')
    expect((await heard.waitFor('accepting.changed', e => e.data.open)).at).toBe(until)
    await k.call<Session>('POST', '/v1/sessions', { storeId: 'burger', channel: 'KIOSK' })
    expect(await read(owner, 'burger')).toMatchObject({ paused: false, pausedUntil: null, revision: old.revision })
    expect((await save(owner, old, { pickupLabel: '3번 창구' }, 'burger')).body).toMatchObject({ paused: false, pausedUntil: null, pickupLabel: '3번 창구' })
    /* 다시 연 뒤에 또 멈추면 직접 켤 때까지다 */
    const { pausedUntil: _, ...plain } = await read(owner, 'burger')
    expect((await save(owner, plain, { paused: true }, 'burger')).body).toMatchObject({ paused: true, pausedUntil: null })
    await save(owner, await read(owner, 'burger'), DAYTIME, 'burger')
  })

  it('영업시간 밖이면 다음에 여는 때를 알려 주고, 그때 까닭이 바뀐다', async () => {
    at('2027-03-10T21:00:00')
    const owner = await member()
    await save(owner, await read(owner, 'burger'), { ...DAYTIME, closedDates: ['2027-03-11'], paused: true, pausedUntil: utc('2027-03-10T23:00:00') }, 'burger')
    expect(await accepting('burger')).toEqual({ open: false, reason: 'STORE_PAUSED', nextOpenAt: utc('2027-03-12T09:00:00') })
    at('2027-03-10T23:00:00')
    expect(await accepting('burger')).toEqual({ open: false, reason: 'OUT_OF_HOURS', nextOpenAt: utc('2027-03-12T09:00:00') })
    const open = await member()
    await save(open, await read(open, 'burger'), DAYTIME, 'burger')
  })

  it('먼저 켜면 시각이 지워지고, 너무 먼 시각은 거절한다', async () => {
    at('2027-03-10T12:00:00')
    const owner = await member()
    expect(errorsOf(await save(owner, await read(owner), { paused: true, pausedUntil: utc('2027-03-17T12:00:01') }))).toEqual(['pausedUntil'])
    expect((await save(owner, await read(owner), { paused: true, pausedUntil: utc('2027-03-17T12:00:00') })).body.paused).toBe(true)
    const { pausedUntil, specialHours: _, ...old } = await read(owner)
    /* 새 칸을 모르는 웹이 다른 것을 저장해도 남는다 */
    expect((await save(owner, old, { pickupLabel: '4번 창구' })).body).toMatchObject({ paused: true, pausedUntil })
    expect((await save(owner, await read(owner), { paused: false })).body).toMatchObject({ paused: false, pausedUntil: null })
  })
})

describe('특정 날짜만 영업시간 바꾸기', () => {
  it('그날은 요일 시간 대신 쓰고, 새벽까지 이어지고, 쉬는 날이 먼저다', async () => {
    at('2027-03-10T12:00:00')
    const owner = await member(), { mon: _, ...week } = everyDay(['09:00', '22:00'])
    await save(owner, await read(owner, 'korean'), {
      ...DAYTIME, hours: week, closedDates: ['2027-03-14'],
      specialHours: [{ date: '2027-03-15', hours: [['10:00', '12:00']] }, { date: '2027-03-14', hours: [['10:00', '12:00']] }, { date: '2027-03-12', hours: [['18:00', '02:00']] }],
    }, 'korean')
    const see = async (time: string) => {
      at(time)
      const { open, reason, nextOpenAt } = await accepting('korean')
      return [open, reason, nextOpenAt]
    }
    expect(await see('2027-03-12T12:00:00')).toEqual([false, 'OUT_OF_HOURS', utc('2027-03-12T18:00:00')])
    expect(await see('2027-03-13T01:59:59')).toEqual([true, null, null])
    expect(await see('2027-03-13T02:00:00')).toEqual([false, 'OUT_OF_HOURS', utc('2027-03-13T09:00:00')])
    expect(await see('2027-03-14T11:00:00')).toEqual([false, 'CLOSED_DATE', utc('2027-03-15T10:00:00')])
    /* 쉬는 요일이지만 그날은 연다 */
    expect(await see('2027-03-15T11:00:00')).toEqual([true, null, null])
    expect(await see('2027-03-22T11:00:00')).toEqual([false, 'OUT_OF_HOURS', utc('2027-03-23T09:00:00')])
  })

  it('늘 여는 매장도 먼 그날의 여닫는 때에 저절로 알린다', async () => {
    at('2027-04-01T12:00:00')
    const owner = await member()
    await save(owner, await read(owner, 'korean'), { ...DAYTIME, hours: everyDay(['00:00', '00:00']), specialHours: [{ date: '2027-04-21', hours: [['10:00', '15:00']] }] }, 'korean')
    const changes: string[] = []
    for (let i = 0; i < 4; i++) {
      const [row] = await query<{ value: string }>("SELECT value FROM meta WHERE key = 'acceptingAt'", 'korean')
      changes.push(new Date(Number(row!.value)).toISOString())
      await pass(Number(row!.value) - Date.now(), 'korean')
    }
    expect(changes).toEqual(['2027-04-21T00:00:00', '2027-04-21T10:00:00', '2027-04-21T15:00:00', '2027-04-22T00:00:00'].map(utc))
  })

  it('날짜순으로 세우고 그제까지는 지운다. 없는 날짜와 겹친 날짜는 거절한다', async () => {
    at('2027-03-10T01:00:00')
    const owner = await member(), s = await read(owner), day = (date: string) => ({ date, hours: [['10:00', '15:00']] as [string, string][] }), put = (...dates: string[]) => save(owner, s, { specialHours: dates.map(day) })
    expect(errorsOf(await put('2027-02-30'))).toEqual(['specialHours[0].date'])
    expect(errorsOf(await put('2027-05-05', '2027-05-06', '2027-05-05'))).toEqual(['specialHours[2].date'])
    expect((await put('2027-05-05', '2027-03-08', '2027-03-09')).body.specialHours!.map(d => d.date)).toEqual(['2027-03-09', '2027-05-05'])
    const { specialHours: _, pausedUntil: __, ...old } = await read(owner)
    expect((await save(owner, old, {})).body.specialHours).toHaveLength(2)
    expect((await save(owner, await read(owner), { specialHours: [] })).body.specialHours).toEqual([])
  })

  it('자정이 지나 저장해도 어제의 쉬는 날이 남아 새벽에 열리지 않는다', async () => {
    at('2027-03-11T01:00:00')
    const owner = await member()
    await save(owner, await read(owner, 'burger'), { ...DAYTIME, hours: everyDay(['18:00', '02:00']), closedDates: ['2027-03-10'] }, 'burger')
    await save(owner, await read(owner, 'burger'), { pickupLabel: '1번' }, 'burger')
    expect(await accepting('burger')).toMatchObject({ open: false })
  })
})
