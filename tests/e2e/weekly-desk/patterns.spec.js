const { test, expect } = require('./desk')
const { fit, nativeChart } = require('./visual')

test('形态按确认日回放，切周期、后退和返回均不留上一个标记', async ({ desk, page }) => {
  const { app, click, day, tab } = desk
  const symbol = '600098.SH'
  // Retain the installed API, chart and trading calendar. Supply a deterministic
  // VCP event since this fixture's last four weeks rise without contractions.
  await page.route('**/daily-patterns?*', async route => {
    const url = new URL(route.request().url())
    const res = await route.fetch()
    const json = await res.json()
    if (!json.symbol || json.symbol === symbol) {
      url.pathname = url.pathname.replace('daily-patterns', 'journey')
      url.searchParams.set('symbol', symbol)
      const { days } = await (await route.fetch({ url: url.href })).json()
      const recent = days.slice(-44).map(x => [x.day, x.close])
      const points = [-24, -18, -11, -6, -1].map(i => recent.at(i))
      const event = { kind: 'vcp', day, points, level: points[2][1], depths: [0.12, 0.06], dry: 0.75, volume: 1.8 }
      json.items = { [symbol]: { events: [event], recent, close: recent.at(-1)[1] } }
    }
    await route.fulfill({ response: res, json })
  })
  await page.reload({ waitUntil: 'domcontentloaded' })
  const board = app.locator('[data-pt-board] [data-kind=vcp]')
  await expect(board).toBeVisible({ timeout: 60000 })
  await board.click()
  await nativeChart(page)
  await expect(app.locator('.pt-leg')).toHaveCount(2)
  await expect(app.locator('.pt-proof')).toContainText('1.80 倍')
  await app.locator('[data-step="-1"]').click()
  await expect(app.locator('.pt-proof')).toHaveCount(0)
  await app.locator('[data-step="1"]').click()
  await expect(app.locator('.pt-proof')).toHaveCount(1)
  await click('endReplay')
  await tab(1)
  await board.click()
  await expect(app.locator('[data-a="endReplay"]')).toContainText('返回机会发现')
  await page.keyboard.press('Escape')
  await expect(board).toBeVisible()
  await tab(0)
  const field = app.locator('#dx-input')
  await field.fill('600098')
  await field.press('ArrowDown')
  await field.press('Enter')
  await app.locator('[data-pt-detail] [data-kind=vcp]').click()
  await nativeChart(page)
  const portal = page.locator('[slot=native-chart]')
  await portal.getByRole('button', { name: '周K', exact: true }).click()
  await nativeChart(page)
  await portal.getByRole('button', { name: '日K', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 900 })
  await fit(app)
  await click('endReplay')
  await expect(app.locator('.dx-report')).toBeAttached()
  await click('back')
  await expect(app.locator('.pt-proof')).toHaveCount(0)
})
