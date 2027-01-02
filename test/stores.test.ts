// 앱에서 매장 찾기
import { env } from 'cloudflare:workers'
import { afterEach, describe, expect, it } from 'vitest'
import type { StoreSettings, StoreSummary } from '../src/generated/schema'
import { ifMatch, member } from './lib/world'

afterEach(() => { env.DEMO = 'on' })
/* 체험 매장 coffee 의 자리 */
const HERE = 'lat=37.5665&lng=126.978'
const find = async (query = '') => (await (await member('OWNER', '01066660001')).call<{ stores: StoreSummary[] }>('GET', `/v1/stores${query && `?${query}`}`)).stores
const ids = async (query?: string) => (await find(query)).map(s => s.storeId)

describe('근처 매장', () => {
  it('가까운 순서로 거리와 함께 준다', async () => {
    const stores = await find(HERE)
    expect(stores.map(s => s.storeId)).toEqual(['coffee', 'burger', 'korean'])
    expect(stores[0]).toMatchObject({ name: '모은커피', branch: '시청점', address: '서울 중구 세종대로 1길 10', distanceM: 0, open: true, nextOpenAt: null, preorder: false })
    /* 위도 0.0006도와 경도 0.0006도는 67m 와 53m */
    expect(stores[1]!.distanceM).toBeGreaterThan(80)
    expect(stores[1]!.distanceM).toBeLessThan(90)
  })
  it('반경 밖은 빼고, 2km 보다 넓게는 못 찾는다', async () => {
    expect(await ids(`${HERE}&radius=100`)).toEqual(['coffee', 'burger'])
    const m = await member()
    for (const bad of [`${HERE}&radius=2001`, `${HERE}&radius=0`, 'lat=37.5', 'lng=127', 'lat=91&lng=0', 'lat=0&lng=181', 'lat=abc&lng=1']) await m.fails('INVALID_REQUEST', 'GET', `/v1/stores?${bad}`)
  })
  it('먼 곳에서는 체험 서버만 근처에 있는 것으로 친다', async () => {
    const far = 'lat=35.1&lng=129.0'
    expect((await find(far)).map(s => s.distanceM)).toEqual([30, 160, 290])
    expect(await ids(`${far}&radius=200`)).toHaveLength(2)
    const m = await member()
    env.DEMO = 'off'
    expect(await m.call('GET', `/v1/stores?${far}`)).toEqual({ stores: [] })
  })
})

describe('이름으로 찾기', () => {
  it('띄어쓰기와 상관없이 찾고, 거리를 몰라도 된다', async () => {
    expect(await find(`q=${encodeURIComponent('모은 커피시청')}`)).toMatchObject([{ storeId: 'coffee', distanceM: null }])
    expect(await ids(`q=${encodeURIComponent('모은버거')}&lat=35.1&lng=129.0`)).toEqual(['burger'])
    expect(await ids(`q=${encodeURIComponent('없는가게')}`)).toEqual([])
    /* 찾는 말에 든 기호를 명령으로 읽지 않는다 */
    expect(await ids("q=%25")).toEqual([])
    expect(await ids("q='")).toEqual([])
  })
  it('아무것도 안 주면 모두 준다', async () => { expect(await ids()).toHaveLength(3) })
})

it('멈춘 매장은 닫힌 것으로 나온다', async () => {
  const owner = await member(), s = await owner.call<StoreSettings>('GET', '/v1/stores/korean/settings')
  await owner.call('PUT', '/v1/stores/korean/settings', { ...s, paused: true }, ifMatch(s.revision))
  expect((await find(HERE)).find(x => x.storeId === 'korean')).toMatchObject({ open: false })
})

describe('매장이 많을 때', () => {
  const put = (id: string, name: string, lat: number | null, lng: number | null) => env.DB.prepare(
    `INSERT INTO stores (${COLUMNS.join()}) SELECT ${COLUMNS.map(c => ({ store_id: '?1', name: '?2', branch: "''", lat: '?3', lng: '?4' })[c] ?? c).join()} FROM stores WHERE store_id = 'coffee'`).bind(id, name, lat, lng)
  let COLUMNS: string[] = []
  const q = (s: string) => `q=${encodeURIComponent(s)}`
  it('같은 이름이 200곳이 넘어도 가장 가까운 곳이 먼저 나온다', async () => {
    COLUMNS = (await env.DB.prepare("SELECT name FROM pragma_table_info('stores')").all<{ name: string }>()).results.map(c => c.name)
    await env.DB.batch([...Array.from({ length: 205 }, (_, i) => put(`chain-${i}`, '체인카페', i % 50 ? 35.1 : null, i % 50 ? 129 : null)), put('chain-near', '체인카페', 37.5665, 126.978)])
    const stores = await find(`${q('체인카페')}&${HERE}`)
    expect(stores).toHaveLength(50)
    expect(stores[0]).toMatchObject({ storeId: 'chain-near', distanceM: 0 })
  })
  it('전각 띄어쓰기와 악센트 글자가 든 이름도 찾고, 날짜 변경선 너머도 가깝다', async () => {
    await env.DB.batch([put('wide', '넓은\u3000찻집', 0, 179.999), put('accent', 'CAFÉ', null, null)])
    expect(await ids(q('넓은찻집'))).toEqual(['wide'])
    expect(await ids(q('cafÉ'))).toEqual(['accent'])
    expect(await find('lat=0&lng=-179.999')).toMatchObject([{ storeId: 'wide', distanceM: 222 }])
  })
})
