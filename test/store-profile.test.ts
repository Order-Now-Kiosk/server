// 매장 정보 보기와 고치기, 매장이 지금 주문을 받는지
import { expect, it } from 'vitest'
import type { Accepting, Catalog, Order, StoreProfile, StoreSettings } from '../src/generated/schema'
import { ifMatch, kiosk, member, paid, staff, tablet } from './lib/world'

const at = (storeId = 'coffee') => `/v1/stores/${storeId}/profile`, NEW = { branch: ' 강남  2호점 ', address: '서울 강남구 1', addressDetail: ' ', lat: 37.5, lng: 127, phone: '02-123-4567', businessNo: '1208147521' }

it('점주가 고치면 답, 로그인한 매장 이름, 영수증이 함께 바뀐다', async () => {
  const owner = await member('OWNER'), manager = await member('MANAGER'), before = await manager.call<StoreProfile>('GET', at())
  expect(before).toMatchObject({ addressDetail: null, phone: null, businessNo: '000-00-00000', revision: 1 })
  const saved = await owner.call<StoreProfile>('PUT', at(), { ...before, ...NEW }, ifMatch(1))
  expect(saved).toEqual({ ...before, ...NEW, branch: '강남 2호점', addressDetail: null, businessNo: '120-81-47521', revision: 2 })
  expect(await manager.call('GET', at())).toEqual(saved)

  const k = await kiosk(), { order } = await paid(k)
  expect(await k.call('GET', `/v1/orders/${(order as Order).orderId}/receipt`)).toMatchObject({ storeName: `${before.name} 강남 2호점`, businessNo: '120-81-47521' })
  /* 지점이 하나뿐인 매장은 이름 뒤에 빈칸이 남지 않는다 */
  await owner.call('PUT', at(), { ...saved, branch: '', lat: null, lng: null }, ifMatch(2))
  expect(await k.call('GET', `/v1/orders/${order.orderId}/receipt`)).toMatchObject({ storeName: before.name })
  /* 메뉴판의 이름도 다시 공개하지 않아도 바뀌고, 전에 받은 것을 그대로 쓰지 않는다 */
  const menu = await k.raw<Catalog>('GET', '/v1/stores/coffee/catalog'), tag = { headers: { 'if-none-match': menu.headers.get('etag')! } }
  expect(menu.body).toMatchObject({ name: before.name, branch: '' })
  expect((await k.raw('GET', '/v1/stores/coffee/catalog', undefined, tag)).status).toBe(304)
  const again = await owner.call<StoreProfile>('PUT', at(), { ...saved, name: '새 이름' }, ifMatch(3))
  expect((await k.raw<Catalog>('GET', '/v1/stores/coffee/catalog', undefined, tag)).body).toMatchObject({ name: '새 이름', branch: again.branch })
  /* 다른 매장은 그대로다 */
  expect(await owner.call('GET', at('burger'))).toMatchObject({ revision: 1, businessNo: '000-00-00000' })
})

it('잘못 적은 칸을 모두 알리고, 먼저 고친 사람의 것을 덮어쓰지 않는다', async () => {
  const owner = await member('OWNER'), now = await owner.call<StoreProfile>('GET', at('korean')), save = ifMatch(now.revision)
  const e = await owner.fails('INVALID_REQUEST', 'PUT', at('korean'), { ...now, name: '  ', lat: 37, lng: null, phone: '119', businessNo: '120-81-47522' }, save)
  expect(e.errors!.map(x => x.field)).toEqual(['name', 'lng', 'phone', 'businessNo'])
  const odd = await owner.fails('INVALID_REQUEST', 'PUT', at('korean'), { ...now, name: '\x00', branch: '1\x07층', address: '서울\x1b@', addressDetail: '지하\x001층', phone: '---02---1234---5678' }, save)
  expect(odd.errors!.map(x => x.field)).toEqual(['name', 'branch', 'address', 'addressDetail', 'phone'])
  for (const phone of ['1588-1234', '0507-1234-5678', '010 1234 5678']) now.revision = (await owner.call<StoreProfile>('PUT', at('korean'), { ...now, phone }, ifMatch(now.revision))).revision
  const both = await Promise.all(['가', '나'].map(name => owner.raw('PUT', at('korean'), { ...now, name }, ifMatch(now.revision))))
  expect(both.map(r => r.status).sort()).toEqual([200, expect.any(Number)])
  expect(await owner.fails('DRAFT_CHANGED', 'PUT', at('korean'), now, ifMatch(now.revision))).toMatchObject({ currentRevision: now.revision + 1 })
  await (await member('MANAGER')).fails('FORBIDDEN', 'PUT', at('korean'), now, ifMatch(now.revision))
  await (await staff(await tablet())).fails('FORBIDDEN', 'GET', at())
})

it('매장이 주문을 받는지와 까닭을 알려 준다', async () => {
  const owner = await member('OWNER'), manager = await member('MANAGER'), look = () => manager.call<Accepting>('GET', '/v1/stores/burger/accepting')
  expect(await look()).toEqual({ open: true, reason: null, nextOpenAt: null })
  const s = await owner.call<StoreSettings>('GET', '/v1/stores/burger/settings'), until = new Date(Date.now() + 3600_000).toISOString()
  await owner.call('PUT', '/v1/stores/burger/settings', { ...s, paused: true, pausedUntil: until }, ifMatch(s.revision))
  expect(await look()).toEqual({ open: false, reason: 'STORE_PAUSED', nextOpenAt: until })
  await (await staff(await tablet('burger'))).fails('FORBIDDEN', 'GET', '/v1/stores/burger/accepting')
})
