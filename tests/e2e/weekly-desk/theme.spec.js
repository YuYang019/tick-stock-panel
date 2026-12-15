const { test, expect } = require('./desk')
const { theme, tableReady, measure, fit } = require('./visual')

test('入选原因跟随宿主主题，区分类别并留出上下间距', async ({ desk, page }) => {
  const { app, click, capture } = desk
  const host = await page.locator('body').evaluate((n) => getComputedStyle(n).fontFamily)
  expect(await app.evaluate((n) => getComputedStyle(n).fontFamily)).toBe(host)
  const modes = []
  for (const dark of [true, false]) {
    await theme(page, dark)
    await fit(app)
    const table = await tableReady(app)
    const cells = await Promise.all(
      (await app.locator('.recap-row[data-source]').all()).map((r) => r.evaluate(measure)),
    )
    for (const c of cells) {
      expect(c.icon, c.label).toBe(true)
      expect(c.contrast, c.label).toBeGreaterThanOrEqual(4.5)
      expect(c.padding, c.label).toBeGreaterThanOrEqual(11.5)
      expect(c.intrudes, c.label).toBe(false)
    }
    expect(new Set(cells.map((c) => c.color)).size).toBe(4)
    expect(cells.map((c) => c.label)).toEqual(['优质趋势', '趋势突破', '优质趋势', '回踩观察', '周期反转'])
    modes.push(cells[0].color)
    await capture(dark ? 'dark-table' : 'light-table', table)
  }
  expect(modes[0]).not.toBe(modes[1])
  await theme(page, true)
  await click('recap:start')
  await expect(app.locator('.pick-alert').first()).toContainText('启动预警')
  await capture('launch', await tableReady(app))
  // Negative control: the visual checker must detect a chart covering the tag
  // even when the page scrollWidth is unchanged.
  const row = app.locator('.recap-row[data-source]').first()
  const before = await row.evaluate(measure)
  const width = await row.evaluate((el) => el.scrollWidth)
  const broken = await row.evaluate((el) => {
    const chart = el.querySelector('.mini svg')
    const cell = el.querySelector('.pick-cell')
    const dx = cell.getBoundingClientRect().left - chart.getBoundingClientRect().left
    chart.style.transform = 'translateX(' + dx + 'px)'
    cell.querySelector('.pick-tag').style.color = getComputedStyle(el.closest('.panel')).backgroundColor
    return el.scrollWidth
  })
  expect(broken).toBe(width)
  const after = await row.evaluate(measure)
  expect(before.intrudes).toBe(false)
  expect(after.intrudes).toBe(true)
  expect(after.contrast).toBeLessThan(4.5)
})
