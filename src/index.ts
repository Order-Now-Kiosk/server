// 서버의 입구(Cloudflare Worker).
// 요청 하나가 지나가는 길:  토큰과 역할 확인 → 요청 모양 확인 → 처리(D1 만 쓰면 여기서, 주문에 관한 것은 StoreHub 에서) → 답
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import { authorize, isApp, type StoreActor } from './auth/actor'
import { keyedHash } from './auth/hash'
import { isOn, type Env } from './env'
import { hubHandlers } from './hub/handlers'
import type { HubReply } from './hub/receipts'
import { SOCKET_HEADER, type SocketRequest } from './hub/store-hub'
import { contract, type Operation } from './lib/contract'
import { ApiError, errorBody, fail, httpStatus, invalid } from './lib/errors'
import { newId, stableJson } from './lib/ids'
import { MOCK_CARD_PAGE } from './providers/mock-cards'
import { getAiKey, saveAiKey } from './worker/ai-key'
import { apiDocs } from './worker/docs'
import docsPage from './worker/docs.html'
import { guide } from './worker/guide'
import type { Answer, WorkerHandler } from './worker/handler'
import { cardFor, deleteCard, getCardRegistration, listCards, startCardRegistration } from './worker/cards'
import { addStaff, checkPin, commandDevice, createDeviceCode, issueDeviceToken, listDevices, listStaff, registerDevice, revokeDevice, unlockStaff, updateDevice, updateStaff } from './worker/devices'
import { deleteMe } from './worker/delete-me'
import { keepRefs, locate } from './worker/app-refs'
import { hubOf } from './worker/hub'
import { readInput } from './worker/input'
import { finishPhoneLogin, getMe, refreshTokens, startGuest, startPhoneLogin, updateMe } from './worker/login'
import { getLayoutDraft, listLayouts, publishLayout, restoreLayout, saveLayoutDraft } from './worker/layout-draft'
import { getCatalog, getLayout } from './worker/menu'
import { getCatalogDraft, publishCatalog, saveAlternatives, saveCategories, saveItem, saveOptionGroup } from './worker/menu-draft'
import { listEasyNames, saveEasyName } from './worker/easy-names'
import { importItems } from './worker/menu-import'
import { listMyOrders } from './worker/my-orders'
import { once } from './worker/once'
import { finishPhotoUpload, getPhoto, receiveFile, sendFile, startPhotoUpload } from './worker/photos'
import { getSettings, saveSettings } from './worker/settings'
import { createShare, getShare } from './worker/shares'
import { getAccepting, getStoreProfile, saveStoreProfile } from './worker/store-profile'
import { findStores } from './worker/stores'
import { suggestAliases } from './worker/suggest-aliases'
import { suggestEasyNames } from './worker/suggest-easy-names'

export { StoreHub } from './hub/store-hub'

/** StoreHub 를 거치지 않는 API. 이름은 openapi.yaml 의 operationId */
const workerHandlers: Record<string, WorkerHandler> = {
  startGuest, startPhoneLogin, finishPhoneLogin, refreshTokens, getMe, updateMe, deleteMe, listCards, startCardRegistration, getCardRegistration, deleteCard, listMyOrders, createShare, getShare,
  registerDevice, issueDeviceToken, createDeviceCode, listDevices, updateDevice, revokeDevice, commandDevice, listStaff, unlockStaff, addStaff, updateStaff,
  findStores, getSettings, saveSettings, getStoreProfile, saveStoreProfile, getAccepting, getCatalog, getLayout,
  getCatalogDraft, saveItem, saveOptionGroup, saveCategories, saveAlternatives, importItems, publishCatalog, listEasyNames, saveEasyName, suggestEasyNames, getAiKey, saveAiKey, suggestAliases,
  getLayoutDraft, saveLayoutDraft, publishLayout, listLayouts, restoreLayout,
  startPhotoUpload, finishPhotoUpload, getPhoto,
}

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

