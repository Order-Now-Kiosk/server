// 켜져 있는 서버에 주문 하나를 처음부터 끝까지 해 본다.  npm run try  또는  npm run try -- https://서버주소
// 화면이 하는 일을 순서대로 적은 예제이기도 하다. 직원 일은 모의 직원(MOCK_STAFF=on)이 한다
const base = (process.argv[2] ?? 'http://127.0.0.1:8787').replace(/\/$/, ''), storeId = process.argv[3] ?? 'coffee'
const CODES = { coffee: '11111111', burger: '22222222', korean: '33333333' }

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const ulid = () => Array.from(crypto.getRandomValues(new Uint8Array(26)), b => ALPHABET[b % 32]).join('').replace(/^./, '0')
const base64url = data => Buffer.from(data).toString('base64url')
const say = (step, text) => console.log(`${step.padEnd(12)} ${text}`)

let token = null
async function call(method, path, body, key = crypto.randomUUID()) {
  const r = await fetch(base + path, {
    method,
    headers: {
      'x-client': 'kiosk/1.0.0',
      'idempotency-key': key,
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body && JSON.stringify(body),
  })
  const answer = r.status === 204 ? null : await r.json()
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(answer)}`)
  return answer
}

// 1. 기기 등록: 열쇠를 만들어 공개키만 보낸다
const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
const { kty, crv, x, y } = await crypto.subtle.exportKey('jwk', keys.publicKey)
const device = await call('POST', '/v1/devices', { code: CODES[storeId], publicKeyJwk: { kty, crv, x, y }, appVersion: '1.0.0' })
say('기기 등록', `${device.label} (${device.deviceId})`)

// 2. 토큰: {기기}.{시각}.{한 번만 쓸 값} 에 서명한다
const signedAt = new Date().toISOString(), nonce = crypto.randomUUID()
const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, new TextEncoder().encode(`${device.deviceId}.${signedAt}.${nonce}`))
token = (await call('POST', `/v1/devices/${device.deviceId}/token`, { signedAt, nonce, signature: base64url(signature) })).accessToken
say('토큰', '받음 (15분)')

// 3. 실시간 알림
const socket = new WebSocket(`${base.replace(/^http/, 'ws')}/v1/stores/${storeId}/events`, ['ordernow.v1', `bearer.${token}`]), seen = []
const waitFor = type => new Promise((resolve, reject) => {
  const old = seen.find(e => e.type === type)
  if (old) return resolve(old)
  const timer = setTimeout(() => reject(new Error(`${type} 알림이 30초 동안 안 왔습니다. MOCK_STAFF 가 on 인지 보세요`)), 30_000)
  socket.addEventListener('message', m => {
    const e = JSON.parse(m.data)
    if (e.type === type) { clearTimeout(timer); resolve(e) }
  })
})
socket.addEventListener('message', m => seen.push(JSON.parse(m.data)))
await waitFor('snapshot')
say('실시간 연결', '됨')

// 4. 주문 시작 → 메뉴판 → 담기
const session = await call('POST', '/v1/sessions', { storeId, channel: 'KIOSK', fulfillment: 'TAKEOUT' })
const catalog = await call('GET', session.catalogUrl)
const item = catalog.items.find(i => i.active)
const options = Object.fromEntries(item.groupIds.map(id => catalog.groups.find(g => g.groupId === id)).filter(g => g.min > 0 && !g.visibleWhen).map(g => [g.groupId, [g.options[0].optionId]]))
const actionId = `act_${ulid()}`
const cart = await call('POST', `/v1/carts/${session.cartId}/commands`, {
  op: 'ADD', actionId, expectedRevision: session.cartRevision, source: 'TOUCH', lines: [{ itemId: item.itemId, options, quantity: 1 }],
}, actionId)
say('담기', `${cart.lines[0].name} ${cart.totalWon}원`)

// 5. 주문 만들기 → 결제 시작 → 단말기 결과 올리기
const order = await call('POST', '/v1/orders', { sessionId: session.sessionId, cartId: cart.cartId, expectedRevision: cart.revision, expectedTotalWon: cart.totalWon, fulfillment: 'TAKEOUT' })
say('주문', order.orderId)
const pay = `/v1/orders/${order.orderId}/payments`
const attempt = await call('POST', pay, { method: 'TERMINAL_CARD', expectedAmountWon: order.totalWon })
const report = { amountWon: order.totalWon, terminalId: attempt.terminalId }
await call('POST', `${pay}/${attempt.attemptId}/result`, { result: 'CARD_READ', ...report })
const paid = await call('POST', `${pay}/${attempt.attemptId}/result`, {
  result: 'APPROVED', ...report, terminalTxId: crypto.randomUUID(), approvalNo: '12345678', approvedAt: new Date().toISOString(), cardName: '시험카드', maskedPan: '1234-56**-****-7890',
})
say('결제', paid.status)

// 6. 매장이 받으면 번호가 온다
say('번호', `${(await waitFor('order.accepted')).data.number}번`)
const receipt = await call('GET', `/v1/orders/${order.orderId}/receipt`)
say('영수증', `공급가 ${receipt.supplyWon} + 부가세 ${receipt.vatWon} = ${receipt.totalWon}원`)
await call('DELETE', `/v1/sessions/${session.sessionId}?reason=DONE`)
socket.close()
say('끝', '메인 흐름이 모두 됩니다')
