// 매장 정보(이름, 주소, 전화번호, 사업자등록번호)와, 지금 주문을 받는지
import { storeActor } from '../auth/actor'
import type { Env } from '../env'
import type { StoreProfile } from '../generated/schema'
import { acceptingOf } from '../hub/accepting'
import type { StoreSettings } from '../hub/context'
import { fail } from '../lib/errors'
import type { FieldError } from '../lib/validate'
import type { WorkerHandler } from './handler'
import { announce } from './hub'

const read = async (env: Env, storeId: string): Promise<StoreProfile> =>
  await env.DB.prepare(
    `SELECT name, branch, address, address_detail AS addressDetail, lat, lng, phone, business_no AS businessNo, profile_revision AS revision
     FROM stores WHERE store_id = ?`).bind(storeId).first<StoreProfile>() ?? fail('NOT_FOUND')

export const getStoreProfile: WorkerHandler = async ({ env, params }) => ({ status: 200, body: await read(env, params.storeId!) })

/** 사업자등록번호의 마지막 숫자는 앞의 아홉 숫자로 정해진다. 하나를 잘못 누른 것을 알아챈다 */
function isBusinessNo(digits: string): boolean {
  if (!/^\d{10}$/.test(digits)) return false
  const d = [...digits].map(Number), sum = [1, 3, 7, 1, 3, 7, 1, 3, 5].reduce((n, w, i) => n + w * d[i]!, Math.floor(d[8]! * 5 / 10))
  return (10 - sum % 10) % 10 === d[9]
}
const tidy = (text: string | null) => text?.normalize('NFC').replace(/\s+/g, ' ').trim() || null

export const saveStoreProfile: WorkerHandler = async ({ env, actor, params, body, revision }) => {
  const storeId = params.storeId!, b = body as StoreProfile, errors: FieldError[] = []
  const no = (field: string, message: string) => void errors.push({ field, code: 'INVALID_REQUEST', message })
  const name = tidy(b.name), phone = tidy(b.phone)?.replace(/ ?- ?| /g, '-') ?? null, business = b.businessNo.replace(/[\s-]/g, '')
  if (!name) no('name', '매장 이름을 적어 주세요')
  /* 이름은 영수증 프린터로 그대로 간다. 프린터를 움직이는 글자가 섞이면 안 된다 */
  for (const field of ['name', 'branch', 'address', 'addressDetail'] as const) if (/\p{Cc}/u.test(tidy(b[field]) ?? '')) no(field, '쓸 수 없는 글자가 있어요')
  if ((b.lat === null) !== (b.lng === null)) no(b.lat === null ? 'lat' : 'lng', '위도와 경도를 함께 적어 주세요')
  /* 02-123-4567, 010-1234-5678, 0507-1234-5678, 1588-1234 */
  if (phone && !/^(0\d{1,3}-?\d{3,4}|1\d{3})-?\d{4}$/.test(phone)) no('phone', '전화번호를 다시 봐 주세요')
  if (!isBusinessNo(business)) no('businessNo', '사업자등록번호를 다시 봐 주세요')
  if (errors.length) fail('INVALID_REQUEST', { errors })

  /* 읽은 뒤에 다른 사람이 먼저 고쳤으면 덮어쓰지 않는다 */
  const saved = await env.DB.prepare(
    `UPDATE stores SET name = ?, branch = ?, address = ?, address_detail = ?, lat = ?, lng = ?, phone = ?, business_no = ?, profile_revision = profile_revision + 1
     WHERE store_id = ? AND profile_revision = ?`,
  ).bind(name, tidy(b.branch) ?? '', tidy(b.address), tidy(b.addressDetail), b.lat, b.lng, phone, business.replace(/^(\d{3})(\d{2})/, '$1-$2-'), storeId, revision).run()
  if (!saved.meta.changes) fail('DRAFT_CHANGED', { currentRevision: (await read(env, storeId)).revision })
  /* 영수증과 키오스크의 매장 이름이 새것이 되게 한다 */
  await announce(env, storeActor(actor))
  return { status: 200, body: await read(env, storeId) }
}

/** 매장이 지금 새 주문을 받는지. 키오스크 하나만 멈춘 것은 기기 목록에 있다 */
export const getAccepting: WorkerHandler = async ({ env, params, now }) => {
  const settings = await env.DB.prepare('SELECT settings FROM stores WHERE store_id = ?').bind(params.storeId!).first<string>('settings') ?? fail('NOT_FOUND')
  return { status: 200, body: acceptingOf(JSON.parse(settings) as StoreSettings, now) }
}
