// 매장 설정. 저장하면 키오스크와 직원 화면에 바로 전해진다
import { storeActor } from '../auth/actor'
import type { StoreSettings } from '../generated/schema'
import { fail, invalid } from '../lib/errors'
import { isPaused } from '../hub/accepting'
import { DAY, dateOf, dayOf, iso } from '../lib/time'
import type { FieldError } from '../lib/validate'
import type { WorkerHandler } from './handler'
import { announce } from './hub'

/** 지금의 설정. 다시 열기로 한 시각이 지났으면 연 것으로 답한다 */
const read = async (env: Parameters<WorkerHandler>[0]['env'], storeId: string, now: number): Promise<StoreSettings & Required<Pick<StoreSettings, 'pausedUntil' | 'specialHours'>>> => {
  const s = await env.DB.prepare('SELECT settings, settings_revision FROM stores WHERE store_id = ?').bind(storeId).first<{ settings: string; settings_revision: number }>()
  if (!s) return fail('NOT_FOUND')
  const settings = JSON.parse(s.settings) as StoreSettings, paused = isPaused(settings, now)
  return { ...settings, paused, pausedUntil: paused ? settings.pausedUntil ?? null : null, specialHours: settings.specialHours ?? [], revision: s.settings_revision }
}

export const getSettings: WorkerHandler = async ({ env, params, now }) => ({ status: 200, body: await read(env, params.storeId!, now) })

/** 달력에 있는 날짜인지 보고, 지난 날은 뺀다. 60개까지만 적을 수 있는데 지난 날이 자리를 차지하지 않게 한다. 어제 저녁에 연 영업이 아직 안 끝났을 수 있어 어제 것은 남긴다 */
function upcoming<T>(list: T[], dateIn: (item: T) => string, field: (i: number) => string, now: number): T[] {
  const dates = list.map(dateIn), errors = dates.flatMap((date, i): FieldError[] => {
    const at = Date.parse(date), message = Number.isNaN(at) || dateOf(dayOf(at)) !== date ? '없는 날짜예요' : dates.indexOf(date) !== i ? '같은 날짜가 또 있어요' : null
    return message ? [{ field: field(i), code: 'INVALID_REQUEST', message }] : []
  })
  if (errors.length) fail('INVALID_REQUEST', { errors: errors.slice(0, 20) })
  const yesterday = dateOf(dayOf(now) - 1)
  return list.filter(item => dateIn(item) >= yesterday).sort((a, b) => (dateIn(a) < dateIn(b) ? -1 : 1))
}

const MAX_PAUSE = 7 * DAY
/** 다시 열 시각. 이미 지났으면 연 것으로 친다. 그 전에 열어 둔 화면이 그대로 저장할 수 있다 */
function pause(paused: boolean, until: string | null, now: number): Pick<StoreSettings, 'paused' | 'pausedUntil'> {
  const at = until === null ? null : Date.parse(until)
  if (!paused || (at !== null && at <= now)) return { paused: false, pausedUntil: null }
  if (at !== null && at > now + MAX_PAUSE) invalid('pausedUntil', '7일 안으로 정해 주세요')
  return { paused, pausedUntil: iso(at) }
}

export const saveSettings: WorkerHandler = async ({ env, actor, params, body, revision, now }) => {
  const storeId = params.storeId!, { revision: _, ...next } = body as StoreSettings
  if (!/^([01]\d|2[0-3]):/.test(next.businessDayStart)) invalid('businessDayStart', '00:00 부터 23:59 까지 적을 수 있어요')
  /* 새로 생긴 칸을 모르는 화면이 저장해도 지우지 않는다 */
  const kept = await read(env, storeId, now), { pausedUntil = kept.pausedUntil, specialHours = kept.specialHours } = next
  const settings = {
    ...next, pickupLabel: next.pickupLabel?.trim() || null, ...pause(next.paused, pausedUntil, now),
    closedDates: upcoming(next.closedDates, d => d, i => `closedDates[${i}]`, now), specialHours: upcoming(specialHours, d => d.date, i => `specialHours[${i}].date`, now),
  }
  /* 읽은 뒤에 다른 사람이 먼저 고쳤으면 덮어쓰지 않는다 */
  const saved = await env.DB.prepare('UPDATE stores SET settings = ?, settings_revision = settings_revision + 1 WHERE store_id = ? AND settings_revision = ?')
    .bind(JSON.stringify(settings), storeId, revision).run()
  if (!saved.meta.changes) fail('DRAFT_CHANGED', { currentRevision: (await read(env, storeId, now)).revision })
  await announce(env, storeActor(actor))
  return { status: 200, body: await read(env, storeId, now) }
}
