// 매장 쪽: 번호, 접수 알림, 실시간 알림, 도움 요청, 영업시간, 모의 직원, 브라우저에서 부르기
import { env, exports } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { evictDurableObject } from 'cloudflare:test'
import type { Board, HelpRequest, Order } from '../src/generated/schema'
import { contract } from '../src/lib/contract'
import { businessDate, businessDayEnd } from '../src/lib/time'
import { check } from '../src/lib/validate'
import { hubHandlers } from '../src/hub/handlers'
import { accept, callStaff, display, hub, kiosk, move, ordered, paid, pass, query, staff, start, tablet } from './lib/world'

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }) })
afterEach(() => { vi.useRealTimers() })

describe('주문 번호', () => {
  it('차례로 나가고, 999 다음은 101 이며, 안 찾아간 번호는 건너뛴다', async () => {
    const t = await tablet(), s = await staff(t), k = await kiosk(), next = async () => accept(t, (await paid(k)).order)
    expect((await next()).ticket!.number).toBe(101)
    const waiting = await next()
    expect(waiting.ticket!.number).toBe(102)
    await query('UPDATE ticket_counter SET last_number = 998')
    expect((await next()).ticket!.number).toBe(999)
    /* 101 과 102 는 아직 안 찾아갔다 */
    expect((await next()).ticket!.number).toBe(103)
    await move(s, await move(s, waiting, 'READY'), 'PICKED_UP')
    await query('UPDATE ticket_counter SET last_number = 101')
    expect((await next()).ticket!.number).toBe(102)
  })

  it('영업일이 바뀌면 다시 101 부터다', async () => {
    const t = await tablet('burger'), k = await kiosk('burger'), cola = { itemId: 'cola', options: {}, quantity: 1 }, s = await staff(t)
    const first = await accept(t, (await paid(k, 'burger', cola)).order)
    expect(first.ticket!.number).toBe(101)
    await move(s, await move(s, first, 'READY'), 'PICKED_UP')
    expect((await accept(t, (await paid(k, 'burger', cola)).order)).ticket!.number).toBe(102)
    vi.setSystemTime(businessDayEnd(Date.now(), '05:00') + 1)
    await Promise.all([t.login(), k.login()])
    expect((await accept(t, (await paid(k, 'burger', cola)).order)).ticket!.number).toBe(101)
  })

  it('새벽 2시 주문은 어제 것이고, 5시부터 오늘 것이다', () => {
    expect(businessDate(Date.parse('2026-12-31T17:00:00Z'), '05:00')).toBe('2026-12-31')
    expect(businessDate(Date.parse('2026-12-31T19:59:59Z'), '05:00')).toBe('2026-12-31')
    expect(businessDate(Date.parse('2026-12-31T20:00:00Z'), '05:00')).toBe('2027-01-01')
  })
})

