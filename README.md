# Order Now 서버

키오스크, 직원 화면, 휴대폰 앱이 함께 쓰는 서버입니다. 기준 문서는 `OrderNow.pdf`의 기술 설계(101~134쪽)와 요구사항(46~68쪽)입니다.

지금은 **메인 흐름(메뉴 고르기 → 담기 → 결제 → 번호)** 에 필요한 API 33개가 됩니다. 남은 것은 [docs/BACKLOG.md](docs/BACKLOG.md)에 있습니다.
화면을 만드는 사람은 [docs/FRONTEND.md](docs/FRONTEND.md)부터 보세요.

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
- **D1**: 여러 지점이 함께 쓰는 데이터베이스. 기기, 직원, 메뉴판 공개본이 있습니다.

