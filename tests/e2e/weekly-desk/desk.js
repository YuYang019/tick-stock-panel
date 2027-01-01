const { test: base, expect } = require('@playwright/test')
const day = process.env.DESK_FRIDAY
const test = base.extend({
  desk: async ({ page, baseURL }, use, info) => {
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('response', (res) => {
      if (
        res.status() >= 400 &&
        /\/api\/(extensions\/research\.weekly-desk|lots|kline\/)/.test(res.url())
      ) {
        errors.push(res.status() + ' ' + new URL(res.url()).pathname)
      }
    })
    await page.route('**/*', (route) =>
      new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort(),
    )
    const verify = await page.request.get('/api/lots', { maxRedirects: 0 })
    expect(verify.headers()['x-weekly-test']).toBe(process.env.DESK_TEST_PROOF)
    await page.clock.setFixedTime(new Date(day + 'T17:00:00+08:00'))
    const app = page.locator('.wd5')
    const click = (action) =>
      app
        .locator('[data-a="' + action + '"]')
        .first()
        .click()
    const tab = async (i) => {
      if(i===3 && !await app.locator('[data-a="v:3"]').count())await click('v:2')
      await click('v:'+i)
    }
    const capture = async (name, target = page) => {
      await page.evaluate(() => document.fonts.ready)
      await page.mouse.move(1, 1)
      const path = info.outputPath(name + '.png')
      await target.screenshot({ path, animations: 'disabled' })
      await info.attach(name, { path, contentType: 'image/png' })
    }
    await page.goto('/weekly-desk', { waitUntil: 'domcontentloaded' })
    await expect(app.locator('.fc-overview').first()).toBeVisible({ timeout: 60000 })
    await expect(app.locator('#week')).toHaveValue(day)
    expect((await verify.json()).lots).toEqual([])
    try {
      await use({ app, tab, click, capture, day })
      expect(errors).toEqual([])
    } finally {
      // The next test must be independent even when an assertion interrupted a write.
      const response = await page.request.get('/api/lots', { maxRedirects: 0 })
      expect(response.headers()['x-weekly-test']).toBe(process.env.DESK_TEST_PROOF)
      for (const { id } of (await response.json()).lots) {
        const result = await page.request.delete('/api/lots/' + encodeURIComponent(id), { maxRedirects: 0 })
        expect(result.ok()).toBe(true)
      }
    }
  },
})
module.exports = { test, expect }