describe('직원 화면', () => {
  it('접수가 늦으면 2·4·8·16·30초에 다시 알리고 30초부터 늦었다고 알린다', async () => {
    const t = await tablet('korean'), k = await kiosk('korean'), feed = await t.listen('korean')
    const { order } = await paid(k, 'korean', { itemId: (await firstPlain(k, 'korean')), options: {}, quantity: 1 })
    for (const seconds of [2, 2, 4, 8, 14]) await pass(seconds * SECOND, 'korean')
    await feed.waitFor('order.acceptance_delayed')
    expect(feed.of('order.paid').filter(e => e.entityId === order.orderId)).toHaveLength(6)
    expect(feed.of('order.acceptance_delayed')).toMatchObject([{ data: { orderId: order.orderId, attempts: 5 } }])
    await accept(t, order)
    await pass(5 * MINUTE, 'korean')
    expect(feed.of('order.paid')).toHaveLength(6)
  })
  it('서버가 하루 멈췄다 깨어나도 밀린 알림을 쏟아 내지 않는다', async () => {
    const k = await kiosk('korean'), { order } = await paid(k, 'korean', { itemId: (await firstPlain(k, 'korean')), options: {}, quantity: 1 })
    await pass(24 * HOUR, 'korean')
    expect((await query(`SELECT seq FROM events WHERE type = 'order.paid' AND entity_id = '${order.orderId}'`, 'korean')).length).toBeLessThan(10)
  })

  it('밀린 일 하나가 잘못돼도 주문은 계속 받는다', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {}), k = await kiosk('burger')
    await query("INSERT INTO payment_attempts (attempt_id, order_id, method, status, revision, amount_won, created_at, read_at) VALUES ('att_broken', 'ord_none', 'TERMINAL_CARD', 'PROCESSING', 1, 100, 0, 0)", 'burger')
    expect((await ordered(k, 'burger', { itemId: 'cola', options: {}, quantity: 1 })).order.status).toBe('PAYMENT_PENDING')
    expect(quiet).toHaveBeenCalled()
    await query("DELETE FROM payment_attempts WHERE attempt_id = 'att_broken'", 'burger')
    /* 30초 뒤에는 다시 한다 */
    await pass(31 * MINUTE, 'burger')
    expect(await query(`SELECT status FROM sessions WHERE device_id = '${k.id}'`, 'burger')).toEqual([{ status: 'EXPIRED' }])
    quiet.mockRestore()
  })

  it('지금과 다른 것을 보고 누르면 거절하고, 잘못 눌렀으면 되돌린다', async () => {
    const t = await tablet(), s = await staff(t), k = await kiosk(), accepted = await accept(t, (await paid(k)).order)
    await s.fails('ORDER_STATE', 'POST', `/v1/orders/${accepted.orderId}/transitions`, { to: 'PICKED_UP', expectedRevision: accepted.revision })
    const ready = await move(s, accepted, 'READY', { counter: '1번 창구' })
    expect(ready.ticket!.counter).toBe('1번 창구')
    expect((await s.fails('ORDER_STATE', 'POST', `/v1/orders/${accepted.orderId}/transitions`, { to: 'PICKED_UP', expectedRevision: accepted.revision })).currentRevision).toBe(ready.revision)
    const undone = await move(s, ready, 'ACCEPTED')
    expect(undone).toMatchObject({ status: 'ACCEPTED', readyAt: null, ticket: { number: accepted.ticket!.number } })
    const { orders } = await t.call<{ orders: Order[] }>('GET', '/v1/stores/coffee/orders')
    expect(orders.map(o => o.orderId)).toContain(accepted.orderId)
    await move(s, await move(s, undone, 'READY'), 'PICKED_UP')
    expect((await s.call<{ orders: Order[] }>('GET', '/v1/stores/coffee/orders?status=PICKED_UP')).orders.map(o => o.orderId)).toContain(accepted.orderId)
  })

  it('10분이 지나도 안 찾아간 번호는 따로 보인다', async () => {
    const t = await tablet(), s = await staff(t), screen = await display(), ready = await move(s, await accept(t, (await paid(await kiosk())).order), 'READY')
    await pass(10 * MINUTE)
    const board = await screen.call<Board>('GET', '/v1/stores/coffee/board')
    expect(board.waiting).toContain(ready.ticket!.number)
    expect(JSON.stringify(board)).not.toMatch(/아메리카노|Won/)
  })
})

const firstPlain = async (k: Awaited<ReturnType<typeof kiosk>>, storeId: string) =>
  (await k.call<{ items: { itemId: string; active: boolean; groupIds: string[] }[] }>('GET', `/v1/stores/${storeId}/catalog`)).items.find(i => i.active && !i.groupIds.length)!.itemId

describe('실시간 알림', () => {
  it('끊겼다 붙으면 놓친 것만 차례로 받는다', async () => {
    const k = await kiosk(), first = await k.listen('coffee'), { seq } = await first.waitFor('snapshot')
    first.socket.close(1000)
    /* 서버가 바로 답해야 화면이 기다리지 않고 다시 붙는다 */
    await vi.waitFor(() => expect(first.closed).toMatchObject({ code: 1000 }))
    await callStaff(k)
    const again = await k.listen('coffee', seq), missed = await again.waitFor('help.changed')
    expect(again.of('snapshot')).toEqual([])
    expect(missed.seq).toBeGreaterThan(seq)
    /* 서버에 없는 번호부터 달라고 하면 지금 모습을 통째로 준다 */
    const lost = await k.listen('coffee', 999_999)
    expect((await lost.waitFor('snapshot')).data.snapshot.helpRequest).toMatchObject({ kind: 'HELP', status: 'NEW' })
  })

  it('StoreHub 가 잠들었다 깨도 연결과 주문이 그대로다', async () => {
    const k = await kiosk(), feed = await k.listen('coffee'), { order } = await ordered(k)
    await feed.waitFor('snapshot')
    await evictDurableObject(hub())
    await k.call('POST', `/v1/orders/${order.orderId}/payments`, { method: 'TERMINAL_CARD', expectedAmountWon: order.totalWon })
    await feed.waitFor('payment.changed', e => e.data.orderId === order.orderId)
  })

  it('ping 에 답하고, 토큰이 끝나면 닫고, 새 토큰을 보내면 이어 간다', async () => {
    const k = await kiosk(), old = await k.listen('coffee'), kept = await k.listen('coffee')
    old.socket.send('ping')
    await vi.waitFor(() => expect(old.texts).toEqual(['pong']))
    await pass(10 * MINUTE)
    await k.login()
    kept.socket.send(JSON.stringify({ type: 'auth', accessToken: k.token }))
    await vi.waitFor(async () => {
      kept.socket.send('ping')
      await Promise.resolve()
      expect(kept.texts.length).toBeGreaterThan(0)
    })
    await pass(6 * MINUTE)
    await vi.waitFor(() => expect(old.closed).toMatchObject({ code: 4401 }))
    expect(kept.closed).toBeNull()
    kept.socket.send(JSON.stringify({ type: 'auth', accessToken: 'nonsense' }))
    await vi.waitFor(() => expect(kept.closed).toMatchObject({ code: 4401 }))
  })

  it('토큰이 없거나 다른 지점이면 연결하지 않는다', async () => {
    const k = await kiosk(), open = (storeId: string, token: string) =>
      exports.default.fetch(`https://api.test/v1/stores/${storeId}/events`, { headers: { upgrade: 'websocket', 'sec-websocket-protocol': `ordernow.v1, bearer.${token}` } })
    expect((await open('coffee', 'x')).status).toBe(401)
    expect((await open('burger', k.token!)).status).toBe(403)
  })

  it('기기가 3분 동안 조용하면 직원 화면에 알린다', async () => {
    const k = await kiosk(), t = await tablet(), feed = await t.listen('coffee')
    const beat = (more = {}) => k.call<any>('POST', `/v1/devices/${k.id}/heartbeat`, { appVersion: '1.0.0', terminal: 'READY', printer: 'READY', ...more })
    expect(await beat()).toMatchObject({ accepting: { open: true }, capabilities: { cash: true, voice: false } })
    await beat({ printer: 'PAPER_OUT' })
    await feed.waitFor('device.health', e => e.data.problem === 'PAPER_OUT')
    await pass(3 * MINUTE)
    await feed.waitFor('device.health', e => e.data.problem === 'OFFLINE' && !e.data.online)
    await beat()
    await feed.waitFor('device.health', e => e.data.problem === 'NONE' && e.data.online)
  })
})

