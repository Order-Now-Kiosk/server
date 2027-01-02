# 계약 변경안 (2027-01-02)

아래 세 가지는 이 저장소의 사본(`contracts/`)과 서버에 들어갔습니다. `dummy-api`와 PRD 저장소의 계약 원본에도 똑같이 옮겨야 합니다.
새 주소는 없습니다. 있던 API 세 개(`refundOrder`, `getSettings`, `saveSettings`)의 규칙과 칸만 늘어납니다.

| | 바뀌는 것 | 고칠 화면 |
|---|---|---|
| 1 | 건네 드린 주문도 그 영업일이 끝나기 전이면 환불 | 매장 관리 웹 |
| 2 | 멈춘 매장이 정한 시각에 저절로 다시 열기 | 매장 관리 웹 |
| 3 | 특정 날짜만 영업시간 바꾸기 | 매장 관리 웹 |

키오스크와 앱은 고치지 않아도 됩니다. 지금 쓰는 답의 칸을 빼거나 뜻을 바꾸지 않습니다.

## 1. 건네 드린 주문 환불

`POST /v1/orders/{orderId}/refunds` (`refundOrder`). 요청과 답의 모양, 권한(`MANAGER` 이상), PIN 확인은 그대로입니다.

- `PICKED_UP`인 주문도 **주문한 영업일이 끝나기 전**이면 받습니다. 영업일은 매장 설정의 `businessDayStart`로 나눕니다. `05:00`이면 1월 2일 23시 주문은 1월 3일 04:59까지입니다.
- 영업일이 지났으면 새 오류 `REFUND_CLOSED`입니다.
- 건네기 전 주문(`ACCEPTANCE_PENDING`, `ACCEPTED`, `READY`)과 거절된 환불을 다시 하는 것은 지금처럼 날짜를 보지 않습니다.
- 받으면 주문이 `CANCELLED`가 되고 `order.cancelled`와 `refund.changed` 알림이 갑니다. 하루 정리에도 지금의 환불과 똑같이 들어갑니다.

`errors.json`에 더할 것:

```json
{
  "code": "REFUND_CLOSED",
  "http": 409,
  "when": "건네 드린 주문인데 주문한 영업일이 지났다.",
  "screen": "영업일이 지나서 여기서는 환불할 수 없어요.",
  "client": "환불 단추를 감춘다."
}
```

`states.json`의 `order`에 더할 것:

```json
{
  "from": "PICKED_UP",
  "event": "refund.requested",
  "to": "CANCELLED",
  "guard": "주문한 영업일이 끝나기 전. MANAGER 이상, PIN 확인",
  "effect": "환불을 만든다. order.cancelled"
}
```

`openapi.yaml`: `refundOrder`의 `x-errors`에 `REFUND_CLOSED`를 더합니다.

## 2. 정한 시각에 저절로 다시 열기

`StoreSettings`에 칸 하나를 더합니다. 멈추는 사람은 지금처럼 점주입니다.

```yaml
pausedUntil:
  type: [string, "null"]
  format: date-time
  description: 멈춘 매장을 저절로 다시 여는 시각. null 이면 직접 켤 때까지 멈춘다
```

- `paused`가 `true`일 때만 뜻이 있습니다. `false`로 저장하면 서버가 `null`로 바꿉니다.
- 지금부터 7일 안이어야 합니다. 더 뒤면 `INVALID_REQUEST`(`field: pausedUntil`)입니다.
- 그 시각이 되면 `getSettings`는 `paused: false`, `pausedUntil: null`로 답합니다. `revision`은 그대로라서 열어 둔 설정 화면이 저장에 실패하지 않습니다. 옛 화면이 지난 시각을 그대로 보내도 이미 다시 연 것으로 봅니다.
- 그 시각에 `accepting.changed`를 보냅니다. 영업시간이면 `open: true`, 영업시간 밖이면 `CLOSED_DATE`나 `OUT_OF_HOURS`입니다.
- 멈춘 동안 `Accepting.nextOpenAt`은 실제로 다시 여는 시각입니다. `pausedUntil`이 영업시간 밖이면 그 뒤 처음 여는 시각입니다. `pausedUntil`이 없으면 지금처럼 `null`입니다.

`Accepting`의 `nextOpenAt` 설명은 이렇게 바꿉니다: "다음에 여는 시각. 사람이 멈췄고 다시 열 시각을 정하지 않았으면 null"

## 3. 특정 날짜만 영업시간 바꾸기

`StoreSettings`에 칸 하나를 더합니다.

