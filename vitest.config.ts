import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations('migrations'),
          /* 시험은 .dev.vars 와 상관없이 늘 같은 값으로 한다. 모의 직원과 모의 결제는 끄고 시험이 직접 한다 */
          TOKEN_SECRET: 'test-token-secret', PIN_SECRET: 'test-pin-secret', KEYS_SECRET: 'test-keys-secret', DEMO: 'on', MOCK_STAFF: 'off', MOCK_PAYMENT: 'off',
        },
      },
    })),
  ],
  test: { setupFiles: ['./test/setup.ts'], include: ['test/**/*.test.ts'], silent: 'passed-only' },
})
