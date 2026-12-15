// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { initializeFrontendExtensions } from '@/extensions/bootstrap'
import { finalizeFrontendExtensions, getFrontendExtensionRoutes } from '@/extensions/registry'
import type { ChartMarker } from '@/components/EChartsCandlestick'

beforeAll(async () => {
  await initializeFrontendExtensions()
  finalizeFrontendExtensions(new Set())
})

vi.mock('@/pages/backtest/charts/useECharts', () => ({ useECharts: () => null }))

vi.mock('@/components/EChartsCandlestick', () => ({
  EChartsCandlestick: ({ markers }: { markers?: ChartMarker[] }) => (
    <div>{markers?.map(marker => `${marker.date}:${marker.kind}`).join(',')}</div>
  ),
}))

const first = { id: 'a', account_ref: 'acct_demo', name: '样本甲', dates_confirmed: true, start: '2026-01-04', end: '2026-01-08' }
const second = { id: 'b', account_ref: 'acct_other', name: '样本乙', dates_confirmed: false, start: '2026-01-01', end: '2026-01-11' }
const fill = { id: 'f', date: '2026-01-07', trade_date: '2026-01-05', settlement_date: '2026-01-07', review_date: '2026-01-05', review_basis: 'trade_date', side: 'buy', qty: 100, price: 5, fees: 1 }
const proxy = { ...fill, trade_date: null, review_date: '2026-01-07', review_basis: 'settlement_proxy' }
const trade = { id: 't', cycle_id: 'cycle_demo', account_id: 'a', symbol: '000001', name: '合成标的', start: '2026-01-05', end: '2026-01-08', status: 'closed', net_outcome: 'win', pnl: 125, fees: 2, fills: [fill] }
const batch = { id: 'batch-1', account_id: 'a', filename: 'synthetic.csv', created_at: '2026-01-08', count: 2, start: first.start, end: first.end }
const preview = { count: 4, buy_sell_count: 3, new_count: 2, duplicate_count: 1, uncertain_count: 1, start: first.start, end: first.end, warnings: ['一条记录需核对'] }
const summary = { count: 3, realized_pnl: 125, fees: 2, open_count: 1, unknown_count: 1 }
const bar = { date: '2026-01-05', open: 5, high: 6, low: 4, close: 5, volume: 1 }

