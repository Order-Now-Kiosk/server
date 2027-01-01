# 매장 관리 웹에서 쓰는 법

점주와 점장이 컴퓨터로 여는 웹(`backend-manager`로 합칠 예정)이 쓰는 API입니다. 모양은 `contracts/openapi.yaml` 그대로입니다.

## 내 컴퓨터에서 붙이기

1. 서버를 켭니다. ([README](../README.md)의 "내 컴퓨터에서 켜기") `http://127.0.0.1:8787`
2. 매장 관리 웹 폴더에서 PowerShell로 `$env:MANAGER_API = 'http://127.0.0.1:8787'; pnpm dev`
3. `http://127.0.0.1:5173`을 열고 아래 번호로 로그인합니다.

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

## 매장 설정

- 읽기(`GET …/settings`)는 점장, 고치기(`PUT …/settings`)는 점주가 합니다.
- **`If-Match`**: 읽었을 때의 `revision`을 그대로 보냅니다. `5`, `"5"`, `W/"5"` 모두 받습니다. 그 사이 다른 사람이 고쳤으면 `412 DRAFT_CHANGED`와 지금 버전(`currentRevision`)이 옵니다. 메뉴와 배치 초안도 같습니다.
- 지난 쉬는 날은 저장할 때 저절로 빠집니다.
- 저장하면 키오스크와 직원 화면에 바로 전해집니다. 문 여는 시각과 닫는 시각에도 저절로 알립니다.
- `voice`, `handoff`, `preorderEnabled`, `appPaymentEnabled`는 저장은 되지만 서버가 아직 못 하는 기능이라, 켜도 키오스크에는 꺼진 것으로 갑니다.
- 꾸민 화면(배치)은 `flags.newLayout`을 켠 매장의 키오스크에만 보입니다. 체험 매장은 꺼져 있습니다.
