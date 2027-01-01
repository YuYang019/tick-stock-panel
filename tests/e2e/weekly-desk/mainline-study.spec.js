const { test, expect } = require('./desk')
const { fit, theme } = require('./visual')
const fs = require('node:fs/promises')

async function taskFile(page, app, key="download") {
  const download = page.waitForEvent('download')
  await app.locator('[data-mr-'+key+']').click()
  return JSON.parse(await fs.readFile(await (await download).path(), 'utf8'))
}
function respond(t) {
  return {
    ...t.response_template,
    thesis: '样例假设：大客户新增预算仍需核实',
    expectation:'无历史预期数据',
    change:'只有价格变化',
    pricing:'利润条件待核实',
    counter:'旧业务集中验收也可能解释增长',
    invalidate:'客户缩减预算',
    next_check:'查原始预算与回款',
    missing:'无原始采购合同',
    companies:t.symbols.map(symbol=>({symbol,profit:'未核实',evidence:'待查',risk:'项目延期',source_no:null})),
  }
}
test('原方向发起研究、角色隔离、回传确认、重载和删除均保持原十只',async({desk,page})=>{
  const {app,click,capture,day}=desk
  const rows=app.locator('[data-source=priority]')
  const codes=()=>rows.evaluateAll(items=>items.map(n=>n.dataset.fcStock))
  await expect(rows).toHaveCount(10)
  const before=await codes()
  // Use the same published evidence for the entire three-role round trip.
  const fixed=await page.request.get('/api/extensions/research.weekly-desk/mainline-tracking?as_of='+day)
  expect(fixed.ok()).toBe(true)
  const {lines}=await fixed.json()
  expect(lines.recorded&&lines.pulse?.saved).toBe(true)
  await click('lineBoard')
  await click('mrTask')
  const prompt=app.locator('[data-mr-prompt]')
  await expect(prompt).toHaveValue(/只用截止前已公开的原文/, {timeout:45000})
  await expect(prompt).not.toHaveValue(/weekly\.mainline\.finding\.v1/)
  await app.locator('.mr-text summary').click()
  await app.locator('[data-mr-format]').check()
  await expect(prompt).toHaveValue(/weekly\.mainline\.finding\.v1/)
  await expect(prompt).toHaveValue(/response_template/)
  await app.locator('[data-mr-format]').uncheck()
  await app.locator('.mr-text summary').click()
  const current=await taskFile(page,app)
  const t=current.research_task
  expect(t.day).toBe(day)
  expect(t.scope_id).toMatch(/^sw3:/)
  expect(t.through).toBe(day)
  expect(t.scope.joint).toBeNull()
  expect(t.symbols.length).toBeGreaterThan(0)
  expect(JSON.stringify(current)).not.toMatch(/positions|watchlist|持仓成本|account|preferences|history_notes/)
  await capture('mainline-study',app.locator('.sheet'))
  const team=await taskFile(page,app,'team')
  expect(team.schema).toBe('weekly.mainline.team.v1')
  expect(team.tasks.map(t=>t.lane)).toEqual(['industry','valuation','challenge'])
  expect(new Set(team.tasks.map(w=>w.task_id)).size).toBe(3)
  for(const w of team.tasks){
    expect(w.symbols).toEqual(t.symbols)
    expect(w.evidence_id).toBe(t.evidence_id)
    expect(w.response_template.lane).toBe(w.lane)
    expect(w.response_template.task_id).toBe(w.task_id)
  }
  await app.locator('[data-mr-lane=challenge]').click()
  await expect(prompt).toHaveValue(/独立/)
  const check=(await taskFile(page,app)).research_task
  expect(check.task_id).not.toBe(t.task_id)
  expect(check.symbols).toEqual(t.symbols)
  expect(check.lane).toBe('challenge')
  expect(check).toEqual(team.tasks[2])
  await expect(app.locator('[data-mr-team]')).toHaveCount(0)
  await app.locator('[data-mr-lane=overview]').click()
  await app.locator('[data-mr-import]').click()
  const input=app.locator('[data-mr-content]')
  const preview=async data=>{
    await input.fill(JSON.stringify(data))
    await app.locator('[data-mr-preview]').click()
  }
  const reply=respond(t)
  await preview({...reply,status:'增强'})
  await expect(app.locator('[data-mr-message]')).toContainText('没有来源')
  await expect(app.locator('[data-mr-save]')).toHaveCount(0)
  await preview({...reply,through:'2031-01-01'})
  await expect(app.locator('[data-mr-message]')).toContainText('观察日期')
  await preview({...reply,task_id:(reply.task_id[0]==='c'?'a':'c').repeat(64)})
  await expect(app.locator('[data-mr-message]')).toContainText('任务版本已变化')
  await expect(app.locator('[data-mr-save]')).toHaveCount(0)
  await preview(reply)
  await expect(app.locator('[data-mr-preview-area]')).toContainText('大客户新增预算')
  await input.fill('invalid')
  await expect(app.locator('[data-mr-save]')).toHaveCount(0)
  await preview(reply)
  await app.locator('[data-mr-save]').click()
  await expect(app.locator('.mr-case')).toContainText(reply.thesis)
  await expect(app.locator('.mr-case')).toContainText(reply.invalidate)
  await app.locator('[data-mr-back]').click()
  await expect(app.locator('.pd-content h2')).toContainText(t.scope.name)
  await click('close')
  await expect.poll(codes).toEqual(before)
  await page.reload({waitUntil:'domcontentloaded'})
  await expect(rows).toHaveCount(10,{timeout:60000})
  await click('lineBoard')
  await click('mrArchive')
  await expect(app.locator('.mr-case')).toContainText(reply.thesis)
  await app.locator('[data-mr-update]').first().click()
  await expect(prompt).toHaveValue(/综合研判/)
  await app.locator('[data-mr-lane=update]').click()
  await expect(prompt).toHaveValue(/未附上次判断/)
  await expect(prompt).not.toHaveValue(/大客户新增预算/)
  await app.locator('[data-mr-lane=challenge]').click()
  await expect(prompt).toHaveValue(/替代解释/)
  expect(await prompt.inputValue()).not.toContain('大客户新增预算')
  await app.locator('[data-mr-history]').click()
  await app.locator('.mr-case > details').last().locator('summary').first().click()
  const del=app.locator('[data-mr-delete]').first()
  page.once('dialog',d=>d.dismiss())
  await del.click()
  await expect(del).toBeVisible()
  page.once('dialog',d=>d.accept())
  await del.click()
  await expect(app.locator('[data-mr-body]')).toContainText('还没有')
  await click('close')
  await expect.poll(codes).toEqual(before)
})