let host: HTMLDivElement
let root: Root
let client: QueryClient
let requests: { url: string; method: string; body?: BodyInit | null }[]
let failedFilename: string
let coachFixture = false
let accounts: typeof first[]
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  requests = []
  failedFilename = ''
  coachFixture = false
  accounts = [first, second]
  let committed = false
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET'
    requests.push({ url, method, body: init.body })
    const parsed = new URL(url, 'http://localhost')
    switch (`${method} ${parsed.pathname}`) {
      case 'GET /api/trade-review/accounts': return json({ accounts })
      case 'POST /api/trade-review/accounts': {
        const added = { ...JSON.parse(String(init.body)), id: 'c' }
        accounts = [...accounts, added]
        return json(added)
      }
      case 'PATCH /api/trade-review/accounts/c': {
        const added = accounts.find(item => item.id === 'c')
        accounts = accounts.map(item => item.id === 'c' ? { ...item, dates_confirmed: true } : item)
        return json({ ...added, dates_confirmed: true })
      }
      case 'GET /api/trade-review/batches': return json({ batches: committed ? [batch] : [] })
      case 'POST /api/trade-review/import/preview': {
        const body = init.body
        const file = body instanceof FormData ? body.get('file') : null
        if (body instanceof FormData && body.get('account_id')) return json({ ...preview, format_label: '券商制表符交割单', has_unverified_trade_dates: true })
        const isKnown = file instanceof File && file.name === 'known.csv'
        return json({ account_id: isKnown ? 'a' : null, preview: isKnown ? preview : null, format_label: '券商制表符交割单', has_unverified_trade_dates: true })
      }
      case 'POST /api/trade-review/import/commit': {
        const body = init.body
        const file = body instanceof FormData ? body.get('file') : null
        if (file instanceof File && file.name === failedFilename) return json({ detail: '测试拒绝' }, 422)
        committed = true
        return json({ ...preview, batch_id: body instanceof FormData && body.get('account_id') === 'b' ? 'batch-2' : batch.id })
      }
      case 'POST /api/core/v1/snapshots': return json({ snapshot_id: 'synthetic-id', datasets: ['ledger.performance'] })
      case 'GET /api/trade-review/equity': return json({
        rows: [{ account_id: 'acct_demo', date: '2026-01-04', cash: 1300, market_value: null, equity: null, net_flow: 0, reason: 'missing_bar' },
          { account_id: 'acct_demo', date: '2026-01-05', cash: 1200, market_value: 125, equity: 1325, net_flow: 0, reason: 'missing_previous_close' }],
        coverage: { accounts: [{ account_id: 'acct_demo', opening_source: 'broker', days: 2, valued_days: 1, net_flow: 0, issues: { missing_bar: 1, missing_previous_close: 1 } }] },
      })
      case 'PUT /api/trade-review/accounts/a/opening-cash':
      case 'PUT /api/trade-review/accounts/a/equity-marks': return json({ ok: true })
      case 'GET /api/strategies': return json({ strategies: [{ id: 'local_demo', name: '模拟日线' }] })
      case 'POST /api/trade-review/strategy-snapshot': return json({ snapshot_id: 'demo-replay' }, 201)
      case 'GET /api/core/v1/ledger/strategy-matches':
      case 'GET /api/trade-review/strategy-matches': {
        const frozen = parsed.searchParams.has('snapshot_id')
        return json({ rows: [{ strategy_id: frozen ? 'library_entry' : 'trend',
          source: frozen ? 'strategy_engine' : 'reference_rule', name: frozen ? '策略库日线买点' : '趋势延续',
          eligible: 3, match_rate: 1 / 3, rule: '仅用首买前行情', excluded: { unverified_dates: 1 },
          matched: { cycles: 1, cycle_ids: ['cycle_demo'], realized_cycles: 1, win_rate: 1, paired_5d: 1, mean_excess_5d: 0.033 },
          control: { cycles: 2, cycle_ids: ['cycle_other'], realized_cycles: 0, paired_5d: 0 },
        }] })
      }
      case 'GET /api/trade-review/features': {
        const means = [1, 3, 5, 10].map(sessions => ({ sessions, samples: 8, paired_samples: 5, mean_return: 0.025, mean_excess: -0.012 }))
        const points = means.map(({ sessions }) => ({ sessions, date: '2026-01-12', asset_return: 0.04, benchmark_return: 0.03, excess_return: 0.01 }))
        return json({
          coverage: { last_session: '2026-01-12', summary: { holding_samples: 1, excluded: { unverified_dates: 1 }, post_entry: means, post_exit: means } },
          rows: [
            { trade_id: 't', symbol: '000001.SZ', start: trade.start, end: trade.end, closed: true,
              benchmark_symbol: '399001.SZ', entry_context: { as_of: '2025-12-31', volume_ratio_5d: 1.52 },
              holding: { mfe: 0.0721, mae: -0.061 }, post_entry: points, post_exit: points },
            { trade_id: 'u', symbol: '000001.SZ', reason: 'unverified_dates', post_entry: [], post_exit: [] },
          ],
        })
      }
      case 'GET /api/trade-review/overview': return json({
        performance: {
          cycles: 3, realized_cycles: 1, holding_samples: 1, open_cycles: 1, unknown_cycles: 1, proxy_cycles: 0,
          realized_pnl: 125, fees: 2, win_rate: 0.625, win_cycles: 1, loss_cycles: 0, flat_cycles: 0,
          daily: [{ date: '2026-01-08', realized_pnl: 125, cumulative_pnl: 125, cycles: 1 }],
          monthly: [{ month: '2026-01', realized_pnl: 125, cycles: 1 }],
          by_symbol: [{ symbol: '000001', realized_pnl: 125, cycles: 1 }],
        },
        ...(coachFixture ? { coach: {
          version: 'coach-test', mode: 'rules', verdict: '先看首笔仓位，不要只盯补仓。',
          findings: [{ id: 'first', kind: 'change', title: '第一笔亏损占主导', detail: '个股走弱，指数并未同步下跌。', trade_ids: ['t'] }],
          drill: { id: 'compare-market', trigger: '个股落后于同期指数', action: '重新评估原有仓位。', recheck: '比较新增周期的亏损。' },
          cases: [{ trade_id: 't', role: 'loss', title: '同日走势', detail: '区别成交价与收盘价。', stock_change_pct: 1, index_name: '合成指数', holding_market: { stock_change_pct: -12.5, index_change_pct: 2.3 } }],
        } } : {}),
        summary, trades: coachFixture || committed || parsed.searchParams.has('start') ? [trade, { ...trade, id: 'u', cycle_id: 'cycle_other', name: '日期未确认案例', account_id: 'b', status: 'unknown', pnl: null, fills: [{ ...proxy, review_date: '2026-01-05' }, { ...proxy, id: 'p2', review_date: '2026-01-06', side: 'sell' }] }, { ...trade, id: 'cmp', name: '指数对照案例', account_id: 'b', fills: [fill, { ...fill, id: 'sell', side: 'sell', trade_date: '2026-01-08', review_date: '2026-01-08' }] }, ...Array.from({ length: 5 }, (_, i) => ({ ...trade, id: `case-${i}`, name: `代表标的${i}` }))] : [],
        ...(committed ? { realized_groups: {
          close_year: [{ key: '2026', count: 1, realized_pnl: 125 }],
          close_quarter: [{ key: '2026-Q1', count: 1, realized_pnl: 125 }],
          account: [{ key: 'a', count: 1, realized_pnl: 125 }],
        } } : {}),
        findings: committed ? [
          { id: 'pattern', title: '样本发现', detail: '合成规则证据', count: 6, total: 12, history_count: 3, history_total: 10, trade_ids: ['missing', 't', ...Array.from({ length: 5 }, (_, i) => `case-${i}`)], control_count: 6, matched_mean_pnl: 15, control_mean_pnl: -8, by_account: [{ account_id: 'a', count: 6, total: 12, pnl: 90 }] },
          { id: 'thin', title: '小样本发现', count: 0, total: 12, trade_ids: [], control_mean_pnl: 4 },
        ] : [],
        ...(committed ? { transfers: [{ id: 1, account_id: 'a', batch_id: batch.id, date: '2026-01-07', operation: '银行转证券', amount: 1000 }] } : {}),
      })
      case 'GET /api/trade-review/trades/t/market': return json({ stock: [bar, { ...bar, date: '2026-01-08', close: 6 }], index: [], index_name: '合成指数', reason: '指数历史缺失' })
      case 'GET /api/trade-review/trades/u/market': return json({ stock: [bar, { ...bar, date: '2026-01-07', close: 6 }], index: [], index_name: '合成指数', marker_dates: ['2026-01-05'], reason: '本地个股日K覆盖不足；没有对应日K的日期不标注，也不平移到相邻日。' })
      case 'GET /api/trade-review/trades/cmp/market': return json({
        comparison: { start: '2026-01-05', end: '2026-01-08', asset_return: 0.2, benchmark_return: 0.1, excess_return: 0.1 },
        stock: [{ ...bar, date: '2026-01-01', close: 2 }, bar, { ...bar, date: '2026-01-08', close: 6 }], index: [{ ...bar, date: '2026-01-01', close: 2 }, bar, { ...bar, date: '2026-01-08', close: 5.5 }], index_name: '合成指数', marker_dates: ['2026-01-05'] })
      default: throw new Error(`Unexpected request: ${method} ${url}`)
    }
  })
})

