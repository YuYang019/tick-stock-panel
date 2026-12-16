const { test, expect } = require('./desk')
const { fit, nativeChart } = require('./visual')

test('深研接口版本不匹配仍可复制当前页面问题，材料移至主图下方', async ({ desk, page }) => {
  const { app, click, tab, capture, day } = desk
  await page.context().grantPermissions(['clipboard-read','clipboard-write'])
  await page.route('**/research.weekly-desk/research-task?*', route => route.fulfill({
    json: { meta:{day,source_id:'old'},research_task:{title:'过期问题'} },
  }))
  await tab(1)
  await app.locator('.ws-row[data-a^="stk:"]').first().click()
  await nativeChart(page)
  const pos = async sel => (await app.locator(sel).first().boundingBox()).y
  expect(await pos('.wq-detail')).toBeGreaterThan(await pos('.chartwrap'))
  expect(await pos('.life-box')).toBeGreaterThan(await pos('.chartwrap'))
  await expect(app.locator('.dx-side .life-box,.dx-side .wq-detail')).toHaveCount(0)
  await fit(app)
  await click('export')
  await expect(app.locator('[data-dr-status]')).toContainText('已用当前页面行情')
  await expect(app.locator('[data-dr-mode]')).toBeHidden()
  await expect(app.locator('#download')).toBeDisabled()
  await app.locator('[data-dr-copy]').click()
  const prompt = await page.evaluate(() => navigator.clipboard.readText())
  expect(prompt).toContain(day)
  expect(prompt).toContain('预期')
  expect(prompt).not.toMatch(/过期问题|weekly.finding|持仓成本/)
  await capture('safe-copy')
  await app.locator('.dr-aim summary').click()
  await app.locator('[data-dr-mode]').selectOption('risk')
  await expect(app.locator('.dr-problem')).toContainText('投资逻辑是否受损')
})

test('周中收盘变化、持仓默认日线、手动切周与历史隔离', async ({ desk, page }) => {
  const { app, tab, day, capture } = desk
  const monday=new Date(Date.parse(day)+3*86400000).toISOString().slice(0,10)
  await page.clock.setFixedTime(new Date(monday+'T18:00:00+08:00'))
  await page.request.post('/api/lots',{data:{symbol:'600000.SH',qty:100,cost_price:100,buy_date:day,registration_only:true}})
  await page.route('**/research.weekly-desk/after-close',route=>route.fulfill({json:{
    day:monday,stale:false,events:[{symbol:'600000.SH',confirmed_on:monday,type:'break'}],
    tracking:{day:monday,days:[day,monday],stale:false,rows:{
      '600000.SH':{state:'连续走强',close:126,change:.05,two:.1,ratio:1,ratio5:1.2,ma:[120,119,118],recent:[120,126]},
    }},
  }}))
  await page.reload({waitUntil:'domcontentloaded'})
  await expect(app.locator('.wm-asof')).toContainText(monday,{timeout:60000})
  await expect(app.locator('.wm-asof')).toContainText(day)
  await expect(app.locator('[data-a="midStock:600000.SH"]')).toContainText('5.0%')
  await capture('weekday')
  await tab(2)
  await expect(app.locator('[data-cutoff=day]')).toHaveAttribute('aria-pressed','true')
  await expect(app.locator('[data-cutoff=day]')).toContainText(monday.slice(5))
  await app.locator('[data-cutoff=week]').click()
  await expect(app.locator('[data-cutoff=week]')).toHaveAttribute('aria-pressed','true')
  await nativeChart(page)
  await tab(0)
  await desk.click('prev')
  await expect(app.locator('.wp-reason').first()).toBeVisible()
  await expect(app.locator('.wm-asof')).toContainText('历史回看')
  await expect(app.locator('.wm-asof')).not.toContainText(monday)
})
