import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, test } from 'vitest'
import { getDb } from '@/db/client'
import { getMonthDays } from '@/db/month'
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

async function seedItem() {
  await env.DB.prepare(
    `INSERT INTO items (id, name, name_key, active) VALUES ('item-1', 'Test Item', 'item-1', 1)`,
  ).run()
}

async function seedSale(
  id: string,
  opts: { kind?: string; day?: string; voided?: boolean } = {},
) {
  await env.DB.prepare(
    `INSERT INTO sales (id, request_hash, created_by, created_at, voided_at, voided_by, source, kind, day)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'app', ?7, ?8)`,
  )
    .bind(
      id,
      `hash-${id}`,
      user,
      now,
      opts.voided ? now : null,
      opts.voided ? user : null,
      opts.kind ?? 'sale',
      opts.day ?? '2026-08-12',
    )
    .run()
}

async function seedSaleLine(saleId: string, amountC: number, lineNo = 1) {
  await env.DB.prepare(
    `INSERT INTO sale_lines (sale_id, line_no, item_id, description, qty, amount_c, stock_at)
     VALUES (?1, ?2, 'item-1', 'Test Item', 1, ?3, ?4)`,
  )
    .bind(saleId, lineNo, amountC, now)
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
