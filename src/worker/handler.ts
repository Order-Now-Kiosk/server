import type { Actor } from '../auth/actor'
import type { Env } from '../env'

export interface WorkerRequest {
  env: Env
  actor: Actor | null
  params: Record<string, string>
  query: Record<string, unknown>
  body: unknown
  /** 함께 온 토큰. 누구나 부를 수 있는 API 가 부른 사람을 알아볼 때만 쓴다 */
  token: string | undefined
  /** Idempotency-Key. 계약에 없는 API 면 null */
  key: string | null
  /** If-Match. 화면이 읽었을 때의 버전. 새로 만드는 것이면 0. 계약에 없는 API 면 null */
  revision: number | null
  /** 부른 곳의 인터넷 주소. 마구 부르는 것을 막을 때만 쓴다 */
  ip: string
  /** 이 서버의 주소. https://… */
  origin: string
  /** 답을 보낸 뒤에도 이어서 할 일 */
  later: (work: Promise<unknown>) => void
  now: number
}
export interface Answer { status: number; body?: unknown; headers?: Record<string, string> }
export type WorkerHandler = (r: WorkerRequest) => Promise<Answer>
