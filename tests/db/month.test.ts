import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, test } from 'vitest'
import { getDb } from '@/db/client'
import { getBestSellers, getMonthDays } from '@/db/month'
import { setupDatabase } from './setup-db'

await setupDatabase()

const now = 1_700_000_000_000
const user = 'user-1'

async function resetDatabase() {
  for (const table of ['sale_lines', 'restock_lines', 'stock_counts', 'restocks', 'expenses', 'sales', 'items', 'verification', 'account', 'session', 'user']) {
    await env.DB.prepare(`DELETE FROM ${table}`).run()
  }
}

beforeEach(async () => {
  await resetDatabase()
})

async function seedUser() {
  await env.DB.prepare(
    `INSERT INTO user (id, name, email, email_verified, created_at, updated_at)
     VALUES (?1, ?2, ?3, 1, ?4, ?4)`,
  )
    .bind(user, 'Test User', `${user}@example.com`, now)
    .run()
}

async function seedItem(id = 'item-1', name = 'Test Item') {
  await env.DB.prepare(
    `INSERT INTO items (id, name, name_key, active) VALUES (?1, ?2, ?3, 1)`,
  )
    .bind(id, name, id)
    .run()
}

async function seedSale(
  id: string,
  opts: { kind?: string; day?: string; voided?: boolean; imported?: boolean } = {},
) {
  const app = !opts.imported
  await env.DB.prepare(
    `INSERT INTO sales (id, request_hash, created_by, created_at, voided_at, voided_by, source, kind, day)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
  )
    .bind(
      id,
      app ? `hash-${id}` : null,
      app ? user : null,
      now,
      opts.voided ? now : null,
      opts.voided ? user : null,
      app ? 'app' : 'import',
      opts.kind ?? 'sale',
      opts.day ?? '2026-08-12',
    )
    .run()
}

async function seedSaleLine(
  saleId: string,
  amountC: number,
  lineNo = 1,
  opts: { itemId?: string | null; description?: string; qty?: number | null; stockAt?: number | null; costC?: number } = {},
) {
  await env.DB.prepare(
    `INSERT INTO sale_lines (sale_id, line_no, item_id, description, qty, amount_c, cost_c, stock_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
  )
    .bind(
      saleId,
      lineNo,
      opts.itemId === undefined ? 'item-1' : opts.itemId,
      opts.description ?? 'Test Item',
      opts.qty === undefined ? 1 : opts.qty,
      amountC,
      opts.costC ?? null,
      opts.stockAt === undefined ? now : opts.stockAt,
    )
    .run()
}

async function seedExpense(id: string, day: string, amountC: number, voided = false) {
  await env.DB.prepare(
    `INSERT INTO expenses (id, request_hash, created_by, created_at, voided_at, voided_by, source, day, description, amount_c)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'app', ?7, 'Test expense', ?8)`,
  )
    .bind(id, `hash-${id}`, user, now, voided ? now : null, voided ? user : null, day, amountC)
    .run()
}

describe('getMonthDays', () => {
  test('renders every calendar day from live rows only', async () => {
    await seedUser()
    await seedItem()
    await seedSale('sale-1', { day: '2026-08-01' })
    await seedSaleLine('sale-1', 6400)
    await seedSale('sale-2', { day: '2026-08-12' })
    await seedSaleLine('sale-2', 6000, 1)
    await seedSaleLine('sale-2', 4000, 2)
    await seedSale('return-1', { kind: 'return', day: '2026-08-12' })
    await seedSaleLine('return-1', 3600)
    await seedSale('sale-voided', { day: '2026-08-05', voided: true })
    await seedSaleLine('sale-voided', 5000)
    await seedExpense('expense-1', '2026-08-31', 2500)
    await seedExpense('expense-voided', '2026-08-02', 1000, true)
    await seedSale('sale-july', { day: '2026-07-31' })
    await seedSaleLine('sale-july', 9999)

    const days = await getMonthDays(getDb(env.DB), '2026-08')

    expect(days).toHaveLength(31)
    expect(days[0]?.day).toBe('2026-08-01')
    expect(days[30]?.day).toBe('2026-08-31')
    expect(days.map((d) => d.day)).toEqual(
      Array.from({ length: 31 }, (_, i) => `2026-08-${String(i + 1).padStart(2, '0')}`),
    )

    const day = (target: string) => {
      const found = days.find((d) => d.day === target)
      if (!found) throw new Error(`missing day ${target}`)
      return found
    }

    expect(day('2026-08-01')).toMatchObject({
      salesC: 6400,
      returnsC: 0,
      expensesC: 0,
      netC: 6400,
    })
    expect(day('2026-08-12')).toMatchObject({
      salesC: 10000,
      returnsC: 3600,
      expensesC: 0,
      netC: 6400,
    })
    expect(day('2026-08-31')).toMatchObject({
      salesC: 0,
      returnsC: 0,
      expensesC: 2500,
      netC: -2500,
    })
    expect(day('2026-08-05')).toEqual({
      day: '2026-08-05',
      salesC: 0,
      returnsC: 0,
      expensesC: 0,
      netC: 0,
      netSalesC: 0,
      knownMarginC: 0,
      profitC: 0,
      lacksCost: false,
      unknownCostSalesC: 0,
      unknownCostAmountC: 0,
      unknownCostLines: 0,
    })
    expect(day('2026-08-02').netC).toBe(0)
    expect(days.reduce((sum, d) => sum + d.netC, 0)).toBe(10300)
  })

  test('an expense-only month shows a negative net and the right day count', async () => {
    await seedUser()
    await seedExpense('expense-1', '2026-09-15', 3500)

    const days = await getMonthDays(getDb(env.DB), '2026-09')

    expect(days).toHaveLength(30)
    const midMonth = days.find((d) => d.day === '2026-09-15')
    expect(midMonth).toMatchObject({ expensesC: 3500, netC: -3500 })
    expect(days.filter((d) => d.netC !== 0)).toHaveLength(1)
  })
})

describe('getMonthDays profit figures', () => {
  test('a known-cost day computes profit from line margins and expenses', async () => {
    await seedUser()
    await seedItem()
    await seedSale('sale-1', { day: '2026-08-12' })
    await seedSaleLine('sale-1', 10000, 1, { costC: 6000 })
    await seedSale('return-1', { kind: 'return', day: '2026-08-12' })
    await seedSaleLine('return-1', 4000, 1, { costC: 2400 })
    await seedExpense('expense-1', '2026-08-12', 1000)

    const day = (await getMonthDays(getDb(env.DB), '2026-08')).find((d) => d.day === '2026-08-12')

    expect(day).toMatchObject({
      salesC: 10000,
      returnsC: 4000,
      expensesC: 1000,
      netC: 5000,
      knownMarginC: 1400,
      profitC: 1400,
      lacksCost: false,
      unknownCostSalesC: 0,
      unknownCostAmountC: 0,
      unknownCostLines: 0,
    })
  })

  test('unknown-cost lines keep the day incomplete with amounts and counts', async () => {
    await seedUser()
    await seedItem()
    await seedSale('sale-1', { day: '2026-08-01' })
    await seedSaleLine('sale-1', 2000, 1)
    await seedSaleLine('sale-1', 5000, 2, { costC: 3000 })
    await seedSale('sale-2', { day: '2026-08-02' })
    await seedSaleLine('sale-2', 1000, 1, { costC: 500 })
    await seedSale('return-1', { kind: 'return', day: '2026-08-02' })
    await seedSaleLine('return-1', 300, 1)

    const days = await getMonthDays(getDb(env.DB), '2026-08')
    const day = (target: string) => {
      const found = days.find((d) => d.day === target)
      if (!found) throw new Error(`missing day ${target}`)
      return found
    }

    expect(day('2026-08-01')).toMatchObject({
      salesC: 7000,
      netC: 7000,
      knownMarginC: 2000,
      profitC: null,
      lacksCost: true,
      unknownCostAmountC: 2000,
      unknownCostLines: 1,
    })
    expect(day('2026-08-02')).toMatchObject({
      salesC: 1000,
      returnsC: 300,
      netC: 700,
      knownMarginC: 500,
      profitC: null,
      lacksCost: true,
      unknownCostAmountC: 300,
      unknownCostLines: 1,
    })
    // A day with no lines at all is complete with zero profit, not incomplete.
    expect(day('2026-08-03')).toMatchObject({ profitC: 0, lacksCost: false, unknownCostLines: 0 })
  })

  test('voided rows and other months never affect profit figures', async () => {
    await seedUser()
    await seedItem()
    await seedSale('sale-voided', { day: '2026-08-05', voided: true })
    await seedSaleLine('sale-voided', 99900, 1, { costC: 0 })
    await seedExpense('expense-voided', '2026-08-05', 1000, true)
    await seedSale('sale-july', { day: '2026-07-31' })
    await seedSaleLine('sale-july', 50000, 1, { costC: 0 })

    const days = await getMonthDays(getDb(env.DB), '2026-08')

    expect(days.find((d) => d.day === '2026-08-05')).toMatchObject({
      salesC: 0,
      netC: 0,
      profitC: 0,
      lacksCost: false,
      unknownCostLines: 0,
    })
    expect(days.every((d) => d.salesC === 0)).toBe(true)
  })
})

describe('getBestSellers', () => {
  test('ranks items by net amount, subtracting returns in amount and units', async () => {
    await seedUser()
    await seedItem('item-1', 'Test Item')
    await seedItem('item-2', 'Second Item')
    await seedItem('item-3', 'Third Item')
    await seedSale('sale-1', { day: '2026-08-03' })
    await seedSaleLine('sale-1', 6400, 1, { itemId: 'item-1', qty: 4 })
    await seedSaleLine('sale-1', 2000, 2, { itemId: 'item-1', qty: 1 })
    await seedSale('sale-2', { day: '2026-08-04' })
    await seedSaleLine('sale-2', 9000, 1, { itemId: 'item-2', qty: 3 })
    await seedSale('return-1', { kind: 'return', day: '2026-08-20' })
    await seedSaleLine('return-1', 1500, 1, { itemId: 'item-2', qty: 1 })
    // Voided and other-month rows are not best sellers of this month.
    await seedSale('sale-voided', { day: '2026-08-05', voided: true })
    await seedSaleLine('sale-voided', 99900, 1, { itemId: 'item-3', qty: 9 })
    await seedSale('sale-july', { day: '2026-07-31' })
    await seedSaleLine('sale-july', 50000, 1, { itemId: 'item-1', qty: 5 })
    // An item fully returned in the month nets zero and drops out.
    await seedSale('sale-3', { day: '2026-08-06' })
    await seedSaleLine('sale-3', 1000, 1, { itemId: 'item-3', qty: 1 })
    await seedSale('return-2', { kind: 'return', day: '2026-08-07' })
    await seedSaleLine('return-2', 1000, 1, { itemId: 'item-3', qty: 1 })

    const best = await getBestSellers(getDb(env.DB), '2026-08')

    expect(best).toEqual([
      { name: 'Test Item', amountC: 8400, units: 5 },
      { name: 'Second Item', amountC: 7500, units: 2 },
    ])
  })

  test('imported lines rank by amount with unknown units, by description when no item matches', async () => {
    await seedUser()
    await seedItem('item-1', 'Test Item')
    await seedSale('app-sale', { day: '2026-08-02' })
    await seedSaleLine('app-sale', 1000, 1, { itemId: 'item-1', qty: 2 })
    // Imported line that resolved to the item: qty unknown, amount counts.
    await seedSale('import-sale', { day: '2026-08-12', imported: true })
    await seedSaleLine('import-sale', 500, 1, { itemId: 'item-1', qty: null, stockAt: null })
    // Imported line whose name matched no item: grouped by description.
    await seedSale('import-sale-2', { day: '2026-08-13', imported: true })
    await seedSaleLine('import-sale-2', 1300, 1, { itemId: null, description: 'Old stock thing', qty: null, stockAt: null })

    const best = await getBestSellers(getDb(env.DB), '2026-08')

    expect(best).toEqual([
      { name: 'Test Item', amountC: 1500, units: 2 },
      { name: 'Old stock thing', amountC: 1300, units: null },
    ])
  })

  test('keeps only the top rows, breaking ties by name', async () => {
    await seedUser()
    await seedItem('z-item', 'Zeta')
    await seedItem('a-item', 'Alpha')
    await seedItem('c-item', 'Charlie')
    for (const [id, amount] of [
      ['z-item', 30000],
      ['a-item', 30000],
      ['c-item', 10000],
    ] as const) {
      await seedSale(`sale-${id}`, { day: '2026-08-10' })
      await seedSaleLine(`sale-${id}`, amount, 1, { itemId: id, qty: 1 })
    }

    const best = await getBestSellers(getDb(env.DB), '2026-08', 2)

    expect(best.map((row) => row.name)).toEqual(['Alpha', 'Zeta'])
  })

  test('rejects an invalid month before querying', async () => {
    await expect(getBestSellers(getDb(env.DB), '2026-13')).rejects.toThrow(RangeError)
  })
})