/* ── 실시간 연결. 브라우저는 여기에 헤더를 못 넣어서 토큰이 Sec-WebSocket-Protocol 로 온다 ── */
async function socketCaller(c: Ctx, opId: string, storeId: string | undefined) {
  const op = contract.operations.find(o => o.id === opId)!, protocols = (c.req.header('sec-websocket-protocol') ?? '').split(',').map(p => p.trim())
  c.set('op', op.id)
  const actor = await authorize(c.env, op, protocols.find(p => p.startsWith('bearer.'))?.slice(7), storeId === undefined ? {} : { storeId }, Date.now())
  if (c.req.header('upgrade')?.toLowerCase() !== 'websocket' || !protocols.includes('ordernow.v1')) return fail('NOT_FOUND')
  return actor
}
const openSocket = (env: Env, request: SocketRequest) =>
  hubOf(env, request.storeId).fetch('https://hub/events', { headers: { upgrade: 'websocket', [SOCKET_HEADER]: encodeURIComponent(JSON.stringify(request)) } })

app.get('/v1/stores/:storeId/events', async c => {
  const storeId = c.req.param('storeId'), actor = await socketCaller(c, 'openEvents', storeId)
  if (actor?.kind !== 'DEVICE') return fail('NOT_FOUND')
  const after = c.req.query('after')
  if (after !== undefined && !/^\d{1,15}$/.test(after)) invalid('after', '숫자여야 해요')
  return openSocket(c.env, { actor, storeId, after: after === undefined ? null : Number(after) })
})
/* 앱 손님이 이 지점에서 한 주문의 소식 */
app.get('/v1/me/events', async c => {
  const storeId = c.req.query('storeId') || undefined, actor = await socketCaller(c, 'openMyEvents', storeId)
  if (!storeId) return invalid('storeId', '지점을 적어 주세요')
  if (!actor || !isApp(actor)) return fail('NOT_FOUND')
  const app = await locate(c.env, actor, 'openMyEvents', { storeId }, null)
  return openSocket(c.env, { actor: app.actor, storeId, after: null })
})

/* ── 다른 주소(키오스크 화면)의 브라우저가 부를 수 있게 한다. 쿠키를 쓰지 않고 토큰만 보므로 어느 주소든 받는다 ── */
app.use(cors({
  origin: '*',
  allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  allowHeaders: ['authorization', 'content-type', 'idempotency-key', 'if-match', 'if-none-match', 'x-client'],
  exposeHeaders: ['etag', 'x-ordernow-note'],
  maxAge: 86400,
}))
/* ── 사진 파일. 본문이 5MB 까지라 아래의 64KB 제한보다 먼저 둔다 ── */
app.put('/uploads/:photoId', c => {
  c.set('op', 'uploadPhoto')
  return receiveFile(c.env, c.req)
})
app.get('/photos/:name', c => sendFile(c.env, c.req.param('name')))

app.use(bodyLimit({ maxSize: 64 * 1024, onError: c => errorAnswer(c as Ctx, new ApiError('INVALID_REQUEST', { errors: [{ field: '', code: 'INVALID_REQUEST', message: '본문이 너무 커요' }] })) }))

app.get('/', c => c.text(`Order Now 서버입니다.${isOn(c.env.DEMO) ? ' API 문서는 /docs 에 있습니다.' : ''}`))
// 실제 파일은 Workers가 먼저 제공한다. 화면을 직접 열거나 새로고침하면 같은 앱을 띄운다.
app.get('/manager', c => c.redirect('/manager/' + new URL(c.req.url).search, 308))
app.get('/manager/*', c => {
  const path = c.req.path.slice('/manager/'.length)
  if (path.startsWith('assets/') || path === 'assets' || path.includes('.')) return c.notFound()
  return c.env.ASSETS.fetch(new URL('/manager/index.html', c.req.url))
})

app.get('/ordernow.json', c => (isOn(c.env.DEMO) ? c.json(guide, 200, { 'cache-control': 'no-store' }) : errorAnswer(c, new ApiError('NOT_FOUND'))))

/* 모의 카드 등록에서 결제사 화면 대신 여는 곳 */
app.get('/mock/card', c => (isOn(c.env.MOCK_PAYMENT) ? c.html(MOCK_CARD_PAGE) : errorAnswer(c, new ApiError('NOT_FOUND'))))