test('深研失败仍可读原样本，切换分工不带入账户或上次判断，手机返回原组',async({desk,page})=>{
  const {app,click,capture}=desk
  await theme(page,true)
  await click('lineBoard')
  const title=await app.locator('.pd-content h2').innerText()
  await page.route('**/research.weekly-desk/mainline-context?*',r=>r.abort(),{times:1})
  await click('mrTask')
  await expect(app.locator('[data-mr-prompt]')).toHaveValue(/完整任务不可用/)
  await app.locator('[data-mr-retry]').click()
  await expect(app.locator('[data-mr-download]')).toBeEnabled()
  await app.locator('[data-mr-lane=valuation]').click()
  await expect(app.locator('[data-mr-prompt]')).toHaveValue(/净利润|利润/)
  for(const width of [390,320]){
    await page.setViewportSize({width,height:844})
    await fit(app)
    for(const sel of ['.sheet','.mr-work','.mr-person','.mr-actions']){
      const gap=await app.locator(sel).first().evaluate(n=>n.scrollWidth-n.clientWidth)
      expect(gap,sel).toBeLessThanOrEqual(1)
    }
  }
  await capture('valuation-phone',app.locator('.sheet'))
  await app.locator('[data-mr-back]').click()
  await expect(app.locator('.pd-content h2')).toHaveText(title)
  await page.keyboard.press('Escape')
  await expect(app.locator('.sheet')).toHaveCount(0)
})
