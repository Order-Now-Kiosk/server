import { contract } from './contract'
import type { ErrorBody, ErrorCode, LineDiff } from '../generated/schema'

/** 오류와 함께 보내는 것. 예: 지금 버전, 어느 칸이 틀렸는지 */
export type ErrorExtra = Partial<Pick<ErrorBody, 'currentRevision' | 'retryAfterSec' | 'errors'>> & {
  diffs?: LineDiff[]
  /** 안내 문구의 {maxQuantity} 자리에 넣을 개수. 답에 따로 싣지는 않는다 */
  maxQuantity?: number | undefined
}

/** 계약(errors.json)에 있는 오류. 이것을 던지면 그때까지 바꾼 것은 모두 없던 일이 된다 */
export class ApiError extends Error {
  constructor(readonly code: ErrorCode, readonly extra: ErrorExtra = {}, /** true 면 바꾼 것을 남긴다 */ readonly keep = false) {
    super(code)
  }
}

export function fail(code: ErrorCode, extra?: ErrorExtra, keep?: boolean): never {
  throw new ApiError(code, extra, keep)
}

/** 어느 칸이 왜 틀렸는지 하나만 적은 INVALID_REQUEST */
export function invalid(field: string, message: string): never {
  return fail('INVALID_REQUEST', { errors: [{ field, code: 'INVALID_REQUEST', message }] })
}

export const httpStatus = (code: ErrorCode) => contract.errors[code].http

/** 모든 오류의 답은 이 모양 하나 */
export const errorBody = (code: ErrorCode, requestId: string, { maxQuantity = 20, ...extra }: ErrorExtra = {}): ErrorBody =>
  ({ code, message: contract.errors[code].screen.replace('{maxQuantity}', String(maxQuantity)), requestId, ...extra })
