import { env as workerEnv } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { createAuth, type AuthEnv } from '@/auth'
import { isApproved } from '@/auth/approved'
import { getApprovedUser } from '@/auth/guard'
import { setupDatabase } from './setup-db'

const testEnv: AuthEnv = {
  DB: workerEnv.DB,
  BETTER_AUTH_URL: 'http://localhost:4321',
  BETTER_AUTH_SECRET: 'test-secret-that-is-at-least-32-characters',
  GOOGLE_CLIENT_ID: 'test-google-client-id',
  GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
  APPROVED_EMAILS: 'approved@example.com',
}

beforeAll(async () => {
  await setupDatabase()
})

beforeEach(async () => {
  for (const table of ['session', 'account', 'user', 'verification']) {
    await workerEnv.DB.prepare(`DELETE FROM ${table}`).run()
  }
})

type ValidationAction = 'create-user' | 'link-account' | 'sign-in'

async function validateUser(
  overrides: Partial<AuthEnv>,
  user: { email: string; emailVerified: boolean },
  action: ValidationAction = 'create-user',
) {
  const auth = createAuth({ ...testEnv, ...overrides })
  const validateUserInfo = auth.options.user?.validateUserInfo
  if (!validateUserInfo) throw new Error('validateUserInfo is not configured')
  return validateUserInfo({
    user,
    source: {
      action,
      method: 'oauth',
      oauth: { providerId: 'google' },
    },
  })
}

async function signedSessionCookie(token: string, secret: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(token),
  )
  const base64 = btoa(String.fromCharCode(...new Uint8Array(signature)))
  return `better-auth.session_token=${encodeURIComponent(`${token}.${base64}`)}`
}

async function seedUserWithSession(options: {
  userId: string
  email: string
  emailVerified?: boolean
  token: string
}) {
  const now = Date.now()
  await workerEnv.DB.batch([
    workerEnv.DB.prepare(
      `INSERT INTO user (id, name, email, email_verified, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?5)`,
    ).bind(
      options.userId,
      'Shop User',
      options.email,
      options.emailVerified === false ? 0 : 1,
      now,
    ),
    workerEnv.DB.prepare(
      `INSERT INTO session (id, expires_at, token, created_at, updated_at, ip_address, user_agent, user_id)
       VALUES (?1, ?2, ?3, ?4, ?4, '', '', ?5)`,
    ).bind(
      `session-${options.userId}`,
      now + 3_600_000,
      options.token,
      now,
      options.userId,
    ),
  ])
}

describe('approved email list', () => {
  test('trims, lowercases and accepts a matching email', () => {
    expect(
      isApproved(
        ' Approved@Example.com ',
        ' owner@example.com , APPROVED@example.com ',
      ),
    ).toBe(true)
  })

  test('rejects unapproved emails and an empty list', () => {
    expect(isApproved('someone@example.com', 'approved@example.com')).toBe(
      false,
    )
    expect(isApproved('approved@example.com', '')).toBe(false)
    expect(isApproved('approved@example.com', ' , ')).toBe(false)
  })
})

describe('Google sign-in gate', () => {
  test('accepts a verified approved email in mixed case', async () => {
    const result = await validateUser(
      { APPROVED_EMAILS: ' APPROVED@example.com ' },
      { email: 'Approved@Example.com', emailVerified: true },
    )
    expect(result).toBeUndefined()
  })

  test('rejects an unapproved email on create, link and returning sign-in', async () => {
    for (const action of ['create-user', 'link-account', 'sign-in'] as const) {
      const result = await validateUser(
        {},
        { email: 'stranger@example.com', emailVerified: true },
        action,
      )
      expect(result).toMatchObject({ error: 'not_approved' })
    }
  })

  test('rejects an unverified approved email', async () => {
    const result = await validateUser(
      {},
      { email: 'approved@example.com', emailVerified: false },
    )
    expect(result).toMatchObject({ error: 'email_not_verified' })
  })

  test('an empty approved list approves nobody', async () => {
    const result = await validateUser(
      { APPROVED_EMAILS: '' },
      { email: 'approved@example.com', emailVerified: true },
    )
    expect(result).toMatchObject({ error: 'not_approved' })
  })

  test('starts Google OAuth with prompt select_account and the expected callback', async () => {
    const auth = createAuth(testEnv)
    const response = await auth.handler(
      new Request('http://localhost:4321/api/auth/sign-in/social', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'http://localhost:4321',
        },
        body: JSON.stringify({ provider: 'google', callbackURL: '/' }),
      }),
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as { url: string }
    const url = new URL(body.url)
    expect(url.origin).toBe('https://accounts.google.com')
    expect(url.searchParams.get('client_id')).toBe('test-google-client-id')
    expect(url.searchParams.get('redirect_uri')).toBe(
      'http://localhost:4321/api/auth/callback/google',
    )
    expect(url.searchParams.get('prompt')).toBe('select_account')
  })
})

describe('session approval', () => {
  test('loads a signed-in user while approved and refuses once removed', async () => {
    const token = 'session-token-approved'
    await seedUserWithSession({
      userId: 'user-approved',
      email: 'approved@example.com',
      token,
    })
    const auth = createAuth(testEnv)
    const headers = new Headers({
      cookie: await signedSessionCookie(token, testEnv.BETTER_AUTH_SECRET),
    })

    const session = await auth.api.getSession({ headers })
    expect(session?.user.email).toBe('approved@example.com')

    expect(await getApprovedUser(auth, headers, testEnv.APPROVED_EMAILS)).toEqual(
      {
        id: 'user-approved',
        name: 'Shop User',
        email: 'approved@example.com',
      },
    )

    expect(
      await getApprovedUser(auth, headers, 'someone-else@example.com'),
    ).toBeNull()
  })

  test('refuses a session for an unverified user', async () => {
    const token = 'session-token-unverified'
    await seedUserWithSession({
      userId: 'user-unverified',
      email: 'approved@example.com',
      emailVerified: false,
      token,
    })
    const auth = createAuth(testEnv)
    const headers = new Headers({
      cookie: await signedSessionCookie(token, testEnv.BETTER_AUTH_SECRET),
    })
    expect(
      await getApprovedUser(auth, headers, testEnv.APPROVED_EMAILS),
    ).toBeNull()
  })
})