/* API 문서 화면. 체험용 번호로 토큰을 받으므로 운영에서는 없는 주소다 */
const ready = new Set([...Object.keys(workerHandlers), ...Object.keys(hubHandlers), 'openEvents', 'openMyEvents'])
app.get('/docs', c => (isOn(c.env.DEMO) ? c.html(docsPage) : errorAnswer(c, new ApiError('NOT_FOUND'))))
app.get('/openapi.json', c => (isOn(c.env.DEMO) ? c.json(apiDocs(ready), 200, { 'cache-control': 'no-store' }) : errorAnswer(c, new ApiError('NOT_FOUND'))))

/* ── 계약에 있는 API ── */
async function answer(c: Ctx, op: Operation): Promise<Response> {
  const { env } = c, now = Date.now(), params = { ...c.req.param() } as Record<string, string>
  c.set('op', op.id)
  const token = c.req.header('authorization')?.replace(/^Bearer /i, '')
  const actor = await authorize(env, op, token, params, now)
  const { query, body, key, revision, client } = await readInput(c, op, params)

  let result: Answer
  const handler = workerHandlers[op.id]
  /* PIN 처럼 몇 자리 안 되는 것도 들어 있으므로 비밀 값과 섞어 줄인다 */
  const mark = key === null ? '' : await keyedHash(env.PIN_SECRET, stableJson([params, query, body, revision]))
  if (handler) {
    const work = () => handler({ env, actor, params, query, body, token, key, revision, ip: c.req.header('cf-connecting-ip') ?? '', origin: new URL(c.req.url).origin, later: w => c.executionCtx.waitUntil(w), now })
    /* 토큰 없이 부르는 것(로그인, 기기 등록)은 두 번 오는 것을 스스로 가린다 */
    result = key === null || !actor ? await work() : await once(env, { actorId: actor.id, op: op.id, key, mark }, now, work)
  } else {
    const app = isApp(actor!) ? await locate(env, actor, op.id, params, body) : null, storeId = app?.storeId ?? params.storeId ?? (actor as StoreActor).storeId
    /* 돈을 다루는 일은 PIN 을 다시 받는다. 여기서 확인하고 StoreHub 에는 넘기지 않는다 */
    const { pin, ...rest } = (body ?? {}) as { pin?: string }
    if (pin !== undefined) await checkPin(env, storeId, actor!.id, pin, now)
    const idempotency = key === null ? null : { key, mark }
    const card = app && op.id === 'startPayment' ? await cardFor(env, actor!.id, (body as { paymentMethodId?: string }).paymentMethodId) : null
    const reply = await hubOf(env, storeId).run({ storeId, op: op.id, actor: app?.actor ?? actor!, client, params, query, body: pin === undefined ? body : rest, card, idempotency }) as HubReply
    if ('error' in reply) return fail(reply.error, reply.extra)
    if (reply.refs) await keepRefs(env, storeId, reply.refs, now)
    result = { status: reply.status, body: reply.body }
  }

  const headers = { 'cache-control': 'no-store', ...result.headers }
  if (result.headers?.etag && c.req.header('if-none-match') === result.headers.etag) return new Response(null, { status: 304, headers })
  return result.body === undefined ? new Response(null, { status: result.status, headers }) : Response.json(result.body, { status: result.status, headers })
}

/* /v1/staff/unlock 같은 정해진 주소가 /v1/staff/{staffId} 보다 먼저 걸리게 줄을 세운다 */
const inOrder = [...contract.operations].sort((a, b) => (a.path.replaceAll('{', '~') < b.path.replaceAll('{', '~') ? -1 : 1))
for (const op of inOrder) {
  app.on(op.method, op.path.replace(/\{(\w+)\}/g, ':$1'), c => {
    if (ready.has(op.id)) return answer(c, op)
    const response = errorAnswer(c, new ApiError('NOT_FOUND'))
    response.headers.set('x-ordernow-note', `not-implemented-yet; ${op.id}`)
    return response
  })
}

export default app
