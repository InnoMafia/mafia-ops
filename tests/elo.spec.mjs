import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'

test('E2 club verification, scoring, profile, player ordering and replay', async ({
  page,
  request,
  browser,
  baseURL,
}) => {
  const setup = process.env.MAFIA_TEST_ADMIN_TOKEN
  test.skip(
    !setup,
    'Requires an isolated database and a synthetic bootstrap token',
  )
  test.setTimeout(120000)
  const prefix = 'elo_' + randomUUID().slice(0, 7)
  const post = async (path, data, client = page.request) => {
    const response = await client.post('/api/v1/' + path, { data })
    expect(response.status(), path).toBe(200)
    return response.json()
  }
  const get = async (path, client = page.request) =>
    (await client.get('/api/v1/' + path)).json()
  const register = async (i, client, admin = false) => {
    const alias = prefix + i
    await post(
      'auth',
      {
        action: 'register',
        alias,
        email: alias + '@example.com',
        name: alias,
        password: randomUUID(),
        setup: admin ? setup : undefined,
      },
      client,
    )
    return (await get('account', client)).data.id
  }
  await register('admin', page.request, true)
  const visitor = await browser.newContext({ baseURL })
  const away = 'away_' + prefix.slice(4)
  await post('clubs', { alias: away, name: away })
  const awayClub = (await get('account')).data.clubId
  const ids = [await register(1, visitor.request)]
  const move = async (target, owner) => {
    await post(
      'access',
      { scope: 'club', target, action: 'apply' },
      visitor.request,
    )
    await post(
      'access',
      { scope: 'club', target, action: 'accept', playerId: ids[0] },
      owner,
    )
  }
  await move(awayClub, page.request)
  for (let i = 2; i <= 10; i++) ids.push(await register(i, request))
  await post('clubs', { alias: prefix, name: prefix }, request)
  const clubId = (await get('account', request)).data.clubId
  const hostVault = 'clubs/' + clubId + '/treasury'
  const awayVault = 'clubs/' + awayClub + '/treasury'
  expect((await request.get('/api/v1/' + awayVault)).status()).toBe(403)
  expect((await page.request.get('/api/v1/' + hostVault)).status()).toBe(403)
  expect((await get(hostVault, request)).balance).toBe(0)
  const unauthorized = await request.post('/api/v1/admin', {
    data: { action: 'verifyElo', target: clubId },
  })
  expect(unauthorized.status()).toBe(403)
  const { id: eventId } = await post(
    'events',
    { name: prefix, kind: 'ratings', method: 'sum', clubId },
    request,
  )
  const person = async () =>
    (await get('directory')).players.find((p) => p.id === ids[0])
  const play = async (first) => {
    let { game } = await post('games', { eventId }, request)
    for (const command of [
      ...(first
        ? ids.map((playerId, i) => ({
            type: 'rename',
            name: prefix + (i + 1),
            id: i + 1,
            playerId,
          }))
        : [{ type: 'copySeating' }]),
      { type: 'role', role: 'sheriff', id: 1 },
      { type: 'role', role: 'don', id: 8 },
      { type: 'role', role: 'mafia', id: 9 },
      { type: 'role', role: 'mafia', id: 10 },
      { type: 'score', field: 'bonus', numberValue: 0.5, id: 1 },
      { type: 'outcome', textValue: 'civilian' },
    ]) {
      game = (
        await post(
          'games/' + game.id + '/commands',
          { revision: game.revision, command },
          request,
        )
      ).game
    }
    return game
  }
  const game = await play(true)
  const winnerShop = () => get('shop', visitor.request)
  expect((await winnerShop()).balance).toBe(0)
  await page.goto('/ratings/' + eventId)
  const cell = page
    .locator('td.player-strip')
    .filter({ hasText: prefix + '1' })
    .first()
  await expect(cell).toHaveAttribute('data-background', 'base')
  await expect(cell.locator('.deck-icon')).toBeVisible()
  expect((await person()).elo).toBe(1000)
  await page.goto('/admin/elo')
  page.on('dialog', (dialog) => dialog.accept())
  const club = page.locator('.admin-row').filter({ hasText: prefix })
  await club.getByText('Подтвердить клуб').click()
  await expect(club.getByText('Отключить Elo')).toBeVisible()
  expect(await person()).toMatchObject({ elo: 1008, eloGames: 1 })
  expect((await get(hostVault, request)).balance).toBe(10)
  expect((await get(awayVault, visitor.request)).balance).toBe(2)
  const member = await visitor.newPage()
  await member.setViewportSize({ width: 375, height: 812 })
  await member.goto('/clubs/' + away)
  await member.getByRole('link', { name: 'Казна' }).click()
  await expect(member.locator('.treasury-balance strong')).toHaveText('2')
  await expect(member.locator('.treasury-game')).toHaveAttribute(
    'href',
    '/games/' + game.id,
  )
  expect(
    await member.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375)
  await post(
    'access',
    { scope: 'club', target: awayClub, action: 'leave' },
    visitor.request,
  )
  await move(clubId, request)
  expect((await visitor.request.get('/api/v1/' + awayVault)).status()).toBe(403)
  expect((await get(awayVault)).balance).toBe(2)
  expect((await get(hostVault, request)).balance).toBe(10)
  expect((await get('shop', request)).balance).toBe(0)
  expect((await winnerShop()).balance).toBe(15)
  await member.goto('/shop')
  await expect(member.locator('.shop-wallet')).toHaveText('15')
  await expect(member.getByText(/за победу в игре Elo/)).toHaveCount(0)
  await member.getByRole('button', { name: /Лагуна/ }).click()
  const modal = member.getByRole('dialog')
  await expect(modal.locator('[data-nick="lagoon"]')).toBeVisible()
  await modal.getByRole('button', { name: 'Купить и применить' }).click()
  await expect(member.locator('.shop-wallet')).toHaveText('5')
  await expect(member.getByRole('button', { name: /Лагуна/ })).toContainText(
    'Выбрано',
  )
  expect((await person()).appearance.nicknameColor).toBe('lagoon')
  await member.getByRole('link', { name: 'Моё оформление' }).click()
  await expect(member.getByRole('button', { name: 'Лагуна' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  const rated = (await get('games')).games.find((g) => g.id === game.id)
  for (const { elo } of rated.players) {
    for (const key of ['after', 'delta', 'individual', 'team'])
      expect(Number.isInteger(elo[key])).toBe(true)
    expect(elo.team + elo.individual).toBe(elo.delta)
    expect(elo.after).toBe(1000 + elo.delta)
  }
  expect(rated.players.reduce((sum, p) => sum + p.elo.delta, 0)).toBe(0)
  await page.goto('/games/' + game.id)
  const first = page.locator('.game-results tbody tr').first()
  await expect(first.locator('.elo-line')).toHaveText('+8')
  await expect(first.locator('button.elo-line')).toHaveCount(0)
  await first.getByRole('button', { name: /^Баллы игрока / }).click()
  const details = page.locator('.score-details')
  await expect(details).toContainText('Итого')
  await expect(details).not.toContainText(/Elo|За исход|За оценку/)
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/players/' + prefix + '1')
  await expect(page.locator('.profile-id .elo-card')).toContainText(
    /1\s?008\s*Elo/,
  )
  await expect(page.locator('.elo-history')).toBeVisible()
  await expect(page.locator('.activity-year')).toBeVisible()
  expect(
    await page.locator('.elo-history, .activity-year').first().getAttribute('class'),
  ).toContain('elo-history')
  await expect(page.locator('.deck-game .elo-line')).toHaveText('+8 Elo')
  for (let i = 1; i < 9; i++) await play(false)
  await page.reload()
  await expect(page.getByText('Калибровка · 9 / 10')).toBeVisible()
  const cards = page.locator('.dir-player-card').filter({ hasText: prefix })
  const checkCatalog = async () => {
    await expect(
      page.getByRole('button', { name: /Все игроки|Лидеры Elo/ }),
    ).toHaveCount(0)
    await expect(cards).toHaveCount(11)
    const scores = (await cards.locator('.elo-card b').allTextContents()).map(
      (value) => Number(value.replace(/\s/g, '')),
    )
    expect(scores).toEqual([...scores].sort((a, b) => b - a))
    expect(scores[0]).toBeGreaterThan(1000)
    expect(scores.at(-1)).toBeLessThan(1000)
    expect(scores).toContain(1000)
  }
  await page.goto('/players')
  await checkCatalog()
  await page.getByRole('searchbox').fill('@' + prefix)
  await checkCatalog()
  await play(false)
  expect((await person()).eloGames).toBe(10)
  await page.goto('/players/' + prefix + '1')
  await page.getByRole('link', { name: /Место №/ }).click()
  await expect(page).toHaveURL(/\/players$/)
  await checkCatalog()
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true)
  expect((await get(hostVault, request)).balance).toBe(118)
  const buyFrame = () =>
    post(
      'shop',
      { category: 'frame', key: 'prism', confirmedPrice: 30 },
      visitor.request,
    )
  await Promise.all([buyFrame(), buyFrame()])
  expect((await winnerShop()).balance).toBe(110)
  await post(
    'shop',
    { category: 'background', key: 'moonlight', confirmedPrice: 50 },
    visitor.request,
  )
  expect((await winnerShop()).balance).toBe(60)
  expect((await person()).appearance).toMatchObject({
    frame: 'prism',
    background: 'moonlight',
    nicknameColor: 'lagoon',
  })
  await post('admin', {
    action: 'exclude',
    target: game.id,
    revision: game.revision,
    reason: 'Test replay',
  })
  expect((await person()).eloGames).toBe(9)
  expect((await winnerShop()).balance).toBe(45)
  await page.reload()
  await checkCatalog()
  expect((await get(hostVault, request)).balance).toBe(108)
  expect((await get(awayVault)).balance).toBe(0)
  await post('admin', { action: 'revokeElo', target: clubId })
  expect((await person()).elo).toBe(1000)
  expect(await winnerShop()).toMatchObject({ balance: 0, shortfall: 90 })
  await buyFrame()
  expect((await winnerShop()).items.filter((item) => item.owned)).toHaveLength(3)
  await visitor.close()
})
