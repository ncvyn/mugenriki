import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: { '@': new URL('./src', import.meta.url).pathname },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'node',
          include: ['tests/unit/**/*.test.ts'],
        },
      },
      {
        extends: true,
        plugins: [
          // Bindings are listed here instead of loading cloudflare.config.ts,
          // which would also read local secrets from .dev.vars.
          cloudflareTest(async () => {
            const migrations = await readD1Migrations({
              projectPath: process.cwd(),
              migrationsDir: 'migrations',
              migrationsPattern: 'migrations/*/migration.sql',
            })
            return {
              miniflare: {
                compatibilityDate: '2026-09-23',
                compatibilityFlags: ['nodejs_compat'],
                d1Databases: ['DB'],
                r2Buckets: ['REPORTS'],
                bindings: {
                  BETTER_AUTH_URL: 'http://localhost:4321',
                  BETTER_AUTH_SECRET: 'test-secret-that-is-at-least-32-characters',
                  GOOGLE_CLIENT_ID: 'test-google-client-id',
                  GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
                  APPROVED_EMAILS: 'approved@example.com',
                  TEST_MIGRATIONS: JSON.stringify(migrations),
                },
              },
            }
          }),
        ],
        test: {
          name: 'db',
          include: ['tests/db/**/*.test.ts'],
        },
      },
    ],
  },
})
