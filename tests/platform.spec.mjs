import { expect, test } from '@playwright/test'

test('desktop browser loads the site and reaches the API through Caddy', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page).toHaveTitle('InnoMafia')
  const status = await page.evaluate(async () => {
    const response = await fetch('/api/v1/status')
    return { code: response.status, body: await response.json() }
  })
  expect(status).toEqual({ code: 200, body: { status: 'ready' } })
})

test('Caddy distinguishes SPA navigation, assets and API routes', async ({
  page,
  request,
}) => {
  expect((await page.goto('/clubs'))?.status()).toBe(200)
  await expect(page).toHaveTitle('InnoMafia')
  const asset = await page
    .locator('script[type=module][src]')
    .first()
    .getAttribute('src')
  expect((await request.get(asset)).headers()['cache-control']).toContain(
    'immutable',
  )
  const missing = await request.get('/assets/does-not-exist.js')
  expect(missing.status()).toBe(404)
  expect(missing.headers()['cache-control'] ?? '').not.toContain('immutable')
  expect((await request.get('/api/v1/does-not-exist')).status()).toBe(404)
})

test('Swagger UI sends requests to the API through Caddy', async ({ page }) => {
  await page.goto('/api/docs')
  await expect(page).toHaveURL(/\/api\/docs\/$/)
  await expect(page).toHaveTitle('InnoMafia API - Swagger UI')

  const operation = page.locator('.opblock').filter({
    has: page.locator('[data-path="/api/v1/status"]'),
  })
  await operation.locator('.opblock-summary-control').click()
  await operation.getByRole('button', { name: 'Try it out' }).click()

  const statusResponse = page.waitForResponse('**/api/v1/status')
  await operation.getByRole('button', { name: 'Execute', exact: true }).click()
  const response = await statusResponse
  expect(response.status()).toBe(200)
  expect(await response.json()).toEqual({ status: 'ready' })
  await expect(
    operation.getByText('Server response', { exact: true }),
  ).toBeVisible()
})

test('a stale route bundle offers a manual reload', async ({ page }) => {
  const bundle = /\/assets\/directory-page-[^/]+\.js$/
  await page.route(bundle, (route) => route.abort())
  await page.goto('/clubs')
  await expect(page.getByRole('alert')).toContainText(
    'Не удалось открыть страницу',
  )
  await page.unroute(bundle)
  await page.getByRole('button', { name: 'Обновить страницу' }).click()
  await expect(
    page.getByRole('navigation', { name: 'Навигация' }),
  ).toBeVisible()
})
