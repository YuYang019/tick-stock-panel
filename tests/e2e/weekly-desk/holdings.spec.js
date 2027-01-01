const { test, expect } = require('./desk')
const { nativeChart, fit } = require('./visual')

test('登记、非必填资金、多笔修改、逐笔删除、刷新与空仓', async ({ desk, page }) => {
  const { app, day, tab, click, capture } = desk
  const lots = async () => (await (await page.request.get('/api/lots')).json()).lots
  const dialog = app.locator('[data-lot-form]')
  const funds = app.locator('[data-calc]')
  const board = app.locator('[data-board]')
  const stock = board.locator('[data-idx]').filter({ hasText: '600000.SH' })
  const checkAdvice = [], paper = []
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname
    if (path.endsWith('/research.weekly-desk/advice')) checkAdvice.push(r.postDataJSON())
    if (path.startsWith('/api/paper/')) paper.push(path)
  })
  const add = async (qty, cost) => {
    await app.locator('[data-add-lot]').click()
    for (const [name, v] of Object.entries({ symbol: '600000.SH', qty, cost, day })) {
      await dialog.locator('[name=' + name + ']').fill(v)
    }
    await dialog.locator('[type=submit]').click()
    await expect(dialog).toBeHidden()
  }
  await tab(2)
  await expect(app.locator('[data-book],a[href="/paper"],[data-stress],[data-trades]')).toHaveCount(0)
  await expect(app.locator('.wd-book')).not.toContainText(/模拟盘|同跌|情景|试算/)
  await click('rules')
  await app.locator('[name=slots]').fill('5')
  await app.locator('[name=entry]').fill('50')
  await app.locator('[data-fit]').click()
  await expect(app.locator('[name=stockCap]')).toHaveValue('50')
  await click('close')
  await expect(board.locator('.empty')).toBeVisible()
  expect(await lots()).toEqual([])
  await add('100', '100')
  await expect(stock).toContainText('100 股')
  await expect(board.locator('.wh-stats')).toContainText('12,000.00')
  await expect(board.locator('.wh-stats')).toContainText('+2,000.00')
  await expect(app.locator('[data-funds]')).toBeHidden()
  await nativeChart(page)
  await capture('without-funds')
  await app.locator('[data-open-calc]').click()
  await funds.locator('[data-budget-assets]').fill('100000')
  await funds.locator('[data-budget-verified]').click()
  await expect(app.locator('[data-funds]')).toContainText('12.0%')
  await expect(app.locator('.tp-table')).toHaveCount(0)
  expect(checkAdvice).toEqual([])
  await app.locator('[data-open-calc]').click()
  await funds.locator('[data-budget-peak]').fill('105000')
  await funds.locator('[data-budget-verified]').click()
  await expect(app.locator('[data-funds]')).toContainText('4.76%')
  await expect(app.locator('.tp-table,[data-trades]')).toHaveCount(0)
  await expect.poll(() => checkAdvice.length).toBe(1)
  expect(checkAdvice[0].watch).toEqual([])
  expect(checkAdvice[0].positions).toHaveLength(1)
  expect(checkAdvice[0].positions[0].symbol).toBe('600000.SH')
  await expect(stock).toContainText('100 股')
  await nativeChart(page)
  await app.locator('[data-clear-money]').click()
  await add('200', '85')
  await expect(stock).toContainText('300 股')
  await expect(stock).toContainText('90.00')
  await stock.locator('[data-batches]').click()
  const batch = app.locator('.wh-lot').filter({ hasText: '85.00' })
  await batch.locator('[data-change-lot]').click()
  await dialog.locator('[name=qty]').fill('300')
  await dialog.locator('[type=submit]').click()
  await expect(stock).toContainText('400 股')
  await stock.locator('[data-batches]').click()
  await expect(batch).toContainText('300 股')
  await capture('batches')
  await batch.locator('[data-delete-lot]').click()
  await expect(dialog.locator('[data-cancel]')).toBeFocused()
  await dialog.locator('[data-cancel]').click()
  const before = await lots()
  expect(before).toHaveLength(2)
  const keep = before.find((x) => x.qty === 100)
  await batch.locator('[data-delete-lot]').click()
  await dialog.locator('[data-confirm-delete]').click()
  await expect(stock).toContainText('100 股')
  expect(await lots()).toEqual([keep])
  await tab(0)
  await click('fcPanel:hold')
  await expect(app.locator('.recap-position')).toContainText('100 股')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(app.locator('[data-a="fcPanel:hold"]')).toBeVisible({timeout:45000})
  await click('fcPanel:hold')
  await expect(app.locator('.recap-position')).toContainText('100 股')
  await tab(2)
  await stock.locator('[data-delete-lot]').click()
  await dialog.locator('[data-confirm-delete]').click()
  await expect(board.locator('.empty')).toBeVisible()
  await expect(page.locator('[slot=native-chart] canvas')).toHaveCount(0)
  expect(await lots()).toEqual([])
  await tab(0)
  await expect(app.locator('.recap-position')).toHaveCount(0)
  await tab(2)
  await click('prev')
  await expect(app.locator('#personal')).toContainText('历史周不引用当前账户')
  await expect(app.locator('[data-add-lot],[data-delete-lot]')).toHaveCount(0)
  expect(paper).toEqual([])
})

test('手机上处理带提醒批次，删除后只清除关联提醒', async ({ desk, page }) => {
  const { app, tab, day, capture } = desk
  const saved = await page.request.post('/api/lots', {
    data: {
      symbol: '600001.SH',
      qty: 200,
      cost_price: 34,
      buy_date: day,
      target_pct: 10,
      remind_date: day,
      lead_days: 1,
    },
  })
  expect(saved.ok()).toBe(true)
  const { lot } = await saved.json()
  const rules = async () => {
    const response = await page.request.get('/api/monitor-rules')
    expect(response.ok()).toBe(true)
    return (await response.json()).rules.filter((r) => r.lot_id === lot.id)
  }
  expect(await rules()).toHaveLength(2)
  await tab(2)
  await expect(app.locator('.wh-name')).toContainText('600001.SH')
  await nativeChart(page)
  for (const width of [1280, 940, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await fit(app)
    // Scrolling checks miss tabs whose labels overlap within a flex row.
    const overlap = await app.locator('.wd-personal button:visible').evaluateAll((nodes) => {
      const boxes = nodes.map((node) => node.getBoundingClientRect())
      return nodes.flatMap((a, i) => nodes.slice(i + 1).filter((_, delta) => {
        const x = boxes[i], y = boxes[i + 1 + delta]
        return Math.min(x.right, y.right) - Math.max(x.left, y.left) > 1 &&
          Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 1
      }).map((b) => a.textContent + ' / ' + b.textContent))
    })
    expect(overlap, '个人导航存在遮挡，视口宽度 ' + width).toEqual([])
    if (width === 390) await capture('mobile-holdings')
    await app.locator('[data-delete-lot]').click()
    const dialog = app.locator('[data-lot-form]')
    await expect(dialog).toContainText('关联的提醒')
    await fit(app)
    if (width === 390) await capture('delete-confirmation')
    if (width === 320) await dialog.locator('[data-confirm-delete]').click()
    else await dialog.locator('[data-cancel]').click()
  }
  await expect(app.locator('.wh-list .empty')).toBeVisible()
  expect(await rules()).toEqual([])
})
