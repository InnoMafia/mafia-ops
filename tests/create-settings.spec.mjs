import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'

test('create club, rating and tournament with logos and settings in one submission', async ({
  page,
}) => {
  const alias = 'form_' + randomUUID().slice(0, 8)
  const get = async (path) => (await page.request.get('/api/v1/' + path)).json()
  const post = async (path, data) =>
    page.request.post('/api/v1/' + path, { data })
  expect(
    (
      await post('auth', {
        action: 'register',
        alias,
        name: 'Игрок',
        email: alias + '@example.com',
        password: randomUUID(),
      })
    ).ok(),
  ).toBe(true)
  const dialog = page.getByRole('dialog')
  const field = (name) => dialog.locator('[name="' + name + '"]')
  const open = async (path, name) => {
    await page.goto('/' + path)
    await page.getByRole('button', { name, exact: true }).first().click()
    await expect(dialog).toBeVisible()
    await field('name').fill(alias)
  }
  const submit = async (name, path) => {
    const buffer = await page.screenshot({
      clip: { x: 0, y: 0, width: 30, height: 30 },
    })
    await dialog
      .locator('input[type=file]')
      .setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer })
    await expect(dialog.locator('canvas')).toBeVisible()
    await dialog.getByRole('button', { name, exact: true }).click()
    await expect(page).toHaveURL(new RegExp('/' + path + '/[^/]+$'))
    const { data } = await get('account')
    const id = path === 'clubs' ? data.clubId : page.url().split('/').pop()
    expect(data.images[path.slice(0, -1) + ':' + id]).toBeTruthy()
    return id
  }
  await open('clubs', 'Создать клуб')
  await field('alias').fill(alias)
  await field('city').fill('Казань')
  await field('description').fill('Игровой клуб')
  await field('address').fill('Тестовая 10')
  await field('telegram').fill('https://t.me/' + alias)
  await field('vk').fill('https://vk.com/' + alias)
  const clubId = await submit('Создать клуб', 'clubs')
  expect(
    (await get('directory')).clubs.find((c) => c.id === clubId),
  ).toMatchObject({
    alias,
    city: 'Казань',
    description: 'Игровой клуб',
    address: 'Тестовая 10',
    telegram: 'https://t.me/' + alias,
    vk: 'https://vk.com/' + alias,
  })
  await open('ratings', 'Создать рейтинг')
  await field('ciEnabled').check()
  await field('method').selectOption('average')
  const ratingId = await submit('Создать рейтинг', 'ratings')
  expect(
    (await get('directory')).events.find((e) => e.id === ratingId),
  ).toMatchObject({ clubId, ciEnabled: true, method: 'average' })
  const { data: account } = await get('account')
  const draft = { clubId, name: alias, kind: 'tournaments', method: 'sum' }
  for (const invalid of [
    { tournamentSettings: { Days: 0 } },
    { tournamentSettings: { Days: 2, Head: 'missing' } },
    { logo: 'YmFk' },
  ]) {
    expect((await post('events', { ...draft, ...invalid })).ok()).toBe(false)
  }
  expect(
    (await get('directory')).events.filter((e) => e.clubId === clubId),
  ).toHaveLength(1)
  await page.setViewportSize({ width: 375, height: 812 })
  await open('tournaments', 'Создать турнир')
  await field('Teams').check()
  await dialog.getByRole('button', { name: 'Закрыть' }).click()
  await expect(dialog).toBeHidden()
  await page
    .getByRole('button', { name: 'Создать турнир', exact: true })
    .first()
    .click()
  await expect(field('Teams')).not.toBeChecked()
  await field('name').fill(alias)
  const values = {
    Description: 'Кубок клуба',
    Date: '2027-06-11',
    Days: 2,
    Country: 'Россия',
    City: 'Казань',
    Address: 'Тестовая 10',
    Cost: 1200.5,
    Currency: 'RUB',
    Capacity: 50,
    Series: 'Лига',
    SeriesStage: 'Финал',
    Social: 'https://example.com/cup',
  }
  for (const [k, v] of Object.entries(values)) await field(k).fill(String(v))
  await field('Head').selectOption(account.id)
  for (const name of ['Teams', 'Hidden', 'Test', 'Private', 'ciEnabled'])
    await field(name).check()
  await dialog.locator('summary').click()
  await field('Stream').fill('https://example.com/live')
  await dialog.getByRole('button', { name: 'Эфир стола' }).click()
  await dialog
    .locator('.stream-row input[type=url]')
    .fill('https://example.com/table')
  expect(
    await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1)
  const id = await submit('Создать турнир', 'tournaments')
  const { data } = await (
    await post('tournaments/' + id, { action: 'read' })
  ).json()
  expect(data.Settings).toMatchObject({
    ...values,
    Head: account.id,
    CiEnabled: true,
    Teams: true,
    Hidden: true,
    Private: true,
    Test: true,
    Stream: 'https://example.com/live',
    Streams: [{ Day: 1, Table: 1, URL: 'https://example.com/table' }],
  })
  await page.goto('/tournaments/' + id + '/settings')
  await expect(page.getByLabel('Заморозить таблицу')).toBeChecked()
  await expect(page.getByLabel('Описание турнира')).toHaveValue(
    values.Description,
  )
})
