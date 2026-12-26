import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { getDb } from '@/db/client'
import { listItems } from '@/db/items'

export const GET: APIRoute = async () => {
  const items = await listItems(getDb(env.DB))
  return new Response(JSON.stringify({ items }), {
    headers: { 'content-type': 'application/json' },
  })
}
