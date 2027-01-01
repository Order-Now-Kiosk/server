// 체험용 매장 세 곳을 데이터베이스에 넣는 SQL 을 만든다 → .wrangler/seed.sql
// 운영 데이터베이스에는 쓰지 않는다. 누구나 아는 등록 번호와 PIN 이 들어 있다.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { demoSeed } from './demo-seed.mjs'

const root = new URL('..', import.meta.url)
const devVars = new URL('.dev.vars', root)
const fromFile = existsSync(devVars) ? readFileSync(devVars, 'utf8').match(/^PIN_SECRET=(.+)$/m)?.[1].trim() : undefined
const pinSecret = process.env.PIN_SECRET ?? fromFile
if (!pinSecret) {
  console.error('PIN_SECRET 이 없습니다. 먼저 `npm run setup` 을 해 주세요.')
  process.exit(1)
}

const seeds = Object.fromEntries(['coffee', 'burger', 'korean'].map(id => [id, JSON.parse(readFileSync(new URL(`contracts/seed/${id}.json`, root), 'utf8'))]))
const quote = v => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replaceAll("'", "''")}'`)
const statements = (await demoSeed(seeds, pinSecret, Date.now())).map(({ sql, values }) => {
  let i = 0
  return sql.replace(/\?/g, () => quote(values[i++])) + ';'
})
mkdirSync(new URL('.wrangler/', root), { recursive: true })
writeFileSync(new URL('.wrangler/seed.sql', root), statements.join('\n') + '\n')
console.log(`체험 매장 ${Object.keys(seeds).length}곳을 .wrangler/seed.sql 에 적었습니다.`)