describe('도움 요청', () => {
  it('손님이 한 말은 직원에게만 보이고, 끝나면 모든 곳에서 지운다', async () => {
    const k = await kiosk(), t = await tablet(), s = await staff(t), feed = await k.listen('coffee'), staffFeed = await t.listen('coffee'), session = await start(k)
    const words = '이거 어떻게 해요', made = await callStaff(k, { sessionId: session.sessionId, askedText: words })
    expect(made.status).toBe(201)
    expect(made.body.askedText).toBeNull()
    expect((await callStaff(k)).status).toBe(200)
    expect((await staffFeed.waitFor('help.changed')).data.askedText).toBe(words)
    expect((await feed.waitFor('help.changed')).data.askedText).toBeNull()

    const url = `/v1/help-requests/${made.body.helpId}`, claimed = await s.call<HelpRequest>('POST', `${url}/claim`, undefined, { key: 'claim-key-00000001' })
    expect(claimed).toMatchObject({ status: 'COMING', assigneeName: '김직원', askedText: words })
    expect(await s.call('POST', `${url}/claim`, undefined, { key: 'claim-key-00000001' })).toEqual(claimed)
    await (await staff(t, 'MANAGER')).fails('ALREADY_CLAIMED', 'POST', `${url}/claim`)
    await k.call('DELETE', `/v1/sessions/${session.sessionId}?reason=HOME`)
    await feed.waitFor('help.changed', e => e.data.customerLeft)
    await s.call('POST', `${url}/complete`)
    for (const table of ['events', 'help_requests', 'command_receipts']) expect(JSON.stringify(await query(`SELECT * FROM ${table}`)), table).not.toContain(words)
  })

  it('손님이 잘못 불렀으면 거둔다', async () => {
    const k = await kiosk(), { body } = await callStaff(k)
    expect(await k.call('POST', `/v1/help-requests/${body.helpId}/cancel`)).toMatchObject({ status: 'DONE' })
    await (await kiosk()).fails('NOT_FOUND', 'POST', `/v1/help-requests/${body.helpId}/cancel`)
  })
})

