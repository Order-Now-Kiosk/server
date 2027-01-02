# Order Now 서버

키오스크, 직원 화면, 휴대폰 앱이 함께 쓰는 서버입니다. 

지금은 **메인 흐름(메뉴 고르기 → 담기 → 결제 → 번호)** 이 되고, 매장 관리 웹에 필요한 것을 만들고 있습니다. 남은 것은 [docs/BACKLOG.md](docs/BACKLOG.md)에 있습니다.
키오스크 화면을 만드는 사람은 [docs/FRONTEND.md](docs/FRONTEND.md), 매장 관리 웹을 만드는 사람은 [docs/MANAGER.md](docs/MANAGER.md)부터 보세요. API 는 [문서 화면](https://ordernow-server-dev.order-now-server.workers.dev/docs)에서 바로 눌러 볼 수 있습니다.
서버를 고치는 사람은 [CONTRIBUTING.md](CONTRIBUTING.md)의 브랜치와 커밋 규칙을 따릅니다.

## 내 컴퓨터에서 켜기

Node 22 이상이 필요합니다.

```bash
npm install
npm run setup        # 비밀 값 파일(.dev.vars) 만들기. 처음 한 번
npm run db:migrate   # 데이터베이스 표 만들기. y 를 누릅니다
npm run db:seed      # 체험 매장 세 곳 넣기 (coffee, burger, korean)
npm run dev          # http://127.0.0.1:8787
```

다른 창에서 `npm run try`를 치면 주문 하나를 처음부터 끝까지 해 봅니다.
처음 상태로 되돌리려면 서버를 끄고 `.wrangler/state` 폴더를 지운 뒤 `db:migrate`, `db:seed`를 다시 합니다.

## 요청 하나가 지나가는 길

```
화면 ──▶ Worker (src/index.ts)                     ──▶ StoreHub (src/hub/)
         1. 누구인지, 해도 되는 일인지 (src/auth)        3. 주문·결제·번호를 바꾼다
         2. 요청이 계약의 모양인지 (src/worker/input.ts)  4. 저장한 뒤 화면들에 알린다 (WebSocket)
         └ 기기·직원·메뉴판은 여기서 D1 을 읽고 끝
```

- **Worker**: 요청을 받는 입구. 아무것도 기억하지 않습니다.
- **StoreHub**: 지점마다 하나씩 있는 작은 서버(Cloudflare Durable Object). 진행 중인 주문의 원본이고, 한 번에 하나씩 처리하므로 동시에 눌러도 꼬이지 않습니다.
- **D1**: 여러 지점이 함께 쓰는 데이터베이스. 로그인, 기기, 직원, 메뉴판 공개본이 있습니다.

## 폴더

| 폴더 | 내용 |
|---|---|
| `contracts/` | 서버와 화면의 약속(계약). `Order-Now-Kiosk/dummy-api`의 `contracts/`를 그대로 복사한 것 |
| `src/hub/` | 세션, 장바구니, 주문, 결제, 번호, 도움 요청. `tables.ts`가 표, `jobs.ts`가 시간이 지나면 하는 일 |
| `src/worker/`, `src/auth/` | 로그인, 기기 등록, 토큰, PIN, 메뉴판, 요청 모양 확인 |
| `src/providers/` | 바깥 것과 만나는 곳. 지금은 모의 결제, 모의 직원과, 아직 보내지 않는 문자 |
| `src/generated/` | 계약에서 만든 파일. 손으로 고치지 않습니다 (`npm run contract`) |
| `migrations/` | D1 의 표 |
| `test/` | 시험. 오는 답마다 계약의 모양인지 함께 봅니다 |

## 고친 뒤

```bash
npm run check        # 계약 읽기 → 타입 검사 → 시험
```

계약이 바뀌면 `contracts/`를 새로 복사하고 `npm run check`를 합니다. 모양이 어긋난 답은 시험이 찾아냅니다.

## 지키는 규칙

- 한 주문에 살아 있거나 성공한 결제는 하나뿐입니다. 코드와 데이터베이스(`one_payment_per_order`)가 함께 막습니다.
- 결제 결과를 모르면 실패로 치지 않습니다. 단말기가 "그런 거래는 없다"고 답해야만 다시 결제할 수 있습니다.
- 번호는 직원 화면이 주문을 받았다고 답했을 때(`ACCEPTED`) 나옵니다.
- 금액은 원 단위 정수, 시각은 UTC, 아이디는 `ord_` 같은 접두어와 ULID.
- 상태는 `contracts/states.json`에 있는 변화만 합니다.
- 로그에 전화번호, 카드 정보, 손님이 한 말을 적지 않습니다.
- 비밀 값은 `.dev.vars`(내 컴퓨터)와 `wrangler secret`(서버)에만 둡니다. 깃에 올리지 않습니다.

## 함께 쓰는 개발 서버 올리기

주소: `https://ordernow-server-dev.order-now-server.workers.dev`

`dev`에 합친 코드만 올립니다. Node 24와 pnpm 11을 사용합니다.
`deploy:dev`는 [매장 관리 웹](docs/MANAGER.md)을 새로 빌드한 뒤 API와 함께 올립니다.
빌드가 실패하면 배포하지 않습니다.

```bash
pnpm --dir manager install --frozen-lockfile
npm run check && npm run check:manager && npm run deploy:dev
```

다 올린 뒤 `npm run try -- https://ordernow-server-dev.order-now-server.workers.dev`로 주문 하나를 해 봅니다.

다른 Cloudflare 계정에 처음부터 새로 만들 때는 이렇게 합니다.

```bash
npx wrangler login
npx wrangler d1 create ordernow-dev                  # 나온 database_id 를 wrangler.jsonc 의 env.dev 에 적기
npm run db:migrate:dev
npx wrangler secret put TOKEN_SECRET --env dev       # 아무도 모르는 긴 글자
npx wrangler secret put PIN_SECRET --env dev         # .dev.vars 의 PIN_SECRET 과 같은 값 (체험 PIN 을 그 값으로 바꿔 적기 때문)
npx wrangler secret put KEYS_SECRET --env dev        # 아무도 모르는 긴 글자. 바꾸면 매장이 AI 키를 다시 넣어야 한다
npm run db:seed:dev
npm run deploy:dev
```

`env.dev`는 체험용입니다. 누구나 아는 등록 번호, 모의 결제, 모의 직원이 켜져 있으므로 진짜 매장에 쓰면 안 됩니다. 기본 설정(운영)은 모두 꺼져 있습니다.
