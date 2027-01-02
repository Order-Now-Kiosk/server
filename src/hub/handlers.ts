import type { HubHandler } from './context'
import { cartHandlers } from './cart'
import { deviceHandlers } from './device'
import { handoffHandlers } from './handoff'
import { helpHandlers } from './help'
import { mineHandlers } from './mine'
import { orderHandlers } from './order'
import { paymentHandlers } from './payment'
import { refundHandlers } from './refund'
import { reportHandlers } from './report'
import { sessionHandlers } from './session'
import { stockHandlers } from './stock'

/** StoreHub 가 맡은 API. 이름은 openapi.yaml 의 operationId 와 같다 */
export const hubHandlers: Record<string, HubHandler> = {
  ...sessionHandlers, ...cartHandlers, ...handoffHandlers, ...orderHandlers, ...mineHandlers, ...paymentHandlers, ...refundHandlers, ...reportHandlers, ...helpHandlers, ...stockHandlers, ...deviceHandlers,
}
