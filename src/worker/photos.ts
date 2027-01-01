// 메뉴 사진. 브라우저가 받은 주소에 파일을 바로 올리면(PUT), 확인하고 400px 과 1,200px WebP 로 다듬어 R2 에 둔다
import type { HonoRequest } from 'hono'
import { storeActor } from '../auth/actor'
import { keyedHash, sameText } from '../auth/hash'
import type { Env } from '../env'
import type { Photo } from '../generated/schema'
import { fail, invalid } from '../lib/errors'
import { newId } from '../lib/ids'
import { readAlpha, readHead, type Alpha } from '../lib/image'
import { HOUR, iso, MINUTE, SECOND } from '../lib/time'
import type { WorkerHandler, WorkerRequest } from './handler'

interface PhotoRow {
  store_id: string; photo_id: string; status: Photo['status']; content_type: string; bytes: number; cup_height_mm: number | null
  path_400: string | null; path_1200: string | null; reject_reason: string | null; tries: number; expires_at: number; started_at: number | null
}

const UPLOAD_MS = 10 * MINUTE
const MIN_SIDE = 1200, MAX_SIDE = 12_000, MAX_PIXELS = 100_000_000, MAX_CUP_MM = 1000
/** 다듬다가 이만큼 답이 없으면 멈춘 것으로 보고 다시 한다 */
const STUCK_MS = 30 * SECOND, MAX_TRIES = 3

const bucketOf = (env: Env) => env.PHOTOS ?? (() => { throw new Error('사진 저장소(R2)가 아직 연결되지 않았습니다. wrangler.jsonc 의 r2_buckets 를 보세요') })()
const imagesOf = (env: Env) => env.IMAGES ?? (() => { throw new Error('사진 다듬기(Images)가 아직 연결되지 않았습니다. wrangler.jsonc 의 images 를 보세요') })()
const originalKey = (photoId: string) => `originals/${photoId}`

/* ── 주소 ── */
/** 사진의 주소. '/' 로 시작하면 이 서버의 것, 그 밖은 체험 매장의 것이다 */
export const photoUrl = (env: Env, origin: string, path: string) => (/^https?:/.test(path) ? path : path.startsWith('/') ? origin + path : env.PHOTO_BASE_URL + path)
const signatureOf = (env: Env, photoId: string, expires: number) => keyedHash(env.TOKEN_SECRET, `upload:${photoId}:${expires}`)

const view = (env: Env, origin: string, p: PhotoRow): Photo => ({
  photoId: p.photo_id, status: p.status, url400: p.path_400 && photoUrl(env, origin, p.path_400), url1200: p.path_1200 && photoUrl(env, origin, p.path_1200),
  cupHeightMm: p.cup_height_mm, rejectReason: p.reject_reason,
})
const find = (env: Env, photoId: string) => env.DB.prepare('SELECT * FROM photos WHERE photo_id = ?').bind(photoId).first<PhotoRow>()
/** 우리 지점의 사진. 아니면 NOT_FOUND */
async function myPhoto({ env, actor, params }: WorkerRequest): Promise<PhotoRow> {
  const p = await find(env, params.photoId!)
  return p && p.store_id === storeActor(actor).storeId ? p : fail('NOT_FOUND')
}

/* ── 올리기 ── */
export const startPhotoUpload: WorkerHandler = async ({ env, actor, params, body, origin, later, now }) => {
  const { contentType, bytes, cupHeightMm = null } = body as { contentType: string; bytes: number; cupHeightMm?: number | null }, bucket = bucketOf(env)
  if (bytes < 1) invalid('bytes', '빈 파일이에요')
  if (cupHeightMm !== null && (cupHeightMm < 1 || cupHeightMm > MAX_CUP_MM)) invalid('cupHeightMm', `1부터 ${MAX_CUP_MM}까지 적을 수 있어요`)

  const photoId = newId('pho', now), expires = now + UPLOAD_MS
  await env.DB.prepare("INSERT INTO photos (store_id, photo_id, status, content_type, bytes, cup_height_mm, created_at, expires_at, created_by) VALUES (?, ?, 'UPLOADING', ?, ?, ?, ?, ?, ?)")
    .bind(params.storeId, photoId, contentType, bytes, cupHeightMm, now, expires, storeActor(actor).id).run()
  later(dropAbandoned(env, bucket, now))
  return {
    status: 201,
    body: { photo: view(env, origin, (await find(env, photoId))!), uploadUrl: `${origin}/uploads/${photoId}?expires=${expires}&signature=${await signatureOf(env, photoId, expires)}`, expiresAt: iso(expires) },
  }
}
/** 올리다 그만둔 것을 치운다 */
async function dropAbandoned(env: Env, bucket: R2Bucket, now: number): Promise<void> {
  const { results } = await env.DB.prepare("DELETE FROM photos WHERE rowid IN (SELECT rowid FROM photos WHERE status = 'UPLOADING' AND expires_at < ? LIMIT 20) RETURNING photo_id").bind(now - HOUR).all<{ photo_id: string }>()
  if (results.length) await bucket.delete(results.map(p => originalKey(p.photo_id)))
}

