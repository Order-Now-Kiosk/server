// 서버의 입구(Cloudflare Worker).
// 요청 하나가 지나가는 길:  토큰과 역할 확인 → 요청 모양 확인 → 처리(D1 만 쓰면 여기서, 주문에 관한 것은 StoreHub 에서) → 답
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import { authorize } from './auth/actor'
import { isOn, type Env } from './env'
import { hubHandlers } from './hub/handlers'
import { SOCKET_HEADER, type SocketRequest } from './hub/store-hub'
import { contract, type Operation } from './lib/contract'
import { ApiError, errorBody, fail, httpStatus, invalid } from './lib/errors'
import { newId, sha256, stableJson } from './lib/ids'
import { guide } from './worker/guide'
import type { Answer, WorkerHandler } from './worker/handler'
import { issueDeviceToken, listStaff, registerDevice, unlockStaff } from './worker/devices'
import { hubOf } from './worker/hub'
import { readInput } from './worker/input'
import { getCatalog, getLayout } from './worker/menu'

export { StoreHub } from './hub/store-hub'

/** StoreHub 를 거치지 않는 API. 이름은 openapi.yaml 의 operationId */
const workerHandlers: Record<string, WorkerHandler> = { registerDevice, issueDeviceToken, listStaff, unlockStaff, getCatalog, getLayout }

type App = { Bindings: Env; Variables: { requestId: string; op?: string; code?: string } }
type Ctx = Context<App>
const app = new Hono<App>()

/* ── 모든 요청 ── */
app.use(async (c, next) => {
  const started = Date.now()
  c.set('requestId', newId('req', started))
  await next()
  /* 로그에는 누가 무엇을 눌렀는지, 전화번호, 카드, 손님의 말을 적지 않는다 */
  if (c.get('op')) console.log(JSON.stringify({ requestId: c.get('requestId'), op: c.get('op'), status: c.res.status, code: c.get('code'), ms: Date.now() - started }))
})

const errorAnswer = (c: Ctx, e: unknown): Response => {
  const error = e instanceof ApiError ? e : new ApiError('INTERNAL')
  if (!(e instanceof ApiError)) console.error(JSON.stringify({ requestId: c.get('requestId'), op: c.get('op'), error: e instanceof Error ? e.stack : String(e) }))
  c.set('code', error.code)
  return Response.json(errorBody(error.code, c.get('requestId'), error.extra), { status: httpStatus(error.code), headers: { 'cache-control': 'no-store' } })
}
app.onError((e, c) => errorAnswer(c, e))
app.notFound(c => errorAnswer(c, new ApiError('NOT_FOUND')))


export default app
