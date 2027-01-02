# 프론트에서 쓰는 법

메뉴 고르기 → 담기 → 결제 → 번호까지 됩니다. 요청과 답의 모양은 더미 서버와 같은 계약(`contracts/openapi.yaml`)을 따르므로, **주소만 바꾸면** 됩니다.

## API 눌러 보기 (Swagger)

<https://ordernow-server-dev.order-now-server.workers.dev/docs>

위의 **체험 토큰 받기**를 누른 다음 API 를 펼쳐 Execute 를 누르면 진짜 답이 옵니다. 아직 안 만든 것에는 "준비 중"이라고 적혀 있습니다. 내 컴퓨터에서 켰으면 `http://127.0.0.1:8787/docs`입니다.

## 키오스크 화면으로 시험하기

**함께 쓰는 개발 서버**가 늘 켜져 있습니다. 서버 주소는 `https://ordernow-server-dev.order-now-server.workers.dev`입니다.

키오스크는 아직 이 서버에 붙어 있지 않습니다. 언제 어떻게 붙일지는 프론트 팀이 정합니다. 그 전에 시험만 해 보려면 키오스크 주소 뒤에 `?api=`를 붙여서 엽니다. 연 사람의 브라우저에서만 바뀌고 다른 사람이 보는 키오스크는 그대로입니다.

- 시험용 주소: <https://order-now-kiosk.github.io/kiosk/?store=coffee&api=https://ordernow-server-dev.order-now-server.workers.dev>
- 되돌리기: <https://order-now-kiosk.github.io/kiosk/?store=coffee&api=>

여러 사람이 같은 매장을 함께 쓰므로 남의 주문이 번호판에 보일 수 있습니다. 혼자 써 보려면 내 컴퓨터에서 켭니다.

1. 서버를 켭니다. ([README](../README.md)의 "내 컴퓨터에서 켜기")
2. `kiosk` 레포에서 `npm run dev`
3. `http://127.0.0.1:5173/?store=coffee&api=http://127.0.0.1:8787`

`?api=` 주소는 그 브라우저에 남습니다. 더미로 돌아가려면 `?api=`처럼 비워서 엽니다.
서버가 `/ordernow.json`을 주므로 키오스크가 스스로 등록하고 모의 카드 단말기를 씁니다.

| | coffee | burger | korean |
|---|---|---|---|
| 키오스크 등록 번호 | 11111111 | 22222222 | 33333333 |
| 직원 태블릿 | 11111118 | 22222228 | 33333338 |
| 번호판 | 11111119 | 22222229 | 33333339 |

직원 PIN은 모두 `000000`입니다. 체험용(`DEMO=on`)에서만 통합니다.

## 부르는 순서

실제로 도는 예제는 [`tools/try-order.mjs`](../tools/try-order.mjs)입니다.

| 할 일 | API |
|---|---|
| 기기 등록 (처음 한 번) | `POST /v1/devices` |
| 토큰 (15분마다) | `POST /v1/devices/{deviceId}/token` |
| 상태 보고 (60초마다) | `POST /v1/devices/{deviceId}/heartbeat` |
| 실시간 알림 | `GET /v1/stores/{storeId}/events` (WebSocket) |
| 손님이 첫 화면을 누름 | `POST /v1/sessions` |
| 메뉴판, 배치 | 세션 답의 `catalogUrl`, `layoutUrl` |
| 담기, 고치기, 빼기, 되돌리기 | `POST /v1/carts/{cartId}/commands` |
| 금액 확인 | `POST /v1/orders` |
| 결제 시작 | `POST /v1/orders/{orderId}/payments` |
| 단말기 결과 (`CARD_READ`, 그다음 `APPROVED` 등) | `POST …/payments/{attemptId}/result` |
| 번호 | `order.accepted` 알림 |
| 영수증 | `GET /v1/orders/{orderId}/receipt` |
| 끝 | `DELETE /v1/sessions/{sessionId}?reason=DONE` |

## 꼭 지킬 것