/** 브라우저가 파일을 보내는 곳. 계약의 API 가 아니라 uploadUrl 로 받은 주소다. 로그인 대신 주소의 서명을 본다 */
export async function receiveFile(env: Env, req: HonoRequest): Promise<Response> {
  const photoId = req.param('photoId') ?? '', expires = Number(req.query('expires')), signature = req.query('signature') ?? ''
  if (!Number.isSafeInteger(expires) || expires <= Date.now() || !sameText(signature, await signatureOf(env, photoId, expires))) fail('FORBIDDEN')
  const p = await find(env, photoId)
  if (p?.status !== 'UPLOADING') return fail('FORBIDDEN')
  /* 다 받기 전에 크기부터 본다 */
  if (Number(req.header('content-length')) !== p.bytes) invalid('bytes', '처음에 적은 크기와 달라요')
  if (req.header('content-type')?.split(';')[0]?.trim().toLowerCase() !== p.content_type) invalid('contentType', '처음에 적은 형식과 달라요')
  const file = await req.arrayBuffer()
  if (file.byteLength !== p.bytes) invalid('bytes', '처음에 적은 크기와 달라요')
  await bucketOf(env).put(originalKey(photoId), file, { httpMetadata: { contentType: p.content_type } })
  return new Response(null, { status: 200, headers: { 'cache-control': 'no-store' } })
}

/* ── 다듬기 ── */
/** 이 사진은 쓸 수 없다. 까닭은 올린 사람에게 그대로 보인다 */
class Rejected extends Error {}

/** 투명하지 않은 부분의 자리. 배경이 투명하지 않으면 거절한다 */
function subjectOf({ width, height, alpha }: Alpha) {
  let clear = 0, left = width, right = -1, top = height, bottom = -1
  alpha.forEach((a, i) => {
    if (a <= 8) return void clear++
    const x = i % width, y = (i - x) / width
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = y
  })
  if (right < 0) throw new Rejected('아무것도 보이지 않는 사진이에요')
  /* 모서리만 둥글게 자른 사진은 배경이 투명한 것이 아니다 */
  if (clear < alpha.length * 0.02) throw new Rejected('배경이 투명하지 않아요. 배경을 지운 사진을 올려 주세요')
  return { left, right, top, bottom }
}

const SAMPLE = 128
async function polish(env: Env, file: Uint8Array<ArrayBuffer>, declared: string): Promise<[small: string, large: string]> {
  const head = readHead(file), images = imagesOf(env), stream = () => new Response(file).body!
  if (!head || head.type !== declared) throw new Rejected('PNG 나 WebP 사진이 아니에요')
  const { width, height } = head, long = Math.max(width, height)
  if (long < MIN_SIDE) throw new Rejected(`사진이 작아요. 긴 변이 1,200px 이상이어야 해요 (지금 ${long.toLocaleString('en-US')}px)`)
  if (long > MAX_SIDE || width * height > MAX_PIXELS) throw new Rejected('사진이 너무 커요. 긴 변을 12,000px 아래로 줄여 주세요')

  /* 작게 줄인 것으로 투명한 곳을 찾는다 */
  const sample = await images.input(stream()).transform({ width: SAMPLE, height: SAMPLE, fit: 'scale-down' }).output({ format: 'image/png' })
  const seen = await readAlpha(new Uint8Array(await sample.response().arrayBuffer())), box = subjectOf(seen), scale = width / seen.width
  /* 투명한 가장자리를 자른다. 줄이면서 흐려진 한 점만큼은 남긴다. 내 컴퓨터의 모의 Images 는 자르지 않는다 */
  const left = Math.max(0, Math.floor((box.left - 1) * scale)), top = Math.max(0, Math.floor((box.top - 1) * scale))
  const trim = { left, top, width: Math.min(width, Math.ceil((box.right + 2) * scale)) - left, height: Math.min(height, Math.ceil((box.bottom + 2) * scale)) - top }

  const make = async (side: number): Promise<string> => {
    const made = await images.input(stream()).transform({ trim, width: side, height: side, fit: 'contain' }).output({ format: 'image/webp', quality: 85 })
    const bytes = await made.response().arrayBuffer(), hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].slice(0, 16).map(b => b.toString(16).padStart(2, '0')).join('')
    /* 이름이 내용에서 나오므로 사진이 바뀌면 주소도 바뀐다. 그래서 받은 쪽은 영원히 기억해도 된다 */
    const path = `/photos/${hash}.webp`
    await bucketOf(env).put(path.slice(1), bytes, { httpMetadata: { contentType: 'image/webp' } })
    return path
  }
  return [await make(400), await make(1200)]
}