afterEach(async () => {
  await act(async () => root.unmount())
  client.clear()
  host.remove()
  vi.unstubAllGlobals()
})

async function waitFor(test: () => void) {
  let failure: unknown
  for (let attempt = 0; attempt < 50; attempt++) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) })
    try { test(); return } catch (error) { failure = error }
  }
  throw failure
}
async function render() {
  const Page = getFrontendExtensionRoutes().find(route => route.path === '/trade-review')?.component
  expect(Page, '源码扩展应由宿主自动发现').toBeDefined()
  if (Page) await act(async () => root.render(<QueryClientProvider client={client}><Page /></QueryClientProvider>))
  await waitFor(() => expect(host.textContent).toContain('样本乙'))
}
async function click(label: string) {
  const button = [...host.querySelectorAll('button')].find(item => item.textContent?.trim().replace(/\s+/g, ' ').startsWith(label))
  expect(button, label).toBeDefined()
  await act(async () => button?.click())
}
async function change(label: string, value: string) {
  const input = [...host.querySelectorAll('input, select')].find((item): item is HTMLInputElement | HTMLSelectElement => (item instanceof HTMLInputElement || item instanceof HTMLSelectElement) && !![...item.labels ?? []].find(node => node.textContent?.includes(label)))
  expect(input, label).toBeDefined()
  if (!input) return
  const proto = input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(input, value)
  await act(async () => { input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })) })
}
async function chooseFile(drop = false, names = ['synthetic.csv']) {
  const input = host.querySelector('input[type=file]')
  const files = names.map(name => new File(['synthetic-only'], name, { type: 'text/csv' }))
  const event = new Event(drop ? 'drop' : 'change', { bubbles: true, cancelable: true })
  if (drop) Object.defineProperty(event, 'dataTransfer', { value: { files } })
  else Object.defineProperty(input, 'files', { value: files, configurable: true })
  await act(async () => { (drop ? input?.closest('label') : input)?.dispatchEvent(event) })
}

