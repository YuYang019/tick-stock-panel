const { test, expect } = require('./desk')
const { fit, nativeChart, theme } = require('./visual')

test('转强节点按当日回放，回到详情保留原图与原有诊断', async ({ desk, page }) => {
  const { app, click, day, capture } = desk
  const field = app.locator('#dx-input')
  await field.fill('600098')
  await field.press('ArrowDown')
  await field.press('Enter')
  const facts = app.locator('[data-journey-facts]')
  await expect(facts).toContainText('三日修复率')
  await expect(app.locator('[data-vw-diagnosis]')).toBeAttached()
  await nativeChart(page)
  const start = app.locator('.jr-nodes button').first()
  await expect(start).toContainText('首次转强')
  const date = await start.getAttribute('data-jump')
  await capture('journey-detail')
  await start.click()
  await nativeChart(page)
  await expect(facts).toContainText(date)
  const prev = app.locator('.jr-slider [data-step="-1"]')
  await prev.click()
  await expect(app.locator('.jr-nodes button')).toHaveCount(0)
  await expect(facts).not.toContainText(date)
  await app.locator('.jr-slider [data-step="last"]').click()
  await expect(facts).toContainText(day)
  await theme(page,false)
  await capture('journey-replay')
  await page.setViewportSize({width:390,height:900})
  await fit(app)
  await click('endReplay')
  await nativeChart(page)
  await app.locator('[data-vw-quality] > summary').click()
  await app.locator('[data-vw-peer-list] > summary').click()
  await expect(app.locator('[data-vw-peer-list]')).toContainText('同行对比')
  await app.locator('[data-a^="jrPeer:"]').first().click()
  await expect(app.locator('.pageTitle')).not.toContainText('测试标的98')
  await click('vwPane:2')
  await expect(facts).toContainText('回撤与修复速度')
  await fit(app)
  await capture('journey-mobile')
  await click('back')
  await expect(app.locator('[data-journey]')).toHaveCount(0)
})

test('优先复核只过滤当前观察名单，返回和恢复不改原顺序',async ({desk,page})=>{
  const {app,click,capture}=desk
  const selector='.wm-card .recap-row[data-source]'
  const visible=app.locator(selector+':visible')
  const order=()=>visible.evaluateAll(nodes=>nodes.map(n=>n.dataset.a))
  // Keep real coverage and quote validation. Force two flags to exercise the
  // filter even in weeks with no natural post-double drawdowns.
  await page.route('**/journey-summary?*',async route=>{
    const res=await route.fetch()
    const json=await res.json()
    if(json.flags)Object.values(json.flags).forEach((r,i)=>{r.priority=i<2})
    await route.fulfill({response:res,json})
  })
  await click('fcOptions')
  await click('recap:focus')
  await expect(visible).toHaveCount(5)
  const before=await order()
  const bar=app.locator('[data-jr-review]')
  await expect(bar).toContainText('优先复核 · 2 只')
  await bar.getByRole('button').click()
  await expect(visible).toHaveCount(2)
  const filtered=await order()
  expect(filtered).toEqual(before.filter(x=>filtered.includes(x)))
  await capture('review-list',app.locator('.wm-card'))
  await visible.first().click()
  await nativeChart(page)
  await expect(app.locator('.vw-codes button')).toHaveCount(2)
  await click('back')
  await expect(visible).toHaveCount(2)
  await bar.getByRole('button').click()
  expect(await order()).toEqual(before)
})

