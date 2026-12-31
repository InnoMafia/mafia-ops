import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'

test('club ownership, photos, voting layout, leaving and deleting', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(90000)
  const post = async (api, path, data) => {
    const response = await api.post('/api/v1/' + path, { data })
    expect(response.status(), path).toBe(200)
    return response.json()
  }
  const account = async (api) =>
    (await (await api.get('/api/v1/account')).json()).data
  const alias = 'club_' + randomUUID().slice(0, 8)
  const user = page.request
  const member = await browser.newContext({ baseURL })
  const other = member.request
  for (const [client, name] of [
    [user, alias],
    [other, alias + '2'],
  ]) {
    await post(client, 'auth', {
      action: 'register',
      alias: name,
      name,
      email: name + '@example.com',
      password: randomUUID(),
    })
  }
  await post(user, 'clubs', { name: 'Клуб', alias })
  const owner = await account(user)
  const clubId = owner.clubId
  expect(owner.clubs[clubId]).toBe(true)
  const config = { clubId, method: 'sum', name: 'Тест' }
  const rating = (await post(user, 'events', { ...config, kind: 'ratings' })).id
  const tournament = (
    await post(user, 'events', { ...config, kind: 'tournaments' })
  ).id
  const clubPath = '/clubs/' + alias
  const desktop = page.viewportSize()
  await page.setViewportSize({ width: 375, height: 812 })
  for (const [section, name] of [
    ['ratings', 'Создать рейтинг'],
    ['tournaments', 'Создать турнир'],
  ]) {
    await page.goto(clubPath + '/' + section)
    const heading = page.locator('.catalog-heading')
    const create = heading.getByRole('button', { name, exact: true })
    await expect(create).toBeVisible()
    await expect(heading.locator('.heading-count')).toHaveText('1')
    await page.evaluate(() => document.fonts.ready)
    const aligned = await heading.evaluate((el) => {
      const center = (node) => {
        const { y, height } = node.getBoundingClientRect()
        return y + height / 2
      }
      const label = el.querySelector('h2 > span:first-child')
      const count = el.querySelector('.heading-count')
      return Math.abs(center(label) - center(count)) < 1
    })
    expect(aligned).toBe(true)
    expect(
      await create.evaluate(
        (button) => button.scrollWidth <= button.clientWidth,
      ),
    ).toBe(true)
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(375)
  }
  await page.setViewportSize(desktop)
  await page.goto(clubPath)
  const playerRow = page.locator(
    '.club-collections .player-strip[href="/players/' + alias + '"]',
  )
  await expect(playerRow).toBeVisible()
  for (const width of [1600, 375]) {
    await page.setViewportSize({ width, height: 812 })
    const scene = await playerRow.evaluate((el) => {
      const style = getComputedStyle(el, '::before')
      return {
        size: style.backgroundSize,
        gap: Math.abs(parseFloat(style.width) - el.clientWidth),
      }
    })
    expect(scene.size).toBe('cover')
    expect(scene.gap).toBeLessThan(1)
  }
  await page.setViewportSize(desktop)
  await expect(
    page.getByText('@' + alias, { exact: true }).first(),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: 'Администраторы' })).toBeVisible()
  await expect((await other.delete('/api/v1/clubs/' + clubId)).status()).toBe(
    403,
  )
  await expect((await other.delete('/api/v1/events/' + rating)).status()).toBe(
    403,
  )
  const photo = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 2400
    c.height = 1000
    const ctx = c.getContext('2d')
    const pixels = ctx.createImageData(c.width, c.height)
    for (let i = 0; i < pixels.data.length; i += 65536)
      crypto.getRandomValues(pixels.data.subarray(i, i + 65536))
    ctx.putImageData(pixels, 0, 0)
    return c.toDataURL().split(',')[1]
  })
  const buffer = Buffer.from(photo, 'base64')
  expect(buffer.length).toBeGreaterThan(2 * 1024 * 1024)
  for (const path of [
    '/players/' + alias,
    clubPath,
    '/ratings/' + rating,
    '/tournaments/' + tournament,
  ]) {
    await page.goto(path + '/settings')
    await page
      .locator('.identity-image input[type=file]')
      .setInputFiles({ name: 'large.png', mimeType: 'image/png', buffer })
    const dialog = page.locator('.crop-dialog')
    await expect(dialog).toBeVisible()
    await dialog.getByLabel('Масштаб').press('ArrowRight')
    await dialog.locator('canvas').press('ArrowLeft')
    if (path.startsWith('/tournaments/')) {
      await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
    } else {
      await dialog.getByRole('button', { name: 'Сохранить фото' }).click()
    }
    await expect(dialog).not.toBeVisible({ timeout: 18000 })
    await page.reload()
    const image = page.locator('.identity-image img')
    await expect(image).toBeVisible()
    await image.evaluate((el) => el.decode())
    expect(
      await image.evaluate((el) => [el.naturalWidth, el.naturalHeight]),
    ).toEqual([768, 768])
  }
  let game = (await post(user, 'games', { eventId: rating })).game
  for (const type of ['rename', 'nominate']) {
    for (let id = 1; id <= 10; id++) {
      const command =
        type === 'rename' ? { type, id, name: 'Игрок ' + id } : { type, id }
      game = (
        await post(user, 'games/' + game.id + '/commands', {
          revision: game.revision,
          command,
        })
      ).game
    }
  }
  await page.goto('/judge/' + game.id)
  await expect(page.locator('.judge-ballot-row')).toHaveCount(10)
  for (const width of [1440, 940]) {
    await page.setViewportSize({ width, height: 720 })
    const ballot = page.locator('.judge-votes')
    expect(
      await ballot.evaluate((el) => el.scrollHeight - el.clientHeight),
    ).toBeLessThanOrEqual(1)
    await page.locator('.judge-save-vote').first().scrollIntoViewIfNeeded()
    await expect(page.locator('.judge-save-vote').first()).toBeInViewport()
  }
  const extra = (await post(user, 'events', { ...config, kind: 'ratings' })).id
  const extraGame = (await post(user, 'games', { eventId: extra })).game
  const request = { scope: 'club', target: clubId }
  const playerId = (await account(other)).id
  async function join() {
    await post(other, 'access', { ...request, action: 'apply' })
    await post(user, 'access', { ...request, action: 'accept', playerId })
  }
  await join()
  const page2 = await member.newPage()
  const treasuryPath = clubPath + '/treasury'
  await page.goto(treasuryPath)
  const offers = page.locator('.club-shop .shop-tile')
  await expect(offers).toHaveCount(10)
  await expect(offers.locator('.shop-price')).toHaveCount(10)
  await expect(page.locator('.treasury-balance strong')).toHaveText('0')
  await page.getByRole('button', { name: /Аметист/ }).click()
  await expect(page.locator('.club-sample .club-art')).toHaveAttribute(
    'data-background',
    'amethyst',
  )
  await expect(
    page.getByRole('button', { name: 'Купить и применить' }),
  ).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(page.locator('.profile-id .club-art')).toHaveCount(0)
  const stylePath = '/api/v1/clubs/' + clubId + '/style'
  const purchase = { data: { style: 'amethyst', confirmedPrice: 500 } }
  expect((await user.post(stylePath, purchase)).ok()).toBe(false)
  expect((await other.post(stylePath, purchase)).status()).toBe(403)
  await page2.goto(treasuryPath)
  await expect(page2.locator('.club-shop .shop-tile')).toHaveCount(10)
  await page2.getByRole('button', { name: /Аметист/ }).click()
  await expect(page2.locator('.club-sample')).toBeVisible()
  await expect(
    page2.getByRole('button', { name: 'Купить и применить' }),
  ).toHaveCount(0)
  await page.goto(clubPath)
  await page2.goto(clubPath)
  await page2.getByRole('button', { name: 'Покинуть клуб' }).click()
  await page2
    .getByRole('dialog')
    .getByRole('button', { name: 'Покинуть клуб' })
    .click()
  await expect(page2.getByText('Вступить в клуб')).toBeVisible()
  expect((await account(other)).clubId).toBe('')
  await join()
  await page.goto(clubPath)
  await page.getByRole('button', { name: 'Покинуть клуб' }).click()
  await page
    .getByRole('radiogroup', { name: 'Новый руководитель' })
    .getByRole('radio', { name: new RegExp(alias + '2') })
    .check()
  await page.getByRole('button', { name: 'Передать и выйти' }).click()
  await expect(page.getByText('Вступить в клуб')).toBeVisible()
  expect((await user.delete('/api/v1/events/' + rating)).status()).toBe(403)
  for (const [path, label] of [
    ['/ratings/' + rating, 'Удалить рейтинг'],
    ['/tournaments/' + tournament, 'Удалить турнир'],
    [clubPath, 'Удалить клуб'],
  ]) {
    await page2.goto(path + '/settings')
    await page2.getByRole('button', { name: /^Удаление / }).click()
    const button = page2
      .locator('.settings-operation')
      .getByRole('button', { name: label })
    await button.click()
    await page2.getByRole('button', { name: 'Отмена' }).click()
    await button.click()
    await page2
      .getByRole('dialog', { name: label })
      .getByRole('button', { name: label })
      .click()
    await expect(page2).toHaveURL(
      baseURL + path.slice(0, path.lastIndexOf('/')),
    )
  }
  expect((await account(other)).clubId).toBe('')
  const directory = await (await user.get('/api/v1/directory')).json()
  expect(directory.clubs.some((c) => c.id === clubId)).toBe(false)
  expect(directory.events.some((e) => e.clubId === clubId)).toBe(false)
  const games = await (await user.get('/api/v1/games')).json()
  expect(
    games.games.some((g) => g.id === extraGame.id || g.id === game.id),
  ).toBe(false)
  expect(directory.players.some((p) => p.id === owner.id)).toBe(true)
  await member.close()
})
