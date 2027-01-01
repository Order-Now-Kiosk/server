// 메뉴 사진: 올리고, 확인하고, 다듬고, 메뉴판에 붙인다
import { env, exports } from 'cloudflare:workers'
import { describe, expect, it, vi } from 'vitest'
import type { Catalog, Photo } from '../src/generated/schema'
import { readAlpha, readHead } from '../src/lib/image'
import { type Caller, ifMatch, member, openDraft, staff, tablet } from './lib/world'

/* ── 시험용 PNG 만들기 ── */
function crc(b: Uint8Array): number {
  let c = ~0
  for (const x of b) {
    c ^= x
    for (let i = 0; i < 8; i++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1
  }
  return ~c >>> 0
}
function chunk(kind: string, data: Uint8Array): Uint8Array {
  const body = new Uint8Array([...new TextEncoder().encode(kind), ...data]), out = new Uint8Array(body.length + 8), v = new DataView(out.buffer)
  v.setUint32(0, data.length)
  out.set(body, 4)
  v.setUint32(body.length + 4, crc(body))
  return out
}
/** 가운데에 갈색 네모가 있는 사진. margin 은 투명한 가장자리의 비율 */
async function png(width: number, height: number, margin = 0.2): Promise<Uint8Array<ArrayBuffer>> {
  const raw = new Uint8Array(height * (width * 4 + 1))
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const inside = x >= width * margin && x < width * (1 - margin) && y >= height * margin && y < height * (1 - margin)
    if (inside) raw.set([120, 70, 30, 255], y * (width * 4 + 1) + 1 + x * 4)
  }
  const packed = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer())
  const head = new Uint8Array(13), v = new DataView(head.buffer)
  v.setUint32(0, width)
  v.setUint32(4, height)
  head.set([8, 6], 8)
  return new Uint8Array(await new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', packed), chunk('IEND', new Uint8Array())] as Uint8Array<ArrayBuffer>[]).arrayBuffer())
}

interface Started { photo: Photo; uploadUrl: string; expiresAt: string }
const begin = (who: Caller, file: { length: number }, contentType = 'image/png', more = {}) =>
  who.call<Started>('POST', '/v1/stores/coffee/photos', { fileName: 'a.png', contentType, bytes: file.length, ...more })
const put = (url: string, body: Uint8Array<ArrayBuffer>, type = 'image/png') =>
  exports.default.fetch(url, { method: 'PUT', body, headers: { 'content-type': type, 'content-length': String(body.length) } })
const finish = (who: Caller, id: string) => who.call<Photo>('POST', `/v1/photos/${id}/complete`)
const settled = (who: Caller, id: string) => vi.waitFor(async () => {
  const p = await who.call<Photo>('GET', `/v1/photos/${id}`)
  expect(p.status).toMatch(/READY|REJECTED/)
  return p
}, 10_000)
async function upload(who: Caller, file: Uint8Array<ArrayBuffer>, type = 'image/png', more = {}): Promise<Photo> {
  const { photo, uploadUrl } = await begin(who, file, type, more)
  expect((await put(uploadUrl, file, type)).status).toBe(200)
  await finish(who, photo.photoId)
  return settled(who, photo.photoId)
}

