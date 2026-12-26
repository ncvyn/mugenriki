import { env } from 'cloudflare:workers'
import { expect, test } from 'vitest'

test('reads from the D1 binding', async () => {
  const row = await env.DB.prepare('SELECT 1 AS value').first()

  expect(row).toEqual({ value: 1 })
})
