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

async function saveSale(page: Page, name: string, amount: string): Promise<void> {
  await page.getByRole('button', { name: 'Add' }).click()
  await page.locator('#sale-form [data-field="name"]').fill(name)
  await page.locator('#sale-form [data-field="qty"]').fill('1')
  await page.locator('#sale-form [data-field="amount"]').fill(amount)
  await page.getByRole('button', { name: 'Save sale' }).click()
  await expect(page.locator('#sale-form [data-status]')).toHaveText('Saved.')
}

async function saveExpense(page: Page, description: string, amount: string): Promise<void> {
  await page.getByRole('button', { name: 'Add' }).click()
  await page.locator('#expense-form [data-field="description"]').fill(description)
  await page.locator('#expense-form [data-field="amount"]').fill(amount)
  await page.getByRole('button', { name: 'Save expense' }).click()
  await expect(page.locator('#expense-form [data-status]')).toHaveText('Saved.')
}

async function saveReturnOfFirstSale(page: Page, refund: string): Promise<void> {
  await page.getByRole('button', { name: 'Transactions' }).click()
  await page.locator('#transaction-rows [data-action="return"]').first().click()
  const dialog = page.locator('#return-dialog')
  await expect(dialog).toBeVisible()
  await dialog.locator('[data-field="refund"]').fill(refund)
  await dialog.getByRole('button', { name: 'Save return' }).click()
  await expect(page.locator('#transactions-status')).toHaveText('Return saved.')
}

test('correcting a sale cancels the original and records the replacement', async ({ page }) => {
  await saveSale(page, 'Brake lever', '64')
  await page.getByRole('button', { name: 'Transactions' }).click()
  await page.locator('#transaction-rows [data-action="correct"]').first().click()

  await expect(page.locator('#view-add')).toBeVisible()
  await expect(page.locator('#sale-form [data-correction-note]')).toBeVisible()
  await expect(page.locator('#sale-form [data-field="name"]')).toHaveValue('Brake lever')
  await expect(page.locator('#sale-form [data-field="amount"]')).toHaveValue('64.00')
  await page.locator('#sale-form [data-field="amount"]').fill('80')
  await page.getByRole('button', { name: 'Save sale' }).click()
  await expect(page.locator('#sale-form [data-status]')).toHaveText('Saved.')

  await page.getByRole('button', { name: 'Transactions' }).click()
  const rows = page.locator('#transaction-rows li')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('₱80.00')
  await expect(rows.first()).not.toHaveClass(/line-through/)
  await expect(rows.last()).toHaveClass(/line-through/)
  await expect(rows.last()).toContainText('cancelled by E2E User')
})

test('a resalable return of a sale appears as a Return entry', async ({ page }) => {
  await saveSale(page, 'Brake lever', '64')
  await saveReturnOfFirstSale(page, '64')

  const rows = page.locator('#transaction-rows li')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('Return')
  await expect(rows.first()).toContainText('-₱64.00')
  await expect(rows.first()).not.toHaveClass(/line-through/)
})

test('cancelling a sale with a live return is refused with the reason', async ({ page }) => {
  await saveSale(page, 'Brake lever', '64')
  await saveReturnOfFirstSale(page, '64')

  page.once('dialog', (dialog) => dialog.accept())
  await page.locator('#transaction-rows [data-action="cancel"]').nth(1).click()

  await expect(page.locator('#transactions-status')).toHaveText(
    'cannot cancel a sale that has a live return',
  )
  await expect(page.locator('#transaction-rows li').last()).not.toHaveClass(/line-through/)
})

test('cancelling a purchase strikes it through and reports who', async ({ page }) => {
  await page.getByRole('button', { name: 'Add' }).click()
  await page.locator('#restock-form [data-field="name"]').fill('Brake lever')
  await page.locator('#restock-form [data-field="qty"]').fill('5')
  await page.locator('#restock-form [data-field="cost"]').fill('120')
  await page.getByRole('button', { name: 'Save purchase' }).click()
  await expect(page.locator('#restock-form [data-status]')).toHaveText('Saved.')

  await page.getByRole('button', { name: 'Transactions' }).click()
  page.once('dialog', (dialog) => dialog.accept())
  await page.locator('#transaction-rows [data-action="cancel"]').first().click()

  await expect(page.locator('#transactions-status')).toHaveText('Cancelled.')
  await expect(page.locator('#transaction-rows li').first()).toHaveClass(/line-through/)
  await expect(page.locator('#transaction-rows li').first()).toContainText('cancelled by E2E User')
})

test('an expense entered in the Add view appears in the transactions list and the overview', async ({ page }) => {
  await saveExpense(page, 'Transport', '350')

  await page.getByRole('button', { name: 'Transactions' }).click()
  const row = page.locator('#transaction-rows li')
  await expect(row).toHaveCount(1)
  await expect(row.first()).toContainText('Expense')
  await expect(row.first()).toContainText('Transport')
  await expect(row.first()).toContainText('-₱350.00')

  await page.getByRole('button', { name: 'AI overview' }).click()
  await expect(page.locator('#overview-content')).toContainText('expenses ₱350.00')
  await expect(page.locator('#overview-content')).toContainText('net -₱350.00')
})

test('correcting an expense cancels the original and records the replacement', async ({ page }) => {
  await saveExpense(page, 'Transport', '350')
  await page.getByRole('button', { name: 'Transactions' }).click()
  await page.locator('#transaction-rows [data-action="correct"]').first().click()

  await expect(page.locator('#view-add')).toBeVisible()
  await expect(page.locator('#expense-form [data-correction-note]')).toBeVisible()
  await expect(page.locator('#expense-form [data-field="description"]')).toHaveValue('Transport')
  await expect(page.locator('#expense-form [data-field="amount"]')).toHaveValue('350.00')
  await page.locator('#expense-form [data-field="amount"]').fill('400')
  await page.getByRole('button', { name: 'Save expense' }).click()
  await expect(page.locator('#expense-form [data-status]')).toHaveText('Saved.')

  await page.getByRole('button', { name: 'Transactions' }).click()
  const rows = page.locator('#transaction-rows li')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('₱400.00')
  await expect(rows.first()).not.toHaveClass(/line-through/)
  await expect(rows.last()).toHaveClass(/line-through/)
  await expect(rows.last()).toContainText('cancelled by E2E User')
})

test('imported entries are labelled and read-only', async ({ page }) => {
  const { seedImportedSale } = await import('./seed')
  seedImportedSale('Old bracelet')
  await page.reload()

  const row = page.locator('#transaction-rows li').first()
  await expect(row).toContainText('from spreadsheet')
  await expect(row.locator('[data-action]')).toHaveCount(0)
})
