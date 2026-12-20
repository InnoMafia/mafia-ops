import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'

test('email login, applications and separate tournament roles', async ({
  browser,
  page,
  baseURL,
}) => {
  test.setTimeout(90000)
  const suffix = randomUUID().slice(0, 8)
  const alias = 'team_' + suffix
  const email = alias + '@example.com'
  const password = randomUUID()
  const judge = await browser.newContext({ baseURL })
  const operator = await browser.newContext({ baseURL })
  const guest = await browser.newContext({ baseURL })
  async function post(api, path, data, code = 200) {
    const res = await api.post('/api/v1/' + path, { data })
    expect(res.status(), path).toBe(code)
    return res.json()
  }
  async function account(api) {
    return (await (await api.get('/api/v1/account')).json()).data
  }
  const manager = page.request
  await page.goto('/register')
  await page.getByLabel('Электронная почта').fill(email)
  await page.getByLabel('Пароль', { exact: true }).fill(password)
  await page.getByLabel('Ник', { exact: true }).fill('Игрок')
  await page.getByLabel('Публичный alias').fill(alias)
  await page.getByRole('button', { name: 'Зарегистрироваться' }).click()
  await expect(page).toHaveURL(baseURL + '/players/' + alias)
  await page.getByRole('button', { name: 'Выйти' }).click()
  await expect(page).toHaveURL(baseURL + '/')
  await page.goto('/login')
  await page.getByLabel('Электронная почта').fill(email.toUpperCase())
  await page.getByLabel('Пароль', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Войти' }).click()
  await expect(page.getByRole('link', { name: '@' + alias })).toBeVisible()
  await post(manager, 'clubs', { name: 'Тестовый клуб', alias })
  const clubId = Object.keys((await account(manager)).clubs)[0]
  const ids = [(await account(manager)).id]
  for (let i = 1; i < 10; i++) {
    const api =
      i === 1 ? judge.request : i === 2 ? operator.request : guest.request
    await post(api, 'auth', {
      action: 'register',
      alias: alias + i,
      name: 'Игрок ' + i,
      email: alias + i + '@example.com',
      password,
    })
    ids.push((await account(api)).id)
  }
  await post(guest.request, 'auth', { action: 'logout' })
  const image =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  for (const [scope, target] of [
    ['club', clubId],
    ['player', ids[0]],
  ]) {
    await post(operator.request, 'images', { scope, target, image }, 403)
    await post(manager, 'images', { scope, target, image })
    const version = (await account(manager)).images[scope + ':' + target]
    const img = await guest.request.get('/api/v1/images/' + version)
    expect(img.headers()['content-type']).toBe('image/jpeg')
  }
  await post(judge.request, 'access', {
    action: 'apply',
    scope: 'club',
    target: clubId,
  })
  await post(manager, 'access', {
    action: 'accept',
    scope: 'club',
    target: clubId,
    playerId: ids[1],
  })
  expect((await account(judge.request)).clubId).toBe(clubId)
  const event = { name: 'Кубок', clubId, kind: 'tournaments', method: 'sum' }
  const { id } = await post(manager, 'events', event)
  const other = await post(manager, 'events', event)
  const scope = { scope: 'tournament', target: id }
  await post(operator.request, 'access', { ...scope, action: 'apply' })
  await post(manager, 'access', {
    ...scope,
    action: 'accept',
    playerId: ids[2],
  })
  await post(manager, 'access', {
    ...scope,
    action: 'grant',
    playerId: ids[1],
    role: 'judge',
  })
  await post(manager, 'access', {
    ...scope,
    action: 'grant',
    playerId: ids[2],
    role: 'operator',
  })
  for (const key of [id, other.id])
    await post(manager, 'events/' + key + '/rounds', {
      round: 1,
      playerIds: ids,
    })
  const { games } = await (await manager.get('/api/v1/games')).json()
  const game = games.find((g) => g.eventId === id)
  const otherGame = games.find((g) => g.eventId === other.id)
  const path = '/api/v1/games/' + game.id
  expect((await judge.request.get(path)).status()).toBe(200)
  expect(
    (await judge.request.get('/api/v1/games/' + otherGame.id)).status(),
  ).toBe(403)
  expect((await operator.request.get(path)).status()).toBe(403)
  await post(manager, 'events/' + id + '/rounds', {
    round: 2,
    playerIds: [...ids].reverse(),
  })
  const updated = await (await manager.get('/api/v1/games')).json()
  const next = updated.games.find((g) => g.eventId === id && g.round === 2)
  const consolePage = await judge.newPage()
  await consolePage.goto('/judge/' + next.id)
  const nick = consolePage.getByLabel('Ник игрока 1', { exact: true })
  await expect(nick).toHaveValue('Игрок 9')
  await consolePage.getByRole('button', { name: 'Из прошлой игры' }).click()
  await consolePage.getByRole('button', { name: 'Перенести' }).click()
  await expect(nick).toHaveValue('Игрок')
  await consolePage.reload()
  await expect(nick).toHaveValue('Игрок')
  await post(judge.request, 'studio', { eventId: id, action: 'read' }, 403)
  await post(
    operator.request,
    'studio',
    { eventId: other.id, action: 'read' },
    403,
  )
  const studio = await operator.newPage()
  await studio.goto('/tournaments/' + id + '/operator')
  await expect(studio.getByText('HUD скрыт')).toBeVisible()
  await expect(studio.locator('.studio-screen article')).toHaveCount(10)
  await studio.getByRole('button', { name: 'В эфир' }).click()
  await expect(studio.locator('.studio-screen article')).toHaveCount(20)
  const url = await studio.getByLabel('Адрес OBS').inputValue()
  const obs = await guest.newPage()
  await obs.goto(url)
  await expect(obs.locator('article')).toHaveCount(10)
  const token = new URL(url).hash.slice(1)
  const { data } = await post(guest.request, 'broadcast', { token })
  expect(Object.keys(data.players[0]).sort()).toEqual([
    'avatar',
    'fouls',
    'name',
    'place',
    'status',
  ])
  await post(manager, 'access', {
    ...scope,
    action: 'revoke',
    playerId: ids[2],
    role: 'operator',
  })
  await post(guest.request, 'broadcast', { token }, 404)
  await expect(obs.locator('article')).toHaveCount(0)
  await Promise.all([judge.close(), operator.close(), guest.close()])
})
