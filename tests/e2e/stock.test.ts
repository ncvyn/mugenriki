import { expect, test, type Page } from '@playwright/test'
import { addDays, manilaDayOf } from '@/domain/day'
import { resetEntries, seedStockCount } from './seed'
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

async function saveCount(page: Page, name: string, qty: string): Promise<void> {
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.locator('#count-form [data-field="name"]').fill(name)
  await page.locator('#count-form [data-field="qty"]').fill(qty)
  await page.getByRole('button', { name: 'Save count' }).click()
  await expect(page.locator('#count-form [data-status]')).toHaveText('Saved.')
}

async function saveSale(page: Page, name: string, amount: string, qty = '1', day?: string): Promise<void> {
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  if (day) await page.locator('#sale-form [data-field="day"]').fill(day)
  await page.locator('#sale-form [data-field="name"]').fill(name)
  await page.locator('#sale-form [data-field="qty"]').fill(qty)
  await page.locator('#sale-form [data-field="amount"]').fill(amount)
  await page.getByRole('button', { name: 'Save sale' }).click()
  await expect(page.locator('#sale-form [data-status]')).toHaveText('Saved.')
}

function stockCell(page: Page, name: string) {
  const row = page.locator('#stock-content tr', { hasText: name })
  return row.locator('td').nth(2)
}

test('counting an item then selling shows the moved stock and not counted elsewhere', async ({ page }) => {
  await saveCount(page, 'Brake lever', '5')
  await saveSale(page, 'Sheets', '10')
  await saveSale(page, 'Brake lever', '64', '2')

  await page.getByRole('button', { name: 'AI overview' }).click()
  await expect(stockCell(page, 'Brake lever')).toHaveText('3')
  await expect(stockCell(page, 'Sheets')).toHaveText('not counted')
})

test('cancelling the governing count falls back to the earlier count, then to not counted', async ({ page }) => {
  await saveCount(page, 'Brake lever', '5')
  await saveCount(page, 'Brake lever', '8')

  await page.getByRole('button', { name: 'AI overview' }).click()
  await expect(stockCell(page, 'Brake lever')).toHaveText('8')

  page.once('dialog', (dialog) => dialog.accept())
  await page
    .locator('#stock-content tr', { hasText: 'Brake lever' })
    .getByRole('button', { name: 'Cancel count' })
    .click()
  await expect(stockCell(page, 'Brake lever')).toHaveText('5')

  page.once('dialog', (dialog) => dialog.accept())
  await page
    .locator('#stock-content tr', { hasText: 'Brake lever' })
    .getByRole('button', { name: 'Cancel count' })
    .click()
  await expect(stockCell(page, 'Brake lever')).toHaveText('not counted')
})

test('selling below the counted quantity shows a below-zero warning', async ({ page }) => {
  await saveCount(page, 'Brake lever', '1')
  await saveSale(page, 'Brake lever', '64', '2')

  await page.getByRole('button', { name: 'AI overview' }).click()
  await expect(stockCell(page, 'Brake lever')).toHaveText('-1 — below zero, check this')
})

test('setting an item price shows it in the stock section', async ({ page }) => {
  await saveCount(page, 'Brake lever', '5')

  await page.getByRole('button', { name: 'AI overview' }).click()
  const row = page.locator('#stock-content tr', { hasText: 'Brake lever' })
  await expect(row.locator('td').first()).toContainText('no price')
  await row.getByRole('button', { name: 'Set price' }).click()
  await row.locator('input').fill('64')
  await row.getByRole('button', { name: 'Save' }).click()
  await expect(row.locator('td').first()).toContainText('₱64.00')
})

test('a backdated sale on a count day asks before or after and honours the choice', async ({ page }) => {
  const yesterday = addDays(manilaDayOf(Date.now()), -1)
  seedStockCount('Brake lever', 10, yesterday)
  await page.reload()

  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.locator('#sale-form [data-field="day"]').fill(yesterday)
  await page.locator('#sale-form [data-field="name"]').fill('Brake lever')
  await page.locator('#sale-form [data-field="qty"]').fill('1')
  await page.locator('#sale-form [data-field="amount"]').fill('10')
  const question = page.locator('#sale-form [data-count-question]')
  await expect(question).toBeVisible()
  await page.locator('#sale-form input[data-field="count-relation"][value="before"]').check()
  await page.getByRole('button', { name: 'Save sale' }).click()
  await expect(page.locator('#sale-form [data-status]')).toHaveText('Saved.')

  await page.getByRole('button', { name: 'AI overview' }).click()
  await expect(stockCell(page, 'Brake lever')).toHaveText('10')

  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.locator('#sale-form [data-field="day"]').fill(yesterday)
  await page.locator('#sale-form [data-field="name"]').fill('Brake lever')
  await page.locator('#sale-form [data-field="qty"]').fill('1')
  await page.locator('#sale-form [data-field="amount"]').fill('10')
  await expect(question).toBeVisible()
  await page.getByRole('button', { name: 'Save sale' }).click()
  await expect(page.locator('#sale-form [data-status]')).toHaveText('Saved.')
  await page.getByRole('button', { name: 'AI overview' }).click()
  await expect(stockCell(page, 'Brake lever')).toHaveText('9')
})
