const { expect } = require('@playwright/test')

async function fit(app) {
  await app.page().evaluate(() => document.fonts.ready)
  const widths = await app.evaluate((el) =>
    [el, el.getRootNode().host, document.documentElement].map((n) => ({
      visible: n.clientWidth,
      content: n.scrollWidth,
    })),
  )
  for (const { visible, content } of widths) {
    expect(visible).toBeGreaterThan(0)
    expect(content, 'page overflows horizontally').toBeLessThanOrEqual(visible + 1)
  }
}

async function nativeChart(page) {
  const chart = page.locator('[slot="native-chart"]')
  await expect(chart.locator('[aria-label="图表周期"]')).toHaveCount(1)
  await expect(chart.locator('canvas').first()).toBeVisible()
  await expect
    .poll(() =>
      chart
        .locator('canvas')
        .first()
        .evaluate((n) => n.width * n.height),
    )
    .toBeGreaterThan(0)
  await expect(page.locator('.wd5 slot[name="native-chart"]')).toHaveCount(1)
  // The RS plot and icons are allowed. A separate candle layer or canvas
  // outside the host portal in detail/replay is a second price renderer.
  await expect(
    page.locator('.wd5 .wp-chart, .wd5 .recap-plot, .wd5 .details canvas, .wd5 #wp-replay canvas'),
  ).toHaveCount(0)
}

async function theme(page, dark) {
  const isDark = () => page.locator('html').evaluate((el) => el.classList.contains('dark'))
  if ((await isDark()) !== dark) {
    await page.getByTitle(dark ? '切换到暗色模式' : '切换到亮色模式', { exact: true }).click()
  }
  await expect.poll(isDark).toBe(dark)
}

async function tableReady(app) {
  if (await app.locator('[data-a="homeTen"].on').count()) {
    // The category buttons exist (collapsed) before the public board has
    // finished loading its toolbar. Wait for the control a user can operate.
    const options = app.locator('[data-a="fcOptions"]')
    await expect(options).toBeVisible({ timeout: 60000 })
    if ((await options.getAttribute('aria-expanded')) === 'false') await options.click()
    const focus = app.locator('[data-a="recap:focus"]')
    await expect(focus).toBeVisible()
    await focus.click()
  }
  const rows = app.locator('.recap-row[data-source]')
  await expect(rows).toHaveCount(5)
  const table = rows.first().locator('..')
  await table.evaluate((n) => n.scrollIntoView({ block: 'center' }))
  // All rows are in the viewport. Checking the last existing rectangle alone
  // could pass after only the first chart finishes.
  await expect
    .poll(() =>
      rows.evaluateAll(
        (nodes) =>
          nodes.filter((n) => n.querySelector('.plot.mini svg rect') && !n.querySelector('.pending'))
            .length,
      ),
    )
    .toBe(5)
  return table
}

// Evaluate resolved styles inside the real shadow root. The tags have a
// translucent fill, so composite each background back to the opaque card.
function measure(row, plainText = false) {
  function rgba(value) {
    const rgb = value.match(/[\d.]+/g).map(Number)
    // Chromium serializes color-mix(in srgb, ...) as unscaled color(srgb ...).
    if (value.startsWith('color(srgb ')) for (let i = 0; i < 3; i++) rgb[i] *= 255
    if (rgb.length === 3) rgb.push(1)
    return rgb
  }
  function luminance(rgb) {
    return rgb
      .slice(0, 3)
      .map((c) => c / 255)
      .reduce(
        (sum, x, i) =>
          sum + [0.2126, 0.7152, 0.0722][i] * (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4),
        0,
      )
  }
  const cell = row.querySelector('.pick-cell'),
    tag = plainText ? row : cell.querySelector('.pick-tag')
  const style = getComputedStyle(tag),
    color = style.color
  let bg = [0, 0, 0],
    remaining = 1
  for (let n = tag; n && remaining > 0.0001; n = n.parentElement) {
    const c = rgba(getComputedStyle(n).backgroundColor)
    bg = bg.map((v, i) => v + remaining * c[3] * c[i])
    remaining *= 1 - c[3]
  }
  if (remaining > 0.0001) throw Error('No opaque background found for tag')
  const a = luminance(rgba(color)),
    b = luminance(bg)
  const contrast = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
  if (plainText) return contrast
  const rect = row.getBoundingClientRect(),
    text = cell.getBoundingClientRect()
  const mini = row.querySelector('.mini svg').getBoundingClientRect()
  const others = Array.from(row.children).filter((n) => !n.querySelector('.mini'))
  return {
    label: tag.textContent,
    color,
    contrast,
    padding: Math.min(text.top - rect.top, rect.bottom - text.bottom),
    icon: !!tag.querySelector('svg path'),
    intrudes: others.some((n) => {
      const r = n.getBoundingClientRect()
      return (
        Math.min(r.right, mini.right) > Math.max(r.left, mini.left) + 1 &&
        Math.min(r.bottom, mini.bottom) > Math.max(r.top, mini.top) + 1
      )
    }),
  }
}

module.exports = { fit, nativeChart, theme, tableReady, measure }
