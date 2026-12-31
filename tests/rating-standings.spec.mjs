import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'

test('rating totals, weighted score and penalties across scoring methods', async ({
  page,
}) => {
  const alias = 'r1_' + randomUUID().slice(0, 8)
  const post = async (path, data) => {
    const response = await page.request.post('/api/v1/' + path, { data })
    expect(response.status(), path).toBe(200)
    return response.json()
  }
  const name = 'СеверноеСияние'
  await post('auth', {
    action: 'register',
    alias,
    name,
    email: alias + '@example.com',
    password: randomUUID(),
  })
  await post('clubs', { alias, name: 'Клуб' })
  const { data: account } = await (
    await page.request.get('/api/v1/account')
  ).json()
  for (const [method, score] of [
    ['sum', '1,21'],
    ['weighted', '0,61'],
    ['average', '0,605'],
  ]) {
    const { id: eventId } = await post('events', {
      clubId: account.clubId,
      kind: 'ratings',
      name: alias + method,
      method,
    })
    for (const outcome of ['civilian', 'mafia']) {
      let { game } = await post('games', { eventId })
      const commands = [
        { type: 'rename', name, id: 1, playerId: account.id },
        ...(outcome === 'civilian'
          ? [{ type: 'score', field: 'bonus', numberValue: 0.51, id: 1 }]
          : [
              { type: 'score', field: 'penalty', numberValue: 0.1, id: 1 },
              { type: 'score', field: 'technical', numberValue: 0.2, id: 1 },
            ]),
        { type: 'outcome', textValue: outcome },
      ]
      for (const command of commands) {
        game = (
          await post('games/' + game.id + '/commands', {
            revision: game.revision,
            command,
          })
        ).game
      }
    }
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto('/ratings/' + eventId)
    const table = page.getByRole('table', { name: 'Таблица' })
    const awards = page.getByRole('region', { name: 'Номинации' })
    await expect(awards.locator('[data-award]')).toHaveCount(5)
    await expect(awards.locator('[data-award=mvp] b')).toHaveText('+0,21')
    await expect(awards.locator('[data-award=civilian] b')).toHaveText('+0,21')
    await expect(awards.locator('[data-award=mafia] a')).toHaveCount(0)
    const cells = table.locator('tbody td')
    await expect(cells).toHaveText([
      '01',
      new RegExp(name),
      '2',
      '1',
      '50%',
      '+0,51',
      '−0,3',
      '0',
      '0,605',
      '1,21',
      '0,61',
    ])
    const backgroundOffset = await cells.nth(1).evaluate((cell) => {
      const width = getComputedStyle(cell, '::before').width
      return Math.abs(parseFloat(width) - cell.clientWidth)
    })
    expect(backgroundOffset).toBeLessThan(1)
    await expect(table.locator('td[data-scored="true"]')).toHaveText(score)
    await expect(
      page.getByRole('button', { name: /^(Кратко|Подробнее)$/ }),
    ).toHaveCount(0)
    await expect(table.getByRole('button')).toHaveCount(0)
    await expect(table.getByRole('columnheader', { name: 'ЛХ' })).toBeVisible()
    await page.setViewportSize({ width: 320, height: 800 })
    await table.evaluate((el) => {
      const viewport = el.parentElement
      viewport.scrollLeft = viewport.scrollWidth
    })
    await expect(cells.nth(1)).toBeInViewport()
    await expect(cells.last()).toBeInViewport()
    const nameCell = await cells.nth(1).boundingBox()
    const sumCell = await cells.nth(9).boundingBox()
    expect(nameCell.x + nameCell.width).toBeLessThanOrEqual(sumCell.x + 1)
    await expect(
      table.getByRole('columnheader', { name: 'Штрафы' }),
    ).toBeVisible()
  }
})
