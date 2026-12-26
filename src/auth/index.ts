import { drizzleAdapter } from '@better-auth/drizzle-adapter/relations-v2'
import { betterAuth } from 'better-auth'
import * as authSchema from '@/db/auth-schema'
import { getDb } from '@/db/client'
import { isApproved } from './approved'

export interface AuthEnv {
  DB: D1Database
  BETTER_AUTH_URL: string
  BETTER_AUTH_SECRET: string
  GOOGLE_CLIENT_ID: string
  GOOGLE_CLIENT_SECRET: string
  APPROVED_EMAILS: string
}

export function createAuth(env: AuthEnv) {
  return betterAuth({
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(getDb(env.DB), {
      provider: 'sqlite',
      schema: authSchema,
      transaction: false,
    }),
    socialProviders: {
      google: {
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        prompt: 'select_account',
      },
    },
    user: {
      validateUserInfo: ({ user }) => {
        if (!user.email || !isApproved(user.email, env.APPROVED_EMAILS)) {
          return {
            error: 'not_approved',
            errorDescription:
              'This Google account is not approved for this shop.',
          }
        }
        if (!user.emailVerified) {
          return {
            error: 'email_not_verified',
            errorDescription: 'Your Google email address is not verified.',
          }
        }
      },
    },
  })
}

export type Auth = ReturnType<typeof createAuth>
