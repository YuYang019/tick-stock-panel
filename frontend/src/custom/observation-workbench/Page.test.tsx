// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { api, ApiError, type ObservationAiResult, type ObservationCatalog } from '@/lib/api'
import { storage } from '@/lib/storage'
import { makeAiPanel } from './AiChartDialog'
import { DEFAULT_VIEW } from './model'
import Page from './Page'
import FundResearchPage from './FundResearchPage'
import { HEALTH, PRESETS } from './presets'

const chart = vi.hoisted(() => ({ update: [] as ((event: unknown) => void)[], setOption: vi.fn() }))
vi.mock('echarts', () => ({
  init: () => ({ setOption: chart.setOption, dispose: vi.fn(), resize: vi.fn(),
    on: (_name: string, handler: (event: unknown) => void) => chart.update.push(handler),
    off: vi.fn(), isDisposed: () => false, getZr: () => ({ on: vi.fn(), off: vi.fn() }) }), connect: vi.fn(), disconnect: vi.fn(),
}))

const catalog: ObservationCatalog = {
  indices: [{ symbol: '399283.SZ', name: '机器人50' }, { symbol: '000300.SH', name: '沪深 300' }],
  metrics: [
    { id: 'breadth_trin', label: '阿姆氏指数 TRIN', unit: '倍', description: '', op: null },
    { id: 'breadth_above_ma20_pct', label: 'MA20 上方占比', unit: '%', description: '', op: null },
  ],
  functions: [{ name: 'ts_mean', parameters: ['x', 'n'] }],
}
const dates = ['2026-11-16', '2026-11-17', '2026-11-18']
const widthSource = 'market:breadth_above_ma20_pct'
const aiResult = (title: string, mean = false): Extract<ObservationAiResult, { type: 'draft' }> => ({
  type: 'draft', draft: { title, axis: 'raw', curves: [
    { source: widthSource, recipe: 'raw' },
    ...(mean ? [{ source: widthSource, recipe: 'mean' as const, period: 20 }] : []),
  ] }, sources: { [widthSource]: { kind: 'market', field: 'breadth_above_ma20_pct' } },
})
let host: HTMLDivElement
let root: Root
let client: QueryClient

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  chart.update.length = 0
  chart.setOption.mockClear()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.spyOn(storage.observationDraft, 'get').mockReturnValue({ version: 3, view: DEFAULT_VIEW })
  vi.spyOn(storage.observationDraft, 'set').mockImplementation(() => {})
  vi.spyOn(api, 'observationCatalog').mockResolvedValue(catalog)
  vi.spyOn(api, 'observationSyncStatus').mockResolvedValue({ items: [], history: [], next_tick: null })
  vi.spyOn(api, 'observationModel').mockResolvedValue({ model: 'test' })
  vi.spyOn(api, 'observationBoards').mockResolvedValue({ schema_version: 3, revision: 0, boards: [] })
  vi.spyOn(api, 'observationCheck').mockImplementation(async (inputs, formulas) => ({ formulas: formulas.map(formula => {
    const offset = formula.indexOf('zz')
    const errors = offset >= 0 ? [{ code: 'E001', message: '未知输入: zz', offset }]
      : inputs.length ? [] : [{ code: 'E001', message: '未知输入: a', offset: 0 }]
    return { ok: !errors.length, errors, warmup_bars: 1 }
  }) }))
  vi.spyOn(api, 'observationPreview').mockImplementation(async view => ({ dates,
    market_confirmation: { date: dates[1], samples: 4000, limit_down_samples: 3900 },
    series: view.series.map((curve, index) => ({ id: curve.id, status: 'ok', values: [index + 1, index + 10, null] })),
  }))
})

