const { test, expect } = require('./desk')
const { nativeChart, fit, theme } = require('./visual')

// Use the installed extension and real host. Only the optional direction
// projection is synthetic; exercise the same stock and back navigation.
async function loadSample(page, desk, status) {
  const { app, day } = desk
  const date = n => new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10)
  const keys = Array.from({ length: 15 }, (_,i) => '6000'+String(11+i)+'.SH').filter(k=>Number(k.slice(0,6))%5!==4)
  const [a,b,c,d] = keys
  const group = (name, kind, members, leaders) => {
    const hits = members.filter(k => [a,b,d].includes(k))
    const outside = hits.filter(k => !leaders.includes(k))
    return {
      name, kind, keys: members, leaders, gain:.08, stage:'扩散', scope_id:kind+'-'+name,
      stats:{total:members.length,valid:members.length,priced:members.length,up:8,
        live:9,week:7,active:7,high:hits.length,comparable:members.length,volumes:members.length,share:true},
      joint:{hits,comparable:members,outside,previous:date(3),paired:members,
        previous_hits:[a],added:hits.filter(k=>k!==a),exited:[],exit_reasons:{}},
      past:{weeks_above:3,down_weeks:5,beat_weeks:4},
      trail:[-28,-21,-14,-7,0].map(n=>[date(n),7,members.length]),
    }
  }
  const source = group('资料甲','概念',keys.filter(k=>k!==d),[a])
  const other = group('资料乙','概念',keys.filter(k=>k!==c),[a,d])
  const common = group('共同成分','交集',keys.filter(k=>![c,d].includes(k)),[a])
  const peer = group('新行业','三级行业',keys,[b])
  const early = group('尚无前排','三级行业',keys,[])
  peer.first_in_4w=true
  early.first_in_4w=true
  early.gain=.12
  Object.assign(early,{stage:'分化',keys:[...keys.filter(k=>![a,b,d].includes(k)), '600026.SH']})
  early.stats={...early.stats,total:10,up:5,valid:10,volumes:10,active:3,priced:10,high:0,comparable:10}
  early.joint={...early.joint,comparable:early.keys,hits:[],outside:[],paired:early.keys,previous_hits:[],added:[]}
  const stocks = Object.fromEntries([...keys,'600026.SH'].map(k=>[k,{price:11,level:10,streak:2,ratio:1.2,
    high:[a,b,d].includes(k),change:.08,average:9,recent:15}]))
  const batch=offset=>{
    const origin=date(offset)
    const tracking={origin,last_day:day,peak_day:origin,peak_price:12,rise13:.6,
      drawdown:.1,weeks:-offset/7,episodes:[]}
    return {day:origin,groups:[{name:'原方向',leaders:[a]}],rebuilt:false,
      values:{[a]:{price:12,level:13,tracking}}}
  }
  await page.route('**/research.weekly-desk/mainline-tracking?*',async route=>{
    const response = await route.fetch()
    const json = await response.json()
    json.lines.pulse={day,follow:date(4),concept_day:day,sessions:18,saved:false,stocks,archive:[batch(-7),batch(-21)],
      coverage:{status,as_of:day,expected:12,covered:status==='partial'?9:12,missing:status==='partial'?3:0},
      bundles:[[common,source,other],[peer],[early]]}
    await route.fulfill({response,json})
  })
  await page.reload({waitUntil:'domcontentloaded'})
  await expect(app.locator('[data-lt-board]')).toContainText(status==='partial'?'新行业':'资料甲',{timeout:60000})
  await desk.click('lineBoard')
  await expect(app.locator('[data-pulse]')).toBeVisible()
  return {a,b,c,d,prior:date(-7)}
}

