import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'

test('Ci controls, rating history and tournament settings', async ({
  page,
  request,
}) => {
  const post = async (path, data) => {
    const response = await page.request.post('/api/v1/' + path, { data })
    expect(response.status(), path).toBe(200)
    return response.json()
  }
  const get = async (path) => (await page.request.get('/api/v1/' + path)).json()
  const alias = 'ci_' + randomUUID().slice(0, 8)
  await post('auth', {
    action: 'register',
    alias,
    name: 'Игрок',
    email: alias + '@example.com',
    password: randomUUID(),
  })
  await post('clubs', { alias, name: 'Клуб' })
  const { data: account } = await get('account')
  await post('players', {
    id: account.id,
    name: 'Игрок',
    alias,
    clubId: account.clubId,
    appearance: { frame: 'ice', background: 'north', nicknameColor: 'mint' },
  })
  await page.goto('/ratings')
  const create = page.getByRole('button', { name: 'Создать рейтинг' })
  await create.click()
  const form = page.getByRole('dialog', { name: 'Создать рейтинг' })
  await expect(form.locator('select[name=clubId], [name=minimum]')).toHaveCount(
    0,
  )
  await form.locator('[name=name]').fill(alias)
  const ci = page.locator('input[name=ciEnabled]')
  await expect(ci).not.toBeChecked()
  await ci.check()
  await form.getByRole('button', { name: 'Создать рейтинг' }).click()
  await page.waitForURL(/\/ratings\/[^/]+$/)
  await expect(page.locator('.event-emblem svg').first()).toBeVisible()
  const rating = (await get('directory')).events.find((e) => e.name === alias)
  expect(rating.clubId).toBe(account.clubId)
  expect(rating.ciEnabled).toBe(true)
  let { game } = await post('games', { eventId: rating.id })
  for (const command of [
    { type: 'rename', name: 'Игрок', id: 1, playerId: account.id },
    { type: 'rename', name: 'Дон', id: 2 },
    { type: 'role', role: 'don', id: 2 },
    { type: 'night', index: 0, field: 'shot', id: 1 },
    { type: 'bestMove', id: 1, picks: [2] },
    { type: 'outcome', textValue: 'civilian' },
  ]) {
    game = (
      await post('games/' + game.id + '/commands', {
        revision: game.revision,
        command,
      })
    ).game
  }
  await page.goto('/judge/' + game.id)
  await page.getByRole('link', { name: 'Баллы игроков' }).click()
  const points = page.locator('.game-points').first()
  await expect(points).toHaveText('1,15')
  await expect(page.getByRole('columnheader', { name: 'Ci' })).toHaveCount(0)
  await points.click()
  const details = page.locator('.score-details')
  await expect(details).toContainText('Компенсация Ci')
  await expect(details.getByText('+0,05', { exact: true })).toBeVisible()
  const result = async () =>
    (await get('directory')).events.find((e) => e.id === rating.id).standings[0]
      .points
  expect(await result()).toBe(1.15)
  await page.goto('/ratings/' + rating.id + '/settings')
  await expect(
    page.getByRole('button', { name: 'Подсчёт баллов' }),
  ).toHaveCount(0)
  await expect(page.locator('input[name=name]')).toBeVisible()
  await expect(page.getByLabel('Способ подсчёта')).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Завершить рейтинг' }),
  ).toBeVisible()
  await expect(ci).toBeChecked()
  await ci.uncheck()
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await page.waitForURL('**/ratings/' + rating.id)
  expect(await result()).toBe(1.1)
  await page.goto('/games/' + game.id)
  await expect(points).toHaveText('1,1')
  await points.click()
  await expect(details).toContainText('Итого')
  await expect(details).not.toContainText('Компенсация Ci')
  await expect(page.getByRole('columnheader', { name: 'Ci' })).toHaveCount(0)
  const cup = await post('events', {
    kind: 'tournaments',
    method: 'sum',
    name: alias,
    clubId: account.clubId,
  })
  const url = '/tournaments/' + cup.id
  await page.goto(url + '/settings')
  await expect(page.locator('.identity-image .event-emblem svg')).toBeVisible()
  await ci.check()
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect
    .poll(
      async () =>
        (await post('tournaments/' + cup.id, { action: 'read' })).data.Settings
          .CiEnabled,
    )
    .toBe(true)
  await page.goto(url + '/settings')
  await expect(ci).toBeChecked()
  const ids = [account.id]
  for (let i = 1; i < 10; i++) {
    const name = alias + i
    const response = await request.post('/api/v1/auth', {
      data: {
        action: 'register',
        alias: name,
        name,
        email: name + '@example.com',
        password: randomUUID(),
      },
    })
    expect(response.ok()).toBe(true)
    ids.push((await (await request.get('/api/v1/account')).json()).data.id)
  }
  const places = Array.from({ length: 10 }, (_, i) => i + 1)
  let ratingGame = (await post('games', { eventId: rating.id })).game
  for (const command of [
    ...ids.map((playerId, i) => ({
      type: 'rename',
      name: i === 0 ? 'Игрок' : alias + i,
      id: i + 1,
      playerId,
    })),
    { type: 'role', role: 'sheriff', id: 3 },
    { type: 'night', index: 0, field: 'shot', id: 2 },
    { type: 'outcome', textValue: 'civilian' },
  ]) {
    ratingGame = (
      await post('games/' + ratingGame.id + '/commands', {
        revision: ratingGame.revision,
        command,
      })
    ).game
  }
  const ratingRows = (await get('directory')).events.find(
    (e) => e.id === rating.id,
  ).standings
  expect(ratingRows.map((r) => r.rank)).toEqual(places)
  expect(ratingRows.slice(0, 3).map((r) => r.playerId)).toEqual([
    account.id,
    ids[2],
    ids[1],
  ])
  await page.goto('/ratings/' + rating.id)
  const rows = page.getByRole('table', { name: 'Итоговая таблица' })
  await expect(rows.locator('tbody td:first-child')).toHaveText(
    places.map((place) => String(place).padStart(2, '0')),
  )
  const tournament = async (action, data = {}) => {
    const path = 'tournaments/' + cup.id
    const { data: state } = await post(path, { action: 'read' })
    return (await post(path, { action, version: state.Version, data })).data
  }
  await tournament('members', {
    Members: ids.map((ID) => ({ ID, Confirmed: true })),
  })
  await tournament('stages', {
    Stages: [{ Name: 'Финал', Count: 10, Rounds: 1, Factor: 2 }],
  })
  await tournament('create', { Stage: 0 })
  const { Fixtures } = await tournament('import', {
    Stage: 0,
    Seats: { 1: ids },
  })
  let table = (await get('games/' + Fixtures[0].ID)).game
  for (const command of [
    { type: 'role', role: 'mafia', id: 2 },
    { type: 'night', index: 0, field: 'shot', id: 1 },
    { type: 'bestMove', id: 1, picks: [2] },
    { type: 'outcome', textValue: 'mafia' },
  ]) {
    table = (
      await post('games/' + table.id + '/commands', {
        revision: table.revision,
        command,
      })
    ).game
  }
  await page.goto('/games/' + table.id)
  await expect(points).toHaveText('0,2')
  await expect(
    page.locator('.game-results th[scope="row"]').first(),
  ).toHaveAttribute('data-background', 'north')
  await expect(page.locator('.game-event-link')).toHaveAttribute(
    'href',
    url + '/games',
  )
  await expect(page.getByRole('columnheader', { name: 'Ci' })).toHaveCount(0)
  await points.click()
  await expect(
    details
      .locator('dl > div')
      .filter({ hasText: 'Компенсация Ci' })
      .locator('dd'),
  ).toHaveText('+0,1')
  const standings = (await get('directory')).events.find(
    (e) => e.id === cup.id,
  ).standings
  expect(standings.find((r) => r.playerId === account.id).points).toBe(0.4)
  expect(standings.map((row) => row.rank)).toEqual(places)
  const { Results } = await tournament('finish')
  expect(Results.map((row) => row.Rank)).toEqual(places)
  expect(Results.map((row) => row.PlayerID)).toEqual(
    standings.map((row) => row.playerId),
  )
  expect(Results.find((r) => r.PlayerID === account.id).Points).toBe(0.4)
  await page.goto(url)
  await expect(page.locator('.cup-overview')).toBeVisible()
  await expect(page.locator('.cup table')).toHaveCount(0)
  await expect(page.getByText('Последние игры')).toHaveCount(0)
  await page.goto(url + '/players')
  const participant = page.locator(
    '.dir-player-card[href="/players/' + alias + '"]',
  )
  await expect(participant.locator('.player-cover')).toHaveAttribute(
    'data-background',
    'north',
  )
  await page.goto(url + '/results')
  // Only the best move counts here, without the 0.1 Ci or stage factor 2.
  const awards = page.getByRole('region', { name: 'Номинации' })
  for (const award of ['mvp', 'civilian']) {
    const winner = awards.locator('[data-award=' + award + '] a')
    await expect(winner).toHaveAttribute('href', '/players/' + alias)
    await expect(winner.locator('b')).toHaveText('+0,1')
  }
  await page.getByRole('button', { name: 'Как распределяются места' }).click()
  await expect(page.locator('.info-popup')).toContainText('жребий')
  await page.keyboard.press('Escape')
  await expect(
    page.locator('.cup .dir-table tbody tr td:first-child'),
  ).toHaveText(places.map(String))
  await expect(
    page.getByRole('columnheader', { name: 'Ci', exact: true }),
  ).toBeVisible()
  const styledPlayer = page
    .locator('td.player-strip')
    .filter({ has: page.locator('a[href="/players/' + alias + '"]') })
  await expect(styledPlayer).toHaveAttribute('data-background', 'north')
  await page
    .getByRole('columnheader', { name: 'Игрок' })
    .getByRole('button')
    .click()
  await expect(styledPlayer).toHaveAttribute('data-background', 'north')
  await expect(styledPlayer.locator('[data-nick]')).toHaveAttribute(
    'data-nick',
    'mint',
  )
})