afterEach(async () => {
  await act(async () => root.unmount())
  client.clear()
  host.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const settle = (ms = 25) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
async function settleUntil(isReady: () => boolean) {
  const deadline = Date.now() + 2500
  while (!isReady() && Date.now() < deadline) await settle()
  expect(isReady()).toBe(true)
}
const editor = () => document.querySelector<HTMLElement>('[aria-label="编辑图"]')!
const buttonText = (label: string, scope: ParentNode = document) => [...scope.querySelectorAll('button')].find(button => button.textContent?.trim() === label)!
const labelled = (label: string, scope: ParentNode = document) => scope.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
const field = <Field extends HTMLInputElement | HTMLTextAreaElement>(label: string) => {
  const target = [...editor().querySelectorAll('label')].find(item => item.textContent?.trim() === label)!
  return target.control as Field
}

async function mount(screen = <Page />) {
  await act(async () => root.render(<QueryClientProvider client={client}>{screen}</QueryClientProvider>))
  await settle()
}

async function click(button: HTMLElement) {
  expect(button).toBeTruthy()
  await act(async () => button.click())
  await settle()
}

async function enter(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('waits for a compatible backend before previewing and recovers after a restart', async () => {
  vi.mocked(api.observationBoards).mockResolvedValueOnce(JSON.parse('{"schema_version":2,"revision":0,"boards":[]}'))
  await mount()
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('后端为 v2')
  expect(api.observationPreview).not.toHaveBeenCalled()
  expect(storage.observationDraft.set).not.toHaveBeenCalled()
  await click(buttonText('重新检查版本'))
  await settleUntil(() => vi.mocked(api.observationPreview).mock.calls.length === 1)
  expect(host.querySelector('[role="alert"]')).toBeNull()
})

it('opens a fresh market checkup and reuses one indicator for a historical condition and an as-of report', async () => {
  vi.mocked(storage.observationDraft.get).mockReturnValue(null)
  const summary = { count: 1, up: 1, median: 3, worst: -2 }
  const events = vi.spyOn(api, 'observationEvents').mockResolvedValue({ cases: [], baseline: summary, events: summary })
  const interpret = vi.spyOn(api, 'observationInterpret').mockResolvedValue({ day: dates[1], findings: [], status: '事实摘要', facts: {} })
  await mount()
  await settleUntil(() => host.querySelectorAll('[role=img]').length === HEALTH.panels.length)
  const band = chart.setOption.mock.calls.flatMap(([option]) => option.series).find(series => series.name === '当日股票分布 P10–P90')
  expect(band.encode).toEqual({ x: 0, y: [1, 2] })
  expect(band.data).toEqual([[0, 2, 4]])
  await click(buttonText('比较 / 设条件 / 解读'))
  await click(buttonText('和历史比'))
  const rank = vi.mocked(storage.observationDraft.set).mock.lastCall![0]!.view.series.at(-1)!
  expect(rank.inputs.a).toEqual({ kind: 'series', field: 'lower' })
  const select = [...host.querySelectorAll('label')].find(label => label.textContent?.startsWith('目标图'))!.control as HTMLSelectElement
  await act(async () => { select.value = 'distribution'; select.dispatchEvent(new Event('change', { bubbles: true })) })
  await click(buttonText('设为条件'))
  const rule = vi.mocked(storage.observationDraft.set).mock.lastCall![0]!.view.series.at(-1)!
  expect(rule.inputs.a).toEqual({ kind: 'series', field: rank.id })
  await click(buttonText('查历史'))
  expect(events).toHaveBeenCalledWith(expect.objectContaining({ end: dates[1] }), rule.id, '000300.SH', 5, expect.any(AbortSignal))
  await click(buttonText('解读这一天'))
  expect(interpret).toHaveBeenCalledWith(expect.anything(), dates[1], expect.arrayContaining([rule.id]), expect.any(String), expect.any(AbortSignal), expect.objectContaining({ condition: rule.id }))
  expect(host.textContent).toContain('事实摘要')
  for (const preset of Object.values(PRESETS)) expect(preset.series.length).toBeLessThanOrEqual(12)
})

const aiDialog = () => document.querySelector<HTMLElement>('[aria-label="AI 画图"]')!

it('shows coverage at the selected cutoff and discards a reading when the quarter changes', async () => {
  vi.mocked(api.observationCatalog).mockResolvedValue({ ...catalog, fund_disclosure_sources: ['fixture'] })
  vi.spyOn(api, 'observationFundReport').mockImplementation(async (key, as_of) => ({ ...key, as_of,
    status: 'not_synced', ann_date: null, nav_ann_date: null, concentration_pct: null, holdings: [], history: [] }))
  const query = vi.spyOn(api, 'observationCrowding').mockImplementation(async key => ({ ...key, snapshot: key.period,
    previous_period: '2026-06-30', expected: 3, disclosed: 1, usable: 1, paired: 0, nav_count: 0, distinct_stocks: 10,
    members: [], ranking: [], paired_changes: [], common_slot_pct: null, top20_value_pct: null, nav_median_pct: null,
    paired_top20_delta_pp: null, paired_common_slot_delta_pp: null, paired_current_pct: null, paired_previous_pct: null }))
  vi.spyOn(api, 'interpretCrowding').mockImplementation(async key => ({ status: '事实摘要', snapshot: key.period, findings: [{ id: 'coverage', fact: '本季可见证据' }] }))
  await mount(<MemoryRouter initialEntries={[`/fund-research?as_of=${dates[1]}`]}><FundResearchPage /></MemoryRouter>)
  await settleUntil(() => !!host.textContent?.includes('单只持仓与共同重仓'))
  await click([...host.querySelectorAll('summary')].find(item => item.textContent?.includes('公募季报'))!)
  const choose = async (label: string, value: string) => {
    const select = [...host.querySelectorAll('label')].find(item => item.textContent?.startsWith(label))!.control as HTMLSelectElement
    await act(async () => { select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })) })
  }
  await choose('观察对象', 'sample')
  await settleUntil(() => !!host.textContent?.includes('完整前十不足两个组合'))
  expect(query.mock.calls[0][0].as_of).toBe(dates[1])
  await click(buttonText('解读本季样本'))
  await settleUntil(() => !!host.textContent?.includes('本季可见证据'))
  await choose('报告期', '2026-06-30')
  expect(host.textContent).not.toContain('本季可见证据')
})

