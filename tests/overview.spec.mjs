import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'

test('compact overviews, hints and returning to a club after login', async ({
  page,
  browser,
  baseURL,
}) => {
  const alias = 'look_' + randomUUID().slice(0, 8)
  const user = {
    alias,
    name: 'Игрок',
    email: alias + '@example.com',
    password: randomUUID(),
  }
  const post = async (path, data) => {
    const response = await page.request.post('/api/v1/' + path, { data })
    expect(response.status(), path).toBe(200)
    return response.json()
  }
  const hint = async (label) => {
    await page.getByRole('button', { name: label }).click()
    await expect(page.locator('.info-popup')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.info-popup')).toHaveCount(0)
  }
  await post('auth', { action: 'register', ...user })
  const profile = '/players/' + alias
  await page.goto(profile)
  const rates = page.locator('.role-gauge b')
  await expect(rates).toHaveText(['0%', '0%', '0%', '0%'])
  await expect(page.locator('.role-gauge circle')).toHaveCount(4)
  await expect(page.locator('.profile-competitions, .role-record')).toHaveCount(
    0,
  )
  await expect(page.getByText('Без клуба')).toHaveCount(0)
  await page.goto(profile + '/settings')
  const input = page.getByLabel('Alias', { exact: true })
  await expect(input).toBeVisible()
  const message = page.getByText('Алиас можно менять раз в месяц.')
  await expect(message).toBeHidden()
  await input.focus()
  await expect(message).toBeVisible()
  await input.fill('@' + alias.toUpperCase())
  await expect(input).toHaveValue(alias)
  await post('clubs', { alias, name: 'Клуб', city: 'Пермь' })
  const { data } = await (await page.request.get('/api/v1/account')).json()
  const event = {
    clubId: data.clubId,
    name: alias,
    method: 'weighted',
    ciEnabled: true,
  }
  const rating = await post('events', { ...event, kind: 'ratings' })
  const url = '/ratings/' + rating.id
  const club = '/clubs/' + alias
  for (const path of ['/clubs', '/ratings', '/tournaments', url + '/games']) {
    await page.goto(path)
    await expect(page.getByRole('searchbox')).toHaveAttribute(
      'placeholder',
      'Поиск',
    )
  }
  for (const path of ['/players', club + '/players']) {
    await page.goto(path)
    const search = page.getByRole('searchbox', { name: 'Поиск игроков' })
    await expect(search).toHaveAttribute('placeholder', 'Поиск')
    const card = page.locator('a[href="' + profile + '"].dir-player-card')
    for (const text of [
      'ИГРОК',
      alias,
      '@' + alias.toUpperCase(),
      'игр @' + alias.slice(0, -1),
    ]) {
      await search.fill(text)
      await expect(card).toBeVisible()
    }
    await search.fill('missing_' + alias)
    await expect(card).toHaveCount(0)
    await page
      .getByRole('button', { name: 'Очистить поиск', exact: true })
      .first()
      .click()
    await expect(card).toBeVisible()
  }
  await page.goto('/ratings')
  await expect(page.locator('a[href="' + url + '"]')).toBeVisible()
  await expect(page.locator('a[href="' + url + '"] .event-stats')).toHaveCount(
    0,
  )
  await page.getByRole('button', { name: 'Создать рейтинг' }).click()
  await hint('Как начисляется Ci')
  await expect(page.locator('.dir-dialog[open]')).toBeVisible()
  await expect(page.locator('input[name=ciEnabled]')).not.toBeChecked()
  await page.goto(url)
  await expect(page.getByText('Пока нет результатов')).toBeVisible()
  await expect(page.getByText('Итоговая таблица', { exact: true })).toHaveCount(
    1,
  )
  await expect(
    page.getByText(/Компенсация Ci|Баллы × доля побед|Последние игры/),
  ).toHaveCount(0)
  await page.goto(club)
  await expect(page.locator('.club-meta')).toContainText('1 игрок')
  await expect(page.getByText('Игры клуба')).toHaveCount(0)
  await expect(page.locator('.club-event-counts')).toBeHidden()
  let { game } = await post('games', { eventId: rating.id })
  for (const command of [
    { type: 'rename', name: user.name, id: 1, playerId: data.id },
    { type: 'outcome', textValue: 'civilian' },
  ]) {
    game = (
      await post('games/' + game.id + '/commands', {
        revision: game.revision,
        command,
      })
    ).game
  }
  await page.goto(url)
  await page.getByRole('button', { name: 'Подробнее' }).click()
  await expect(page.getByRole('columnheader', { name: 'Ci' })).toBeVisible()
  await expect(page.getByText('Последние игры')).toHaveCount(0)
  await page.goto(profile)
  await expect(rates).toHaveText(['100%', '0%', '0%', '0%'])
  await expect(page.locator('.role-record')).toHaveCount(1)
  await expect(page.locator('.role-wins')).toContainText('1')
  await expect(page.locator('.profile-competitions .deck-panel')).toHaveCount(1)
  await expect(page.locator('.profile-clubs')).toContainText('Пермь')
  await expect(page.locator('.profile-clubs')).toContainText('1 игрок')
  await page.goto(club)
  await expect(page.locator('.club-event-counts svg')).toHaveCount(2)
  await page.goto(url + '/team')
  await hint('Где изменить права')
  await post('ratings/' + rating.id + '/status', { action: 'finish' })
  await page.goto('/ratings')
  await page.getByRole('button', { name: 'Архив', exact: true }).click()
  const archived = page.locator('a[href="' + url + '"]')
  await expect(archived).toBeVisible()
  await expect(archived.locator('.event-closed')).toHaveCount(0)
  await expect(archived.locator('.event-stats svg')).toHaveCount(2)
  const cup = await post('events', {
    ...event,
    kind: 'tournaments',
    method: 'sum',
  })
  const cupPath = 'tournaments/' + cup.id
  await post(cupPath, {
    action: 'stages',
    version: 0,
    data: { Stages: [{ Name: 'Отбор', Count: 10, Rounds: 1, Factor: 1 }] },
  })
  await page.goto('/' + cupPath + '/manage')
  await hint('Как проходят на следующую стадию')
  await page.getByRole('button', { name: 'Судьи и пары' }).click()
  await hint('Как назначаются судьи')
  await page.getByRole('button', { name: 'Рассадка', exact: true }).click()
  await hint('Как формируется рассадка')
  await page.goto('/' + cupPath)
  const heading = page.locator('.profile-head .profile-id')
  await expect(heading.locator('h1')).toHaveText(event.name)
  await expect(heading.locator('.event-mark')).toBeVisible()
  await expect(heading.locator('.club-meta')).toHaveCount(0)
  const guest = await browser.newPage({
    baseURL,
    viewport: { width: 375, height: 812 },
  })
  try {
    await guest.goto(club)
    await guest.getByRole('link', { name: 'Вступить' }).click()
    await guest.getByLabel('Электронная почта').fill(user.email)
    await guest.getByLabel('Пароль', { exact: true }).fill(user.password)
    await guest.getByRole('button', { name: 'Войти' }).click()
    await expect(guest).toHaveURL(baseURL + club)
  } finally {
    await guest.close()
  }
})
