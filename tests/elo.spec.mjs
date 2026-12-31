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
  await expect(member.locator('.treasury-game')).toHaveCount(0)
  await expect(member.locator('.club-shop .shop-tile')).toHaveCount(10)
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
  const playedDay = page.locator('.activity-year [data-level="1"]').last()
  await playedDay.hover()
  await expect(playedDay).not.toHaveAttribute('aria-label', /·/)
  await expect(page.locator('.activity-detail')).toHaveText(/[а-я]+ 1 игра$/u)
  expect(
    await page
      .locator('.elo-history, .activity-year')
      .first()
      .getAttribute('class'),
  ).toContain('elo-history')
  await expect(page.locator('.deck-game .elo-line')).toHaveText('+8 Elo')
  for (let i = 1; i < 9; i++) await play(false)
  await page.reload()
  await expect(page.getByText(/^Калибровка.*9\s*\/\s*10$/)).toHaveCount(0)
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
  const playerPath = '/players/' + prefix + '1'
  await member.reload()
  await expect(member.locator('.look-options button')).toHaveCount(6)
  await expect(member.getByRole('button', { name: 'Призма' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await member.getByRole('button', { name: 'Сбросить' }).click()
  await expect(member.locator('.look-banner')).toHaveAttribute(
    'data-background',
    'base',
  )
  for (const name of ['Лунная гавань', 'Призма', 'Лагуна']) {
    await member.getByRole('button', { name, exact: true }).click()
  }
  await member.getByRole('button', { name: 'Сохранить' }).click()
  await expect(member.locator('.profile-id')).toHaveAttribute(
    'data-background',
    'moonlight',
  )
  // The fade must start at the edge of the artwork, even on a very wide profile.
  const scene = member.locator('.profile-id .player-art')
  for (const width of [1600, 375]) {
    await member.setViewportSize({ width, height: 812 })
    await expect(scene).toBeVisible()
    const art = await scene.evaluate((el) => {
      const style = getComputedStyle(el, '::after')
      const box = el.getBoundingClientRect()
      return {
        size: style.backgroundSize,
        mask: style.maskImage,
        width: parseFloat(style.width),
        height: parseFloat(style.height),
        expected: Math.min(box.width, box.height * 10),
        expectedHeight: Math.min(box.height, box.width / 2.6),
        position: style.backgroundPositionX,
      }
    })
    expect(art.size).toBe('cover')
    expect(art.position).toBe('100%')
    expect(art.mask).toContain('linear-gradient')
    expect(Math.abs(art.width - art.expected)).toBeLessThan(1)
    expect(Math.abs(art.height - art.expectedHeight)).toBeLessThan(1)
  }
  await expect(member.locator('.nav-avatar')).toHaveAttribute(
    'data-frame',
    'prism',
  )
  expect((await winnerShop()).balance).toBe(60)
  await page.reload()
  const styled = page.locator('.dir-player-card[href="' + playerPath + '"]')
  await expect(styled.locator('[data-frame]')).toHaveAttribute(
    'data-frame',
    'prism',
  )
  await expect(styled.locator('h3 [data-nick]')).toHaveAttribute(
    'data-nick',
    'lagoon',
  )
  await expect(styled.locator('.player-cover')).toHaveAttribute(
    'data-background',
    'moonlight',
  )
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
  expect((await winnerShop()).items.filter((item) => item.owned)).toHaveLength(
    3,
  )
  // The storefront and the admin panel must use the same balances.
  const target = 'player:' + ids[0]
  for (const action of [
    'wallets',
    'walletHistory',
    'adjustWallet',
    'configureItem',
    'createItem',
    'deleteItem',
    'restoreItem',
  ]) {
    const forbidden = await visitor.request.post('/api/v1/admin', {
      data: { action, target },
    })
    expect(forbidden.status(), action).toBe(403)
  }
  const credit = {
    action: 'adjustWallet',
    target,
    reason: 'Премия участнику',
    value: JSON.stringify({
      amount: 125,
      expected: -90,
      requestId: randomUUID(),
    }),
  }
  await post('admin', credit)
  await post('admin', credit)
  expect((await winnerShop()).balance).toBe(35)
  const debit = (amount, expected) =>
    page.request.post('/api/v1/admin', {
      data: {
        ...credit,
        value: JSON.stringify({ amount, expected, requestId: randomUUID() }),
      },
    })
  expect((await debit(-36, 35)).ok()).toBe(false)
  expect((await debit(-20, 36)).ok()).toBe(false)
  await page.goto('/admin/balances')
  await page.getByPlaceholder('Поиск').fill(prefix + '1')
  await page
    .locator('.store-accounts button')
    .filter({ has: page.getByText('@' + prefix + '1', { exact: true }) })
    .click()
  const adminDialog = page.getByRole('dialog')
  await expect(adminDialog.getByText('Премия участнику')).toBeVisible()
  await adminDialog.getByText('Списать', { exact: true }).click()
  await adminDialog.getByLabel('Сумма в поинтах').fill('12')
  await adminDialog.getByLabel('Причина').fill('Исправление')
  await adminDialog.getByRole('button', { name: 'Списать 12' }).click()
  await expect(adminDialog).toHaveCount(0)
  expect((await winnerShop()).balance).toBe(23)
  await post('admin', {
    ...credit,
    target: 'club:' + awayClub,
    value: JSON.stringify({ amount: 41, expected: 0, requestId: randomUUID() }),
  })
  expect((await get(awayVault)).balance).toBe(41)
  await page.goto('/admin/shop')
  await page.getByRole('button', { name: 'Фоны клубов' }).click()
  await expect(page.locator('.store-product')).toHaveCount(10)
  await page.locator('.store-product').filter({ hasText: 'Аметист' }).click()
  await adminDialog.getByLabel('Название').fill('Клубный аметист')
  await adminDialog.getByLabel('Цена в поинтах').fill('39')
  await adminDialog.getByRole('button', { name: 'Сохранить' }).click()
  await expect(adminDialog).toHaveCount(0)
  const style = 'clubs/' + awayClub + '/style'
  await post(style, { style: 'amethyst', confirmedPrice: 39 })
  expect((await get(awayVault)).balance).toBe(2)
  await post('admin', {
    action: 'configureItem',
    target: 'club:amethyst',
    revision: 1,
    value: JSON.stringify({ setting: { title: 'Аметист', price: 500 } }),
  })
  expect((await get(awayVault)).balance).toBe(2)
  // New items use the same inventory and ownership rules as built-in designs.
  const banner = await page.locator('.store-image').first().screenshot()
  const labels = [
    ['club', 'Фоны клубов', 'Добавить фон', 'Город'],
    ['background', 'Фоны игроков', 'Добавить фон', 'Северное сияние'],
    ['nicknameColor', 'Цвета ника', 'Добавить цвет', 'Василёк'],
    ['frame', 'Рамки', 'Добавить рамку', 'Двойное кольцо'],
  ]
  const created = {}
  for (const [kind, tab, add, title] of labels) {
    await page.getByRole('button', { name: tab, exact: true }).click()
    await page.getByRole('button', { name: add, exact: true }).click()
    await adminDialog.getByLabel('Название').fill(title)
    await adminDialog.getByLabel('Цена в поинтах').fill('2')
    if (kind === 'club' || kind === 'background') {
      await adminDialog.locator('input[type=file]').setInputFiles({
        name: 'cover.png',
        mimeType: 'image/png',
        buffer: banner,
      })
    } else {
      await adminDialog.locator('input[type=color]').fill('#2277dd')
      if (kind === 'frame')
        await adminDialog.getByLabel('Вид рамки').selectOption('double')
    }
    await adminDialog.getByRole('button', { name: 'Создать' }).click()
    await expect(adminDialog).toHaveCount(0)
    await expect(
      page.locator('.store-product').filter({ hasText: title }),
    ).toBeVisible()
    const shop = (await get('account')).data.shop
    const id = Object.keys(shop).find((id) => shop[id].title === title)
    expect(id).toMatch(new RegExp('^' + kind + ':custom_'))
    const key = id.split(':')[1]
    created[kind] = key
    if (kind === 'club') {
      await post(style, { style: key, confirmedPrice: 2 })
      expect((await get(awayVault)).balance).toBe(0)
    } else {
      await post(
        'shop',
        { category: kind, key, confirmedPrice: 2 },
        visitor.request,
      )
    }
  }
  expect((await winnerShop()).balance).toBe(17)
  await member.goto(playerPath)
  await expect(member.locator('.profile-id')).toHaveAttribute(
    'data-background',
    created.background,
  )
  await expect(member.locator('.nav-avatar')).toHaveAttribute(
    'data-frame',
    created.frame,
  )
  expect(
    await member
      .locator('.nav-avatar')
      .evaluate((el) => getComputedStyle(el, '::after').borderTopStyle),
  ).toBe('double')
  const newFrame = page
    .locator('.store-product')
    .filter({ hasText: 'Двойное кольцо' })
  await newFrame.click()
  await adminDialog.getByRole('button', { name: 'Удалить товар' }).click()
  await adminDialog
    .getByRole('button', { name: 'Удалить', exact: true })
    .click()
  await expect(newFrame).toHaveCount(0)
  expect((await get('shop')).items.some((i) => i.key === created.frame)).toBe(
    false,
  )
  await member.goto(playerPath + '/settings#appearance')
  await expect(
    member.getByRole('button', { name: 'Двойное кольцо' }),
  ).toHaveAttribute('aria-pressed', 'true')
  await member.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(member.locator('.profile-id')).toHaveAttribute(
    'data-background',
    created.background,
  )
  expect((await winnerShop()).balance).toBe(17)
  await page.getByRole('button', { name: 'Корзина (1)' }).click()
  await newFrame.click()
  await adminDialog.getByRole('button', { name: 'Восстановить' }).click()
  await expect(adminDialog).toHaveCount(0)
  expect((await get('shop')).items.some((i) => i.key === created.frame)).toBe(
    true,
  )
  await post('admin', {
    action: 'deleteItem',
    target: 'frame:mint',
    revision: 0,
  })
  expect(
    (await get('shop')).items.some(
      (i) => i.category === 'frame' && i.key === 'mint',
    ),
  ).toBe(false)
  await post('admin', {
    action: 'restoreItem',
    target: 'frame:mint',
    revision: 1,
  })
  await post('admin', {
    action: 'deleteItem',
    target: 'club:' + created.club,
    revision: 1,
  })
  await page.goto('/clubs/' + away + '/treasury')
  await page.locator('.club-archive summary').click()
  await expect(page.locator('.club-archive .shop-tile')).toContainText('Город')
  await post('admin', {
    action: 'restoreItem',
    target: 'club:' + created.club,
    revision: 2,
  })
  await visitor.close()
})