it('pins an immutable shared curve on the board without replacing the draft', async () => {
  const curve = { ...DEFAULT_VIEW.series[0], id: `pub1_${'a'.repeat(40)}` }
  const publication = { root: curve.id, series: [curve] }
  vi.spyOn(api, 'observationPublications').mockResolvedValue([publication])
  const publish = vi.spyOn(api, 'publishObservation').mockResolvedValue(publication)
  await mount()
  await click([...host.querySelectorAll('summary')].find(item => item.textContent?.includes('共享指标库'))!)
  await settleUntil(() => !!buttonText('引用到本看板'))
  await click(buttonText('发布固定版本'))
  expect(publish.mock.calls[0][0].root).toBe(DEFAULT_VIEW.series[0].id)
  await click(buttonText('引用到本看板'))
  await settleUntil(() => !!buttonText('已在看板中'))
  expect(vi.mocked(api.observationPreview).mock.lastCall?.[0].series).toEqual([...DEFAULT_VIEW.series, curve])
})

it('opens quarterly evidence on demand and only synchronizes the selected fund quarter', async () => {
  vi.mocked(api.observationCatalog).mockResolvedValue({ ...catalog, fund_disclosure_sources: ['fixture'] })
  const lookup = vi.spyOn(api, 'observationFundReport').mockImplementation(async (key, as_of) => ({ ...key, as_of,
    status: 'not_synced', ann_date: null, nav_ann_date: null, concentration_pct: null, holdings: [], history: [] }))
  const sync = vi.spyOn(api, 'syncObservationFund').mockResolvedValue({ batches: 1 })
  await mount(<MemoryRouter initialEntries={[`/fund-research?as_of=${dates[1]}`]}><FundResearchPage /></MemoryRouter>)
  expect(lookup).not.toHaveBeenCalled()
  await settleUntil(() => !!host.textContent?.includes('单只持仓与共同重仓'))
  const summary = [...host.querySelectorAll('summary')].find(item => item.textContent?.includes('公募季报'))!
  await click(summary)
  await settleUntil(() => !!host.textContent?.includes('本地还没有该季记录'))
  await click(buttonText('同步此季'))
  const key = { symbol: '005827.OF', period: '2026-09-30', provider: 'fixture' }
  expect(sync.mock.calls[0][0]).toEqual(key)
  expect(lookup).toHaveBeenCalledWith(key, dates[1], expect.any(AbortSignal))
  expect(lookup.mock.calls.length).toBeGreaterThan(1)
})

