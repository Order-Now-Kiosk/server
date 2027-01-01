// 매장 설정. 저장하면 키오스크와 직원 화면에 바로 전해진다
import { storeActor } from '../auth/actor'
import type { StoreSettings } from '../generated/schema'
import { fail, invalid } from '../lib/errors'
import { dateOf, dayOf } from '../lib/time'
import type { FieldError } from '../lib/validate'
import type { WorkerHandler } from './handler'
import { tellHub } from './hub'

const read = async (env: Parameters<WorkerHandler>[0]['env'], storeId: string): Promise<StoreSettings> => {
  const s = await env.DB.prepare('SELECT settings, settings_revision FROM stores WHERE store_id = ?').bind(storeId).first<{ settings: string; settings_revision: number }>()
  return s ? { ...JSON.parse(s.settings) as StoreSettings, revision: s.settings_revision } : fail('NOT_FOUND')
}

export const getSettings: WorkerHandler = async ({ env, params }) => ({ status: 200, body: await read(env, params.storeId!) })

/** 지난 쉬는 날은 뺀다. 60일까지만 적을 수 있는데 지난 날이 자리를 차지하지 않게 한다 */
function closedDates(dates: string[], now: number): string[] {
  const errors = dates.flatMap((date, i): FieldError[] => {
    const at = Date.parse(date)
    return Number.isNaN(at) || dateOf(dayOf(at)) !== date ? [{ field: `closedDates[${i}]`, code: 'INVALID_REQUEST', message: '없는 날짜예요' }] : []
  })
  if (errors.length) fail('INVALID_REQUEST', { errors: errors.slice(0, 20) })
  const today = dateOf(dayOf(now))
  return dates.filter(date => date >= today).sort()
}

export const saveSettings: WorkerHandler = async ({ env, actor, params, body, revision, now }) => {
  const storeId = params.storeId!, { revision: _, ...next } = body as StoreSettings
  if (!/^([01]\d|2[0-3]):/.test(next.businessDayStart)) invalid('businessDayStart', '00:00 부터 23:59 까지 적을 수 있어요')
  const settings = { ...next, pickupLabel: next.pickupLabel?.trim() || null, closedDates: closedDates(next.closedDates, now) }
  /* 읽은 뒤에 다른 사람이 먼저 고쳤으면 덮어쓰지 않는다 */
  const saved = await env.DB.prepare('UPDATE stores SET settings = ?, settings_revision = settings_revision + 1 WHERE store_id = ? AND settings_revision = ?')
    .bind(JSON.stringify(settings), storeId, revision).run()
  if (!saved.meta.changes) fail('DRAFT_CHANGED', { currentRevision: (await read(env, storeId)).revision })
  await tellHub(env, storeActor(actor), 'storeChanged')
  return { status: 200, body: await read(env, storeId) }
}