it('올린 사진을 400px 과 1,200px WebP 로 다듬고, 공개한 메뉴판에 진짜 주소로 싣는다', async () => {
  const manager = await member('MANAGER'), file = await png(1500, 1000), { photo, uploadUrl } = await begin(manager, file, 'image/png', { cupHeightMm: 120 })
  expect(photo).toMatchObject({ status: 'UPLOADING', url400: null, url1200: null, cupHeightMm: 120, rejectReason: null })
  await manager.fails('PHOTO_REJECTED', 'POST', `/v1/photos/${photo.photoId}/complete`)
  const sent = await put(uploadUrl, file)
  expect([sent.status, sent.headers.get('access-control-allow-origin')]).toEqual([200, '*'])
  expect((await finish(manager, photo.photoId)).status).toBe('PROCESSING')
  const done = await settled(manager, photo.photoId)
  expect(done).toMatchObject({ status: 'READY', cupHeightMm: 120, rejectReason: null })

  for (const [url, side] of [[done.url400, 400], [done.url1200, 1200]] as const) {
    expect(url).toMatch(/^https:\/\/api\.test\/photos\/[0-9a-f]{32}\.webp$/)
    const r = await exports.default.fetch(url!), head = readHead(new Uint8Array(await r.arrayBuffer()))!
    expect([head.type, Math.max(head.width, head.height), r.headers.get('cache-control')]).toEqual(['image/webp', side, 'public, max-age=31536000, immutable'])
  }
  /* 다듬고 나면 원본은 지우고, 같은 주소로 또 올릴 수 없다 */
  expect(await env.PHOTOS!.head(`originals/${photo.photoId}`)).toBeNull()
  expect((await put(uploadUrl, file)).status).toBe(403)

  const d = await openDraft(manager), { value, revision } = d.items.find(e => e.value.itemId === 'latte')!, was = value.photoId
  await manager.call('PUT', '/v1/stores/coffee/items/latte', { ...value, photoId: photo.photoId }, ifMatch(revision))
  await manager.call('POST', '/v1/stores/coffee/catalog/publish', { expectedCatalogVersion: d.publishedVersion })
  const live = async () => (await manager.call<Catalog>('GET', '/v1/stores/coffee/catalog')).photos
  expect(await live()).toContainEqual({ photoId: photo.photoId, url400: done.url400, url1200: done.url1200, cupHeightMm: 120 })
  /* 예전 사진으로 되돌릴 수 있다 */
  await manager.call('PUT', '/v1/stores/coffee/items/latte', { ...value, photoId: was }, ifMatch(revision + 1))
  await manager.call('POST', '/v1/stores/coffee/catalog/publish', { expectedCatalogVersion: d.publishedVersion + 1 })
  expect((await live()).map(p => p.photoId)).toContain(was)
})

it('WebP 도 받는다', async () => {
  const webp = await env.IMAGES!.input(new Response(await png(1300, 1300)).body!).output({ format: 'image/webp' })
  const file = new Uint8Array(await webp.response().arrayBuffer())
  expect(readHead(file)).toEqual({ type: 'image/webp', width: 1300, height: 1300 })
  expect((await upload(await member('MANAGER'), file, 'image/webp')).status).toBe('READY')
})

describe('쓸 수 없는 사진은 까닭을 알려 준다', () => {
  it.each([
    ['긴 변이 1,200px 이 안 됨', () => png(1199, 800), '긴 변이 1,200px 이상'],
    ['배경이 꽉 참', () => png(1200, 800, 0), '배경이 투명하지 않아요'],
    ['아무것도 없음', () => png(1200, 800, 0.5), '아무것도 보이지 않는'],
    ['사진이 아님', () => Promise.resolve(new TextEncoder().encode('<script>alert(1)</script>'.repeat(4))), 'PNG 나 WebP'],
  ])('%s', async (_, make, reason) => {
    const p = await upload(await member('MANAGER'), await make() as Uint8Array<ArrayBuffer>)
    expect(p).toMatchObject({ status: 'REJECTED', url400: null, rejectReason: expect.stringContaining(reason) })
  })
})

it('주소의 서명, 크기, 형식이 다르면 파일을 받지 않는다', async () => {
  const manager = await member('MANAGER'), file = await png(1200, 1200), { uploadUrl, photo } = await begin(manager, file), other = await begin(manager, file)
  const url = (change: (u: URL) => void) => { const u = new URL(uploadUrl); change(u); return u.href }
  expect((await put(url(u => { u.pathname = `/uploads/${other.photo.photoId}` }), file)).status).toBe(403)
  expect((await put(url(u => { u.searchParams.set('expires', String(Date.now() + 1e9)) }), file)).status).toBe(403)
  expect((await put(uploadUrl, file.slice(0, -1))).status).toBe(400)
  expect((await put(uploadUrl, file, 'image/webp')).status).toBe(400)
  expect((await exports.default.fetch('https://api.test/photos/../originals/x')).status).toBe(404)
  await manager.fails('INVALID_REQUEST', 'POST', '/v1/stores/coffee/photos', { fileName: 'a.png', contentType: 'image/png', bytes: 5242881 })
  await manager.fails('INVALID_REQUEST', 'POST', '/v1/stores/coffee/photos', { fileName: 'a.gif', contentType: 'image/gif', bytes: 10 })
  await (await staff(await tablet())).fails('FORBIDDEN', 'GET', `/v1/photos/${photo.photoId}`)
  await (await staff(await tablet('burger'), 'MANAGER')).fails('NOT_FOUND', 'GET', `/v1/photos/${photo.photoId}`)
})

it('PNG 의 투명도를 읽는다', async () => {
  const { width, height, alpha } = await readAlpha(await png(10, 10))
  expect([width, height, alpha[0], alpha[55], alpha.filter(a => a === 255).length]).toEqual([10, 10, 0, 255, 36])
})