it('links a missing funding pack to its data profile without changing the board', async () => {
  const metric = { id: 'margin_net_5d', label: '沪深近 5 日融资净买入', unit: '亿元', description: '', op: null,
    pack: 'margin', pack_title: '沪深融资', providers: ['tushare'], flow: true, synced: false }
  vi.mocked(storage.observationDraft.get).mockReturnValue({ version: 3, view: PRESETS['资金与风险'] })
  vi.mocked(api.observationCatalog).mockResolvedValue({ ...catalog, metrics: [metric] })
  const sync = vi.spyOn(api, 'observationSyncPack')
  await mount()
  await settleUntil(() => !!host.querySelector('a[aria-label="查看沪深融资数据"]') && host.querySelectorAll('[role=img]').length === 4)
  expect(host.querySelector('a[aria-label="查看沪深融资数据"]')?.getAttribute('href')).toBe('/data#dataset-margin')
  expect(sync).not.toHaveBeenCalled()
  expect(host.querySelectorAll('[role=img]')).toHaveLength(4)
  expect(chart.setOption.mock.calls.flatMap(([option]) => option.series)).toContainEqual(expect.objectContaining({ id: 'margin-flow', type: 'bar' }))
})
const aiPrompt = () => aiDialog().querySelector('textarea')!

it('builds relative strength and percentage-point formulas with the manual recipes', () => {
  const relative: Extract<ObservationAiResult, { type: 'draft' }> = {
    type: 'draft', draft: { title: '相对强弱', axis: 'raw', curves: [{ source: 'target', benchmark: 'benchmark', recipe: 'relative', period: 2 }] },
    sources: { target: { kind: 'index', field: 'close', symbol: '399283.SZ' },
      benchmark: { kind: 'index', field: 'close', symbol: '000300.SH' } },
  }
  expect(makeAiPanel(relative, DEFAULT_VIEW, catalog).curves[0]).toMatchObject({
    inputs: { a: relative.sources.target, b: relative.sources.benchmark },
    formula: '100 * ((a / b) / ts_delay(a / b, 2) - 1)', unit: '%',
  })
  const delta = aiResult('百分点变化')
  delta.draft.curves[0].recipe = 'delta'
  delta.draft.curves[0].period = 2
  expect(makeAiPanel(delta, DEFAULT_VIEW, catalog).curves[0]).toMatchObject({ formula: 'ts_delta(a, 2)', unit: '百分点' })
})

async function openAi() {
  vi.spyOn(api, 'strategyAiStatus').mockResolvedValue({ configured: true, has_key: true, has_model: true })
  await mount()
  await click(buttonText('AI 画图', host))
  await click(buttonText('画站上 20 日线比例', aiDialog()))
}

