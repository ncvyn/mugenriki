import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { isValidManilaMonth, manilaDayOf, monthOfManilaDay } from '@/domain/day'
import { listReports } from '@/reports/analyze'

export const GET: APIRoute = async ({ url }) => {
  const requested = url.searchParams.get('ym')
  const ym = requested ?? monthOfManilaDay(manilaDayOf(Date.now()))
  if (!isValidManilaMonth(ym)) {
    return new Response(JSON.stringify({ error: 'Invalid month' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    })
  }

  const reports = await listReports(env.REPORTS, ym)
  return new Response(JSON.stringify({ ym, reports }), {
    headers: { 'content-type': 'application/json' },
  })
}
