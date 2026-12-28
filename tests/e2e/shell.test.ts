import { expect, test, type Page } from '@playwright/test'
import { manilaDayOf } from '@/domain/day'
import { resetEntries, seedImportedSale, seedSales } from './seed'
import { seedSession } from './session'

type PageWithErrors = Page & { collectedErrors?: string[] }

test.beforeEach(async ({ page }) => {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(String(error)))
  ;(page as PageWithErrors).collectedErrors = errors
  await page.context().addCookies([seedSession()])
  await page.goto('/')
})

test.afterEach(async ({ page }, testInfo) => {
  const errors = (page as PageWithErrors).collectedErrors ?? []
  expect(errors, `console errors in ${testInfo.title}`).toEqual([])
})

test('signed-in single-page app shows the menu bar without overflow or console errors', async ({
  page,
}, testInfo) => {
  for (const label of ['Transactions', 'Add', 'AI overview']) {
    await expect(page.getByRole('button', { name: label })).toBeVisible()
  }
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Transactions', level: 2 })).toBeVisible()

  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth)
  const viewportWidth = await page.evaluate(() => window.innerWidth)
  expect(scrollWidth, 'page must not scroll horizontally').toBeLessThanOrEqual(viewportWidth)

  await page.screenshot({ path: `test-results/spa-${testInfo.project.name}.png` })
})

test('switching views shows the add forms and the overview figures', async ({ page }) => {
  await page.getByRole('button', { name: 'Add' }).click()
  await expect(page.getByRole('heading', { name: 'Add', level: 2 })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save sale' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save purchase' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save expense' })).toBeVisible()

  await page.getByRole('button', { name: 'AI overview' }).click()
  await expect(page.getByRole('heading', { name: 'AI overview', level: 2 })).toBeVisible()
  await expect(page.locator('#overview-content')).toContainText(/net -?₱[\d,]+\.\d{2}/)
})

test('a sale entered in the Add view appears in the transactions list', async ({ page }) => {
  resetEntries()
  await page.reload()

  await page.getByRole('button', { name: 'Add' }).click()
  await page.locator('#sale-form [data-field="name"]').fill('Brake lever')
  await page.locator('#sale-form [data-field="qty"]').fill('2')
  await page.locator('#sale-form [data-field="amount"]').fill('64')
  await page.getByRole('button', { name: 'Save sale' }).click()
  await expect(page.locator('#sale-form [data-status]')).toHaveText('Saved.')

  await page.getByRole('button', { name: 'Transactions' }).click()
  await expect(page.locator('#transaction-rows')).toContainText('Brake lever')
  await expect(page.locator('#transaction-rows')).toContainText('₱64.00')
  await expect(page.locator('#transaction-rows li')).toHaveCount(1)
})

test('a purchase entered in the Add view appears in the transactions list', async ({ page }) => {
  resetEntries()
  await page.reload()

  await page.getByRole('button', { name: 'Add' }).click()
  await page.locator('#restock-form [data-field="supplier"]').fill('Supplier Co')
  await page.locator('#restock-form [data-field="name"]').fill('Brake lever')
  await page.locator('#restock-form [data-field="qty"]').fill('5')
  await page.locator('#restock-form [data-field="cost"]').fill('120')
  await page.getByRole('button', { name: 'Save purchase' }).click()
  await expect(page.locator('#restock-form [data-status]')).toHaveText('Saved.')

  await page.getByRole('button', { name: 'Transactions' }).click()
  await expect(page.locator('#transaction-rows')).toContainText('Supplier Co')
  await expect(page.locator('#transaction-rows li')).toHaveCount(1)
})

test('More… loads the next page of transactions', async ({ page }) => {
  resetEntries()
  seedSales(30)
  await page.reload()

  const more = page.locator('#transactions-more')
  await expect(more).toBeVisible()
  await expect(page.locator('#transaction-rows li')).toHaveCount(25)

  await more.click()
  await expect(page.locator('#transaction-rows li')).toHaveCount(30)
  await expect(more).toBeHidden()
})

test('the overview lists the month’s best sellers with units where known', async ({ page }, testInfo) => {
  resetEntries()
  seedImportedSale('Imported thing', manilaDayOf(Date.now()))
  await page.reload()

  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.locator('#sale-form [data-field="name"]').fill('Brake lever')
  await page.locator('#sale-form [data-field="qty"]').fill('2')
  await page.locator('#sale-form [data-field="amount"]').fill('64')
  await page.getByRole('button', { name: 'Save sale' }).click()
  await expect(page.locator('#sale-form [data-status]')).toHaveText('Saved.')

  await page.getByRole('button', { name: 'AI overview' }).click()
  const rows = page.locator('#best-sellers tbody tr')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText('Brake lever')
  await expect(rows.nth(0)).toContainText('₱64.00')
  await expect(rows.nth(0).locator('td').nth(1)).toHaveText('2')
  await expect(rows.nth(1)).toContainText('Imported thing')
  await expect(rows.nth(1)).toContainText('₱13.00')
  await expect(rows.nth(1).locator('td').nth(1)).toHaveText('—')

  await page.screenshot({ path: `test-results/best-sellers-${testInfo.project.name}.png` })
})

test('a tampered session cookie sends the browser to /login', async ({ page }) => {
  await page.context().clearCookies()
  await page.context().addCookies([
    {
      name: '__Secure-better-auth.session_token',
      value: 'tampered-token.bG9s',
      domain: 'localhost',
      path: '/',
      httpOnly: true,
      secure: true,
      sameSite: 'Lax',
    },
  ])
  await page.goto('/')
  await expect(page).toHaveURL(/\/login$/)
})
