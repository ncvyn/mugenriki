import { expect, test, type Page } from '@playwright/test'
import { resetEntries } from './seed'
import { seedSession } from './session'

type PageWithErrors = Page & { collectedErrors?: string[] }

test.beforeEach(async ({ page }) => {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    // Chromium logs every non-2xx fetch as a console error; the UI surfaces
    // those failures in its own status regions, which the tests assert. Only
    // real script errors are collected here.
    if (message.text().startsWith('Failed to load resource:')) return
    errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(String(error)))
  ;(page as PageWithErrors).collectedErrors = errors
  await page.context().addCookies([seedSession()])
  resetEntries()
  await page.goto('/')
})

test.afterEach(async ({ page }, testInfo) => {
  const errors = (page as PageWithErrors).collectedErrors ?? []
  expect(errors, `console errors in ${testInfo.title}`).toEqual([])
})

test('Generate surfaces the model outcome and never blocks selling', async ({ page }) => {
  await page.getByRole('button', { name: 'AI overview' }).click()

  // A month unique to this run, so a report saved by a previous run (e2e
  // seeds reset D1, not R2) can never break the empty-state assertion.
  const now = Date.now()
  const ym = `21${String(50 + (now % 49)).padStart(2, '0')}-${String(1 + (now % 12)).padStart(2, '0')}`
  await page.locator('#overview-month').fill(ym)
  await expect(page.locator('#reports-content')).toContainText('No reports yet.')

  await page.locator('#generate-report').click()
  const status = page.locator('#report-status')
  // The outcome depends on live Workers AI credentials and the model's
  // output: a success must save and list the report, anything else must
  // surface a visible failure message. Never a silent or hung click.
  // Live llama-3.3 responses have repeatedly exceeded the default 5s
  // expect timeout (flake recorded 2026-12-28), so this one assertion
  // waits longer; the deadline still bounds a hung click at 30s.
  await expect(status).toHaveText(/\S/, { timeout: 30_000 })
  const shown = (await status.textContent())?.trim() ?? ''
  if (shown === 'Saved.') {
    await expect(page.locator('#reports-content')).not.toContainText('No reports yet.')
    await expect(page.locator('#reports-content p').first()).toHaveText(/\S/)
  } else {
    expect(shown.length).toBeGreaterThan(0)
    await expect(page.locator('#reports-content')).toContainText('No reports yet.')
  }

  // Either outcome leaves selling untouched.
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.locator('#sale-form [data-field="name"]').fill('Brake lever')
  await page.locator('#sale-form [data-field="qty"]').fill('1')
  await page.locator('#sale-form [data-field="amount"]').fill('64')
  await page.getByRole('button', { name: 'Save sale' }).click()
  await expect(page.locator('#sale-form [data-status]')).toHaveText('Saved.')
})
