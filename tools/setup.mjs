// 처음 한 번: 내 컴퓨터용 비밀 값 파일(.dev.vars)을 만든다. 이미 있으면 그대로 둔다. `npm run setup`
import { existsSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'

const file = new URL('../.dev.vars', import.meta.url)
if (existsSync(file)) {
  console.log('.dev.vars 가 이미 있어서 그대로 둡니다.')
} else {
  const secret = () => randomBytes(32).toString('base64url')
  writeFileSync(file, `# 내 컴퓨터에서만 쓰는 비밀 값. 깃에 올리지 않습니다.\nTOKEN_SECRET=${secret()}\nPIN_SECRET=${secret()}\nKEYS_SECRET=${secret()}\nDEMO=on\nMOCK_STAFF=on\nMOCK_PAYMENT=on\n`)
  console.log('.dev.vars 를 만들었습니다.')
}
