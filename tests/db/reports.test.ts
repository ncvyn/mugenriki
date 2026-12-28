import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, test } from 'vitest'
import { reportInputSchema } from '@/domain/schemas'
import { getDb } from '@/db/client'
import { getMonthDays } from '@/db/month'
import { buildFacts, generateReport, listReports, type MonthFacts, type ReportDeps } from '@/reports/analyze'
import { setupDatabase } from './setup-db'

await setupDatabase()

const now = 1_700_000_000_000
const user = 'user-1'

async function resetDatabase() {
  for (const table of ['sale_lines', 'restock_lines', 'stock_counts', 'restocks', 'expenses', 'sales', 'items', 'verification', 'account', 'session', 'user']) {
    await env.DB.prepare(`DELETE FROM ${table}`).run()
  }
}

async function resetReports() {
  const listed = await env.REPORTS.list({ prefix: 'reports/' })
  const keys = listed.objects.map((object) => object.key)
  if (keys.length > 0) await env.REPORTS.delete(keys)
}

beforeEach(async () => {
  await resetDatabase()
  await resetReports()
})

async function seedUser() {
  await env.DB.prepare(
    `INSERT INTO user (id, name, email, email_verified, created_at, updated_at)
     VALUES (?1, ?2, ?3, 1, ?4, ?4)`,
  )
    .bind(user, 'Test User', `${user}@example.com`, now)
    .run()
}

async function seedItem() {
  await env.DB.prepare(
    `INSERT INTO items (id, name, name_key, active) VALUES ('item-1', 'Test Item', 'item-1', 1)`,
  ).run()
}

async function seedSale(id: string, day: string) {
  await env.DB.prepare(
    `INSERT INTO sales (id, request_hash, created_by, created_at, voided_at, voided_by, source, kind, day)
     VALUES (?1, ?2, ?3, ?4, NULL, NULL, 'app', 'sale', ?5)`,
  )
    .bind(id, `hash-${id}`, user, now, day)
    .run()
}

async function seedSaleLine(saleId: string, amountC: number) {
  await env.DB.prepare(
    `INSERT INTO sale_lines (sale_id, line_no, item_id, description, qty, amount_c, stock_at)
     VALUES (?1, 1, 'item-1', 'Test Item', 1, ?2, ?3)`,
  )
    .bind(saleId, amountC, now)
    .run()
}

async function seedExpense(id: string, day: string, amountC: number) {
  await env.DB.prepare(
    `INSERT INTO expenses (id, request_hash, created_by, created_at, voided_at, voided_by, source, day, description, amount_c)
     VALUES (?1, ?2, ?3, ?4, NULL, NULL, 'app', ?5, 'Test expense', ?6)`,
  )
    .bind(id, `hash-${id}`, user, now, day, amountC)
    .run()
}

function echoingAi(facts: MonthFacts): ReportDeps['ai'] {
  return {
    run: async () => ({
      response: {
        summary: 'A quiet month with a few sales.',
        highlights: ['Sales covered the expenses.'],
        salesC: facts.salesC,
        returnsC: facts.returnsC,
        expensesC: facts.expensesC,
        netC: facts.netC,
        tradingDays: facts.tradingDays,
      },
    }),
  }
}

describe('saved reports in the real R2 bucket', () => {
  test('generateReport stores a record that listReports reads back, newest first', async () => {
    const facts = buildFacts('2026-08', [
      // Profit fields are zero-filled: buildFacts reads only the net-sales
      // fields, so their values never reach the AI facts.
      {
        day: '2026-08-01',
        salesC: 6400,
        returnsC: 0,
        expensesC: 0,
        netC: 6400,
        netSalesC: 6400,
        knownMarginC: 0,
        profitC: 0,
        lacksCost: false,
        unknownCostSalesC: 0,
        unknownCostAmountC: 0,
        unknownCostLines: 0,
      },
      {
        day: '2026-08-02',
        salesC: 10000,
        returnsC: 0,
        expensesC: 0,
        netC: 10000,
        netSalesC: 10000,
        knownMarginC: 0,
        profitC: 0,
        lacksCost: false,
        unknownCostSalesC: 0,
        unknownCostAmountC: 0,
        unknownCostLines: 0,
      },
    ])

    const first = await generateReport({ ai: echoingAi(facts), bucket: env.REPORTS }, facts, now)
    const second = await generateReport({ ai: echoingAi(facts), bucket: env.REPORTS }, facts, now + 1000)
    expect(first.status).toBe('saved')
    expect(second.status).toBe('saved')

    expect(await listReports(env.REPORTS, '2026-08')).toEqual([
      { ym: '2026-08', generatedAt: now + 1000, summary: 'A quiet month with a few sales.' },
      { ym: '2026-08', generatedAt: now, summary: 'A quiet month with a few sales.' },
    ])
    expect(await listReports(env.REPORTS, '2026-09')).toEqual([])
  })

  test('facts come from the real D1 month and the report lands in real R2', async () => {
    await seedUser()
    await seedItem()
    await seedSale('sale-1', '2026-08-01')
    await seedSaleLine('sale-1', 6400)
    await seedExpense('expense-1', '2026-08-31', 2500)

    const facts = buildFacts('2026-08', await getMonthDays(getDb(env.DB), '2026-08'))
    expect(facts).toMatchObject({
      ym: '2026-08',
      salesC: 6400,
      returnsC: 0,
      expensesC: 2500,
      netC: 3900,
      tradingDays: 2,
      bestDay: { day: '2026-08-01', netC: 6400 },
    })

    const outcome = await generateReport({ ai: echoingAi(facts), bucket: env.REPORTS }, facts, now)
    expect(outcome).toMatchObject({ status: 'saved', record: { ym: '2026-08', generatedAt: now } })
    expect(await listReports(env.REPORTS, '2026-08')).toEqual([
      { ym: '2026-08', generatedAt: now, summary: 'A quiet month with a few sales.' },
    ])
  })

  test('an invalid month is refused by the report input schema', () => {
    expect(reportInputSchema.safeParse({ ym: '2026-08' }).success).toBe(true)
    expect(reportInputSchema.safeParse({ ym: '2026-13' }).success).toBe(false)
    expect(reportInputSchema.safeParse({ ym: '2026-8' }).success).toBe(false)
    expect(reportInputSchema.safeParse({ ym: '2026-08', extra: true }).success).toBe(false)
  })
})