it('默认合看；可按来源筛选，再回到完整账本', async () => {
  await render()
  expect(requests.filter(request => request.url.includes('/overview')).map(request => request.url)).toEqual(['/api/trade-review/overview'])
  expect(requests.some(request => request.url.endsWith('/market'))).toBe(false)
  await change('账本账户', 'a')
  await click('应用筛选')
  await waitFor(() => expect(requests.some(request => request.url.endsWith('/overview?account_id=a'))).toBe(true))
  await click('清除筛选')
  expect([...host.querySelectorAll('select')].some(select => select.value === 'a')).toBe(false)
  expect(requests.filter(request => request.url.endsWith('/analysis'))).toHaveLength(0)
})

it('自动发现扩展；提交后零分析请求并可打开交易图表', async () => {
  await render()
  expect(requests.some(request => request.url === '/api/trade-review/overview')).toBe(true)
  await click('导入交割单')
  await chooseFile()
  await waitFor(() => expect(host.textContent).toContain('没有可核实的既有归属'))
  await change('导入来源 · synthetic.csv', 'a')
  await waitFor(() => expect(host.textContent).toContain('一条记录需核对'))
  expect(host.textContent).toMatch(/重复\s*1/)
  expect(host.textContent).toMatch(/异常或待核对\s*1/)
  expect(requests.filter(request => request.url.endsWith('/import/commit'))).toHaveLength(0)
  expect(requests.find(request => request.url.endsWith('/import/preview'))?.body).toBeInstanceOf(FormData)
  await click('确认导入')
  await click('返回账本')
  await click('行为分析')
  await waitFor(() => expect(host.textContent).toContain('样本发现'))
  expect(requests.filter(request => request.method === 'POST' && request.url.endsWith('/analysis'))).toHaveLength(0)
  expect(host.textContent).toContain('样本发现')
  expect(host.textContent).toContain('50.0%')
  expect(host.textContent).toContain('30.0%')
  const finding = [...host.querySelectorAll('h3')].find(item => item.textContent === '样本发现')?.closest('li')
  expect(finding?.textContent).toMatch(/命中.*6.*均笔盈亏 15\.00.*对照.*6.*均笔盈亏 -8\.00/)
  expect(finding?.textContent).toMatch(/样本甲.*6\/12.*90\.00/)
  expect(finding?.querySelectorAll(':scope > div > button')).toHaveLength(5)
  expect(host.textContent).toContain('样本不足')
  await click('数据管理')
  expect(host.textContent).toMatch(/样本乙\s*2026-01-01 至 2026-01-11/)
  await click('复盘总览')
  expect(host.textContent).toMatch(/已实现净盈亏\+125\.00/)
  expect(host.textContent).toMatch(/按年度2026 · 1 笔\+125\.00/)
  expect(host.textContent).toMatch(/按季度2026-Q1 · 1 笔\+125\.00/)
  expect(host.textContent).toMatch(/按账户样本甲 · 1 笔\+125\.00/)
  await click('交易明细')
  const transfers = [...host.querySelectorAll('h3')].find(item => item.textContent?.includes('资金划转'))?.parentElement
  expect(transfers?.textContent).toMatch(/不计入盈亏.*银行转证券.*1,000\.00/)
  await click('行为分析')
  await click('查看交易：合成标的')
  await waitFor(() => expect(host.textContent).toContain('指数历史缺失'))
  expect(host.querySelector('[role=dialog]')?.textContent).toMatch(/已实现盈亏.*125\.00/)
  expect(host.textContent).toContain('2026-01-05:buy')
  expect(host.textContent).toContain('2026-01-07')
  await click('关闭')
  await click('只看本次导入')
  await waitFor(() => expect(requests.some(request => request.url.endsWith('/overview?batch_ids=batch-1'))).toBe(true))
  expect(requests.filter(request => request.method === 'POST' && request.url.endsWith('/analysis'))).toHaveLength(0)
})

