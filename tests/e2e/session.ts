import { createHmac } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const D1_STATE_DIR = '.cloudflare/state/v3/d1/miniflare-D1DatabaseObject'

export function localD1Path(): string {
  const files = readdirSync(D1_STATE_DIR).filter(
    (name) => name.endsWith('.sqlite') && name !== 'metadata.sqlite',
  )
  if (files.length === 0) {
    throw new Error(`no local D1 database in ${D1_STATE_DIR}; start pnpm preview once first`)
  }
  if (files.length > 1) {
    throw new Error(`ambiguous local D1 databases in ${D1_STATE_DIR}: ${files.join(', ')}`)
  }
  return `${D1_STATE_DIR}/${files[0]}`
}

function localAuthSecret(): string {
  const text = readFileSync('.dev.vars', 'utf8')
  for (const line of text.split('\n')) {
    const match = /^BETTER_AUTH_SECRET=(.+)$/.exec(line.trim())
    const secret = match?.[1]
    if (secret) return secret
  }
  throw new Error('BETTER_AUTH_SECRET not found in .dev.vars (required by local preview)')
}

export interface SessionCookie {
  name: string
  value: string
  domain: string
  path: string
  httpOnly: boolean
  secure: boolean
  sameSite: 'Lax'
}

/**
 * Inserts an approved user and a live session into the local preview D1 and
 * returns the signed better-auth session cookie for Playwright. Preview
 * evaluates cloudflare.config.ts in production mode, so better-auth uses the
 * `__Secure-` cookie prefix even on localhost; Chromium still stores Secure
 * cookies for localhost because it is a trustworthy origin. The cookie value
 * is URL-encoded exactly as the browser would send it.
 */
export function seedSession(options: { userId?: string; email?: string } = {}): SessionCookie {
  const userId = options.userId ?? 'e2e-user'
  const email = options.email ?? 'approved@example.com'
  const token = `e2e-${crypto.randomUUID()}`
  const db = new DatabaseSync(localD1Path())
  const now = Date.now()
  db.prepare(
    'INSERT OR REPLACE INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)',
  ).run(userId, 'E2E User', email, now, now)
  db.prepare(
    'INSERT OR REPLACE INTO session (id, expires_at, token, created_at, updated_at, ip_address, user_agent, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(`e2e-session-${userId}`, now + 3_600_000, token, now, now, '', '', userId)

  const signature = createHmac('sha256', localAuthSecret()).update(token).digest('base64')
  return {
    name: '__Secure-better-auth.session_token',
    value: encodeURIComponent(`${token}.${signature}`),
    domain: 'localhost',
    path: '/',
    httpOnly: true,
    secure: true,
    sameSite: 'Lax',
  }
}
