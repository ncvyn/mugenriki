import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { getDb } from '@/db/client'
import { getBestSellers, getMonthDays } from '@/db/month'
import { manilaDayOf, monthOfManilaDay } from '@/domain/day'
import { isValidManilaMonth } from '@/domain/day'

export const GET: APIRoute = async ({ url }) => {
  const requested = url.searchParams.get('ym')
  const ym = requested ?? monthOfManilaDay(manilaDayOf(Date.now()))
  if (!isValidManilaMonth(ym)) {
    return new Response(JSON.stringify({ error: 'Invalid month' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    })
  }

  const db = getDb(env.DB)
  const days = await getMonthDays(db, ym)
  const best = await getBestSellers(db, ym)
  const totals = days.reduce(
    (acc, day) => ({
      salesC: acc.salesC + day.salesC,
      returnsC: acc.returnsC + day.returnsC,
      expensesC: acc.expensesC + day.expensesC,
      netC: acc.netC + day.netC,
    }),
    { salesC: 0, returnsC: 0, expensesC: 0, netC: 0 },
  )
  return new Response(JSON.stringify({ ym, days, totals, best }), {
    headers: { 'content-type': 'application/json' },
  })
}
