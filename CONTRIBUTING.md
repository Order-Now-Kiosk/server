# 작업 규칙

## 브랜치

| 브랜치 | 쓰임 | 바꾸는 방법 |
|---|---|---|
| `main` | 언제 받아도 돌아가는 코드 | `dev`를 합칠 때만 |
| `dev` | 다음에 내보낼 것을 모으는 곳 | 작업 브랜치를 합칠 때만 |
| 작업 브랜치 | 일 하나 | 여기에 커밋한다 |

`main`과 `dev`에는 직접 커밋하지 않습니다. 작은 고침도 작업 브랜치를 만듭니다.

작업 브랜치 이름은 `종류/하는-일`이고 영어 소문자와 `-`로 씁니다.

| 종류 | 언제 | 예 |
|---|---|---|
| `feat/` | 기능을 더할 때 | `feat/owner-login` |
| `fix/` | 잘못을 고칠 때 | `fix/late-approval` |
| `docs/` | 글만 고칠 때 | `docs/branch-rules` |
| `chore/` | 설정, 도구, 패키지 | `chore/update-wrangler` |

## 순서

```bash
git switch dev
git pull                          # 1. dev 를 최신으로
git switch -c feat/owner-login    # 2. 작업 브랜치 만들기
# 3. 조금 고치고 커밋하기를 되풀이한다
git add <고친 파일>
git commit -m "점주 로그인 번호를 모의 문자로 보낸다"
npm run check                     # 4. 합치기 전에 모두 통과해야 한다
git push -u origin feat/owner-login
gh pr create --base dev           # 5. dev 로 합쳐 달라고 요청(PR). 받는 곳이 dev 인지 꼭 본다
```

- PR은 **Create a merge commit**으로 합칩니다. 자주 남긴 커밋이 그대로 남습니다.
- 합친 작업 브랜치는 지웁니다.
- `dev`에서 잘 돌아가는 것을 확인하면 `dev` → `main` PR을 만듭니다.

