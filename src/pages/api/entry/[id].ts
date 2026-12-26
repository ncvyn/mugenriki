import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { getDb } from '@/db/client'
import { getEntryDetail } from '@/db/transactions'

export const GET: APIRoute = async ({ params }) => {
  const id = params['id'] ?? ''
  if (id === '') {
    return new Response(JSON.stringify({ error: 'Missing entry id' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    })
  }

  const detail = await getEntryDetail(getDb(env.DB), id)
  if (!detail) {
    return new Response(JSON.stringify({ error: 'Entry not found' }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    })
  }
  return new Response(JSON.stringify(detail), {
    headers: { 'content-type': 'application/json' },
  })
}
