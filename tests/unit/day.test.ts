import { describe, expect, test } from 'vitest'
import {
  addDays,
  daysInManilaMonth,
  endOfManilaDay,
  isValidManilaDay,
  isValidManilaMonth,
  manilaDayOf,
  monthOfManilaDay,
  startOfManilaDay,
  startOfNextManilaMonth,
} from '@/domain/day'

describe('Manila days', () => {
  test('15:59:59Z and 16:00:00Z fall on different Manila days', () => {
    expect(manilaDayOf(Date.UTC(2026, 0, 1, 15, 59, 59))).toBe('2026-01-01')
    expect(manilaDayOf(Date.UTC(2026, 0, 1, 16, 0, 0))).toBe('2026-01-02')
  })

  test('start and end of a Manila day are UTC+8 with no DST', () => {
    expect(startOfManilaDay('2026-08-12')).toBe(Date.UTC(2026, 7, 11, 16, 0, 0))
    expect(endOfManilaDay('2026-08-12')).toBe(Date.UTC(2026, 7, 12, 15, 59, 59, 999))
  })

  test('validates day strings', () => {
    expect(isValidManilaDay('2026-08-12')).toBe(true)
    expect(isValidManilaDay('2026-02-30')).toBe(false)
    expect(isValidManilaDay('2026-13-01')).toBe(false)
    expect(isValidManilaDay('2026-8-2')).toBe(false)
    expect(() => startOfManilaDay('2026-13-01')).toThrow(/invalid day/i)
  })

  test('adds days and extracts the month', () => {
    expect(addDays('2026-08-31', 1)).toBe('2026-09-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(monthOfManilaDay('2026-08-12')).toBe('2026-08')
  })
})

describe('Manila months', () => {
  test('validates YYYY-MM strictly', () => {
    expect(isValidManilaMonth('2026-08')).toBe(true)
    expect(isValidManilaMonth('2026-01')).toBe(true)
    expect(isValidManilaMonth('2026-00')).toBe(false)
    expect(isValidManilaMonth('2026-13')).toBe(false)
    expect(isValidManilaMonth('2026-8')).toBe(false)
    expect(isValidManilaMonth('26-08')).toBe(false)
    expect(isValidManilaMonth('2026/08')).toBe(false)
    expect(() => daysInManilaMonth('2026-13')).toThrow(/invalid month/i)
  })

  test('lists every calendar day of the month, including leap years', () => {
    expect(daysInManilaMonth('2026-08')).toHaveLength(31)
    expect(daysInManilaMonth('2026-04')).toHaveLength(30)
    expect(daysInManilaMonth('2026-02')).toHaveLength(28)
    expect(daysInManilaMonth('2028-02')).toHaveLength(29)
    expect(daysInManilaMonth('2026-04')[0]).toBe('2026-04-01')
    expect(daysInManilaMonth('2026-04').at(-1)).toBe('2026-04-30')
  })

  test('rolls over to the next month, including December', () => {
    expect(startOfNextManilaMonth('2026-08')).toBe('2026-09')
    expect(startOfNextManilaMonth('2026-12')).toBe('2027-01')
    expect(() => startOfNextManilaMonth('2026-1')).toThrow(/invalid month/i)
  })
})