- **`Idempotency-Key`**: 바꾸는 요청마다 새 값 하나. 답을 못 받아 다시 보낼 때는 **같은 값**. 그래야 두 번 결제되지 않습니다. 장바구니 명령은 `actionId`와 같은 값입니다.
- **`X-Client`**: `kiosk/1.0.0`처럼 적습니다. 없으면 400입니다.
- **`expectedRevision`**: 화면이 보고 있는 장바구니의 `revision`. 다르면 `CART_CHANGED`가 오고 아무것도 바뀌지 않습니다.
- **결제 결과를 모를 때**(`UNKNOWN`): 새 결제를 만들지 말고 단말기에 다시 묻습니다. 단말기가 없는 거래라고 하면 `NOT_FOUND`를 올립니다.
- 오류는 늘 `{code, message, requestId}`입니다. `message`는 손님에게 보여도 되는 문장입니다. 문제를 물을 때 `requestId`를 알려 주세요.
- 기기의 시계가 1분 넘게 틀리면 토큰을 못 받습니다(`UNAUTHENTICATED`).

## 환불할 때 키오스크가 할 일

점장이 환불을 누르면 **결제한 그 키오스크**에 `refund.changed`(`PENDING`)가 가고, 카드 결제면 `terminal`에 처음 승인 정보가 들어 있습니다. 단말기에 취소를 보낸 뒤 `POST /v1/refunds/{refundId}/result`로 `REFUNDED`나 `REJECTED`를 올립니다. 꺼져 있었으면 다시 붙을 때 `snapshot.refunds`에 남은 것이 옵니다. 같은 `refundId`를 두 번 받아도 단말기에는 한 번만 보내야 합니다.

## 모의 결제

진짜 결제는 하지 않습니다. 서버가 대신 승인합니다(`MOCK_PAYMENT=on`).

1. `POST /v1/orders/{orderId}/payments`로 결제를 시작합니다.
2. 손님이 카드를 넣거나 대면 `POST …/payments/{attemptId}/result`에 `CARD_READ`를 올립니다.
3. **4초 뒤** 서버가 승인하고 `payment.changed`(`SUCCEEDED`)를 보냅니다. 이어서 매장이 받으면 `order.accepted`로 번호가 옵니다.

- `APPROVED`는 올리지 않아도 됩니다. 지금 키오스크의 모의 단말기처럼 4초 안에 `APPROVED`, `DECLINED`, `NO_RESULT`를 올리면 그 결과를 따릅니다. 승인이 4초를 넘겨 와도 두 번 결제로 보지 않습니다.
- `CARD_READ`를 올리기 전에는 승인하지 않습니다. 결제 방법 화면에서 손님이 아직 고르는 중일 수 있습니다.
- 서버가 승인한 것은 환불도 3초 뒤 서버가 끝냅니다.

## 모의 직원

직원 태블릿 화면이 아직 없어서 서버가 직원 일을 대신합니다(`MOCK_STAFF=on`).

| 일 | 걸리는 시간 |
|---|---|
| 주문 접수 → 번호 | 1.2초 |
| 음식 나왔어요 | 접수하고 20초 |
| 찾아감 | 나오고 3분 |
| 현금 받음, 현금 돌려줌 | 8초 |
| 부르면 감 → 도와드림 | 4초 → 12초 |

직원 화면을 만들 때는 `.dev.vars`에서 `MOCK_STAFF=off`로 바꾸면 직접 눌러 볼 수 있습니다.

## 되는 API

- 기기·직원: registerDevice, issueDeviceToken, reportHealth, listStaff, unlockStaff
- 메뉴: getCatalog, getLayout, getStock, setStock
- 장바구니: startSession, endSession, getCart, changeCart
- 주문·결제: createOrder, getOrder, getReceipt, cancelUnpaidOrder, startPayment, getPayment, reportPaymentResult, cancelPayment, confirmCash, reportRefundResult
- 매장: listStoreOrders, acceptOrder, moveOrder, recallOrder, getBoard, openEvents
- 도움: callStaff, listHelp, claimHelp, completeHelp, cancelHelp
- 휴대폰에서 이어서 주문: createConnectRef, claimHandoff, declineHandoff, claimHandoffCode, getHandoff, releaseHandoff

매장 관리 웹이 쓰는 것은 [MANAGER.md](MANAGER.md)에 따로 있습니다. 나머지 계약의 API는 `404 NOT_FOUND`이고 답에 `x-ordernow-note: not-implemented-yet` 머리글이 붙습니다.

## 휴대폰 앱

