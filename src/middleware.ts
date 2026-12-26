import { defineMiddleware } from 'astro:middleware'
import { env } from 'cloudflare:workers'
import { createAuth } from '@/auth'
import { getApprovedUser } from '@/auth/guard'

export const onRequest = defineMiddleware(async (context, next) => {
  const { pathname } = context.url
  context.locals.user = null

  if (pathname === '/login' || pathname.startsWith('/api/auth/')) {
    return next()
  }

  const auth = createAuth(env)
  const user = await getApprovedUser(
    auth,
    context.request.headers,
    env.APPROVED_EMAILS,
  )

  if (!user) {
    if (pathname === '/_actions' || pathname.startsWith('/_actions/') || pathname.startsWith('/api/')) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      })
    }
    return context.redirect('/login')
  }

  context.locals.user = user
  return next()
})