it('generates and revises a preview without mutating the board until one undoable addition', async () => {
  const original = aiResult('AI 初稿')
  const revised = aiResult('AI 修改稿', true)
  const generate = vi.spyOn(api, 'observationAiDraft').mockResolvedValueOnce(original).mockResolvedValueOnce(revised)
  await openAi()
  await click(buttonText('生成草稿', aiDialog()))
  await settleUntil(() => !buttonText('加入看板', aiDialog()).disabled)
  expect(aiDialog().textContent).toContain('草稿预览')
  expect([...host.querySelectorAll('[role=img]')].filter(node => !aiDialog().contains(node))).toHaveLength(3)
  await enter(aiPrompt(), '再加一条 20 日均线')
  await click(buttonText('修改草稿', aiDialog()))
  await settleUntil(() => aiDialog().textContent!.includes('草稿预览') && aiDialog().textContent!.includes('AI 修改稿'))
  expect(generate.mock.calls[1][0].previous).toEqual(original.draft)
  expect(api.observationPreview).toHaveBeenCalledWith(expect.objectContaining({ series: [
    expect.objectContaining({ formula: 'a', unit: '%' }), expect.objectContaining({ formula: 'ts_mean(a, 20)', unit: '%' }),
  ] }), expect.any(AbortSignal))
  await click(buttonText('加入看板', aiDialog()))
  expect(host.querySelectorAll('[role=img]')).toHaveLength(4)
  await click(labelled('撤销'))
  expect(host.querySelectorAll('[role=img]')).toHaveLength(3)
  expect(aiDialog()).toBeNull()
})

it('keeps a good preview after missing data and hands off an uncommitted draft to the editor', async () => {
  vi.spyOn(api, 'observationAiDraft').mockResolvedValueOnce(aiResult('可用草稿')).mockResolvedValueOnce(aiResult('缺数据', true))
  await openAi()
  await click(buttonText('生成草稿', aiDialog()))
  await settleUntil(() => !buttonText('手动调整', aiDialog()).disabled)
  vi.mocked(api.observationPreview).mockResolvedValueOnce({ dates: [], series: [] })
  await enter(aiPrompt(), '加条均线')
  await click(buttonText('修改草稿', aiDialog()))
  expect(aiDialog().querySelector('[role=alert]')?.textContent).toContain('已保留上一版预览')
  expect(aiDialog().textContent).toContain('可用草稿')
  await click(buttonText('手动调整', aiDialog()))
  expect(field<HTMLInputElement>('标题').value).toBe('可用草稿')
  expect(host.querySelectorAll('[role=img]')).toHaveLength(3)
  await settleUntil(() => !buttonText('完成', editor()).disabled)
  await click(buttonText('完成', editor()))
  expect(host.querySelectorAll('[role=img]')).toHaveLength(4)
})

it('preserves the original instruction when a source is clarified and discards late responses on cancel', async () => {
  let finish: ((value: ObservationAiResult) => void) | undefined
  const generate = vi.spyOn(api, 'observationAiDraft').mockResolvedValueOnce({ type: 'clarification', question: '请选择数据', needs_source: true })
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  await openAi()
  await click(buttonText('生成草稿', aiDialog()))
  expect(buttonText('继续生成', aiDialog()).disabled).toBe(true)
  await click(buttonText('选择数据', aiDialog()))
  await click(buttonText('站上 20 日线比例', document.querySelector('[aria-label="为 AI 选择数据"]')!))
  await click(buttonText('继续生成', aiDialog()))
  expect(generate.mock.calls[1][0]).toMatchObject({ prompt: '画站上 20 日线比例',
    selected: [{ kind: 'market', field: 'breadth_above_ma20_pct' }], clarification: { question: '请选择数据' } })
  await click(buttonText('取消', aiDialog()))
  expect(generate.mock.calls[1][1].aborted).toBe(true)
  await act(async () => finish!(aiResult('迟到的草稿')))
  await click(buttonText('AI 画图', host))
  expect(buttonText('加入看板', aiDialog()).disabled).toBe(true)
  expect(host.querySelectorAll('[role=img]')).toHaveLength(3)
})

