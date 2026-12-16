const { test, expect } = require('./desk')
const { fit, tableReady, measure } = require('./visual')

test('窄屏长行业名、图表与持仓导航不溢出', async ({ page, desk }) => {
  const { app, tab, capture } = desk
  for (const width of [1280, 940, 768, 390, 320]) {
    await page.setViewportSize({ width, height: width <= 390 ? 1450 : 1100 })
    await tab(0)
    const table = await tableReady(app)
    await fit(app)
    for (const row of await table.locator('.recap-row[data-source]').all()) {
      const m = await row.evaluate(measure)
      expect(m.intrudes, width + ' px ' + m.label).toBe(false)
      expect(m.padding, width + ' px ' + m.label).toBeGreaterThanOrEqual(11.5)
    }
    if (width === 390) await capture('mobile-table', table)
    await tab(1)
    await desk.click('short:picks')
    await expect(app.locator('.ws-row').first()).toBeVisible()
    await fit(app)
    await desk.click('short:all')
    await expect(app.locator('.wp-board')).toBeVisible()
    await fit(app)
    await tab(2)
    await expect(app.locator('.wh-list')).toBeVisible()
    await fit(app)
  }
})
