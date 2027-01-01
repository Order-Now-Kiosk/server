// API 문서 화면(Swagger)에 줄 자료. DEMO=on 일 때만 준다
// 계약은 그대로 두고, 지금 되는 것인지와 누가 부를 수 있는지를 글로 덧붙인다
import source from '../generated/openapi.json'

interface DocOperation {
  operationId: string
  summary: string
  description?: string
  'x-roles': string[]
  'x-errors'?: string[]
}
interface DocParameter { required: boolean; description?: string }

const ROLES: Record<string, string> = {
  PUBLIC: '누구나(토큰 없이)', DEVICE_KIOSK: '키오스크', DEVICE_STAFF: '직원 태블릿', DEVICE_DISPLAY: '번호판',
  STAFF: '직원', MANAGER: '점장', OWNER: '점주', GUEST: '휴대폰 앱 손님', MEMBER: '휴대폰 앱 회원',
}
const ORDER = '**주문 하나를 해 보는 순서**(키오스크 토큰): startSession → getCatalog → changeCart → createOrder → startPayment → reportPaymentResult(CARD_READ, 그다음 APPROVED) → getOrder. '
  + '앞의 답에 나온 아이디와 revision 을 다음 요청에 옮겨 적습니다. 한 번 쓴 actionId 로 다른 내용을 보내면 KEY_REUSED 가 오므로 담을 때마다 끝 글자를 바꿉니다.'
export const NOT_READY = '🚧 준비 중 · '

/** ready 는 지금 되는 API 의 이름들(operationId) */
export function apiDocs(ready: ReadonlySet<string>) {
  const doc = structuredClone(source)
  const operations = Object.values(doc.paths).flatMap(path => Object.values(path)) as unknown as DocOperation[]
  for (const op of operations) {
    const notes = [`**부를 수 있는 사람:** ${op['x-roles'].map(r => ROLES[r] ?? r).join(', ')}`]
    if (op['x-errors']?.length) notes.push(`**나올 수 있는 오류:** ${op['x-errors'].map(e => `\`${e}\``).join(', ')}`)
    if (op.operationId === 'openEvents') notes.push('**실시간 연결(WebSocket)이라 이 화면에서는 눌러 볼 수 없습니다.** 쓰는 법은 docs/FRONTEND.md 에 있습니다.')
    if (!ready.has(op.operationId)) {
      op.summary = NOT_READY + op.summary
      notes.unshift('**아직 안 만들었습니다.** 지금 부르면 `NOT_FOUND`가 옵니다.')
    }
    op.description = [op.description, ...notes].filter(Boolean).join('\n\n')
  }
  /* 진짜 요청에는 꼭 있어야 하지만, 문서 화면이 대신 채우므로 빈칸이어도 눌러 볼 수 있게 한다 */
  const { IdempotencyKey, Client } = doc.components.parameters as unknown as Record<string, DocParameter>
  for (const p of [IdempotencyKey!, Client!]) Object.assign(p, { required: false, description: `${p.description ?? ''} **꼭 보내야 합니다.** 이 화면에서는 비워 두면 저절로 채웁니다.` })
  return {
    ...doc,
    servers: [{ url: '/', description: '지금 보고 있는 서버' }],
    info: { ...doc.info, description: `API ${operations.length}개 가운데 ${operations.filter(op => ready.has(op.operationId)).length}개가 됩니다. 나머지에는 "준비 중"이라고 적혀 있습니다.\n\n${ORDER}` },
  }
}
