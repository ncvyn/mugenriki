import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { getDb } from '@/db/client'
import { decodeCursor, listTransactions } from '@/db/transactions'

export const GET: APIRoute = async ({ url }) => {
  const before = decodeCursor(url.searchParams.get('before'))
  const limitText = url.searchParams.get('limit')
  const limit = limitText === null ? undefined : Number(limitText)
  if (limitText !== null && (!Number.isInteger(limit) || (limit ?? 0) < 1)) {
    return new Response(JSON.stringify({ error: 'Invalid limit' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    })
  }

  const options: { before?: ReturnType<typeof decodeCursor>; limit?: number } = {}
  if (before) options.before = before
  if (limit !== undefined) options.limit = limit

  const page = await listTransactions(getDb(env.DB), options)
  return new Response(JSON.stringify(page), {
    headers: { 'content-type': 'application/json' },
  })
}
