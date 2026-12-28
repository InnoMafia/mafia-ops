import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'

test('home sections and copying only seating within a rating', async ({
  page,
}) => {
  const post = async (path, data) => {
    const response = await page.request.post('/api/v1/' + path, { data })
    expect(response.ok(), path).toBeTruthy()
    return response.json()
  }
  const alias = 'seat_' + randomUUID().slice(0, 8)
  await post('auth', {
    action: 'register',
    alias,
    name: 'Судья',
    email: alias + '@example.com',
    password: randomUUID(),
  })
  await post('clubs', { name: 'Тест', alias })
  const { data } = await (await page.request.get('/api/v1/account')).json()
  const clubId = Object.keys(data.clubs)[0]
  const rating = { clubId, name: 'Рейтинг', kind: 'ratings', method: 'sum' }
  const { id } = await post('events', rating)
  const other = await post('events', rating)
  const first = (await post('games', { eventId: id })).game
  const change = async (game, command) =>
    (
      await post('games/' + game.id + '/commands', {
        revision: game.revision,
        command,
      })
    ).game
  const renamed = await change(first, { type: 'rename', id: 1, name: 'Гость' })
  await change(renamed, { type: 'role', id: 1, role: 'don' })
  const foreign = (await post('games', { eventId: other.id })).game
  await change(foreign, { type: 'rename', id: 1, name: 'Другой рейтинг' })
  await page.goto('/')
  await expect(
    page.getByRole('navigation', { name: 'Навигация' }).getByRole('link'),
  ).toHaveCount(4)
  await expect(
    page.getByRole('link', { name: 'Игры', exact: true }),
  ).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Создать игру' })).toHaveCount(
    0,
  )
  await page.goto('/ratings/' + id + '/games')
  await page.getByRole('button', { name: 'Создать игру' }).click()
  await page.getByRole('button', { name: 'Из прошлой игры' }).click()
  await expect(page.getByLabel('Ник игрока 1', { exact: true })).toHaveValue(
    'Гость',
  )
  // Overwriting an occupied rating table still requires explicit confirmation.
  await page.getByRole('button', { name: 'Из прошлой игры' }).click()
  await page.getByRole('button', { name: 'Перенести' }).click()
  await expect(page.getByRole('alertdialog')).toBeHidden()
  const current = page.url().split('/').pop()
  const result = await (
    await page.request.get('/api/v1/games/' + current)
  ).json()
  expect(result.game.state.players[0].role).toBe('civilian')
  expect(result.game.state.activityStarted).toBe(false)
})