it('同批选择两份文件，失败只重试该文件且全程零分析请求', async () => {
  await render()
  await click('导入交割单')
  await chooseFile(true, ['known.csv', 'other.csv'])
  await waitFor(() => expect(host.textContent).toContain('没有可核实的既有归属'))
  const sources = [...host.querySelectorAll('select')].filter(node => node.labels?.[0]?.textContent?.includes('导入来源'))
  expect(sources.map(node => node.value)).toEqual(['a', ''])
  await change('导入来源 · other.csv', 'b')
  await waitFor(() => expect(host.textContent).toContain('确认导入 2 份'))
  expect(host.textContent).toContain('按交收日代理对齐行情')
  failedFilename = 'other.csv'
  await click('确认导入')
  await waitFor(() => expect(host.textContent).toContain('导入未确认成功'))
  await click('重新预览')
  await waitFor(() => expect(host.textContent).toContain('确认导入 1 份'))
  failedFilename = ''
  await click('确认导入')
  await waitFor(() => expect(host.textContent).toContain('样本乙 · 导入结果'))
  await click('返回账本')
  const sent = requests.filter(request => request.url.endsWith('/import/commit')).map(request => request.body instanceof FormData && request.body.get('account_id'))
  expect(sent).toEqual(['a', 'b', 'b'])
  expect(requests.filter(request => request.method === 'POST' && request.url.endsWith('/analysis'))).toHaveLength(0)
  expect(requests.some(request => request.url.includes('batch_ids='))).toBe(false)
  await click('只看本次导入')
  await waitFor(() => expect(requests.some(request => request.url.endsWith('/overview?batch_ids=batch-1&batch_ids=batch-2'))).toBe(true))
})

it('全账户日期区间显示覆盖范围；仅交收日按代理日定位且不平移', async () => {
  await render()
  await click('数据管理')
  expect(host.textContent).toContain('2026-01-01 至 2026-01-11')
  await click('复盘总览')
  await change('起始日期', '2026-01-01')
  await change('结束日期', '2026-01-11')
  await click('应用筛选')
  await click('交易明细')
  await waitFor(() => expect(host.textContent).toContain('日期未确认案例'))
  expect(requests.some(request => request.url === '/api/trade-review/overview?start=2026-01-01&end=2026-01-11')).toBe(true)
  await click('日期未确认案例 000001')
  const detail = host.querySelector('[role=dialog]')
  expect(detail?.textContent).toContain('成本/顺序未知')
  expect(detail?.textContent).toContain('只有交收日')
  expect(detail?.textContent).toContain('不是实际成交日')
  await waitFor(() => expect(detail?.textContent).toContain('2026-01-05:buy'))
  expect(requests.some(r => r.url.endsWith('/trades/u/market?end=2026-01-11'))).toBe(true)
  // 只有交收日的成交仍按代理日定位；无对应日 K 的 2026-01-06 不平移，只列出。
  expect(detail?.textContent).not.toContain('2026-01-06:sell')
  expect(detail?.textContent).toContain('以下日期没有对应日 K，未标记：2026-01-06')
  expect(detail?.textContent).toContain('成交日 未提供')
})

