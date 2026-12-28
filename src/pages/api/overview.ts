import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { getDb } from '@/db/client'
import { getBestSellers, getMonthDays } from '@/db/month'
import { manilaDayOf, monthOfManilaDay } from '@/domain/day'
import { isValidManilaMonth } from '@/domain/day'
import { monthFigures } from '@/domain/profit'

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
  const month = monthFigures(days)
  const totals = {
    salesC: month.salesC,
    returnsC: month.returnsC,
    expensesC: month.expensesC,
    netC: month.netSalesC,
    knownMarginC: month.knownMarginC,
    lacksCost: month.lacksCost,
    unknownCostAmountC: month.unknownCostAmountC,
    unknownCostLines: month.unknownCostLines,
    profitC: month.profitC,
  }
  return new Response(JSON.stringify({ ym, days, totals, best }), {
    headers: { 'content-type': 'application/json' },
  })
}