```yaml
specialHours:
  type: array
  maxItems: 60
  description: 그날만 다르게 여는 시간. 요일의 시간(hours) 대신 쓴다
  items:
    type: object
    additionalProperties: false
    required: [date, hours]
    properties:
      date: {type: string, pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$"}
      hours: {$ref: "#/components/schemas/OpenHours"}
```

- 쉬는 요일이어도 그날은 적은 시간대로 엽니다.
- `closedDates`에도 있는 날이면 **쉬는 날이 먼저**입니다. 하루 종일 쉬는 것은 `closedDates`에 적습니다.
- `["18:00", "02:00"]`처럼 다음 날 새벽까지 이어질 수 있습니다. 어느 날의 영업인지는 여는 날짜로 봅니다.
- 같은 날짜가 두 번 있거나 없는 날짜면 `INVALID_REQUEST`(`field: specialHours[0].date`)입니다.
- 저장할 때 날짜순으로 세우고 지난 날짜를 지웁니다. **어제 것은 남깁니다.** 어제 저녁에 연 영업이 아직 끝나지 않았을 수 있습니다. `closedDates`도 같은 규칙으로 바꿉니다. 지금은 자정이 지나 저장하면 어제의 쉬는 날이 지워져 새벽에 매장이 열릴 수 있습니다.

## 저장할 때 예시

`PUT /v1/stores/{storeId}/settings`의 새 칸:

```json
{
  "paused": true,
  "pausedUntil": "2027-01-02T08:30:00.000Z",
  "closedDates": ["2027-02-07"],
  "specialHours": [
    {"date": "2027-02-06", "hours": [["10:00", "15:00"]]},
    {"date": "2027-12-24", "hours": [["09:00", "14:00"], ["17:00", "02:00"]]}
  ]
}
```

- 나머지 칸은 지금처럼 모두 보냅니다.
- 새 칸 둘은 요청에서 **빼면 지금 값을 그대로 둡니다.** 아직 안 고친 웹이 저장해도 지워지지 않습니다. `getSettings`와 저장한 뒤의 답에는 늘 들어 있습니다.
- `paused`를 빼고 `pausedUntil`만 바꿀 수는 없습니다.

## 시험할 것

- 환불: 건넨 직후, 영업일이 끝나기 1초 전과 끝난 때, 자정을 넘긴 주문, 두 번 누르기, 카드와 현금, 하루 정리 금액
- 다시 열기: 그 시각의 알림, 영업시간 밖, 쉬는 날, 먼저 직접 켰을 때, 시각을 바꿨을 때
- 날짜별 시간: 쉬는 요일, 새벽 영업, 쉬는 날과 겹침, 옛 웹이 새 칸 없이 저장

# 계약 변경안 (2027-01-03)

AI로 ‘말로 부르는 다른 이름’ 짓기입니다. **새 주소 세 개, 새 모양 하나, 새 오류 하나**입니다. 있던 API는 바뀌지 않습니다. 고칠 화면은 매장 관리 웹뿐입니다.

- `getAiKey`, `saveAiKey` (`/v1/stores/{storeId}/ai-key`), `suggestAliases` (`/v1/stores/{storeId}/aliases/suggest`), `AiKey`: 이 저장소의 `contracts/openapi.yaml`에 있는 그대로 옮깁니다.
- `AI_KEY_REQUIRED`(409): `contracts/errors.json`에 있는 그대로 옮깁니다.
- 쓰는 법은 [MANAGER.md](MANAGER.md)의 ‘AI로 다른 이름 짓기’에 있습니다.

## 매장 정보와 접수 여부

새 주소 세 개(`getStoreProfile`, `saveStoreProfile`, `getAccepting`)와 새 모양 `StoreProfile`입니다. `contracts/openapi.yaml`에 있는 그대로 옮깁니다. 쓰는 법은 [MANAGER.md](MANAGER.md)의 ‘매장 정보’에 있습니다.

## 그사이 바뀐 편집본 막기

새 주소는 없습니다. 모두 더하는 것이고, 새 칸을 보내지 않으면 지금과 똑같습니다.

- `getCatalogDraft`의 답에 `editRevision`(정수)
- `publishCatalog`의 요청에 `editRevision`(없어도 됨), `importItems`의 주소에 `editRevision`(없어도 됨)
- 두 API의 `x-errors`에 `DRAFT_CHANGED`, `errors.json`의 `DRAFT_CHANGED` 설명

## AI가 쉬운 이름 권하기

`suggestEasyNames`의 `x-errors`에 `AI_KEY_REQUIRED`, `RATE_LIMITED`를 더하고, 한 번에 40개까지만 짓는다는 설명과 `sourceKeys`의 `maxItems: 200`을 더했습니다.
