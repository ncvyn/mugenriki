import { describe, expect, test } from 'vitest'
import type { MonthDayFigures } from '@/db/month'
import {
  buildFacts,
  generateReport,
  listReports,
  REPORT_MODEL,
  type MonthFacts,
  type ReportDeps,
} from '@/reports/analyze'

function dayFigures(day: string, salesC = 0, returnsC = 0, expensesC = 0): MonthDayFigures {
  // Profit fields are filled as a complete zero day: buildFacts reads only
  // the net-sales fields, so their values never reach the AI facts.
  return {
    day,
    salesC,
    returnsC,
    expensesC,
    netC: salesC - returnsC - expensesC,
    netSalesC: salesC - returnsC - expensesC,
    knownMarginC: 0,
    profitC: 0,
    lacksCost: false,
    unknownCostSalesC: 0,
    unknownCostAmountC: 0,
    unknownCostLines: 0,
  }
}

const augustDays: MonthDayFigures[] = [
  dayFigures('2026-08-01', 6400),
  dayFigures('2026-08-02'),
  dayFigures('2026-08-12', 10000, 3600),
  dayFigures('2026-08-31', 0, 0, 2500),
]

const augustFacts = buildFacts('2026-08', augustDays)

interface AiCall {
  model: string
  options: unknown
}

/** A model fake that records every call and returns (or throws) whatever the
 * behavior says, so the tests can assert single-call, no-retry behaviour. */
function fakeAi(behavior: () => unknown): { calls: AiCall[]; ai: ReportDeps['ai'] } {
  const calls: AiCall[] = []
  return {
    calls,
    ai: {
      run: async (model: string, options: unknown) => {
        calls.push({ model, options })
        return behavior()
      },
    },
  }
}

/** A plain object implementing the put/get/list surface the reports module
 * uses; cast once because R2Bucket declares more methods than a fake needs. */
function fakeBucket(): { stored: Map<string, string>; bucket: R2Bucket } {
  const stored = new Map<string, string>()
  const bucket = {
    put: async (key: string, value: string) => {
      stored.set(key, value)
      return null
    },
    get: async (key: string) => {
      const value = stored.get(key)
      return value === undefined ? null : { text: async () => value }
    },
    list: async (options?: { prefix?: string }) => ({
      objects: [...stored.keys()]
        .filter((key) => key.startsWith(options?.prefix ?? ''))
        .sort()
        .map((key) => ({ key })),
      truncated: false as const,
    }),
  }
  return { stored, bucket: bucket as unknown as R2Bucket }
}

function echoingReport(facts: MonthFacts) {
  return {
    summary: 'August held steady with a positive net.',
    highlights: ['Sales stayed positive.', 'Expenses were modest.'],
    salesC: facts.salesC,
    returnsC: facts.returnsC,
    expensesC: facts.expensesC,
    netC: facts.netC,
    tradingDays: facts.tradingDays,
  }
}

describe('buildFacts', () => {
  test('aggregates totals, trading days and the best day (earliest on a tie)', () => {
    expect(buildFacts('2026-08', augustDays)).toEqual({
      ym: '2026-08',
      salesC: 16400,
      returnsC: 3600,
      expensesC: 2500,
      netC: 10300,
      tradingDays: 3,
      bestDay: { day: '2026-08-01', netC: 6400 },
    })
  })

  test('an all-zero month has no trading days and no best day', () => {
    const days = Array.from({ length: 30 }, (_, index) =>
      dayFigures(`2026-09-${String(index + 1).padStart(2, '0')}`),
    )
    expect(buildFacts('2026-09', days)).toEqual({
      ym: '2026-09',
      salesC: 0,
      returnsC: 0,
      expensesC: 0,
      netC: 0,
      tradingDays: 0,
      bestDay: null,
    })
  })
})

