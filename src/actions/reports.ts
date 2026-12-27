import { ActionError, defineAction } from 'astro:actions'
import { env } from 'cloudflare:workers'
import { getDb } from '@/db/client'
import { getMonthDays } from '@/db/month'
import { reportInputSchema } from '@/domain/schemas'
import { buildFacts, generateReport } from '@/reports/analyze'
import { requireUser } from './sales'

export const generateReportAction = defineAction({
  input: reportInputSchema,
  handler: async (input, context) => {
    requireUser(context)
    const days = await getMonthDays(getDb(env.DB), input.ym)
    const facts = buildFacts(input.ym, days)
    const outcome = await generateReport({ ai: env.AI, bucket: env.REPORTS }, facts, Date.now())
    if (outcome.status === 'saved') {
      return { status: outcome.status, summary: outcome.record.report.summary }
    }
    if (outcome.status === 'rejected') {
      throw new ActionError({ code: 'BAD_REQUEST', message: outcome.reason })
    }
    console.error(`report generation failed for ${input.ym}: ${outcome.reason}`)
    throw new ActionError({ code: 'INTERNAL_SERVER_ERROR', message: 'Could not generate the report' })
  },
})
