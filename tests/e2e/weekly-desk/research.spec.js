const { test, expect } = require('./desk')
const { fit } = require('./visual')
const fs = require('node:fs/promises')

test('研究任务、无来源拦截、跨浏览器回传、复核与删除', async ({ page, desk }) => {
  const { app, click, tab, capture } = desk
  const field = app.locator('#dx-input')
  await field.fill('600001')
  await field.press('Enter')
  await expect(app.locator('.dr-block')).toBeVisible()
  await expect(app.locator('.life-trace')).not.toContainText('模拟')
  await click('export')
  const prompt = app.locator('[data-dr-out] textarea')
  await expect(prompt).toHaveValue(/最强反证/)
  expect(await prompt.inputValue()).not.toMatch(/weekly.finding|task_id|JSON/)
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
  await expect(app.locator('.wp-reason').first()).toBeVisible({ timeout: 60000 })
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
  await preview()
  await app.locator('[data-dr-save]').click()
  await expect(app.locator('[data-dr-delete]')).toHaveCount(1)
  await click('close')
  await tab(3)
  await expect(app.locator('#wp-history')).toContainText('核实回款')
  await expect(app.locator('#wp-history')).not.toContainText('模拟')
  await click('archive:600001.SH')
  await expect(app.locator('.dr-list')).toContainText('客户退出')
  await capture('research-archive')
  const del = app.locator('[data-dr-delete]')
  await del.click()
  await del.click()
  await expect(del).toHaveCount(0)
  await click('close')
  await expect(app.locator('#wp-history')).not.toContainText('核实回款')
})