describe('generateReport', () => {
  const now = 1_700_000_000_000

  test('saves a conforming response as JSON at reports/<ym>/<generatedAt>.json', async () => {
    const report = echoingReport(augustFacts)
    const { ai, calls } = fakeAi(() => ({ response: report }))
    const { bucket, stored } = fakeBucket()

    const outcome = await generateReport({ ai, bucket }, augustFacts, now)

    expect(outcome).toEqual({
      status: 'saved',
      record: { ym: '2026-08', generatedAt: now, facts: augustFacts, report },
    })
    expect([...stored.keys()]).toEqual(['reports/2026-08/1700000000000.json'])
    expect(JSON.parse(stored.get('reports/2026-08/1700000000000.json') ?? '{}')).toEqual({
      ym: '2026-08',
      generatedAt: now,
      facts: augustFacts,
      report,
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.model).toBe(REPORT_MODEL)
    expect(calls[0]?.options).toMatchObject({ response_format: { type: 'json_schema' } })
    const options = calls[0]?.options as { messages: { role: string; content: string }[] }
    expect(options.messages.some((message) => message.role === 'system')).toBe(true)
    expect(options.messages.at(-1)?.content).toBe(JSON.stringify(augustFacts))
  })

  test('rejects invented numbers without storing anything or retrying', async () => {
    const invented = { ...echoingReport(augustFacts), salesC: augustFacts.salesC + 1, netC: augustFacts.netC - 1 }
    const { ai, calls } = fakeAi(() => ({ response: invented }))
    const { bucket, stored } = fakeBucket()

    const outcome = await generateReport({ ai, bucket }, augustFacts, now)

    expect(outcome.status).toBe('rejected')
    expect(stored.size).toBe(0)
    expect(calls).toHaveLength(1)
  })

  test.each([
    ['the envelope is not an object', () => 42],
    ['the envelope has no response field', () => ({ ok: true })],
    ['the response is not an object', () => ({ response: 'nope' })],
    ['the summary is missing', () => ({ response: { ...echoingReport(augustFacts), summary: undefined } })],
    ['the summary is not a string', () => ({ response: { ...echoingReport(augustFacts), summary: 7 } })],
    ['highlights is empty', () => ({ response: { ...echoingReport(augustFacts), highlights: [] } })],
    ['a highlight is not a string', () => ({ response: { ...echoingReport(augustFacts), highlights: ['ok', 3] } })],
    ['a numeric field is missing', () => {
      const { netC: omitted, ...rest } = echoingReport(augustFacts)
      return { response: rest }
    }],
    ['a numeric field is not an integer', () => ({ response: { ...echoingReport(augustFacts), tradingDays: 3.5 } })],
  ])('rejects a response where %s, without storing anything', async (_name, behavior) => {
    const { ai, calls } = fakeAi(behavior)
    const { bucket, stored } = fakeBucket()

    const outcome = await generateReport({ ai, bucket }, augustFacts, now)

    expect(outcome.status).toBe('rejected')
    expect(stored.size).toBe(0)
    expect(calls).toHaveLength(1)
  })

  test('fails when the model call throws, without storing anything or retrying', async () => {
    const { ai, calls } = fakeAi(() => {
      throw new Error('JSON Mode couldn\'t be met')
    })
    const { bucket, stored } = fakeBucket()

    const outcome = await generateReport({ ai, bucket }, augustFacts, now)

    expect(outcome).toEqual({ status: 'failed', reason: 'JSON Mode couldn\'t be met' })
    expect(stored.size).toBe(0)
    expect(calls).toHaveLength(1)
  })
})

describe('listReports', () => {
  function seedReports(stored: Map<string, string>, ym: string, count: number): void {
    for (let index = 0; index < count; index += 1) {
      const generatedAt = 1_700_000_000_000 + index * 1000
      stored.set(`reports/${ym}/${generatedAt}.json`, JSON.stringify({
        ym,
        generatedAt,
        facts: augustFacts,
        report: { summary: `Report ${index}` },
      }))
    }
  }

  test('returns the stored reports newest first with their summaries', async () => {
    const { bucket, stored } = fakeBucket()
    seedReports(stored, '2026-08', 3)
    seedReports(stored, '2026-09', 1)

    expect(await listReports(bucket, '2026-08')).toEqual([
      { ym: '2026-08', generatedAt: 1_700_000_002_000, summary: 'Report 2' },
      { ym: '2026-08', generatedAt: 1_700_000_001_000, summary: 'Report 1' },
      { ym: '2026-08', generatedAt: 1_700_000_000_000, summary: 'Report 0' },
    ])
  })

  test('caps the list at the 20 newest reports', async () => {
    const { bucket, stored } = fakeBucket()
    seedReports(stored, '2026-08', 25)

    const summaries = await listReports(bucket, '2026-08')
    expect(summaries).toHaveLength(20)
    expect(summaries[0]?.generatedAt).toBe(1_700_000_024_000)
    expect(summaries.at(-1)?.generatedAt).toBe(1_700_000_005_000)
  })
})
