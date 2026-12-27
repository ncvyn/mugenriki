import type { MonthDayFigures } from '@/db/month'

/**
 * Monthly AI overviews. Facts are aggregate figures only — never item,
 * user or email data — and model output is accepted only when it restates
 * those figures exactly. Saved reports live in R2 under
 * `reports/<ym>/<generatedAt>.json`.
 */
export interface MonthFacts {
  ym: string
  salesC: number
  returnsC: number
  expensesC: number
  netC: number
  tradingDays: number
  bestDay: { day: string; netC: number } | null
}

/** Aggregate facts for one month from per-day figures: month totals, the
 * count of days with any movement, and the best trading day by net (the
 * earliest day on a tie; null when nothing moved all month). */
export function buildFacts(ym: string, days: MonthDayFigures[]): MonthFacts {
  let salesC = 0
  let returnsC = 0
  let expensesC = 0
  let netC = 0
  let tradingDays = 0
  let bestDay: { day: string; netC: number } | null = null
  for (const day of days) {
    salesC += day.salesC
    returnsC += day.returnsC
    expensesC += day.expensesC
    netC += day.netC
    const moved = day.salesC !== 0 || day.returnsC !== 0 || day.expensesC !== 0
    if (!moved) continue
    tradingDays += 1
    if (bestDay === null || day.netC > bestDay.netC) {
      bestDay = { day: day.day, netC: day.netC }
    }
  }
  return { ym, salesC, returnsC, expensesC, netC, tradingDays, bestDay }
}

export const REPORT_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast'

const SYSTEM_MESSAGE = [
  'You write a short monthly overview for a small Philippine shop.',
  'Restate the figures from the user message exactly in the numeric fields',
  'salesC, returnsC, expensesC, netC and tradingDays; never invent numbers.',
  'Keep the summary to a few plain sentences and write one to five short highlights.',
  'Amounts are Philippine pesos in centavos.',
].join(' ')

const REPORT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    highlights: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 5 },
    salesC: { type: 'integer' },
    returnsC: { type: 'integer' },
    expensesC: { type: 'integer' },
    netC: { type: 'integer' },
    tradingDays: { type: 'integer' },
  },
  required: ['summary', 'highlights', 'salesC', 'returnsC', 'expensesC', 'netC', 'tradingDays'],
} as const

/** What the model is allowed to produce: a short narrative that carries the
 * month's exact figures back. */
export interface ModelReport {
  summary: string
  highlights: string[]
  salesC: number
  returnsC: number
  expensesC: number
  netC: number
  tradingDays: number
}

export interface ReportRecord {
  ym: string
  generatedAt: number
  facts: MonthFacts
  report: ModelReport
}

export type ReportOutcome =
  | { status: 'saved'; record: ReportRecord }
  | { status: 'rejected'; reason: string }
  | { status: 'failed'; reason: string }

export interface ReportSummary {
  ym: string
  generatedAt: number
  summary: string
}

export interface ReportDeps {
  ai: { run: (model: string, options: unknown) => Promise<unknown> }
  bucket: R2Bucket
}

function reportKey(ym: string, generatedAt: number): string {
  return `reports/${ym}/${generatedAt}.json`
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null) return null
  return value as Record<string, unknown>
}

type ParsedReport = { value: ModelReport } | { reason: string }

/** Parses the Workers AI envelope and accepts the report only when every
 * numeric field restates the facts exactly; anything else is a rejection. */
function parseReport(envelope: unknown, facts: MonthFacts): ParsedReport {
  const response = asRecord(asRecord(envelope)?.['response'])
  if (!response) return { reason: 'the model returned no response object' }

  const { summary, highlights } = response
  if (typeof summary !== 'string') return { reason: 'the summary is not a string' }
  if (
    !Array.isArray(highlights) ||
    highlights.length < 1 ||
    highlights.length > 5 ||
    highlights.some((highlight) => typeof highlight !== 'string')
  ) {
    return { reason: 'the highlights must be one to five strings' }
  }

  const figures: { field: string; expected: number }[] = [
    { field: 'salesC', expected: facts.salesC },
    { field: 'returnsC', expected: facts.returnsC },
    { field: 'expensesC', expected: facts.expensesC },
    { field: 'netC', expected: facts.netC },
    { field: 'tradingDays', expected: facts.tradingDays },
  ]
  for (const { field, expected } of figures) {
    const actual = response[field]
    if (!Number.isSafeInteger(actual)) return { reason: `${field} is not an integer` }
    if (actual !== expected) return { reason: `${field} does not match the month's figures` }
  }

  return {
    value: {
      summary,
      highlights,
      salesC: facts.salesC,
      returnsC: facts.returnsC,
      expensesC: facts.expensesC,
      netC: facts.netC,
      tradingDays: facts.tradingDays,
    },
  }
}

/** Generates one monthly overview: a single model call (never retried), a
 * rejection for anything but the exact figures, and a save only on success. */
export async function generateReport(
  deps: ReportDeps,
  facts: MonthFacts,
  now: number,
): Promise<ReportOutcome> {
  let envelope: unknown
  try {
    envelope = await deps.ai.run(REPORT_MODEL, {
      messages: [
        { role: 'system', content: SYSTEM_MESSAGE },
        { role: 'user', content: JSON.stringify(facts) },
      ],
      response_format: { type: 'json_schema', json_schema: REPORT_JSON_SCHEMA },
    })
  } catch (error) {
    return { status: 'failed', reason: error instanceof Error ? error.message : String(error) }
  }

  const parsed = parseReport(envelope, facts)
  if ('reason' in parsed) return { status: 'rejected', reason: parsed.reason }

  const record: ReportRecord = { ym: facts.ym, generatedAt: now, facts, report: parsed.value }
  await deps.bucket.put(reportKey(facts.ym, now), JSON.stringify(record))
  return { status: 'saved', record }
}

/** Summaries of the saved reports for one month, newest first, at most 20. */
export async function listReports(bucket: R2Bucket, ym: string): Promise<ReportSummary[]> {
  const prefix = `reports/${ym}/`
  const listed = await bucket.list({ prefix })
  // Keys embed the generation time, so sorting keys newest first needs only
  // the newest 20 objects to be read back.
  const newest = listed.objects
    .sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0))
    .slice(0, 20)

  const summaries: ReportSummary[] = []
  for (const object of newest) {
    const body = await bucket.get(object.key)
    if (!body) continue
    const record = JSON.parse(await body.text()) as ReportRecord
    summaries.push({ ym: record.ym, generatedAt: record.generatedAt, summary: record.report.summary })
  }
  return summaries
}
