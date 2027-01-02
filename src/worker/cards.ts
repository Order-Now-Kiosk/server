// 회원이 앱에 등록한 카드
import type { AppCard } from '../hub/context'
import { isOn, type Env } from '../env'
import type { PaymentMethod } from '../generated/schema'
import { fail } from '../lib/errors'
import { newId } from '../lib/ids'
import { DAY, iso, MINUTE } from '../lib/time'
import { finishMockRegistrations } from '../providers/mock-cards'
import type { WorkerHandler } from './handler'

const REGISTRATION_MS = 10 * MINUTE

interface CardRow { payment_method_id: string; card_name: string; last4: string; is_default: number }
interface RegistrationRow { payment_method_id: string; status: 'PENDING' | 'SUCCEEDED' | 'FAILED'; expires_at: number }

/** 모의 등록은 시계 대신 조회할 때 마친다 */
const settle = async (env: Env, userId: string, now: number) => { if (isOn(env.MOCK_PAYMENT)) await finishMockRegistrations(env, userId, now) }

export const listCards: WorkerHandler = async ({ env, actor, now }) => {
  await settle(env, actor!.id, now)
  const { results } = await env.DB.prepare('SELECT * FROM cards WHERE user_id = ? ORDER BY created_at, payment_method_id').bind(actor!.id).all<CardRow>()
  return { status: 200, body: { paymentMethods: results.map((c): PaymentMethod => ({ paymentMethodId: c.payment_method_id, cardName: c.card_name, last4: c.last4, isDefault: !!c.is_default })) } }
}

export const startCardRegistration: WorkerHandler = async ({ env, actor, origin, now }) => {
  /* 진짜 결제사는 아직 정하지 않았다 */
  if (!isOn(env.MOCK_PAYMENT)) fail('PROVIDER_ERROR')
  const registrationId = newId('reg', now), expiresAt = now + REGISTRATION_MS
  await env.DB.batch([
    env.DB.prepare('DELETE FROM card_registrations WHERE expires_at <= ?').bind(now - DAY),
    env.DB.prepare("INSERT INTO card_registrations (registration_id, user_id, payment_method_id, status, created_at, expires_at) VALUES (?, ?, ?, 'PENDING', ?, ?)")
      .bind(registrationId, actor!.id, newId('pmt', now), now, expiresAt),
  ])
  return { status: 201, body: { registrationId, registrationUrl: `${origin}/mock/card?r=${registrationId}`, expiresAt: iso(expiresAt) } }
}

export const getCardRegistration: WorkerHandler = async ({ env, actor, params, now }) => {
  await settle(env, actor!.id, now)
  const r = await env.DB.prepare('SELECT * FROM card_registrations WHERE registration_id = ? AND user_id = ?').bind(params.registrationId, actor!.id).first<RegistrationRow>()
  if (!r) return fail('NOT_FOUND')
  const status = r.status === 'PENDING' && r.expires_at <= now ? 'EXPIRED' : r.status
  return { status: 200, body: { registrationId: params.registrationId, status, paymentMethodId: status === 'SUCCEEDED' ? r.payment_method_id : null } }
}

/** 기본 카드를 지우면 가장 먼저 등록한 카드가 기본이 된다 */
export const deleteCard: WorkerHandler = async ({ env, actor, params }) => {
  const [gone] = await env.DB.batch([
    env.DB.prepare('DELETE FROM cards WHERE payment_method_id = ? AND user_id = ?').bind(params.paymentMethodId, actor!.id),
    env.DB.prepare(
      `UPDATE cards SET is_default = 1 WHERE payment_method_id = (SELECT payment_method_id FROM cards WHERE user_id = ?1 ORDER BY created_at, payment_method_id LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM cards WHERE user_id = ?1 AND is_default = 1)`).bind(actor!.id),
  ])
  return gone!.meta.changes ? { status: 204 } : fail('NOT_FOUND')
}

/** 결제할 카드. 내 것이 아니거나 지웠으면 null */
export async function cardFor(env: Env, userId: string, paymentMethodId: string | undefined): Promise<AppCard | null> {
  if (!paymentMethodId) return null
  const c = await env.DB.prepare('SELECT * FROM cards WHERE payment_method_id = ? AND user_id = ?').bind(paymentMethodId, userId).first<CardRow>()
  return c && { cardName: c.card_name, last4: c.last4 }
}
