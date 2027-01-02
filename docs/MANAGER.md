# 매장 관리 웹에서 쓰는 법

점주와 점장이 쓰는 웹은 `manager/`에 있고, 같은 서버의 `/v1` API를 호출합니다.
개발 서버에 [통합 배포](../README.md#함께-쓰는-개발-서버-올리기)한 뒤에는 [매장 관리](https://ordernow-server-dev.order-now-server.workers.dev/manager/)를 엽니다.

## 통합 배포 전 확인

저장소 루트에서 서버 의존성을 설치한 뒤 다음을 실행합니다.

```bash
pnpm --dir manager install --frozen-lockfile
npm run check:manager
npm run dev
```

`http://127.0.0.1:8787/manager/`에서 확인합니다. 웹을 고친 뒤에는 `npm run build:manager`로 다시 빌드합니다.
Workers는 `static/manager/`의 빌드 결과만 제공합니다. 화면 경로를 직접 열어도 같은 웹이 열립니다.
아래처럼 웹을 따로 실행하면 수정한 내용이 바로 반영됩니다.

## 내 컴퓨터에서 붙이기

1. 서버를 켭니다. ([README](../README.md)의 "내 컴퓨터에서 켜기") `http://127.0.0.1:8787`
2. `manager/` 폴더에서 PowerShell로 `$env:MANAGER_API = 'http://127.0.0.1:8787'; pnpm dev`
3. `http://127.0.0.1:5173/manager/`을 열고 아래 번호로 로그인합니다.

## 체험 계정

매장은 `coffee`, `burger`, `korean` 세 곳이고 세 곳 모두 같은 사람입니다.

| 사람 | 전화번호 | 문자 번호 | PIN |
|---|---|---|---|
| 점주 (OWNER) | 01000000000 | 123456 | 000000 |
| 점장 (MANAGER) | 01000000001 | 123456 | 000000 |
| 직원 (STAFF) | 01000000002 | 123456 | 000000 |

- 체험용 서버(`DEMO=on`)는 문자를 보내지 않고 문자 번호가 늘 `123456`입니다. **진짜 전화번호를 넣지 마세요.**
- 회원가입은 없습니다. 아무 번호나 로그인은 되지만, 서버에 미리 적어 둔 직원의 번호여야 `memberships`에 매장이 나옵니다.
- 운영 서버는 문자 회사를 정하기 전까지 로그인을 받지 않습니다(`PROVIDER_ERROR`).

## 로그인과 토큰

| 할 일 | API |
|---|---|
| 문자 번호 받기 (3분, 5번까지) | `POST /v1/auth/phone` |
| 확인하고 로그인 | `POST /v1/auth/phone/verify` → `tokens`, `me.memberships` |
| 토큰 새로 받기 | `POST /v1/auth/refresh` |
| 내 정보 | `GET /v1/me` |

- 요청마다 `Authorization: Bearer <accessToken>`을 붙입니다. 15분 동안 씁니다.
- `refreshToken`은 한 번 쓰면 새것으로 바뀝니다. 답을 못 받았으면 60초 안에 같은 것으로 한 번 더 보낼 수 있습니다. 그 밖에 이미 쓴 것을 또 보내면 그 로그인이 모두 끊깁니다.
- 30일 동안 안 쓰면 다시 로그인합니다.
- 역할은 지점마다 봅니다. 직원을 내보내거나 역할을 바꾸면 토큰이 남아 있어도 바로 바뀝니다. 역할이 모자라거나 남의 지점이면 `FORBIDDEN`, 남의 지점 것의 번호를 부르면 `NOT_FOUND`입니다.

## 직원

| 할 일 | API | 누가 |
|---|---|---|
| 목록 (일하는 사람만) | `GET /v1/stores/{storeId}/staff` | 점장 |
| 추가 (`displayName`, `role`, `pin` 6자리, `phone`은 선택) | `POST /v1/stores/{storeId}/staff` | 점주 |
| 이름, 역할, PIN 바꾸기 | `PATCH /v1/staff/{staffId}` | 점주 |
| 내보내기 (`active: false`), 다시 부르기 (`true`) | `PATCH /v1/staff/{staffId}` | 점주 |

- `phone`을 적은 사람만 매장 관리 웹에 로그인합니다. 나중에 넣거나 바꾸는 칸은 계약에 없어서, 바꾸려면 내보내고 새로 추가합니다.
- 한 지점에 같은 번호는 한 번만 됩니다. 내보낸 사람의 번호는 다시 쓸 수 있습니다.
- 로그인할 수 있는 마지막 점주는 내보내거나 역할을 낮출 수 없습니다(`INVALID_REQUEST`).
- 내보낸 사람의 토큰은 바로 막힙니다. PIN을 새로 정하면 5번 틀려 막힌 것도 풀립니다.

## 기기

| 할 일 | API | 누가 |
|---|---|---|
| 등록 번호 만들기 (8자리, 10분, 한 번) | `POST /v1/stores/{storeId}/device-codes` | 점주 |
| 목록과 상태 | `GET /v1/stores/{storeId}/devices` | 점장 |
| 멈추기, 다시 받기 (`paused`) | `PATCH /v1/devices/{deviceId}` | 점장 |
| 이름, 자리, 단말기 번호 | `PATCH /v1/devices/{deviceId}` | 점주 |
| 끊기 | `DELETE /v1/devices/{deviceId}` | 점주 |
| 번호표 다시 뽑기(`REPRINT`), 다시 켜기(`RESTART`) | `POST /v1/devices/{deviceId}/commands` | 직원 |

- **등록 번호 창을 닫았다 다시 열 때**: 같은 내용(`kind`, `label`, `place`, `terminalId`)으로 다시 부르면 아직 안 쓴 그 번호와 남은 시간을 그대로 줍니다. 새 API는 없습니다. 내용을 고쳐 부르면 새 번호를 주고 앞 번호는 닫습니다.
- **연결과 고장 구분**: `problem`이 `OFFLINE`이면 3분 넘게 연락이 없는 것(전원이나 인터넷)이고, `lastSeenAt`이 마지막으로 연락한 때입니다. `TERMINAL`, `PRINTER`, `PAPER_OUT`, `PAPER_LOW`, `NFC`, `QR`은 연결은 됐는데 그 부품에 문제가 있는 것입니다.
- **마지막 키오스크를 멈출 때의 경고**: 목록에서 `kind`가 `KIOSK`이고 `paused`가 `false`이며 `problem`이 `OFFLINE`이 아닌 것이 그 한 대뿐인지 보면 됩니다.
- 멈춰도 주문하던 손님은 끝까지 하고, 다음 손님부터 받지 않습니다.
- 시킨 일은 기기가 끊겨 있으면 2분 동안 들고 있다가 버립니다. `202`는 "보냈다"이지 "했다"가 아닙니다.

## 환불과 확인이 필요한 결제

| 할 일 | API |
|---|---|
| 환불 (점장, PIN) | `POST /v1/orders/{orderId}/refunds` |
| 확인할 것 모두 보기 | `GET /v1/stores/{storeId}/payments/unresolved` |
| 결과 모르는 결제 정하기 (점장, PIN) | `POST /v1/orders/{orderId}/payments/{attemptId}/resolve` |
| 주문과 맞지 않는 승인 정하기 (점장, PIN) | `POST /v1/payment-conflicts/{conflictId}/resolve` |

- `202`는 환불을 **시작했다**는 뜻입니다. 주문은 바로 `CANCELLED`가 되고, 결제한 키오스크가 단말기에 취소를 보내 결과를 올려야 `refund.status`가 `SUCCEEDED`가 됩니다. 현금은 직원이 돌려준 뒤 올립니다.
- 전액만 됩니다. 금액이 다르면 `INVALID_REQUEST`, 하고 있거나 끝난 환불이 있으면 `REFUND_IN_PROGRESS`, 건네 드린 주문(`PICKED_UP`)인데 주문한 영업일이 지났으면 `REFUND_CLOSED`입니다. 영업일은 매장 설정의 `businessDayStart`로 나눕니다.
- 단말기가 거절하면(`FAILED`) 같은 API로 다시 할 수 있습니다. PIN도 다시 받습니다.
- 환불한 주문은 결제 완료로 돌아가지 않습니다. 승인이 늦게 또 오면 `conflicts`에 나옵니다.
- 두 사람이 동시에 정하면 먼저 한 사람 것만 되고, 다른 사람은 `ORDER_STATE`를 받습니다.
- **PIN이 틀리면 `401 PIN_REJECTED`** 입니다(계약 그대로). 로그인이 끊긴 것이 아니니 `code`를 보고 나눠 주세요. 5번 틀리면 잠깐 잠기고, 같은 오류에 `retryAfterSec`이 붙습니다.
- `failedRefunds`에는 거절된 환불과 10분 넘게 결과가 없는 환불이 나옵니다.

## 주문 목록과 하루 정리

- `GET /v1/stores/{storeId}/orders?status=ACTIVE|PICKED_UP|CANCELLED&businessDate=2027-01-01` (직원). 날짜를 안 적으면 `ACTIVE`는 모두, 나머지는 오늘 것만 줍니다.
- `GET /v1/stores/{storeId}/reports/daily?businessDate=2027-01-01` (점장)
  - `orders`는 돈을 받은 주문이고 나중에 취소한 것도 셉니다. 취소한 것은 `cancelled`에도 나옵니다.
  - `cardWon`, `cashWon`은 그날 받은 돈 모두이고, `refundedWon`은 **그날 돌려준** 돈입니다. 어제 주문을 오늘 환불하면 오늘 것입니다.
  - 주문과 맞지 않는 승인은 받은 돈에도 돌려준 돈에도 넣지 않습니다.
  - `averageOrderSec`은 손님이 첫 화면을 누르고 번호를 받을 때까지입니다.
- 날짜는 달력이 아니라 **영업일**입니다. 설정의 `businessDayStart`(체험 매장은 05:00)에 바뀌므로 새벽 2시 주문은 어제 것입니다.

## 매장 정보

| 할 일 | API |
|---|---|
| 보기 (점장) | `GET /v1/stores/{storeId}/profile` |
| 고치기 (점주) | `PUT /v1/stores/{storeId}/profile`, `If-Match: revision` |
| 지금 주문을 받는지 (점장) | `GET /v1/stores/{storeId}/accepting` |

- 고칠 때는 모든 칸을 보냅니다. `address`, `addressDetail`, `phone`은 빈 글을 보내면 `null`이 됩니다. `lat`과 `lng`는 함께 적거나 함께 `null`입니다.
- 그사이 다른 사람이 고쳤으면 `DRAFT_CHANGED`와 `currentRevision`입니다. 매장 설정(`settings`)의 `revision`과는 따로입니다.
- 사업자등록번호는 마지막 숫자까지 맞는지 봅니다. 줄표는 없어도 되고, 답에는 `000-00-00000` 꼴로 있습니다.
- **이름과 사업자등록번호를 바꾸면 지난 주문의 영수증을 다시 뽑을 때도 새것이 나옵니다.** 저장하기 전에 알려 주세요.
- `accepting`의 `reason`은 `STORE_PAUSED`(멈춤), `CLOSED_DATE`(쉬는 날), `OUT_OF_HOURS`(영업시간 밖)입니다. 키오스크 하나만 멈춘 것은 기기 목록의 `paused`에 있습니다.

## 메뉴 편집과 공개

저장은 **편집본(초안)** 에만 합니다. 공개(`publishCatalog`)해야 손님에게 보이고, 그때도 지금 고르던 손님은 보던 메뉴판을 그대로 씁니다. 품절(`setStock`)만 공개 없이 바로 바뀝니다.

| 할 일 | API |
|---|---|
| 편집본 열기 | `GET /v1/stores/{storeId}/catalog-draft` |
| 메뉴 고치기, 새로 만들기 | `PUT …/items/{itemId}` |
| 선택 묶음 | `PUT …/option-groups/{groupId}` |
| 음식 종류와 순서 | `PUT …/categories` |
| 없는 메뉴 대신 권할 것 | `PUT …/alternatives` |
| 여러 메뉴를 CSV 로 넣기 | `POST …/items/import?dryRun=true` |
| 쉬운 이름만 모아서 보기 | `GET …/easy-names` |
| 쉬운 이름 하나 고치기 | `PUT …/easy-names/{sourceKey}` |
| 공개 | `POST …/catalog/publish` |

- **버전은 조각마다 따로**입니다. 편집본의 `items[].revision`, `groups[].revision`, `categories.revision`을 그 조각의 `If-Match`에 넣습니다. **새로 만들 때는 `0`** 입니다. 그래서 두 사람이 서로 다른 메뉴를 동시에 고쳐도 부딪히지 않습니다.
- 메뉴, 묶음, 선택지의 번호에는 영어 소문자, 숫자, `_`, `-`만 쓸 수 있습니다. 값은 1,000만 원까지입니다.
- **말로 부르는 다른 이름**(`aliases`)은 메뉴와 선택지를 저장할 때 `contracts/alias.mjs`로 검사합니다. 화면도 같은 파일을 쓰면 답이 같습니다.
  - 넣을 수 없는 이름이 하나라도 있으면 아무것도 저장하지 않고 `INVALID_REQUEST`(400)입니다. `errors[]`에 `aliases[1]`이나 `options[0].aliases[1]`, `ALIAS_RESERVED`, 까닭이 들어 있습니다.
  - 한 이름이 16자, 한 곳에 10개를 넘으면 `errors[].code`가 `ALIAS_…`가 아니라 `INVALID_REQUEST`입니다. 계약의 모양 검사에서 먼저 걸립니다.
  - 빈칸을 다듬고 겹친 이름은 하나만 저장합니다. `saveItem`은 다듬은 메뉴를 돌려주고, 선택 묶음은 편집본을 다시 읽어야 보입니다.
  - 다른 메뉴와 같은 이름은 저장됩니다. 서버는 따로 알리지 않으니 화면이 `notices`로 알립니다.
- 그 밖에는 앞뒤가 안 맞아도 **저장은 되고**, 편집본의 `problems`에 나옵니다. 하나라도 있으면 공개는 안 됩니다. `field`는 `items.latte.photoId`, `groups.temp.defaultOptionId`처럼 어느 조각의 어느 칸인지입니다.

| 걸리는 것 | `code` |
|---|---|
| 없는 묶음, 메뉴, 사진을 가리킴. 지운 선택지가 조건(`visibleWhen`, `photoWhen`)이나 기본 선택지에 남음 | `NOT_FOUND` |
| 쉬운 이름이 같음. 띄어쓰기만 달라도 같은 이름 (판매하는 메뉴끼리, 한 묶음의 선택지끼리, 종류끼리) | `LABEL_CONFLICT` |
| 이름이 빔, `min`이 `max`나 선택지 수보다 큼, 보이는 조건이 서로 물림 | `INVALID_REQUEST` |

- **선택지를 지울 때**: 묶음에서 빼고 저장한 다음 편집본을 다시 읽어 `problems`에 나온 곳을 고칩니다. 기본 선택지를 지웠으면 `defaultOptionId`도 `null`이나 다른 것으로 바꿔 보냅니다. 서버가 마음대로 바꾸지 않습니다. 함께 품절되는 목록(`stockLinks`)에서는 공개할 때 저절로 빠집니다.
- **확인한 것만 내보내기**: 편집본의 `editRevision`은 편집본 전체의 버전입니다. 누가 무엇을 저장하든 커집니다. 화면이 보고 있던 값을 `publishCatalog`의 `editRevision`에 넣으면, 그사이 누가 고쳤을 때 내보내지 않고 `DRAFT_CHANGED`(412)입니다. `currentRevision`에 지금 값이 있습니다. 편집본을 다시 읽어 보여 주고 다시 확인받으세요.
  - 내가 저장한 뒤에도 커집니다. 저장했으면 편집본을 다시 읽습니다. 1을 더해서 맞추지 마세요.
  - `editRevision`은 빼도 됩니다. 빼면 그때의 편집본을 그대로 내보냅니다. 품절은 편집본이 아니라서 이 값을 바꾸지 않습니다.
- 공개할 때의 오류: 다른 사람이 먼저 공개함 `LAYOUT_CHANGED`, 이름이 겹침 `LABEL_CONFLICT`, 공개 중인 배치가 가리키는 메뉴를 내림 `LAYOUT_INVALID`, 그 밖에 걸림 `INVALID_REQUEST`. 모두 `errors[]`에 칸이 적혀 있습니다.
- 금액은 늘 서버가 공개된 메뉴판으로 다시 셈합니다. 고르는 사이 값이 바뀌면 손님에게 `QUOTE_CHANGED`로 다시 확인받습니다.
- 꼭 골라야 하는 묶음의 선택지가 모두 품절이면 그 메뉴는 담기지 않습니다(`SOLD_OUT`).

### CSV 로 한꺼번에 넣기

`content-type: text/csv`로 파일의 글을 그대로 보냅니다. 먼저 `dryRun=true`로 물어보고, `problems`가 비었으면 `dryRun=false`로 저장합니다. 이것도 편집본에만 저장합니다.

- 두 번 모두 주소에 `&editRevision=`으로 화면이 보고 있던 편집본의 값을 붙이세요. 물어본 뒤에 누가 메뉴를 고쳤으면 하나도 저장하지 않고 `DRAFT_CHANGED`(412)입니다. 편집본을 다시 읽고 `dryRun`부터 다시 합니다. 빼면 그때의 편집본에 저장합니다.
- 첫 줄의 칸: `itemId`, `name`, `priceWon`은 꼭 있어야 하고 `easyName`, `unit`, `category`(종류의 번호), `groupIds`, `aliases`는 없어도 됩니다. 여럿은 `|`로 나눕니다. 모르는 칸이 있으면 `INVALID_REQUEST`입니다.
- 첫 줄에 없는 칸은 고치지 않습니다. 칸은 있는데 비어 있으면 `easyName`, `unit`, `category`, `aliases`는 그대로 두고 **`groupIds`는 비웁니다.**
- 한 줄이라도 걸리면 아무것도 바꾸지 않습니다. 답은 `200`이고 `problems`에 줄 번호(첫 줄이 1), 칸, 까닭이 있습니다. 파일 안에서 번호나 이름이 같은 줄도 걸립니다.
- `category`를 적으면 그 종류에 더합니다. 다른 종류에서 빼지는 않습니다.
- 글자는 UTF-8이어야 합니다. 엑셀에서는 ‘CSV UTF-8’로 저장합니다. 한 번에 64KB까지입니다.

### AI로 다른 이름 짓기

점주가 OpenAI 키를 넣어 두면, 메뉴나 선택지를 편집할 때 ‘말로 부르는 다른 이름’을 AI가 여러 개 지어 줍니다.

| 할 일 | API |
|---|---|
| 키를 넣었는지 보기 (점장) | `GET /v1/stores/{storeId}/ai-key` |
| 키 넣기, 지우기 (점주) | `PUT /v1/stores/{storeId}/ai-key`에 `{"key": "sk-…"}`, 지울 때는 `{"key": null}` |
| 이름 짓기 (점장) | `POST /v1/stores/{storeId}/aliases/suggest`에 `{"name": "아이스 아메리카노", "aliases": []}` |

- 키는 저장할 때 한 번 불러 보고 됩니다. 안 되면 저장하지 않고 `INVALID_REQUEST`이고 `errors[0].message`에 까닭이 있습니다. 몇 초 걸릴 수 있습니다.
- **키는 다시 보여 주지 않습니다.** 답에는 끝 네 자리(`last4`)만 있습니다. 화면도 키를 브라우저에 남기지 마세요.
- 이름 짓기는 **저장하지 않습니다.** 받은 이름을 칸에 넣어 보여 주고, 점장이 지우거나 더한 다음 `saveItem`이나 `saveOptionGroup`으로 저장합니다. 그래서 아직 저장하지 않은 새 메뉴에도 됩니다.
- `aliases`에는 화면에 지금 있는 이름을 보냅니다. 합쳐서 10개까지만 줍니다. 이미 있는 메뉴면 `itemId`를, 선택지면 `groupId`(있던 선택지는 `optionId`도)를 함께 보냅니다.
- 넣을 수 없는 이름과 다른 메뉴나 선택지와 헷갈리는 이름은 서버가 빼고 줍니다. 마땅한 것이 없으면 빈 목록입니다.
- 키가 없거나 더는 못 쓰면 `AI_KEY_REQUIRED`(409)입니다. 까닭은 `errors[0].message`에 있습니다. OpenAI가 답하지 않으면 `PROVIDER_ERROR`입니다. 이때도 손으로 적을 수 있어야 합니다.
- 한 매장이 한 시간에 60번까지 부를 수 있습니다(`RATE_LIMITED`).
- OpenAI에는 이름, 쉬운 이름, 이미 있는 다른 이름, 메뉴인지 선택지인지, 선택 묶음의 이름만 보냅니다. 쓴 만큼의 돈은 키의 주인이 냅니다.

### 쉬운 이름 도구

메뉴, 음식 종류, 선택지의 `easyName`만 모아서 봅니다. 메뉴 편집과 **같은 편집본**을 고치므로 공개해야 손님에게 보입니다.

- `sourceKey`는 `item:latte`, `category:coffee`, `option:size:l` 꼴입니다.
- `revision`은 그 이름이 든 조각의 것입니다. 종류는 모두가 한 조각, 선택지는 한 묶음이 한 조각이라 하나를 고치면 **같은 조각의 다른 이름도 `revision`이 올라갑니다.** 이어서 고칠 때는 답의 `revision`을 씁니다.
- `label: null`은 비워 두는 것입니다. 손님에게는 원래 이름이 보이고 `reviewStatus`가 `NEEDS_REVIEW`입니다. 이것만으로 공개가 막히지는 않습니다.
- `aliases`를 안 보내면 그대로 둡니다. 보내면 메뉴 편집과 같은 검사를 하고, 걸린 칸은 `aliases[0]`입니다. 음식 종류에는 다른 이름이 없어 보내면 `INVALID_REQUEST`입니다.
- 이미 있는 이름이면 `LABEL_CONFLICT`이고 `errors[].message`에 겹친 메뉴의 이름이 있습니다. 메뉴 편집에서 겹치게 저장한 것은 목록에 `CONFLICT`와 `conflictsWith`로 나옵니다.
- AI에게 부탁하기: `POST …/easy-names/suggest`에 `{}`를 보내면 **비워 둔 곳만** 짓습니다. `proposedLabel`에 권한 이름이 있고 `origin`이 `AI`입니다. 권하기만 하고 편집본은 바꾸지 않습니다. 점장이 그 이름을 `PUT`으로 저장해야 쓰입니다.
  - 점장이 정한 이름은 건드리지 않습니다. 이미 정한 이름을 다시 짓게 하려면 먼저 `label: null`로 비웁니다.
  - 한 번에 40개까지 짓고 20초쯤 걸릴 수 있습니다. 빈칸이 더 있으면 `labels`가 빈 목록이 될 때까지 다시 부릅니다. 이름을 못 지은 곳은 `proposedLabel`이 `null`이고, `sourceKeys`로 부탁하기 전에는 다시 짓지 않습니다.
  - 마음에 안 들면 `{"sourceKeys": ["item:latte"]}`로 다시 짓습니다.
  - 오류는 ‘AI로 다른 이름 짓기’와 같습니다(`AI_KEY_REQUIRED`, `PROVIDER_ERROR`). 한 시간에 30번까지입니다.

## 배치 편집과 공개

| 할 일 | API |
|---|---|
| 시안 열기 | `GET /v1/stores/{storeId}/layout-draft` |
| 시안 저장 | `PUT …/layout-draft` (`If-Match`에 `draftRevision`) |
| 공개 | `POST …/layouts/publish` |
| 공개했던 배치들 (최근 20개) | `GET …/layouts` |
| 예전 배치를 시안으로 | `POST …/layouts/{layoutVersion}/restore` (`If-Match`에 지금 `draftRevision`) |

- 시안은 지점마다 하나입니다. 아직 안 고쳤으면 공개된 배치가 그대로 오고 `draftRevision`은 1입니다.
- 규칙에 걸려도 저장은 되고 `problems`에 나옵니다. 흰 글자와의 대비 4.5:1, 메뉴 자리(`menu`) 꼭 하나(`PROTECTED_AREA`), 블록 번호가 겹치지 않기, 메뉴판에 있는 메뉴와 선택지만 가리키기를 봅니다. 글자 수나 블록 수(5개까지)를 넘으면 저장부터 `INVALID_REQUEST`입니다.
- 공개할 때는 화면이 보고 있던 `draftRevision`, `expectedLayoutVersion`, `catalogVersion`을 함께 보냅니다. 그 사이 바뀐 것이 있으면 차례로 `LAYOUT_CHANGED`, `DRAFT_CHANGED`, `MENU_CHANGED`가 옵니다.
- 예전 배치를 가져와도 바로 공개되지 않습니다. 지금 메뉴판으로 다시 검사한 시안이 됩니다.
- **메뉴와 배치가 서로를 막습니다.** 공개된 배치가 가리키는 메뉴를 내리려면 배치부터 바꿔 공개해야 합니다.

## 메뉴 사진

1. `POST /v1/stores/{storeId}/photos`에 파일 이름, 형식, 크기(`bytes`), 컵이면 높이(`cupHeightMm`)를 보내고 `uploadUrl`을 받습니다. 10분 동안 씁니다.
2. `uploadUrl`에 파일을 `PUT` 합니다. `Content-Type`만 붙이고 **토큰은 붙이지 않습니다**. 주소에 서명이 들어 있고, 어느 사이트의 브라우저에서든 보낼 수 있습니다(CORS). 처음에 적은 크기나 형식과 다르면 400, 시간이 지났거나 이미 끝난 주소면 403입니다.
3. `POST /v1/photos/{photoId}/complete` → `202`, `PROCESSING`
4. `GET /v1/photos/{photoId}`를 1초쯤마다 부릅니다. `READY`면 `url400`, `url1200`이 나오고, `REJECTED`면 `rejectReason`에 화면에 그대로 보여도 되는 까닭이 나옵니다.

- PNG와 WebP, 5MB까지, 긴 변 1,200px 이상, 배경이 투명해야 합니다. 형식은 파일 이름이 아니라 내용으로 봅니다.
- `photoId`를 메뉴나 선택지에 넣어 저장하고 공개하면 메뉴판의 `photos`에 주소가 실립니다. 주소는 내용에서 나온 이름이라 사진이 바뀌면 주소도 바뀝니다.
- 원본은 다듬은 뒤 지웁니다.

## 실시간 알림

지금 계약에서 `GET /v1/stores/{storeId}/events`(WebSocket)는 **기기만** 붙을 수 있습니다. 휴대폰 번호로 로그인한 웹은 `403`입니다. 계약을 바꾸기 전까지는 지금처럼 주기적으로 다시 읽습니다.
직원 태블릿으로 등록한 기기는 `new WebSocket(url, ['ordernow.v1', 'bearer.' + accessToken])`으로 붙습니다.

## 매장 설정

- 읽기(`GET …/settings`)는 점장, 고치기(`PUT …/settings`)는 점주가 합니다.
- **`If-Match`**: 읽었을 때의 `revision`을 그대로 보냅니다. `5`, `"5"`, `W/"5"` 모두 받습니다. 그 사이 다른 사람이 고쳤으면 `412 DRAFT_CHANGED`와 지금 버전(`currentRevision`)이 옵니다. 메뉴와 배치 초안도 같습니다.
- 지난 날짜(`closedDates`, `specialHours`)는 저장할 때 저절로 빠집니다. 어제 것은 남깁니다. 어제 저녁에 연 영업이 새벽까지 이어질 수 있습니다.
- `pausedUntil`: `paused: true`와 함께 7일 안의 시각을 보내면 그때 저절로 다시 엽니다. `null`이면 직접 켤 때까지 멈춥니다. 그 시각이 지나면 `paused: false`로 읽히고 `revision`은 그대로입니다.
- `specialHours`: 그날만 요일 시간 대신 쓰는 영업시간입니다. 같은 날이 `closedDates`에도 있으면 쉽니다.
- 위 두 칸은 저장할 때 빼면 지금 값을 그대로 둡니다. 읽은 답에는 늘 들어 있습니다.
- 저장하면 키오스크와 직원 화면에 바로 전해집니다. 문 여는 시각과 닫는 시각에도 저절로 알립니다.
- `voice`, `preorderEnabled`는 저장은 되지만 서버가 아직 못 하는 기능이라, 켜도 키오스크에는 꺼진 것으로 갑니다.
- 꾸민 화면(배치)은 `flags.newLayout`을 켠 매장의 키오스크에만 보입니다. 체험 매장은 꺼져 있습니다.
