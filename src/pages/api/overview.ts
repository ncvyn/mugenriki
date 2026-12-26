import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { getDb } from '@/db/client'
import { getMonthDays } from '@/db/month'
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

  const days = await getMonthDays(getDb(env.DB), ym)
  const totals = days.reduce(
    (acc, day) => ({
      salesC: acc.salesC + day.salesC,
      returnsC: acc.returnsC + day.returnsC,
      expensesC: acc.expensesC + day.expensesC,
      netC: acc.netC + day.netC,
    }),
    { salesC: 0, returnsC: 0, expensesC: 0, netC: 0 },
  )
  return new Response(JSON.stringify({ ym, days, totals }), {
    headers: { 'content-type': 'application/json' },
  })
}
