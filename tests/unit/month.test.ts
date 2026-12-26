import { describe, expect, test } from 'vitest'
import { getMonthDays } from '@/db/month'
import type { Db } from '@/db/client'

describe('getMonthDays validation', () => {
  test('rejects an invalid month without touching the database', async () => {
    const refuse = () => {
      throw new Error('the database must not be queried')
    }
    const db = new Proxy({}, { get: refuse, has: refuse }) as unknown as Db
    await expect(getMonthDays(db, '2026-13')).rejects.toThrow(/invalid month/i)
  })
})