it('指数涨跌比较以实际成交区间内的共同交易日为基准', async () => {
  await render()
  await change('起始日期', '2026-01-01')
  await click('应用筛选')
  await click('交易明细')
  await waitFor(() => expect(host.textContent).toContain('指数对照案例'))
  await click('指数对照案例 000001')
  await waitFor(() => expect(host.querySelector('[role=dialog]')?.textContent).toContain('共同交易日 2026-01-05 至 2026-01-08 · 收盘涨跌：个股 20.00% / 指数 10.00%'))
  const detail = host.querySelector('[role=dialog]')
  expect(detail?.textContent).toContain('2026-01-05:buy')
  expect(detail?.textContent).not.toContain('2026-01-08:sell')
  expect(detail?.textContent).not.toMatch(/未核实|缺实际成交日期|只有交收日|代理/)
})

it('新增账户不再有人工核对日期门控', async () => {
  await render()
  await click('数据管理')
  await click('新增账户')
  await change('账户名称', '样本丙')
  await click('创建账户')
  await waitFor(() => expect(host.textContent).toContain('样本丙'))
  const added = requests.find(request => request.method === 'POST' && request.url.endsWith('/accounts'))
  expect(JSON.parse(String(added?.body))).toEqual({ name: '样本丙' })
  expect(host.textContent).not.toMatch(/核对日期|已用券商成交明细核对|保存确认/)
  expect(requests.some(request => request.method === 'PATCH')).toBe(false)
})

it('卡片标题使用 text-foreground，不再误用同名的 text-base 背景色 token', async () => {
  await render()
  await click('导入交割单')
  await chooseFile()
  await waitFor(() => expect(host.textContent).toContain('没有可核实的既有归属'))
  await change('导入来源 · synthetic.csv', 'a')
  await waitFor(() => expect(host.textContent).toContain('一条记录需核对'))
  expect(host.textContent).toContain('按交收日代理对齐行情')
  await click('确认导入')
  await click('返回账本')
  await click('行为分析')
  await waitFor(() => expect(host.textContent).toContain('样本发现'))
  await click('复盘总览')
  const titles = [...host.querySelectorAll('section > div > h2, h3')]
  expect(titles.length).toBeGreaterThan(3)
  for (const title of titles) expect(title.className).not.toMatch(/(^|\s)text-base(\s|$)/)
  for (const title of host.querySelectorAll('section > div > h2')) expect(title.className).toContain('text-foreground')
})

it('旧 overview 即使返回教练字段，账本也不显示或跟踪建议', async () => {
  coachFixture = true
  await render()
  await click('交易明细')
  await waitFor(() => expect(host.textContent).toContain('合成标的'))
  expect(host.textContent).not.toMatch(/先看首笔仓位|最该改|跟踪这条建议|运行 AI 分析/)
  expect(requests.filter(request => request.method === 'POST')).toEqual([])
})

it('从服务端展示绩效，快照使用已应用的筛选条件，月份可以下钻', async () => {
  coachFixture = true
  await render()
  await waitFor(() => expect(host.textContent).toContain('62.5%'))
  await change('证券代码', '000001.sz')
  await change('交易市场', 'SZ')
  await change('盈亏结果', 'win')
  await click('应用筛选')
  await waitFor(() => expect(requests.some(r => r.url.endsWith('symbol=000001.SZ&market=SZ&outcome=win'))).toBe(true))
  await click('研究快照')
  await click('创建快照')
  await waitFor(() => expect(host.textContent).toContain('synthetic-id'))
  const post = requests.find(r => r.url.endsWith('/snapshots'))
  expect(JSON.parse(String(post?.body))).toEqual({ symbol: '000001.SZ', market: 'SZ', outcome: 'win' })
  await click('关闭')
  await act(() => host.querySelector<HTMLButtonElement>('button[aria-label^="2026-01 "]')?.click())
  expect(host.textContent).toContain('2026-01 平仓')
  expect(host.textContent).toContain('合成标的')
})