되는 것: startGuest, startPhoneLogin, finishPhoneLogin, refreshTokens, getMe, updateMe, deleteMe, getCatalog, getStock, startSession, endSession, getCart, changeCart, createOrder, getOrder, cancelUnpaidOrder, startPayment, getPayment, getReceipt, listCards, startCardRegistration, getCardRegistration, deleteCard, listMyOrders, pickUpOrder, listUsuals, createShare, getShare, openMyEvents, createHandoff, createHandoffCode, getHandoff, cancelHandoff, releaseHandoff

- `POST /v1/auth/guest`에 앱이 만든 `installationId`를 보냅니다. 같은 값으로 다시 부르면 같은 비회원의 새 토큰을 줍니다. 이 값을 아는 사람은 그 비회원이 될 수 있으니 로그나 화면에 남기지 마세요.
- 로그인(`/v1/auth/phone/verify`)할 때 비회원 토큰을 `Authorization`에 함께 보내면 이력이 회원으로 옮겨지고, 비회원의 토큰은 모두 끝납니다. 비회원 토큰이 끝났으면 `UNAUTHENTICATED`이니 새로 받아 다시 보냅니다. 문자 번호는 그대로 쓸 수 있습니다.
- 매장을 고르면 `channel: APP`으로 `startSession`을 부릅니다. 손님이 지금 매장에 있다고 답했으면 `atStore: true`를 꼭 보냅니다. 없으면 매장 밖으로 보고, 주문을 만들 때 `PREORDER_UNAVAILABLE`입니다. 담는 것은 됩니다.
- 로그인하면 비회원일 때 담은 장바구니를 회원 토큰으로 그대로 이어서 씁니다.
- 세션은 30분 동안 담거나 고치지 않으면 끝나고 `SESSION_EXPIRED`입니다.
- 카드 등록은 진짜 결제사가 아닙니다. `registrationUrl`은 안내 화면이고, 3초 뒤 체험카드가 등록됩니다. 더미처럼 두 번째 카드는 늘 거절되는 카드입니다(`0002`, `declineCode: LIMIT`).
- 앱 결제는 회원이 등록한 카드(`APP_CARD`)로만 됩니다. 바로 `PROCESSING`이 되고 4초 뒤 승인되거나 거절됩니다. 거절되면 같은 주문을 다른 카드로 다시 낼 수 있습니다. 비회원은 앱에서 낼 수 없습니다.
- 앱이 듣는 알림은 `GET /v1/me/events?storeId=…`입니다. 지점마다 하나씩 붙고, 그 지점에서 내가 한 주문의 소식과 품절, 새 메뉴판만 옵니다. 첫 모습(snapshot)과 놓친 알림은 보내지 않으니 붙은 뒤에 `listMyOrders`로 맞춥니다.
- `listMyOrders`에는 결제하지 않고 그만둔 주문이 나오지 않습니다. 비회원 때 한 주문은 로그인한 뒤에도 나옵니다.
- 조합 보내기: 회원이 `createShare`로 메뉴와 고른 것을 보내면 24시간 동안 여러 번 볼 수 있는 번호와 주소를 받습니다. 주소의 앞부분은 아직 `https://ordernow.example/s/`입니다.
  - 받은 사람은 비회원이어도 `getShare`로 봅니다. `currentPriceWon`과 `availability`는 지금의 것이고, `lastPriceWon`과 `lastOrderedAt`은 보낼 때의 값과 시각, `count`는 늘 `0`입니다.
  - 보기만 해서는 담기지 않습니다. `changeCart`로 담습니다. 누가 보냈는지는 저장하지도 알려 주지도 않습니다.
- 탈퇴(`DELETE /v1/me`)하면 전화번호, 카드, 자주 시킨 메뉴를 지우고 토큰과 실시간 연결이 모두 끝납니다. 주문과 금액 기록은 누구의 것인지만 지우고 남깁니다.
  - 결제 중이거나, 아직 받지 않았거나, 환불 결과를 기다리는 주문이 있으면 `ORDER_STATE`입니다. 아무것도 지우지 않습니다. 지우는 동안 온 그 손님의 다른 요청은 `UNAUTHENTICATED`입니다.
  - 답을 못 받아 다시 보냈는데 `UNAUTHENTICATED`이면 이미 탈퇴한 것입니다.
  - 매장의 직원 명단은 점주의 것이라 그대로 둡니다. 직원이 탈퇴해도 매장 관리에는 다시 로그인할 수 있습니다.
