const {test,expect}=require('./desk')
const {fit,nativeChart,theme,measure}=require('./visual')

test('行业资料在诊断页先返回，随后同周排名补到已展开的明细',async({desk,page})=>{
  const {app}=desk
  const changes=url=>url.pathname.endsWith('/research.weekly-desk/changes')
  const ranking=url=>url.pathname.endsWith('/research.weekly-desk/priority')&&url.searchParams.get('view')==='all'
  let releaseReport,releaseRank,requests=0
  const report=new Promise(resolve=>{releaseReport=resolve})
  const rank=new Promise(resolve=>{releaseRank=resolve})
  await page.route(changes,async route=>{await report;await route.continue()})
  await page.route(ranking,async route=>{requests++;await rank;await route.continue()})
  try{
    await page.reload({waitUntil:'domcontentloaded'})
    await expect(app.locator('[data-short-wait]').first()).toBeVisible({timeout:60000})
    const field=app.locator('#dx-input')
    await field.fill('600098')
    await field.press('Enter')
    const story=app.locator('[data-rank-for="600098.SH"] [data-rank-story]')
    await expect(story).toContainText('名次待核对')
    await story.locator('summary').click()
    await expect(story).toHaveAttribute('open','')
    const response=page.waitForResponse(r=>changes(new URL(r.url())))
    releaseReport()
    const result=await response
    expect(result.ok()).toBe(true)
    await result.finished()
    await expect(story).toContainText('名次待核对')
    releaseRank()
    await expect(story.locator('.vw-content')).toContainText(/综合\s*#\d+\s*\//,{timeout:30000})
    await expect(story).toHaveAttribute('open','')
    await expect(story.locator('summary')).toBeFocused()
    expect(requests).toBe(1)
  }finally{
    releaseReport()
    releaseRank()
  }
})

test('诊断首屏、价位来源与三个标签共用已选行情，折叠和返回不丢位置',async({desk,page})=>{
  const {app,click,capture,day}=desk
  const field=app.locator('#dx-input')
  await field.fill('600098')
  await field.press('Enter')
  const panel=app.locator('.vw-reader')
  await nativeChart(page)
  await expect(panel.locator('[data-vw-diagnosis]')).toHaveAttribute('data-vw-diagnosis','600098.SH')
  await expect(panel.locator('.vw-summary time')).toHaveText(day)
  await expect(panel.locator('.vw-tabs button')).toHaveText(['当前判断','趋势演变','投资逻辑'])
  await expect(panel.locator('[data-vw-quality]')).not.toHaveAttribute('open','')
  await expect(panel.locator('[data-dg-stress]')).toHaveCount(0)
  await expect(panel.locator('[data-a^="dg:similar"]')).toHaveCount(0)
  await expect(panel).not.toContainText(/相似行情|试算|核心仓|机动仓/)
  await expect(panel.locator('[data-sq-response]')).not.toContainText('正在核对')
  await expect(panel.locator('[data-vw-recent]')).not.toContainText(/核对中|正在核对|走势待核对/)
  const grade=panel.locator('[data-rank-story]')
  await expect(panel.locator('[data-research-score]')).toHaveCount(1)
  await expect(grade).not.toHaveAttribute('open','')
  await page.setViewportSize({width:1440,height:900})
  const checkContrast=async()=>{
    for(const item of ['.vw-summary time','.vw-watch small','[data-a=vwPrices]','.vw-actions .btn.primary']){
      const el=panel.locator(item).first()
      await expect(el).toBeVisible()
      expect(await el.evaluate(measure,true),item).toBeGreaterThanOrEqual(4.5)
    }
  }
  await theme(page,true)
  await fit(app)
  await checkContrast()
  const pane=panel.locator('[data-vw-pane="0"]')
  const lines=panel.locator('.vw-watch')
  await expect(lines.first()).toBeVisible()
  const source=lines.first().locator('span:last-child b')
  const price=await source.innerText()
  await lines.first().click()
  const sheet=app.getByRole('dialog')
  await expect(sheet).toContainText(price)
  await expect(sheet).toContainText('前复权')
  await page.keyboard.press('Escape')
  await expect(lines.first()).toBeFocused()
  const list=panel.locator('[data-a=vwPrices]')
  await list.click()
  await expect(sheet).toContainText(price)
  await expect(sheet).toContainText(day)
  const numbers=await sheet.locator('.vw-rung b').evaluateAll(xs=>xs.map(n=>Number(n.innerText)))
  expect(numbers.length).toBeGreaterThanOrEqual(3)
  expect(numbers).toEqual([...numbers].sort((a,b)=>b-a))
  await capture('details-levels')
  await click('close')
  await expect(list).toBeFocused()
  // The initial score can fit without scrolling while the full ranking is loading.
  // Exercise the scroll and restoration checks with the completed comparison.
  await expect(grade.locator('.vw-content')).toContainText(/综合\s*#\d+\s*\//,{timeout:60000})
  await grade.locator('summary').click()
  await expect(grade.locator('.vw-content')).toBeVisible()
  await expect.poll(()=>grade.evaluate(d=>d.getBoundingClientRect().bottom<=d.closest('.vw-pane').getBoundingClientRect().bottom+1)).toBe(true)
  // Clicking a link below the fold first scrolls it into view. Use the fixed
  // tab to check whether switching panes itself changes the reading position.
  const at=await pane.evaluate(el=>el.scrollTop)
  expect(at).toBeGreaterThan(0)
  await click('vwPane:2')
  await expect(panel.locator('[data-vw-pane="2"]')).toBeVisible()
  await expect(panel.locator('[data-vw-patterns]')).not.toHaveAttribute('open','')
  await expect(panel.locator('[data-vw-weeks]')).not.toHaveAttribute('open','')
  await click('vwPane:0')
  await expect(grade).toHaveAttribute('open','')
  await expect.poll(()=>pane.evaluate(el=>el.scrollTop)).toBe(at)
  await grade.locator('summary').click()
  await click('vwHistory')
  await expect(panel.locator('[data-vw-pane="2"]')).toBeVisible()
  await expect(panel.locator('[data-a="vwPane:2"]')).toBeFocused()
  await click('vwPane:0')
  await theme(page,false)
  await checkContrast()
  await capture('details-diagnosis',panel)
  await click('vwPane:3')
  await expect(panel.locator('.vw-logic')).toContainText('还需要外部核实')
  await expect(panel.locator('[data-dg-edit]')).toBeVisible()
  await panel.locator('[data-dg-edit]').click()
  await panel.locator('[data-dg-field=why]').fill('切换标签不丢草稿')
  await click('vwPane:2')
  await expect(panel.locator('[data-vw-paths]')).toContainText(/首次突破|历史周线不足|资料|价格/)
  await click('vwPane:3')
  await expect(panel.locator('[data-dg-field=why]')).toHaveValue('切换标签不丢草稿')
  await panel.locator('[data-dg-cancel]').click()
  await click('vwPane:0')
  for(const [width,height] of [[1280,720],[1440,900],[768,880],[390,890],[320,770]]){
    await page.setViewportSize({width,height})
    await fit(app)
    if(width<800)await expect(panel.locator('.vw-mobile-stock')).toBeVisible()
    await expect(grade.locator('summary')).toBeVisible()
    await expect(pane.getByText('退出条件',{exact:true})).toBeVisible()
    const shape=await panel.evaluate(n=>{
      const p=n.querySelector('[data-vw-pane="0"]')
      const keys=[...p.querySelectorAll('.vw-watch,.vw-evidence')]
      return {covered:keys.some(k=>k.getBoundingClientRect().bottom>p.getBoundingClientRect().bottom+1),
        clipped:[...n.querySelectorAll('button,summary,.vw-pane,.vw-point')].some(c=>c.clientWidth&&c.scrollWidth>c.clientWidth+1)}
    })
    expect(shape).toEqual({covered:false,clipped:false})
    await list.click()
    await expect(sheet).toBeVisible()
    expect(await sheet.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
    await click('close')
    if(width===390)await capture('details-phone',panel)
    if(width===320||width===1440){
      await click('vwPane:2')
      const weeks=panel.locator('[data-vw-weeks]')
      await weeks.locator('summary').first().click()
      await expect(weeks.locator('[data-life-markers]')).toBeVisible()
      expect(await weeks.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
      await weeks.locator('summary').first().click()
      await click('vwPane:0')
    }
  }
  await nativeChart(page)
})

test('切换股票后忽略过期的日线，资料不符可原地重试且不影响周线',async({desk,page})=>{
  const {app,click}=desk
  const field=app.locator('#dx-input')
  const first='600098.SH',second='600001.SH'
  let release,started,finished,wrong=true
  const blocked=new Promise(resolve=>{release=resolve})
  const pending=new Promise(resolve=>{started=resolve})
  const done=new Promise(resolve=>{finished=resolve})
  await page.route('**/research.weekly-desk/journey?*',async route=>{
    const symbol=new URL(route.request().url()).searchParams.get('symbol')
    const response=await route.fetch()
    if(symbol===first){
      started()
      await blocked
      await route.fulfill({response})
      finished()
    }else if(wrong&&symbol===second){
      wrong=false
      const data=await response.json()
      await route.fulfill({response,json:{...data,symbol:first}})
    }else await route.fulfill({response})
  })
  try{
    await field.fill('600098')
    await field.press('Enter')
    await pending
    await field.fill('600001')
    await field.press('Enter')
    const target=app.locator('[data-vw-diagnosis]')
    await expect(target).toHaveAttribute('data-vw-diagnosis',second)
    await expect(app.locator('[data-vw-recent]')).toHaveText('走势待核对')
    await expect(target.locator('[data-a="vwSource:day"]')).toHaveCount(0)
    await expect(target.locator('.vw-watch').first()).toBeVisible()
    await expect(target.locator('.vw-watch').first()).toContainText('周收盘')
    release()
    await done
    await nativeChart(page)
    await expect(app.locator('[data-vw-recent]')).toHaveText('走势待核对')
    await click('vwHistory')
    await app.locator('[data-journey-facts]').getByRole('button',{name:'重试'}).click()
    await expect(app.locator('[data-journey-facts]')).toContainText('三日修复率')
    await click('vwPane:0')
    await expect(app.locator('[data-vw-recent]')).not.toContainText(/核对中|正在核对|走势待核对/)
    await expect(target).toHaveAttribute('data-vw-diagnosis',second)
  }finally{release()}
})

test('仓位类型切换后优先显示对应退出线，历史周不读取当前持仓',async({desk,page})=>{
  const {app,tab,click,day,capture}=desk
  const saved=await page.request.post('/api/lots',{
    data:{symbol:'600001.SH',qty:200,cost_price:34,buy_date:day,registration_only:true},
  })
  expect(saved.ok()).toBe(true)
  const field=app.locator('#dx-input')
  const inspect=async()=>{
    await field.fill('600001')
    await field.press('Enter')
    await expect(app.locator('[data-vw-diagnosis]')).toHaveAttribute('data-vw-diagnosis','600001.SH')
    await nativeChart(page)
  }
  await tab(2)
  await expect(app.locator('[data-portfolio-detail]')).toContainText('趋势仓 · 10 周线')
  await inspect()
  const exit=app.locator('[data-a="vwSource:exit"]')
  await expect(exit).toContainText('趋势仓退出线')
  await expect(exit).toContainText('十周线')
  await expect(app.locator('.vw-summary')).toContainText('跌破退出线')
  await click('back')
  await app.locator('[data-pf-cycle]').selectOption('cycle')
  await expect(app.locator('[data-portfolio-detail]')).toContainText('周期仓 · 24 周线')
  await inspect()
  await expect(exit).toContainText('周期仓退出线')
  await expect(exit).toContainText('二十四周线')
  await expect(app.locator('[data-vw-anchors] .vw-watch')).toHaveCount(1)
  await capture('cycle-reference',app.locator('.vw-reader'))
  await click('vwPrices')
  await expect(app.locator('.vw-rung.mine')).toHaveCount(1)
  await expect(app.locator('.vw-rung.mine')).toContainText('周期仓退出线')
  await click('close')
  await click('back')
  await tab(0)
  await click('prev')
  await expect(app.locator('#week')).not.toHaveValue(day)
  await expect(field).toBeEnabled({timeout:60000})
  await inspect()
  await expect(exit).toHaveCount(0)
  await expect(app.locator('.vw-summary')).not.toContainText('持有 · 周期仓')
})