it('renders the three charts with synchronized readings and no fallback for missing values', async () => {
  await mount()
  await settleUntil(() => host.querySelectorAll('[role=img]').length === 3)
  expect(host.textContent).toContain('10%')
  expect(host.textContent).toContain('数据截至 11-17 盘后确认')
  const firstOptions = chart.setOption.mock.calls.slice(0, 3).map(([option]) => option)
  expect(firstOptions.every(option => option.xAxis.axisLabel.show)).toBe(true)
  await act(async () => chart.update[0]({ axesInfo: [{ value: 1 }] }))
  await settle()
  expect(host.querySelector('header')?.textContent).toContain('悬停 2026-11-17')
  expect([...host.querySelectorAll('[id^="observation-"] > section')].map(panel => panel.textContent)).toEqual([
    expect.stringContaining('10%'), expect.stringContaining('11%'), expect.stringContaining('12%'),
  ])
})

it('commits one undo step and does not refetch when only the layout changes', async () => {
  await mount()
  await click(labelled('编辑图：上涨占比'))
  await enter(field('标题'), '新标题')
  await click(buttonText('取消', editor()))
  expect(host.querySelector('[aria-label="新标题"]')).toBeNull()
  await click(labelled('编辑图：上涨占比'))
  await enter(field('标题'), '新标题')
  await click(buttonText('下移图', editor()))
  await settle(300)
  expect(buttonText('完成', editor()).disabled).toBe(false)
  await click(buttonText('完成', editor()))
  expect([...host.querySelectorAll('[id^="observation-"] h2')].map(element => element.textContent)).toEqual(['站上 20 日线比例', '新标题', '个股涨跌幅中位数'])
  await click(labelled('撤销'))
  expect([...host.querySelectorAll('[id^="observation-"] h2')].map(element => element.textContent)).toEqual(['上涨占比', '站上 20 日线比例', '个股涨跌幅中位数'])
  expect(api.observationPreview).toHaveBeenCalledTimes(1)
  expect(api.observationPreview).toHaveBeenCalledWith(expect.not.objectContaining({ panels: expect.anything() }), expect.any(AbortSignal))
})

it('previews a recommended observation before adding it and undoes the addition', async () => {
  await mount()
  await click(buttonText('加观测', host))
  const dialog = document.querySelector<HTMLElement>('[aria-label="新建观测"]')!
  expect(buttonText('添加到看板', dialog).disabled).toBe(true)
  await click(buttonText('市场参与面', dialog))
  await settleUntil(() => !buttonText('添加到看板', dialog).disabled)
  expect(dialog.textContent).toContain('用原值保持指标的单位和口径')
  expect(api.observationPreview).toHaveBeenLastCalledWith(expect.objectContaining({ series: [expect.objectContaining({ formula: 'a', unit: '%' })] }), expect.any(AbortSignal))
  await click(buttonText('添加到看板', dialog))
  expect(host.querySelectorAll('[id^="observation-"] > section')).toHaveLength(4)
  await click(labelled('撤销'))
  expect(host.querySelectorAll('[id^="observation-"] > section')).toHaveLength(3)
})

it('underlines the compiler position and rejects a deleted variable', async () => {
  await mount()
  await click(labelled('编辑图：上涨占比'))
  const formula = field<HTMLTextAreaElement>('公式')
  await enter(formula, 'a + zz')
  await settle(330)
  await settle()
  expect(editor().querySelector('pre .underline')?.textContent).toBe('zz')
  expect(formula.getAttribute('aria-invalid')).toBe('true')
  expect(editor().querySelector('[aria-label="算法"]')?.textContent).toContain('自定义')
  await enter(formula, 'a')
  await click(labelled('删除变量 a', editor()))
  await settle(330)
  await settle()
  expect(editor().querySelector('[role=alert]')?.textContent).toContain('未知输入: a')
  expect(buttonText('完成', editor()).disabled).toBe(true)
})

