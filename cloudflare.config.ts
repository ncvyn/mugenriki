import { bindings, defineConfig } from 'cf/config'

export default defineConfig(({ mode }) => ({
  worker: {
    name: 'mugenriki',
    compatibilityDate: '2026-09-23',
    compatibilityFlags: ['nodejs_compat'],
    observability: { enabled: true },
    env: {
      DB: bindings.d1({ name: 'mugenriki-db' }),
      BETTER_AUTH_URL: bindings.text(
        mode === 'production'
          ? // Replace YOUR-SUBDOMAIN with the account's workers.dev subdomain before deploying.
            'https://mugenriki.YOUR-SUBDOMAIN.workers.dev'
          : 'http://localhost:4321'
      ),
      BETTER_AUTH_SECRET: bindings.secret(),
      GOOGLE_CLIENT_ID: bindings.secret(),
      GOOGLE_CLIENT_SECRET: bindings.secret(),
      APPROVED_EMAILS: bindings.secret(),
    },
  },
}))
