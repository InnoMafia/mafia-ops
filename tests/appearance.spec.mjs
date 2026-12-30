import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'

test('player appearance is public, editable by its owner and independent of other settings', async ({
  page,
  browser,
  baseURL,
}) => {
  const alias = 'look_' + randomUUID().slice(0, 7)
  const path = '/players/' + alias
  const register = async (client, login) => {
    const response = await client.post('/api/v1/auth', {
      data: {
        action: 'register',
        alias: login,
        name: 'Игрок',
        email: login + '@example.com',
        password: randomUUID(),
      },
    })
    expect(response.status()).toBe(200)
  }
  const guestShop = await page.request.get('/api/v1/shop')
  expect(guestShop.status()).toBe(403)
  await register(page.request, alias)
  const { data: account } = await (
    await page.request.get('/api/v1/account')
  ).json()
  const button = (name) => page.getByRole('button', { name, exact: true })
  await page.goto('/')
  await button('Меню аккаунта').click()
  await page.getByRole('link', { name: 'Магазин' }).click()
  await expect(page.locator('.shop-tile')).toHaveCount(9)
  await page.getByRole('button', { name: /Аметист/ }).click()
  await expect(button('Купить и применить')).toBeDisabled()
  await expect(page.getByRole('dialog')).toContainText('Не хватает 50')
  await page.keyboard.press('Escape')
  const noFunds = await page.request.post('/api/v1/shop', {
    data: { category: 'background', key: 'amethyst', confirmedPrice: 50 },
  })
  expect(noFunds.status()).toBe(400)
  const forged = await page.request.post('/api/v1/players', {
    data: {
      id: account.id,
      alias,
      name: 'Игрок',
      appearance: { background: 'amethyst', frame: 'none', nicknameColor: 'white' },
    },
  })
  expect(forged.status()).toBe(403)
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 256
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#27476c'
    ctx.fillRect(0, 0, 256, 256)
    ctx.fillStyle = '#a5dcff'
    ctx.font = 'bold 124px sans-serif'
    ctx.fillText('И', 80, 171)
    return canvas.toDataURL('image/jpeg').split(',')[1]
  })
  const upload = await page.request.post('/api/v1/images', {
    data: { scope: 'player', target: account.id, image },
  })
  expect(upload.status()).toBe(200)
  await page.goto(path + '/settings')
  await button('Оформление').click()
  const preview = page.locator('.look-banner')
  await expect(preview).toHaveAttribute('data-background', 'base')
  await expect(preview).toHaveCSS('background-image', 'none')
  await expect(button('Без фона')).toHaveAttribute('aria-pressed', 'true')
  await expect(preview.locator('strong')).toHaveAttribute('data-nick', 'white')
  await expect(preview.locator('[data-frame]')).toHaveAttribute(
    'data-frame',
    'none',
  )
  await button('Дон').click()
  const scene = (panel) =>
    panel
      .locator('.player-cover')
      .evaluate((cover) => getComputedStyle(cover, '::before').backgroundImage)
  expect(await scene(preview)).not.toBe('none')
  await expect(preview.locator('.elo-card')).toContainText(/1\s?000\s*Elo/)
  await expect(page.locator('.look-card')).toBeVisible()
  await button('Империя').click()
  await expect(preview.locator('img')).toBeVisible()
  await expect(preview.locator('[data-frame]')).toHaveCSS('overflow', 'visible')
  await button('Рубин').click()
  await button('Мятный').click()
  await expect(preview).toHaveAttribute('data-background', 'chicago')
  await expect(preview.locator('[data-frame]')).toHaveAttribute(
    'data-frame',
    'ruby',
  )
  await expect(preview.locator('strong')).toHaveAttribute('data-nick', 'mint')
  const previewScene = await scene(preview)
  await button('Профиль').click()
  await button('Оформление').click()
  await expect(button('Рубин')).toHaveAttribute('aria-pressed', 'true')
  await button('Сохранить').click()
  await expect(page.locator('.profile-id')).toHaveAttribute(
    'data-background',
    'chicago',
  )
  expect(await scene(page.locator('.profile-id'))).toBe(previewScene)
  await expect(page.locator('.nav-avatar')).toHaveAttribute(
    'data-frame',
    'ruby',
  )
  await page.reload()
  await expect(page.locator('.profile-id h1')).toHaveAttribute(
    'data-nick',
    'mint',
  )
  const other = await browser.newContext({ baseURL })
  try {
    await register(other.request, alias + 'b')
    const viewer = await other.newPage()
    await viewer.goto(path)
    await expect(viewer.locator('.profile-id')).toHaveAttribute(
      'data-background',
      'chicago',
    )
    await viewer.goto('/players')
    const card = viewer.locator('.dir-player-card[href="' + path + '"]')
    await expect(card.locator('[data-frame]')).toHaveAttribute(
      'data-frame',
      'ruby',
    )
    await expect(card.locator('h3 [data-nick]')).toHaveAttribute(
      'data-nick',
      'mint',
    )
    await expect(card.locator('.player-cover')).toHaveAttribute(
      'data-background',
      'chicago',
    )
    await expect(card.locator('.player-aliases')).toHaveText('@' + alias)
    await expect(card.locator('.elo-card')).toContainText(/1\s?000\s*Elo/)
    const data = {
      id: account.id,
      name: 'Игрок',
      alias,
      clubId: '',
      appearance: { frame: 'ice', background: 'base', nicknameColor: 'lilac' },
    }
    expect(
      (await other.request.post('/api/v1/players', { data })).status(),
    ).toBe(403)
    data.appearance.frame = 'invalid'
    expect(
      (await page.request.post('/api/v1/players', { data })).status(),
    ).toBe(400)
  } finally {
    await other.close()
  }
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(path + '/settings')
  await button('Оформление').click()
  await expect(button('Рубин')).toHaveAttribute('aria-pressed', 'true')
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375)
  await button('Сбросить').click()
  await button('Сохранить').click()
  await expect(page.locator('.profile-id')).toHaveAttribute(
    'data-background',
    'base',
  )
  await expect(page.locator('.profile-id')).toHaveCSS(
    'background-image',
    'none',
  )
  await expect(page.locator('.profile-id .dir-icon img')).toBeVisible()
  await expect(page.locator('.profile-id .dir-icon')).toHaveAttribute(
    'data-frame',
    'none',
  )
})