it('requests only the selected panel after the checks pass', async () => {
  await mount()
  await click(labelled('编辑图：上涨占比'))
  await enter(field('公式'), 'ts_mean(a, 5)')
  await settle(350)
  await settle()
  expect(api.observationPreview).toHaveBeenCalledTimes(1)
  await settle(610)
  expect(vi.mocked(api.observationPreview).mock.lastCall?.[0].series).toEqual([
    { ...DEFAULT_VIEW.series[0], formula: 'ts_mean(a, 5)' },
  ])
})

it('starts with data selection, previews only the new graph and commits on completion', async () => {
  await mount()
  await click(buttonText('新建图'))
  expect(editor()).toBeNull()
  await click(labelled('关闭', document.querySelector('[aria-label="选择观测数据"]')!))
  expect(host.querySelectorAll('[role=img]')).toHaveLength(3)
  expect(api.observationPreview).toHaveBeenCalledTimes(1)

  await click(buttonText('新建图'))
  await click(buttonText('阿姆氏指数 TRIN'))
  expect(buttonText('原值', editor()).getAttribute('aria-pressed')).toBe('true')
  await settleUntil(() => editor().querySelector('[aria-label="实时预览"] [role=img]') !== null)
  expect(vi.mocked(api.observationPreview).mock.lastCall?.[0].series).toEqual([
    expect.objectContaining({ formula: 'a', name: '阿姆氏指数 TRIN', unit: '倍', inputs: { a: { kind: 'market', field: 'breadth_trin' } } }),
  ])
  await click(buttonText('完成', editor()))
  expect(host.querySelectorAll('[role=img]')).toHaveLength(4)
  await click(labelled('撤销'))
  expect(host.querySelectorAll('[role=img]')).toHaveLength(3)
})

it('validates the algorithm period and binds a relative baseline only after selecting it', async () => {
  await mount()
  await click(buttonText('新建图'))
  await click(buttonText('站上 20 日线比例', document.querySelector('[aria-label="选择观测数据"]')!))
  const algorithms = editor().querySelector('[aria-label="算法"]')!
  await click(buttonText('均线', algorithms))
  const period = algorithms.querySelector<HTMLInputElement>('[aria-label="周期"]')!
  expect(period.value).toBe('20')
  await enter(period, '513')
  expect(buttonText('完成', editor()).disabled).toBe(true)
  expect(editor().querySelector('footer')?.textContent).toContain('2–512')
  await click(buttonText('相对…', algorithms))
  const picker = () => document.querySelector('[aria-label="选择基准数据"]')!
  await click(labelled('关闭', picker()))
  expect(buttonText('均线', algorithms).getAttribute('aria-pressed')).toBe('true')
  await click(buttonText('相对…', algorithms))
  await click(buttonText('指数日线', picker()))
  await click([...picker().querySelectorAll('button')].find(item => item.textContent?.includes('沪深 300'))!)
  expect(buttonText('比值', algorithms).getAttribute('aria-pressed')).toBe('true')
  expect(buttonText('完成', editor()).disabled).toBe(true)
  expect(editor().textContent).toContain('必须使用相同单位')
})

it('opens a saved board and keeps a save conflict in the dialog', async () => {
  const board = { id: 'example', name: '我的模板', view: { days: 60 as const, series: [], panels: [] } }
  vi.mocked(api.observationBoards).mockResolvedValue({ schema_version: 3, revision: 4, boards: [board] })
  const save = vi.spyOn(api, 'saveObservationBoards').mockRejectedValue(new ApiError('看板已变更，请重试', 409))
  await mount()
  await click(labelled('打开看板'))
  await click(buttonText(board.name))
  expect(host.textContent).toContain('从一个数据开始')
  await click(buttonText('保存'))
  const dialog = document.querySelector('[aria-label="保存看板"]')!
  expect(dialog.querySelector('input')?.value).toBe(board.name)
  await click(buttonText('保存', dialog))
  expect(save).toHaveBeenCalledWith({ schema_version: 3, revision: 4, boards: [board] }, expect.anything())
  expect(dialog.querySelector('[role="alert"]')?.textContent).toContain('看板已变更')
})