it('문을 닫으면 새 손님을 받지 않고 다음에 여는 때를 알려 준다', async () => {
  const k = await kiosk('burger'), set = async (change: object) => {
    await env.DB.prepare("UPDATE stores SET settings = json_patch(settings, ?) WHERE store_id = 'burger'").bind(JSON.stringify(change)).run()
    vi.setSystemTime(Date.now() + 11 * SECOND)
  }
  const beat = async () => (await k.call<any>('POST', `/v1/devices/${k.id}/heartbeat`, { appVersion: '1.0.0' })).accepting
  vi.setSystemTime(Date.parse('2027-03-01T14:30:00Z')) // 월요일 밤 11시 반
  await k.login()
  const week = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map(d => [d, [['09:00', '22:00']]]))
  await set({ hours: week })
  expect(await beat()).toEqual({ open: false, reason: 'OUT_OF_HOURS', nextOpenAt: '2027-03-02T00:00:00.000Z' })
  await k.fails('STORE_CLOSED', 'POST', '/v1/sessions', { storeId: 'burger', channel: 'KIOSK' })
  await set({ hours: { ...week, mon: [['18:00', '02:00']] } })
  expect(await beat()).toMatchObject({ open: true })
  await set({ closedDates: ['2027-03-01'] })
  expect(await beat()).toEqual({ open: false, reason: 'CLOSED_DATE', nextOpenAt: '2027-03-02T00:00:00.000Z' })
  await set({ paused: true })
  expect(await beat()).toEqual({ open: false, reason: 'STORE_PAUSED', nextOpenAt: null })
})

it('하루 내내 여는 시간은 00:00~00:00 으로 적는다', async () => {
  const saved = async () => JSON.parse((await env.DB.prepare("SELECT settings FROM stores WHERE store_id = 'korean'").first<{ settings: string }>())!.settings).hours as Record<string, unknown>
  for (const [day, hours] of Object.entries(await saved())) expect(check({ $ref: '#/components/schemas/OpenHours' }, hours, contract.schemas), day).toEqual([])

  const k = await kiosk('korean'), beatAt = async (time: string) => {
    vi.setSystemTime(Date.parse(time))
    await k.login()
    return (await k.call<any>('POST', `/v1/devices/${k.id}/heartbeat`, { appVersion: '1.0.0' })).accepting
  }
  await env.DB.prepare("UPDATE stores SET settings = json_set(settings, '$.hours', json(?)) WHERE store_id = 'korean'").bind(JSON.stringify({ mon: [['00:00', '00:00']] })).run()
  const closed = (nextOpenAt: string) => ({ open: false, reason: 'OUT_OF_HOURS', nextOpenAt })
  expect(await beatAt('2027-02-28T14:59:59Z'), '일요일 밤').toEqual(closed('2027-02-28T15:00:00.000Z'))
  expect(await beatAt('2027-02-28T15:00:00Z'), '월요일 0시').toMatchObject({ open: true })
  expect(await beatAt('2027-03-01T14:59:59Z'), '월요일 밤').toMatchObject({ open: true })
  expect(await beatAt('2027-03-01T15:00:00Z'), '화요일 0시').toEqual(closed('2027-03-07T15:00:00.000Z'))
})

describe('브라우저에서 부르기', () => {
  const call = (path: string, init?: RequestInit) => exports.default.fetch(`https://api.test${path}`, init)
  it('다른 주소의 화면이 부를 수 있다', async () => {
    const r = await call('/v1/sessions', { method: 'OPTIONS', headers: { origin: 'http://localhost:5173', 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,idempotency-key,x-client,content-type' } })
    expect(r.status).toBe(204)
    expect(r.headers.get('access-control-allow-origin')).toBe('*')
    expect(r.headers.get('access-control-allow-headers')!.toLowerCase()).toContain('idempotency-key')
    const error = await call('/v1/stores/coffee/stock', { headers: { origin: 'http://localhost:5173', 'x-client': 'kiosk/1.0.0' } })
    expect(error.status).toBe(401)
    expect(error.headers.get('access-control-allow-origin')).toBe('*')
  })
  it('메뉴판이 그대로면 304 로 짧게 답한다', async () => {
    const k = await kiosk(), first = await k.raw('GET', '/v1/stores/coffee/catalog')
    const again = await k.raw('GET', '/v1/stores/coffee/catalog', undefined, { headers: { 'if-none-match': first.headers.get('etag')! } })
    expect(again.status).toBe(304)
  })
  it('아직 안 만든 API 는 NOT_FOUND 이고 그렇다고 알려 준다', async () => {
    const r = await call('/v1/voice/resolve', { method: 'POST' })
    expect(r.status).toBe(404)
    const later = contract.operations.find(o => o.id === 'claimHandoff')!
    const answer = await call(later.path.replace(/\{.*?\}/, 'hof_x'), { method: later.method })
    expect(answer.headers.get('x-ordernow-note')).toBe('not-implemented-yet; claimHandoff')
    expect((await call('/nowhere')).status).toBe(404)
  })
  it('안내 파일로 키오스크가 스스로 등록할 번호를 준다', async () => {
    expect(await (await call('/ordernow.json')).json()).toMatchObject({ api: 'ordernow', transport: 'http', demo: { registrationCodes: { coffee: '11111111' } } })
  })
})

it('맡은 API 이름은 모두 계약에 있다', () => {
  const known = new Set(contract.operations.map(o => o.id))
  expect(Object.keys(hubHandlers).filter(id => !known.has(id))).toEqual([])
})