test('一只多组不用重复计算，查同股变化后可从主图回到同一分支',async ({desk,page})=>{
  const {app,click,capture}=desk
  const {a,b,d}=await loadSample(page,desk,'complete')
  const panel=app.locator('[data-pulse]')
  const list=panel.locator('[data-pd-list]')
  const phase=panel.locator('[data-pd-phase]')
  await phase.selectOption('rising')
  await expect(panel.locator('.pd-left>button')).toHaveCount(1)
  await expect(panel.locator('.pd-left')).toContainText('尚无前排')
  await phase.selectOption('front')
  await click('pdGroup:0')
  await expect(panel.locator('.pd-headline')).toContainText('2 只')
  await click('pdTab:added')
  await expect(list.locator('.pd-row[data-a]')).toHaveCount(1)
  await expect(list.locator('.pd-row[data-a]')).toHaveAttribute('data-a','pdStock:'+b)
  await click('pdBranchCompare')
  await expect(app.locator('.pd-proof')).toContainText('共同 2 只，去重后合计 3 只')
  await click('pdEvidenceStock:'+d)
  await nativeChart(page)
  await click('back')
  await expect(app.locator('.pd-proof')).toContainText('资料乙')
  await click('pdJumpPart:2')
  await expect(panel.locator('[data-a="pdPart:2"]')).toHaveAttribute('aria-pressed','true')
  await expect(list.locator('button.pd-row')).toHaveCount(3)
  await panel.locator('[data-pd-find]').fill(d.slice(0,6))
  await click('pdStock:'+d)
  await nativeChart(page)
  await click('back')
  await expect(panel.locator('[data-pd-find]')).toHaveValue(d.slice(0,6))
  await expect(list.locator('button.pd-row')).toHaveCount(1)
  await panel.locator('[data-a="dg:rotation"]').click()
  await expect(app.locator('.dg-sheet')).toBeVisible()
  await click('pdReturn')
  await expect(panel.locator('[data-pd-find]')).toHaveValue(d.slice(0,6))
  await expect(list.locator('button.pd-row')).toHaveCount(1)
  await click('pdExport')
  const payload=await app.locator('[data-ml-prompt]').inputValue()
  const sample=JSON.parse(payload.slice(payload.indexOf('\n')+1))
  expect(sample.scope).toBe('资料乙')
  expect(sample.sample).toHaveLength(11)
  expect(sample.joint.hits).toEqual([a,b,d])
  expect(sample.joint.outside).toEqual([b])
  expect(payload).not.toMatch(/account|holdings|preferences|watchlist|notes/)
  await click('pdReturn')
  await click('pdPart:0')
  await click('pdOverlap:1')
  await expect(app.locator('.pd-proof')).toContainText('新行业')
  await click('pdReturn')
  await click('pdDupes')
  await expect(app.locator('.pd-proof')).toContainText('去重后合计 3 只')
  await click('pdReturn')
  await click('close')
  await click('lineLeaders')
  await expect(panel.locator('[data-a="pdTab:leaders"]')).toHaveAttribute('aria-pressed','true')
  await expect(panel.locator('.pd-left')).toContainText('资料甲')
  await click('pdSection:first')
  await expect(panel.locator('.pd-left >button')).toHaveCount(2)
  await click('pdGroup:2')
  await expect(panel.locator('.pd-content')).toContainText('暂无')
  await expect(panel.locator('[data-a="pdTab:all"]')).toHaveAttribute('aria-pressed','true')
  await expect(list.locator('button.pd-row')).toHaveCount(3)
  await click('pdTab:hits')
  await expect(list.locator('button.pd-row')).toHaveCount(0)
  await click('pdSection:all')
  await panel.locator('[data-pd-direction]').fill('资料乙')
  await expect(panel.locator('.pd-left >button')).toHaveCount(1)
  await click('pdGroup:0')
  await fit(app)
  await capture('direction-branch',app.locator('.sheet'))
})

test('同日缺组的概念只供查阅，行业仍可用，手机可以换方向和返回',async ({desk,page})=>{
  const {app,click,capture}=desk
  await theme(page,true)
  await loadSample(page,desk,'partial')
  const panel=app.locator('[data-pulse]')
  await expect(panel).toContainText('缺 3 组')
  await expect(panel.locator('.pd-left')).not.toContainText('资料甲')
  await page.setViewportSize({width:390,height:844})
  await click('pdToggleRail')
  await click('pdSection:history')
  await expect(panel.locator('.pd-left')).toContainText('资料甲')
  await click('pdGroup:0')
  await expect(panel.locator('.pd-content h2')).toContainText('资料甲')
  for(const width of [390,320]){
    await page.setViewportSize({width,height:844})
    await fit(app)
    for(const sel of ['.sheet','.pd-content','[data-pulse]','[data-pd-list]']){
      const delta=await app.locator(sel).first().evaluate(n=>n.scrollWidth-n.clientWidth)
      expect(delta).toBeLessThanOrEqual(1)
    }
  }
  await capture('partial-mobile',app.locator('.sheet'))
  await click('pdToggleRail')
  await click('pdSection:front')
  await expect(panel.locator('.pd-content h2')).toContainText('新行业')
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  // Mobile keeps the full list and mounts the chart only after a stock is opened.
  const rows=app.locator('[data-source=priority]')
  await expect(rows).toHaveCount(10)
  await expect(page.locator('[slot="native-chart"] canvas')).toHaveCount(0)
  await rows.first().locator('.fc-name').click()
  await nativeChart(page)
  await click('back')
  await expect(rows).toHaveCount(10)
})

test('同股多批次从历史列表后退再前进，保持当时选中的跟踪起点',async ({desk,page})=>{
  const {app,click}=desk
  const {a,prior}=await loadSample(page,desk,'complete')
  await click('pdArchive')
  const picker=app.locator('[data-pd-week]')
  await expect(picker).toHaveValue(prior)
  await click('pdOrigin:'+a)
  const record=app.locator('details[data-leader-origin]')
  await nativeChart(page)
  await expect(record).toHaveAttribute('data-leader-origin',prior)
  await page.goBack()
  await expect(picker).toHaveValue(prior)
  await page.goForward()
  await nativeChart(page)
  await expect(record).toHaveAttribute('data-leader-origin',prior)
  await expect(app.locator('[data-pd-note]')).toBeVisible()
  await click('back')
  await expect(picker).toHaveValue(prior)
  await click('pdReturn')
  await expect(app.locator('.pd-content h2')).toContainText('资料甲')
})
