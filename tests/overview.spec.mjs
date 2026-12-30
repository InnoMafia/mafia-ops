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
  const plain = async (selector) => {
    const panel = page.locator(selector)
    await expect(panel).toBeVisible()
    await expect(panel).toHaveCSS('background-image', 'none')
    expect(
      await panel.evaluate(
        (el) => getComputedStyle(el, '::before').backgroundImage,
      ),
    ).toBe('none')
  }
  await plain('.profile-id')
  await plain('.profile-id .player-cover')
  await expect(page.locator('.profile-id .elo-card')).toBeVisible()
  await expect(page.locator('.profile-id')).toHaveCSS('align-items', 'stretch')
  await hint('Как считается Elo')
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
  await page.goto('/clubs')
  await expect(page.getByRole('heading', { name: 'Ваш клуб' })).toHaveCount(0)
  await post('clubs', {
    alias,
    name: 'Клуб',
    city: 'Пермь',
    address: 'ул. Ленина, 10',
    description: 'Одна\nДве\nТри\nЧетыре',
  })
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
  await page.goto(club + '/settings')
  await expect(page.getByRole('button', { name: 'Контакты' })).toHaveCount(0)
  await expect(page.getByLabel('Описание')).toBeVisible()
  await expect(page.getByLabel('Адрес')).toHaveValue('ул. Ленина, 10')
  await page.getByLabel('Telegram').fill('https://t.me/example')
  await page.getByLabel('ВКонтакте').fill('https://vk.com/example')
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await page.waitForURL('**' + club)
  await expect(page.locator('.club-social a')).toHaveCount(2)
  await plain('.profile-id')
  for (const path of ['/', '/clubs']) {
    await page.goto(path)
    await plain('.home-club')
    if (path === '/clubs')
      await expect(
        page.getByRole('heading', { name: 'Ваш клуб' }),
      ).toBeVisible()
  }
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
    await expect(card.locator('.player-aliases')).toHaveText(
      '@' + alias + ' состоит в @' + alias,
    )
    await expect(card.locator('.elo-card')).toBeVisible()
    await plain('.dir-player-card[href="' + profile + '"] .player-cover')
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
  const header = page.locator('.profile-id')
  const count = header.getByRole('img', { name: '1 игрок' })
  await expect(count).toHaveText('1')
  await expect(count.locator('svg')).toBeVisible()
  expect(
    await count.evaluate((el) => getComputedStyle(el, '::before').content),
  ).toBe('none')
  const address = header.getByRole('link', { name: 'Пермь, ул. Ленина, 10' })
  await expect(address).toHaveAttribute(
    'href',
    'https://yandex.ru/maps/?text=' +
      encodeURIComponent('Пермь, ул. Ленина, 10'),
  )
  await header.getByRole('button', { name: 'Ещё' }).click()
  await header.getByRole('button', { name: 'Свернуть' }).click()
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
  await expect(page.getByText('Игры клуба')).toHaveCount(0)
  await page.goto(url + '/team')
  await hint('Где изменить права')
  const changeStatus = async (label, next) => {
    page.once('dialog', (dialog) => dialog.accept())
    await page.getByRole('button', { name: label, exact: true }).click()
    await expect(
      page.getByRole('button', { name: next, exact: true }),
    ).toBeVisible()
  }
  await page.goto(url + '/settings')
  await changeStatus('Завершить рейтинг', 'Возобновить рейтинг')
  await changeStatus('Возобновить рейтинг', 'Завершить рейтинг')
  await changeStatus('Завершить рейтинг', 'Возобновить рейтинг')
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
  await expect(page.locator('.cup-overview')).toContainText('Отбор')
  await expect(page.locator('.cup-intro')).toHaveCount(0)
  await page.goto('/tournaments')
  const freeCard = page.locator('.tournament-card[href="/' + cupPath + '"]')
  await expect(freeCard).toBeVisible()
  await expect(freeCard.locator('.tournament-fee')).toHaveCount(0)
  await page.goto('/' + cupPath + '/settings')
  const description = 'Сбор в холле.\nНачало в 11 утра.'
  await page.getByLabel('Описание турнира').fill(description)
  await expect(page.getByLabel('Регион')).toHaveCount(0)
  await expect(page.getByLabel('Социальная сеть')).toHaveCount(0)
  const tournamentPage = 'https://example.com/cup'
  await page.getByLabel('Страница турнира').fill(tournamentPage)
  await page.getByLabel('Взнос', { exact: true }).fill('1500')
  await page.getByLabel('Валюта').fill('RUB')
  await expect(page.getByRole('button', { name: 'Место и дата' })).toHaveCount(
    0,
  )
  await expect(
    page.getByRole('button', { name: 'Завершить турнир' }),
  ).toHaveCount(0)
  await page.getByLabel('Дата начала').fill('2027-01-31')
  await page.getByLabel('Дней').fill('2')
  await page.getByLabel('Город').fill('Пермь')
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(page.getByText('Изменения сохранены')).toBeVisible()
  await page.goto('/' + cupPath + '/manage')
  await page.getByRole('button', { name: 'Итоги', exact: true }).click()
  await changeStatus('Завершить турнир', 'Возобновить турнир')
  await page.reload()
  await changeStatus('Возобновить турнир', 'Завершить турнир')
  const guest = await browser.newPage({
    baseURL,
    viewport: { width: 375, height: 812 },
  })
  try {
    for (const path of ['/tournaments', club, club + '/tournaments']) {
      await guest.goto(path)
      const card = guest.locator('.tournament-card[href="/' + cupPath + '"]')
      await expect(card).toBeVisible()
      await expect(card.locator('.event-title')).toContainText('Пермь')
      await expect(card.locator('.tournament-fee')).toHaveText('1 500 ₽')
      await expect(card.locator('.tournament-facts time')).toHaveAttribute(
        'datetime',
        '2027-01-31',
      )
      await expect(card.locator('.tournament-counts')).toContainText('1 тур')
      await expect(card.locator('.club-alias')).toHaveText('@' + alias)
    }
    await guest.goto('/' + cupPath)
    const overview = guest.locator('.cup-overview')
    await expect(overview.locator('.cup-intro p')).toHaveText(description)
    await expect(overview).toContainText(/31 января.*1 февраля 2027/)
    await expect(overview).toContainText('Пермь')
    await expect(overview).toContainText('1 500 ₽')
    await expect(
      overview.getByRole('link', { name: 'Страница турнира' }),
    ).toHaveAttribute('href', tournamentPage)
    await expect(overview.getByText('Последние игры')).toHaveCount(0)
    expect(
      await guest.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(375)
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
