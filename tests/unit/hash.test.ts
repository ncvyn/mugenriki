import { describe, expect, test } from 'vitest'
import { canonicalJson, sha256Hex } from '@/domain/hash'

describe('canonicalJson', () => {
  test('is key-order independent', () => {
    expect(canonicalJson({ b: 1, a: [2, { d: null, c: 'x' }] })).toBe(
      canonicalJson({ a: [2, { c: 'x', d: null }], b: 1 }),
    )
  })

  test('drops undefined entries and keeps types distinct', () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}')
    expect(canonicalJson(null)).toBe('null')
    expect(canonicalJson('1')).toBe('"1"')
    expect(canonicalJson(1)).toBe('1')
  })

  test('separates payloads that differ only in line order', () => {
    const a = canonicalJson({ lines: [{ name: 'x', qty: 1 }, { name: 'y', qty: 2 }] })
    const b = canonicalJson({ lines: [{ name: 'y', qty: 2 }, { name: 'x', qty: 1 }] })
    expect(a).not.toBe(b)
  })
})

describe('sha256Hex', () => {
  test('produces the known SHA-256 digest for the empty string', async () => {
    expect(await sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    )
  })

  test('is stable for identical input', async () => {
    expect(await sha256Hex('mugenriki')).toBe(await sha256Hex('mugenriki'))
  })
})