it('按需加载交易特征，比较不同窗口的涨跌与超额，再查看单笔依据', async () => {
  await render()
  await change('起始日期', '2026-01-01')
  await click('应用筛选')
  await waitFor(() => expect(requests.some(r => r.url.includes('overview?start='))).toBe(true))
  expect(requests.some(r => r.url.includes('review/features'))).toBe(false)
  await click('交易特征')
  await waitFor(() => expect(host.textContent).toContain('+7.21%'))
  expect(requests.some(r => r.url.endsWith('/features?start=2026-01-01'))).toBe(true)
  expect(host.textContent).toContain('+2.50%')
  expect(host.textContent).toContain('缺完整成交日')
  await click('超额涨跌')
  expect(host.textContent).toContain('-1.20%')
  expect(host.textContent).toContain('5 个样本')
  await click('10 日')
  expect(host.textContent).toContain('10 日超额')
  await click('合成标的')
  expect(host.textContent).toContain('2025-12-31')
  expect(host.textContent).toContain('1.52 倍')
  await click('查看成交')
  await waitFor(() => expect(host.querySelector('[role=dialog]')?.textContent).toContain('买卖明细'))
})

it('净值只按整账户和日期查询，区分估值缺口，支持补录日终资产', async () => {
  await render()
  await change('证券代码', '600000')
  await click('应用筛选')
  await click('账户净值')
  await waitFor(() => expect(host.textContent).toContain('仅保留账户与日期'))
  expect(requests.some(r => r.url.includes('/equity'))).toBe(false)
  await click('仅保留账户与日期')
  await waitFor(() => expect(host.textContent).toContain('1,325.00'))
  expect(host.textContent).toContain('缺少日线')
  expect(host.textContent).toContain('1 / 2')
  await click('补录资产')
  await change('期初现金', '1000')
  await click('保存期初现金')
  await waitFor(() => expect(requests.some(r => r.url.endsWith('/accounts/a/opening-cash') && r.method === 'PUT')).toBe(true))
  const input = host.querySelector('textarea')!
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  setter.call(input, '2026-01-04,1234.56')
  await act(async () => { input.dispatchEvent(new Event('input', { bubbles: true })) })
  await click('保存日终资产')
  await waitFor(() => expect(requests.some(r => r.url.endsWith('/accounts/a/equity-marks'))).toBe(true))
  expect(JSON.parse(String(requests.find(r => r.url.endsWith('/equity-marks'))?.body))).toEqual({
    rows: [{ date: '2026-01-04', equity: '1234.56' }],
  })
})

it('策略匹配按需重放日线，使用快照结果并按脱敏周期下钻', async () => {
  await render()
  await change('起始日期', '2026-01-01')
  await click('应用筛选')
  await click('策略匹配')
  await waitFor(() => expect(host.textContent).toContain('趋势延续'))
  expect(host.textContent).toContain('3.3%')
  expect(requests.some(r => r.url.endsWith('/strategy-snapshot'))).toBe(false)
  await waitFor(() => expect(host.textContent).toContain('模拟日线'))
  await change('股票日线策略', 'local_demo')
  await click('重放并保存快照')
  await waitFor(() => expect(host.textContent).toContain('demo-replay'))
  expect(host.textContent).toContain('策略库日线买点')
  const req = requests.find(r => r.url.endsWith('/strategy-snapshot'))
  expect(JSON.parse(String(req?.body))).toEqual({ strategy_id: 'local_demo', start: '2026-01-01' })
  await click('查看命中')
  expect(host.textContent).toContain('合成标的')
  expect(host.textContent).not.toContain('日期未确认案例')
})
