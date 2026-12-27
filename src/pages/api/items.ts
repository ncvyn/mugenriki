import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { getDb } from '@/db/client'
import { listItemsWithCount } from '@/db/stock'

export const GET: APIRoute = async () => {
  const items = await listItemsWithCount(getDb(env.DB))
  return new Response(JSON.stringify({ items }), {
    headers: { 'content-type': 'application/json' },
  })
}
