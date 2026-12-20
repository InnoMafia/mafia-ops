import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'

test('club and rating judges, external tournament organizer, revocation', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(90000)
  const member = await browser.newContext({ baseURL })
  const guest = await browser.newContext({ baseURL })
  const organizer = await browser.newContext({ baseURL })
  const root = page.request
  const alias = 'roles_' + randomUUID().slice(0, 8)
  const account = async (api) =>
    (await (await api.get('/api/v1/account')).json()).data
  const post = async (api, path, data, status = 200) => {
    const response = await api.post('/api/v1/' + path, { data })
    expect(response.status(), path).toBe(status)
    return response.json()
  }
  const people = []
  const extras = await browser.newContext({ baseURL })
  for (let i = 0; i < 10; i++) {
    const api =
      [root, member.request, guest.request, organizer.request][i] ??
      extras.request
    const nick = alias + i
    await post(api, 'auth', {
      action: 'register',
      name: nick,
      alias: nick,
      email: nick + '@example.com',
      password: randomUUID(),
    })
    people.push((await account(api)).id)
  }
  const playerId = people[1]
  await post(root, 'clubs', { name: 'Клуб', alias })
  const clubId = (await account(root)).clubId
  const club = { scope: 'club', target: clubId }
  const config = { clubId, kind: 'ratings', method: 'sum', name: 'Рейтинг' }
  const rating = (await post(root, 'events', config)).id
  const tournament = { ...config, kind: 'tournaments' }
  const cup = (await post(root, 'events', tournament)).id
  const another = (await post(root, 'events', tournament)).id
  const grant = async (path, summary, role, person) => {
    await page.goto(path)
    const panel = page
      .locator('details')
      .filter({ has: page.locator('summary', { hasText: summary }) })
    await page
      .getByRole('link', {
        name: role === 'Организаторы' ? 'Команда турнира' : 'Назначить судью',
      })
      .click()
    await expect(panel).toHaveAttribute('open', '')
    const area = panel.getByRole('region', { name: role, exact: true })
    await area.getByRole('combobox').selectOption(people[person])
    await area.getByRole('button', { name: 'Назначить' }).click()
    await expect(
      area.getByText('@' + alias + person, { exact: false }),
    ).toBeVisible()
  }
  await post(
    root,
    'access',
    { ...club, action: 'grant', role: 'judge', playerId: people[2] },
    400,
  )
  await post(member.request, 'access', { ...club, action: 'apply' })
  await post(root, 'access', { ...club, action: 'accept', playerId })
  await grant('/clubs/' + alias, 'Судьи клуба', 'Судьи', 1)
  const memberPage = await member.newPage()
  await memberPage.goto('/clubs/' + alias + '/ratings')
  await expect(
    memberPage.getByRole('button', { name: 'Создать рейтинг' }),
  ).toBeVisible()
  await post(root, 'access', {
    ...club,
    action: 'revoke',
    role: 'judge',
    playerId,
  })
  await post(member.request, 'games', { eventId: rating }, 403)
  await post(root, 'access', {
    ...club,
    action: 'grant',
    role: 'judge',
    playerId,
  })
  const later = (await post(member.request, 'events', config)).id
  const game = (await post(member.request, 'games', { eventId: rating })).game
  await post(member.request, 'games', { eventId: later })
  await post(member.request, 'events', tournament, 403)
  await post(
    member.request,
    'access',
    {
      scope: 'rating',
      target: rating,
      action: 'grant',
      role: 'judge',
      playerId: people[2],
    },
    403,
  )
  await grant('/ratings/' + rating, 'Судьи рейтинга', 'Судьи', 2)
  expect((await account(guest.request)).clubId).toBe('')
  const guestPage = await guest.newPage()
  await guestPage.goto('/ratings/' + rating)
  await expect(
    guestPage.getByRole('button', { name: 'Создать игру' }),
  ).toBeVisible()
  await post(guest.request, 'games/' + game.id + '/commands', {
    revision: game.revision,
    command: { type: 'rename', name: 'Игрок', id: 1 },
  })
  await post(guest.request, 'games', { eventId: later }, 403)
  await post(guest.request, 'events', config, 403)
  await grant('/tournaments/' + cup, 'Команда турнира', 'Организаторы', 3)
  const op = organizer.request
  expect((await account(op)).clubId).toBe('')
  const opPage = await organizer.newPage()
  await opPage.goto('/tournaments/' + cup)
  await expect(opPage.getByRole('link', { name: 'Рассадка' })).toBeVisible()
  await expect(
    opPage.getByRole('button', { name: 'Удалить турнир' }),
  ).toHaveCount(0)
  const target = { scope: 'tournament', target: cup }
  await post(guest.request, 'access', { ...target, action: 'apply' })
  await post(op, 'access', { ...target, action: 'accept', playerId: people[2] })
  await post(op, 'access', {
    ...target,
    action: 'grant',
    role: 'judge',
    playerId,
  })
  await post(op, 'access', {
    ...target,
    action: 'grant',
    role: 'operator',
    playerId: people[2],
  })
  await post(op, 'access', {
    ...target,
    action: 'revoke',
    role: 'operator',
    playerId: people[2],
  })
  await post(
    op,
    'access',
    { ...target, action: 'grant', role: 'organizer', playerId },
    403,
  )
  const round = { round: 1, playerIds: people }
  await post(op, 'events/' + cup + '/rounds', round)
  await post(op, 'events/' + another + '/rounds', round, 403)
  await post(op, 'studio', { eventId: cup, action: 'read' }, 403)
  expect((await op.delete('/api/v1/events/' + cup)).status()).toBe(403)
  await post(root, 'access', {
    scope: 'rating',
    target: rating,
    action: 'grant',
    role: 'judge',
    playerId,
  })
  await post(member.request, 'access', { ...club, action: 'leave' })
  await post(member.request, 'games', { eventId: rating })
  await post(member.request, 'games', { eventId: later }, 403)
  await post(member.request, 'events', config, 403)
  await page.reload()
  await expect(page.locator('#team')).toHaveAttribute('open', '')
  await page
    .locator('details')
    .filter({ hasText: 'Команда турнира' })
    .getByRole('region', { name: 'Организаторы' })
    .getByRole('button', { name: 'Снять' })
    .click()
  await expect(page.getByText('Команда турнира · 1')).toBeVisible()
  await post(op, 'events/' + cup + '/rounds', { ...round, round: 2 }, 403)
  await post(root, 'access', {
    scope: 'rating',
    target: rating,
    action: 'revoke',
    role: 'judge',
    playerId: people[2],
  })
  expect((await guest.request.get('/api/v1/games/' + game.id)).status()).toBe(
    403,
  )
  await Promise.all([
    extras.close(),
    member.close(),
    guest.close(),
    organizer.close(),
  ])
})
