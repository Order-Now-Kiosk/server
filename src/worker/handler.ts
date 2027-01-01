import type { Actor } from '../auth/actor'
import type { Env } from '../env'

export interface WorkerRequest {
  env: Env
  actor: Actor | null
  params: Record<string, string>
  query: Record<string, unknown>
  body: unknown
  /** Idempotency-Key. 계약에 없는 API 면 null */
  key: string | null
  now: number
}
export interface Answer { status: number; body?: unknown; headers?: Record<string, string> }
export type WorkerHandler = (r: WorkerRequest) => Promise<Answer>
