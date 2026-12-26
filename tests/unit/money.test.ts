import { describe, expect, test } from 'vitest'
import { formatPeso, parsePeso } from '@/domain/money'

describe('money', () => {
  test('parses peso text into integer centavos', () => {
    expect(parsePeso('12.34')).toBe(1234)
    expect(parsePeso('12')).toBe(1200)
    expect(parsePeso('0')).toBe(0)
    expect(parsePeso('₱1,234.50')).toBe(123450)
    expect(parsePeso('  64  ')).toBe(6400)
    expect(parsePeso('0.5')).toBe(50)
  })

  test('rejects more than 2 decimals with a specific message', () => {
    expect(() => parsePeso('12.345')).toThrow(/at most 2 decimal places/)
  })

  test('rejects negative values with a specific message', () => {
    expect(() => parsePeso('-1')).toThrow(/negative/)
  })

  test('rejects non-numeric text with a specific message', () => {
    expect(() => parsePeso('abc')).toThrow(/valid amount/)
  })

  test('rejects empty text with a specific message', () => {
    expect(() => parsePeso('')).toThrow(/required/)
    expect(() => parsePeso('   ')).toThrow(/required/)
  })

  test('rejects amounts outside the safe integer range', () => {
    expect(() => parsePeso('99999999999999999999')).toThrow(/too large/)
  })

  test('formats centavos as pesos with thousands separators', () => {
    expect(formatPeso(6400)).toBe('₱64.00')
    expect(formatPeso(669800)).toBe('₱6,698.00')
    expect(formatPeso(-35000)).toBe('-₱350.00')
    expect(formatPeso(5)).toBe('₱0.05')
  })
})
