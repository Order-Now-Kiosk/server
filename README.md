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

