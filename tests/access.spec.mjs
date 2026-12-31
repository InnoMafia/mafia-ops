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
  await page.getByRole('button', { name: 'Далее' }).click()
  const nickname = page.getByLabel('Ник', { exact: true })
  const handle = page.getByLabel('Алиас', { exact: true })
  await expect(nickname).toHaveAttribute('placeholder', 'Ваш ник')
  await expect(handle).toHaveAttribute('placeholder', 'username')
  await nickname.fill('Игрок')
  await handle.fill('@' + alias.toUpperCase())
  await expect(handle).toHaveValue(alias)
  await page.getByRole('button', { name: 'Создать аккаунт' }).click()
  await expect(page).toHaveURL(baseURL + '/players/' + alias)
  await page.getByRole('button', { name: 'Меню аккаунта' }).click()
  await page.getByRole('button', { name: 'Выйти' }).click()
  await expect(page).toHaveURL(baseURL + '/')
  await page.goto('/login')
  await page.getByLabel('Электронная почта').fill(email.toUpperCase())
  await page.getByLabel('Пароль', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Войти' }).click()
  await expect(
    page.getByRole('button', { name: 'Меню аккаунта' }),
  ).toHaveAttribute('title', '@' + alias)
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
  await post(operator.request, 'access', { ...scope, action: 'apply' }, 400)
  await post(
    manager,
    'access',
    {
      ...scope,
      action: 'accept',
      playerId: ids[2],
    },
    400,
  )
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
  // Published seating can only be changed through tournament management.
  for (const name of ['Из прошлой игры', 'Перемешать'])
    await expect(consolePage.getByRole('button', { name })).toHaveCount(0)
  await post(
    judge.request,
    'games/' + next.id + '/commands',
    {
      revision: next.revision,
      command: { type: 'copySeating', confirmed: true },
    },
    403,
  )
  await consolePage.reload()
  await expect(nick).toHaveValue('Игрок 9')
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
  await expect(
    studio.frameLocator('iframe[title="Предпросмотр HUD"]').locator('article'),
  ).toHaveCount(10)
  await studio.getByRole('button', { name: 'В эфир' }).click()
  await expect(
    studio.frameLocator('iframe[title="Эфир HUD"]').locator('article'),
  ).toHaveCount(10)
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
  // A separate physical table must not replace the programme feed.
  const table = { eventId: id, channel: 1, gameId: game.id }
  const submit = (action, scene, settings, code = 200) =>
    post(
      operator.request,
      'studio',
      { ...table, action, scene, settings },
      code,
    )
  await post(
    operator.request,
    'games/' + game.id + '/clock',
    { speaker: 1, remainingMs: 60000, running: true },
    403,
  )
  await post(judge.request, 'games/' + game.id + '/clock', {
    speaker: 1,
    remainingMs: 60000,
    running: true,
  })
  await submit('take', 'victory', undefined, 400)
  await post(
    operator.request,
    'studio',
    { ...table, channel: 2, action: 'take', scene: 'table' },
    400,
  )
  const hall = (await submit('take', 'table')).data
  expect(hall.token).not.toBe(token)
  expect(hall.clock.speaker).toBe(1)
  let revision = game.revision
  const send = async (command) => {
    const updated = await post(
      judge.request,
      'games/' + game.id + '/commands',
      { revision, command },
    )
    revision = updated.game.revision
  }
  await send({ type: 'role', role: 'don', id: 2 })
  await send({ type: 'role', role: 'mafia', id: 4 })
  await send({ type: 'role', role: 'sheriff', id: 6 })
  await send({ type: 'foul', delta: 1, id: 3 })
  await send({ type: 'night', index: 0, field: 'don', id: 6 })
  await send({ type: 'notes', notes: 'private-notes' })
  const read = async (token) =>
    (await post(guest.request, 'broadcast', { token })).data
  const publicFrame = await read(hall.token)
  expect(publicFrame.players[1]).not.toHaveProperty('role')
  expect(publicFrame).not.toHaveProperty('nights')
  expect(JSON.stringify(publicFrame)).not.toContain('private-notes')
  await studio.getByLabel('Источник OBS').selectOption('1')
  await expect(studio.getByLabel('Адрес OBS')).toHaveValue(
    new RegExp(hall.token + '$'),
  )
  await studio.getByRole('button', { name: 'Настройки HUD' }).click()
  await studio.getByLabel('Режим HUD').selectOption('audience')
  await studio.getByLabel('Автопереключение').check()
  await studio.getByRole('button', { name: 'Сохранить настройки' }).click()
  await expect(studio.getByLabel('Адрес OBS')).not.toHaveValue(
    new RegExp(hall.token + '$'),
  )
  const stream = await studio.getByLabel('Адрес OBS').inputValue()
  await post(guest.request, 'broadcast', { token: hall.token }, 404)
  const viewer = await guest.newPage()
  await viewer.goto(stream)
  await expect(viewer.locator('.r-don .badge img')).toHaveAttribute(
    'src',
    '/hud/don.svg',
  )
  await expect(viewer.locator('.nights.on')).toBeVisible()
  await expect(viewer.locator('.fc.on')).toHaveText('1')
  await expect(viewer.locator('.spk.on')).toBeVisible()
  await send({ type: 'outcome', textValue: 'mafia' })
  await expect(viewer.locator('.sc-win .win span')).toHaveText('ПОБЕДА МАФИИ')
  await expect(viewer.locator('.winner')).toHaveCount(2)
  await submit('take', 'result')
  await expect(viewer.locator('.sc-res .rr:not(.hd)')).toHaveCount(10)
  await expect(viewer.locator('.rr.hd')).toContainText('Баллы')
  await expect(viewer.locator('.rr.hd .role')).toHaveText('Роль')
  await expect(viewer.locator('.rr .role img')).toHaveCount(10)
  await expect(viewer.locator('.rr .role img[alt="Мирный"]')).toHaveCount(7)
  await expect(viewer.locator('.rr .role img[alt="Дон"]')).toHaveCount(1)
  await expect(viewer.locator('.rr .ch')).toHaveCount(10)
  await expect(viewer.locator('.rr .ch').first()).toHaveCSS(
    'background-color',
    'rgba(0, 0, 0, 0)',
  )
  await expect(viewer.locator('.info .g')).toBeHidden()
  await expect(viewer.locator('.rr .zero').first()).toHaveText('–')
  await submit('take', 'standings')
  await expect(viewer.locator('.info .g')).toHaveText('Турнирная таблица')
  await expect(viewer.locator('.rr .pl')).toHaveCount(10)
  await submit('take', 'table')
  await post(judge.request, 'games/' + next.id + '/commands', {
    revision: next.revision,
    command: { type: 'role', role: 'mafia', id: 1 },
  })
  await expect(viewer.locator('.info .g')).toContainText('Тур 2')
  await expect(viewer.locator('.tile').first()).toHaveClass(/r-mafia/)
  await submit('take', 'result')
  await expect(viewer.locator('.sc-res .wn')).toHaveText('ПОБЕДА МАФИИ')
  await expect(viewer.locator('.info .g')).toBeHidden()
  const noPoints = (
    await submit('settings', 'result', {
      ...hall.settings,
      mode: 'audience',
      points: false,
    })
  ).data
  expect(noPoints.players[0]).not.toHaveProperty('points')
  await expect(viewer.locator('.rr.hd')).not.toContainText('Баллы')
  await submit('settings', 'result', { height: -1 }, 400)
  const cupPath = 'tournaments/' + id
  const { data: cup } = await post(manager, cupPath, { action: 'read' })
  await post(manager, cupPath, {
    action: 'visibility',
    version: cup.Version,
    data: { Settings: { Hidden: true } },
  })
  await expect(viewer.locator('article')).toHaveCount(0)
  await submit('take', 'standings', undefined, 400)
  expect((await read(new URL(stream).hash.slice(1))).scene).toBe('off')
  await submit('take', 'off')
  await expect(viewer.locator('article')).toHaveCount(0)
  expect((await read(token)).scene).toBe('off')
  const spectator = (await post(guest.request, cupPath, { action: 'read' }))
    .data
  expect(spectator.Results).toEqual(cup.Results)
  expect((await judge.request.get('/api/v1/games/' + game.id)).status()).toBe(
    403,
  )
  await post(judge.request, 'games/' + next.id + '/commands', {
    revision: (
      await (await judge.request.get('/api/v1/games/' + next.id)).json()
    ).game.revision,
    command: { type: 'outcome', textValue: 'civilian' },
  })
  const liveCup = (await post(manager, cupPath, { action: 'read' })).data
  expect(liveCup.Results).not.toEqual(cup.Results)
  for (const client of [guest.request, judge.request, operator.request]) {
    expect(
      (await post(client, cupPath, { action: 'read' })).data.Results,
    ).toEqual(cup.Results)
    const feed = await (await client.get('/api/v1/games')).json()
    expect(feed.games.some((g) => g.eventId === id)).toBe(false)
  }
  await post(manager, cupPath, {
    action: 'visibility',
    version: liveCup.Version,
    data: { Settings: { Hidden: false } },
  })
  expect(
    (await post(guest.request, cupPath, { action: 'read' })).data.Results,
  ).toEqual(liveCup.Results)
  await viewer.close()
  await post(manager, 'access', {
    ...scope,
    action: 'revoke',
    playerId: ids[2],
    role: 'operator',
  })
  await post(guest.request, 'broadcast', { token }, 404)
  await expect(obs.locator('article')).toHaveCount(0)
  // The configurable permissions screen uses assign/unassign, not legacy roles.
  const grant = {
    ...scope,
    playerId: ids[2],
    role: 'Оператор',
    permissions: ['broadcast'],
  }
  await post(manager, 'access', { ...grant, action: 'assign' })
  const channel = await post(operator.request, 'studio', {
    eventId: id,
    action: 'read',
  })
  const fresh = channel.data.token
  expect(fresh).toBeTruthy()
  expect(fresh).not.toBe(token)
  await post(guest.request, 'broadcast', { token: fresh })
  await post(manager, 'access', { ...grant, action: 'unassign' })
  await post(guest.request, 'broadcast', { token: fresh }, 404)
  await Promise.all([judge.close(), operator.close(), guest.close()])
})
