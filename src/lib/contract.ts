// 계약 파일에서 만든 contract.json 에 타입을 붙인다
import raw from '../generated/contract.json'
import type { ErrorCode } from '../generated/schema'

/** openapi.yaml 에 적힌 자료 모양. 쓰는 것만 */
export interface JsonSchema {
  $ref?: string
  type?: string | string[]
  const?: unknown
  enum?: unknown[]
  minLength?: number
  maxLength?: number
  pattern?: string
  format?: string
  minimum?: number
  maximum?: number
  minItems?: number
  maxItems?: number
  uniqueItems?: boolean
  items?: JsonSchema
  required?: string[]
  properties?: Record<string, JsonSchema>
  additionalProperties?: boolean | JsonSchema
  allOf?: JsonSchema[]
  oneOf?: JsonSchema[]
  anyOf?: JsonSchema[]
  discriminator?: { propertyName: string }
}

/** API 하나 */
export interface Operation {
  id: string
  method: string
  path: string
  /** 부를 수 있는 사람. PUBLIC 이면 누구나 */
  roles: string[]
  errors: string[]
  params: { name: string; in: 'path' | 'query' | 'header'; required: boolean; schema: JsonSchema }[]
  body: { required: boolean; type: string; schema: JsonSchema } | null
}

export type Machine = 'order' | 'paymentAttempt' | 'refund' | 'handoff' | 'helpRequest'

interface Contract {
  operations: Operation[]
  schemas: Record<string, JsonSchema>
  errors: Record<ErrorCode, { http: number; screen: string }>
  states: Record<Machine, { from: string[]; event: string; to: string }[]>
}

export const contract = raw as unknown as Contract
