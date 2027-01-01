const { test, expect } = require('./desk')
const { fit } = require('./visual')
const fs = require('node:fs/promises')

test('研究任务、无来源拦截、跨浏览器回传、复核与删除', async ({ page, desk }) => {
  const { app, click, tab, capture } = desk
  const field = app.locator('#dx-input')
  await field.fill('600001')
  await field.press('Enter')
  await click('vwPane:3')
  await expect(app.locator('.dr-block')).toBeVisible()
  await expect(app.locator('.life-trace')).not.toContainText('模拟')
  await click('export')
  const prompt = app.locator('[data-dr-out] textarea')
  await expect(prompt).toHaveValue(/最强反证/)
  expect(await prompt.inputValue()).not.toMatch(/weekly.finding|task_id|JSON/)
  await expect(prompt).toHaveValue(/旧预期与新预期/)
  await expect(app.locator('.nr-window')).toContainText('同行中位')
  await expect(app.locator('.nr-summary')).toContainText('叙事待核实')
  await capture('web-brief')
  await click('close')
  await click('contrast')
  await expect(app.locator('#download')).toBeDisabled()
  const peer = app.locator('[aria-label="添加比较公司"]')
  await peer.fill('600000')
  await peer.press('Enter')
  await expect(app.locator('.dr-table')).toContainText('600000.SH')
  await fit(app)
  await capture('research-comparison')
  const download = page.waitForEvent('download')
  await app.locator('#download').click()
  const payload = JSON.parse(await fs.readFile(await (await download).path(), 'utf8'))
  const result = payload.research_task.response_template
  expect(result.findings.map((v) => v.symbol)).toEqual(['600001.SH', '600000.SH'])
  await page.evaluate(() => localStorage.removeItem('weekly-desk.research.v1'))
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(app.locator('.fc-overview').first()).toBeVisible({ timeout: 60000 })
  await expect(app.locator('.dr-notice')).toHaveCount(0)
  await tab(3)
  await expect(app.locator('#wp-history')).not.toContainText('我的判断有变化吗')
  await tab(2)
  await click('archive')
  const preview = async () => {
    await app.locator('[data-dr-json]').fill(JSON.stringify(result))
    await app.locator('[data-dr-preview]').click()
  }
  await preview()
  await expect(app.locator('.dr-message')).toContainText('替换模板')
  result.conclusion = '测试回传'
  for (const v of result.findings) {
    Object.assign(v, {
      thesis: '需求有待确认', fact: '证据不足', counter: '应收增加',
      invalidate: '客户退出', next_check: '核实回款', missing: '原始财报',
    })
  }
  result.findings[0].priority = '重点研究'
  await preview()
  await expect(app.locator('.dr-message')).toContainText('待核实')
  result.findings[0].priority = '待核实'
  const story = {
    phase: '形成', source_no: 1, story: '演示预期', previous: '样品',
    change: '假设转为批量交付', priced_in: '未知', leadership: '候选稀缺',
    substitute: '同行', alternative: '市场普涨', catalyst: '新增交付',
    routes: ['甲', '乙'].map(name => ({
      name, link: '环节', product: '可选', company: '可替代', profit: '未知', bypass: '自研',
    })),
  }
  result.findings[0].narrative = story
  await preview()
  await expect(app.locator('.dr-message')).toContainText('原文')
  result.findings[0].sources = [{
    title: '演示', url: 'https://example.org/report', published_at: desk.day + 'T14:00:00+08:00',
  }]
  await preview()
  await app.locator('[data-dr-save]').click()
  await expect(app.locator('[data-dr-delete]')).toHaveCount(1)
  await click('close')
  await tab(3)
  await expect(app.locator('#wp-history')).toContainText('核实回款')
  await expect(app.locator('#wp-history')).not.toContainText('模拟')
  await click('archive:600001.SH')
  await expect(app.locator('.dr-list')).toContainText('客户退出')
  await expect(app.locator('.dr-list .nr-report')).toContainText('市场普涨')
  await app.locator('.dr-list [data-nr-event]').click()
  await expect(app.locator('.dr-list [data-nr-result]')).toContainText('窗口未结束')
  await fit(app)
  await capture('research-archive')
  const del = app.locator('[data-dr-delete]')
  await del.click()
  await del.click()
  await expect(del).toHaveCount(0)
  await click('close')
  await expect(app.locator('#wp-history')).not.toContainText('核实回款')
})
