import { expect, test } from '@playwright/test'
import { seedSession } from './session'

test('signed-in shell renders at both sizes without horizontal scrolling or console errors', async ({
  page,
}, testInfo) => {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(String(error)))

  await page.context().addCookies([seedSession()])
  await page.goto('/')

  await expect(page).toHaveURL(/\/day\/\d{4}-\d{2}-\d{2}$/)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  for (const label of ['Today', 'Month', 'Stock', 'Restocks', 'Items', 'Reports']) {
    await expect(page.getByRole('link', { name: label, exact: true })).toBeVisible()
  }
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()

  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth)
  const viewportWidth = await page.evaluate(() => window.innerWidth)
  expect(scrollWidth, 'page must not scroll horizontally').toBeLessThanOrEqual(viewportWidth)

  expect(errors, 'no console errors allowed on the shell').toEqual([])

  await page.screenshot({ path: `test-results/shell-${testInfo.project.name}.png` })
})

test('a tampered session cookie sends the browser to /login', async ({ page }) => {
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