test('前低收回提示打开同一张日 K，退回前一天移除标注',async ({desk,page})=>{
  const {app,click,day}=desk
  // The synthetic host has no natural recovery. Reuse its dated rows and
  // source identity, simulating only the optional repair event.
  await page.route('**/daily-repair?*',async route=>{
    const res=await route.fetch({url:route.request().url().replace('/daily-repair?', '/journey?')})
    const {meta,symbol,days}=await res.json()
    const close=days.at(-1).close
    const f={day,origin:days.at(-30).day,week:days.at(-6).day,low:close*.9,
      close,buffer:close*.01,level:close*.95,market:.02,lost:null}
    await route.fulfill({json:{meta,symbol,through:day,repairs:{[day]:f}}})
  })
  const field=app.locator('#dx-input')
  await field.fill('600098')
  await field.press('ArrowDown')
  await field.press('Enter')
  await app.locator('button[data-repair]').click()
  await nativeChart(page)
  await expect(page.locator('[slot="native-chart"]').getByRole('button',{name:'日K',exact:true})).toHaveAttribute('aria-pressed','true')
  await expect(app.locator('.jr-key')).toContainText('跌破后收回')
  const overlay=app.locator('[data-overlay-toggle]')
  await overlay.click()
  await expect(overlay).toHaveText('显示标注')
  await nativeChart(page)
  await overlay.click()
  await expect(overlay).toHaveText('隐藏标注')
  await app.locator('[data-step="-1"]').click()
  await expect(app.locator('.jr-key,.jr-repair')).toHaveCount(0)
  await app.locator('[data-step="1"]').click()
  await expect(app.locator('.jr-key')).toBeVisible()
  await click('endReplay')
  await expect(app.locator('button[data-repair]')).toBeVisible()
  await nativeChart(page)
})

test('本周观察跨名单直达前低收回与失守日，返回保留列表',async ({desk,page})=>{
  const {app,day,click}=desk
  // The home request may have completed before the fixture yielded control.
  // Reload after installing the synthetic two-outcome response.
  let scans=0
  await page.route('**/daily-repair-list?*',async route=>{
    scans++
    const res=await route.fetch()
    const data=await res.json()
    data.items={}
    for(const [symbol,lost] of [['600098.SH',null],['600001.SH',day]]){
      const detail=await route.fetch({url:route.request().url().replace('daily-repair-list?', 'journey?')+'&symbol='+symbol})
      const {days}=await detail.json()
      const close=days.at(-1).close,trigger=days.at(lost?-4:-2)
      const f={week:days.at(-6).day,day:trigger.day,origin:days.at(-30).day,level:trigger.close*.95,
        low:trigger.close*.9,close:trigger.close,market:.02,buffer:trigger.close*.01,lost:null}
      if(lost)f.level=(close+trigger.close)/2
      if(lost)expect(f.level).toBeGreaterThan(close)
      const failed=lost?days.at(-3).day:null
      data.items[symbol]={close,recent:days.slice(-44).map(d=>[d.day,d.close]),repairs:Object.fromEntries(days.filter(d=>d.day>=trigger.day).map(d=>
        [d.day,{...f,lost:d.day===trigger.day?null:failed}]))}
    }
    await route.fulfill({response:res,json:data})
  })
  await page.reload({waitUntil:'domcontentloaded'})
  const panel=app.locator('[data-repair-board]')
  const link=panel.locator('[data-repair-stock="600098.SH"]')
  await expect(link).toBeVisible({timeout:45000})
  await click('fcOptions')
  await click('recap:focus')
  const list=app.locator('.wm-card .recap-row[data-source]')
  const order=await list.evaluateAll(rows=>rows.map(r=>r.dataset.a))
  const before=scans
  await link.click()
  await expect(app.locator('.jr-key')).toContainText('跌破后收回')
  await nativeChart(page)
  await expect(app.locator('[data-a="endReplay"]')).toContainText('返回本周观察')
  await click('endReplay')
  await expect(link).toBeVisible()
  expect(await list.evaluateAll(rows=>rows.map(r=>r.dataset.a))).toEqual(order)
  expect(scans).toBe(before)
  // The checked 44-day strip must work even when peer history is unavailable.
  await page.route('**/journey?*',route=>route.fulfill({json:{unavailable:true}}))
  await page.setViewportSize({width:390,height:900})
  await fit(app)
  await link.click()
  await nativeChart(page)
  await expect(app.locator('[data-jr-loading]')).toContainText('完整走势暂未核对')
  await expect(app.locator('.jr-key')).toContainText('跌破后收回')
  await page.keyboard.press('Escape')
  await expect(link).toBeVisible()
  await panel.locator('[data-repair-stock="600001.SH"]').click()
  await expect(app.locator('.jr-key')).toContainText('再次失守')
  await app.locator('[data-step="-1"]').click()
  await expect(app.locator('.jr-key')).not.toContainText('再次失守')
})
