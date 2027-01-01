// 시험 파일마다 빈 데이터베이스에 표를 만들고 체험 매장 세 곳을 넣는다
import { applyD1Migrations, type D1Migration } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import burger from '../contracts/seed/burger.json'
import coffee from '../contracts/seed/coffee.json'
import korean from '../contracts/seed/korean.json'
import { demoSeed } from '../tools/demo-seed.mjs'

const { TEST_MIGRATIONS } = env as unknown as { TEST_MIGRATIONS: D1Migration[] }
await applyD1Migrations(env.DB, TEST_MIGRATIONS)
const statements = await demoSeed({ coffee, burger, korean }, env.PIN_SECRET, Date.now()) as { sql: string; values: unknown[] }[]
await env.DB.batch(statements.map(s => env.DB.prepare(s.sql).bind(...s.values)))