- 점주가 매장 설정에서 앱 결제(`appPaymentEnabled`)를 꺼 두었으면 `capabilities.appPayment`가 `false`입니다.

## 휴대폰에서 담고 키오스크에서 이어서 주문하기

점주가 매장 설정에서 `flags.handoff`를 켠 매장에서만 됩니다. 함께 쓰는 개발 서버에서는 커피 매장만 켜 두었습니다. 꺼져 있으면 새로 넘기는 요청은 `FORBIDDEN`입니다.

| | QR코드 | NFC |
|---|---|---|
| 준비 | 앱이 `createHandoffCode`를 부르고 `qrText`를 QR코드로 그립니다 | 키오스크가 50초마다 `createConnectRef`를 부르고 `url`을 태그에 싣습니다 |
| 넘기기 | 키오스크가 읽고 `claimHandoffCode`. 바로 `CLAIMED`입니다 | 앱이 태그를 읽고 `createHandoff`(`PENDING`). 키오스크는 `handoff.pending`을 받고 `claimHandoff`나 `declineHandoff` |
| 그다음 | 키오스크가 `createOrder`(`handoffId`)와 `startPayment` | 같습니다 |

- 번호와 주소는 60초 동안 한 번만 쓸 수 있습니다. 번호를 만든 뒤 장바구니를 고쳤으면 `HANDOFF_EXPIRED`입니다.
- 넘긴 동안 앱에서 고치거나 주문하면 `CART_LOCKED`입니다. 키오스크 세션은 앱의 장바구니(`cart.cartId`)를 그대로 씁니다.
- 되돌릴 때 카드를 기다리는 중이면 `202`가 오고 키오스크에 `handoff.release_requested`가 갑니다. 키오스크가 `cancelPayment`를 `HANDOFF_RELEASED`로 부르면 `RELEASED`가 됩니다. 그사이 카드를 읽었으면 `CLAIMED`로 `handoff.changed`가 다시 옵니다.
- 키오스크에서 낸 주문은 앱의 `listMyOrders`에도 나오고, 번호와 나왔어요 알림도 앱에 갑니다.
- 태그에 싣는 주소의 앞부분은 아직 `https://ordernow.example/k/`입니다. 진짜 주소가 정해지면 앱의 `appDomain`과 함께 바꿉니다.

## 더미와 다른 점

- 말로 주문은 아직 없고, 휴대폰 이어서 주문과 새 배치는 매장 설정에서 꺼 두었습니다. `capabilities`가 `false`라서 화면에서 단추가 사라집니다.
- `/__dummy/*` 조작 주소가 없습니다.
- 체험 매장의 메뉴 사진은 더미 서버의 것을 가리킵니다. 매장 관리 웹에서 올린 사진은 이 서버에서 나갑니다.

## 키오스크 화면 시험 결과 (2027-01-01, kiosk 레포 그대로)

`E2E_API=http://127.0.0.1:8787 npm run e2e`

| 파일 | 통과 | 통과 못 한 까닭 |
|---|---|---|
| order | 24 / 24 | |
| pay | 17 / 17 | 2027-01-02에 다시 돌림 |
| trouble, shop, screens | 15 / 30 | 13개는 점주·손님 로그인, 더미 조작 주소, 이어서 주문이 없어서. 1개는 음성을 꺼 두어서. 1개는 아래 문제 |
| phone, speak | 안 돌려 봄 | 휴대폰, 음성 단계에서 |

**키오스크에서 볼 것 하나.** `trouble`의 "카드를 읽은 뒤에 끊기면 가리지 않고, 이어지면 번호를 준다"는 `CARD_READ`를 보내는 도중에 인터넷이 끊기면 실패합니다. `state/ledger.ts`의 `sendAll`이 줄 맨 앞의 `CARD_READ`만 다시 보내다 보니 `APPROVED`의 `unreached`가 불리지 않아, "결제는 됐어요" 대신 "결제를 확인하고 있어요"가 계속 보입니다. 더미 서버도 앞에 중계기를 두어 답이 조금 늦어지면 똑같이 실패합니다. 다시 이어지면 번호는 제대로 나옵니다.
