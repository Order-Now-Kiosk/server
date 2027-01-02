// 앱이 근처 매장을 찾거나 이름으로 찾는다
import type { StoreSummary } from '../generated/schema'
import { isOn } from '../env'
import { acceptingOf } from '../hub/accepting'
import type { StoreSettings } from '../hub/context'
import { invalid } from '../lib/errors'
import type { WorkerHandler } from './handler'

interface StoreRow { store_id: string; name: string; branch: string; address: string | null; lat: number | null; lng: number | null; settings: string }
interface Place { lat: number; lng: number }

const DEFAULT_RADIUS = 500, MAX_STORES = 50
/** 위도 1도의 길이(m) */
const DEGREE = 111_195
const RAD = Math.PI / 180

/** 두 곳 사이의 거리(m). 지구를 공으로 본다 (haversine) */
function metres(a: Place, b: Place): number {
  const h = Math.sin((b.lat - a.lat) * RAD / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin((b.lng - a.lng) * RAD / 2) ** 2
  return Math.round(2 * Math.asin(Math.min(1, Math.sqrt(h))) / RAD * DEGREE)
}

/** 위치를 주면 그 둘레를, 이름을 주면 어디에 있든 이름으로 찾는다. 둘 다 주면 이름으로 찾고 가까운 순서로 준다 */
export const findStores: WorkerHandler = async ({ env, query, now }) => {
  const { lat, lng, radius = DEFAULT_RADIUS, q } = query as { lat?: number; lng?: number; radius?: number; q?: string }
  if ((lat === undefined) !== (lng === undefined)) invalid(lat === undefined ? 'lat' : 'lng', '위도와 경도를 함께 보내 주세요')
  if (lat !== undefined && Math.abs(lat) > 90) invalid('lat', '-90 에서 90 사이예요')
  if (lng !== undefined && Math.abs(lng) > 180) invalid('lng', '-180 에서 180 사이예요')
  if (radius < 1) invalid('radius', '1 이상이어야 해요')
  const here = lat === undefined || lng === undefined ? null : { lat, lng },
    /* SQLite 의 lower 는 영어만 바꾼다. 여기서도 똑같이 해야 É 같은 글자가 맞는다 */
    name = (q ?? '').replace(/\s/g, '').replace(/[A-Z]/g, c => c.toLowerCase())

  const search = async (where: string, ...values: unknown[]) => {
    const { results } = await env.DB.prepare(`SELECT store_id, name, branch, address, lat, lng, settings FROM stores ${where}`).bind(...values).all<StoreRow>()
    return results.map(s => ({ ...s, distance: here && s.lat !== null && s.lng !== null ? metres(here, { lat: s.lat, lng: s.lng }) : null }))
  }
  /* 체험 매장은 지어낸 곳이라 어디서 부르든 근처에 있는 것으로 친다 */
  const pretend = (list: Awaited<ReturnType<typeof search>>) => list.map((s, i) => ({ ...s, distance: 30 + i * 130 }))

  let found
  if (name) {
    const where = "WHERE instr(lower(replace(replace(name || branch, ' ', ''), char(12288), '')), ?) > 0"
    /* 지점이 아주 많은 이름이어도 가까운 곳이 빠지지 않게, 자르기 전에 대강 가까운 순서로 세운다 */
    found = here
      ? await search(`${where} ORDER BY lat IS NULL OR lng IS NULL, (lat - ?) * (lat - ?) + (lng - ?) * (lng - ?) * ? LIMIT 200`, name, here.lat, here.lat, here.lng, here.lng, Math.cos(here.lat * RAD) ** 2)
      : await search(`${where} ORDER BY rowid LIMIT ?`, name, MAX_STORES)
  }
  else if (here) {
    const box = radius / DEGREE
    found = (await search('WHERE lat BETWEEN ? AND ?', here.lat - box, here.lat + box)).filter(s => s.distance !== null && s.distance <= radius)
    if (!found.length && isOn(env.DEMO)) found = pretend(await search('ORDER BY rowid LIMIT 3')).filter(s => s.distance <= radius)
  } else found = await search('ORDER BY rowid LIMIT ?', MAX_STORES)

  const stores = found.sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity) || 0).slice(0, MAX_STORES).map((s): StoreSummary => {
    const { open, nextOpenAt } = acceptingOf(JSON.parse(s.settings) as StoreSettings, now)
    /* 미리 주문은 아직 못 한다 (src/hub/context.ts 의 capabilities) */
    return { storeId: s.store_id, name: s.name, branch: s.branch, address: s.address, distanceM: s.distance, open, nextOpenAt, preorder: false }
  })
  return { status: 200, body: { stores } }
}