/** 둘이 함께 시작해도 한 번만 한다. 멈춘 것은 이어서 한다 */
async function process(env: Env, photoId: string): Promise<void> {
  const now = Date.now()
  const p = await env.DB.prepare(
    `UPDATE photos SET status = 'PROCESSING', started_at = ?2, tries = tries + 1
     WHERE photo_id = ?1 AND (status = 'UPLOADING' OR (status = 'PROCESSING' AND started_at <= ?3)) RETURNING *`,
  ).bind(photoId, now, now - STUCK_MS).first<PhotoRow>()
  if (!p) return
  const finish = (status: 'READY' | 'REJECTED', paths: [string, string] | null, reason: string | null) =>
    env.DB.prepare("UPDATE photos SET status = ?, path_400 = ?, path_1200 = ?, reject_reason = ?, finished_at = ? WHERE photo_id = ? AND status = 'PROCESSING'")
      .bind(status, paths?.[0] ?? null, paths?.[1] ?? null, reason, Date.now(), photoId).run()
  const bucket = bucketOf(env)
  try {
    const file = await bucket.get(originalKey(photoId))
    if (!file) throw new Rejected('올린 파일을 찾지 못했어요. 다시 올려 주세요')
    await finish('READY', await polish(env, new Uint8Array(await file.arrayBuffer()), p.content_type), null)
  } catch (e) {
    if (e instanceof Rejected) await finish('REJECTED', null, e.message)
    else {
      console.error(JSON.stringify({ photoId, error: 'photo failed', try: p.tries, detail: String(e) }))
      if (p.tries >= MAX_TRIES) await finish('REJECTED', null, '사진을 읽지 못했어요. 다른 파일로 올려 주세요')
      /* 다음에 상태를 물어볼 때 바로 다시 한다 */
      else await env.DB.prepare("UPDATE photos SET started_at = 0 WHERE photo_id = ? AND status = 'PROCESSING'").bind(photoId).run()
      if (p.tries < MAX_TRIES) return
    }
  }
  await bucket.delete(originalKey(photoId))
}

export const finishPhotoUpload: WorkerHandler = async r => {
  const { env, origin, later } = r, p = await myPhoto(r)
  if (p.status === 'UPLOADING') {
    if (!await bucketOf(env).head(originalKey(p.photo_id))) fail('PHOTO_REJECTED', { errors: [{ field: 'file', code: 'PHOTO_REJECTED', message: '아직 올라온 파일이 없어요' }] })
    later(process(env, p.photo_id))
    return { status: 202, body: view(env, origin, { ...p, status: 'PROCESSING' }) }
  }
  return { status: 202, body: view(env, origin, p) }
}

export const getPhoto: WorkerHandler = async r => {
  const { env, origin, later, now } = r, p = await myPhoto(r)
  if (p.status === 'PROCESSING' && p.started_at! <= now - STUCK_MS) later(process(env, p.photo_id))
  return { status: 200, body: view(env, origin, p) }
}

/* ── 내려받기 ── */
/** 다듬은 사진. 누구나 볼 수 있다 */
export async function sendFile(env: Env, name: string): Promise<Response> {
  const file = /^[0-9a-f]{32}\.webp$/.test(name) && await bucketOf(env).get(`photos/${name}`)
  if (!file) return fail('NOT_FOUND')
  return new Response(file.body, { headers: {
    'content-type': 'image/webp', 'content-length': String(file.size), 'cache-control': 'public, max-age=31536000, immutable',
    'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'cross-origin',
  } })
}
