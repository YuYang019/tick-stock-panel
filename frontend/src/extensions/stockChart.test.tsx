// @vitest-environment jsdom
import { act, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import { installTspExtBridge, packToExtension, type PagePackCtx } from './runtime'
import type { MountStockChart, StockChartOptions } from './stockChart'
import type { KlineDailyResponse } from '@/lib/api'
import type { StockDailyKChart } from '@/components/StockDailyKChart'

const received = vi.hoisted(() => vi.fn())
vi.mock('@/components/StockDailyKChart', () => ({
  StockDailyKChart: (props: Parameters<typeof StockDailyKChart>[0]) => {
    received(props)
    return <>{props.rangeControl}</>
  },
}))

const stock = { symbol: '603939.SH', asOf: '2026-12-11' }
const bar = { date: stock.asOf, close: 28.78, open: 26, high: 29, low: 25, ma10: 26.1 }
const later = { ...bar, date: '2026-12-18' }
const dispose: (() => void)[] = []
afterEach(() => {
  dispose.splice(0).forEach(fn => fn())
  vi.restoreAllMocks()
  received.mockClear()
})

async function mount(options: StockChartOptions) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const host = document.createElement('main')
  const root = createRoot(host)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  let chart!: ReturnType<MountStockChart>
  installTspExtBridge({ api, cn: () => '', QK: {}, format: {}, ui: { openStockPreview: () => true, closeStockPreview: vi.fn() } })
  const ext = packToExtension({ apiVersion: 1, id: 'test.stock', navigation: [{ id: 'link', routeId: 'test', label: '图表' }], routes: [{
    id: 'test', path: '/test', mount(el: HTMLElement, ctx: PagePackCtx) {
      const target = document.createElement('div')
      el.append(target)
      chart = ctx.ui!.mountStockChart!(target, options)
      return () => chart.unmount()
    },
  }] })
  const Page = ext.routes![0].component as ComponentType
  dispose.push(() => { act(() => root.unmount()); client.clear() })
  await act(async () => {
    root.render(<QueryClientProvider client={client}><Page /></QueryClientProvider>)
    await import('./EmbeddedStockChart')
  })
  return { host, chart }
}

async function ready(check: () => void) {
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(r => setTimeout(r, 5)) })
    check()
  }, { timeout: 5000 })
}

it('renders a shared mini chart with gaps and annotations and disposes it even after late updates', async () => {
  const options: StockChartOptions = { ...stock, mode: 'mini', rows: [bar, null, later], level: 27.07, marker: { date: bar.date, label: '入选' } }
  const { host, chart } = await mount(options)
  await ready(() => expect(host.querySelectorAll('rect')).toHaveLength(1))
  expect(host.querySelector('line[stroke-dasharray]')).toBeTruthy()
  expect(host.textContent).toContain('入选')
  act(() => chart.update({ ...options, rows: [{ ...bar, date: '2026-12-04' }, null, bar] }))
  expect(host.querySelector('path')?.getAttribute('d')?.match(/M/g)).toHaveLength(2)
  act(() => { chart.unmount(); chart.update(options) })
  expect(host.querySelector('svg')).toBeNull()
})

it('keeps the selected period on stock switch with the same cutoff for candles, markers and indicators', async () => {
  const data = { symbol: stock.symbol, rows: [bar, later, { ...bar, volume: 0 }, { ...bar, symbol: '600000.SH' }] }
  const weekly = vi.spyOn(api, 'klinePeriod').mockResolvedValue(data)
  const daily = vi.spyOn(api, 'klineDaily').mockImplementation(async symbol => ({ ...data, symbol }))
  const options: StockChartOptions = { ...stock, mode: 'detail', period: 'weekly', level: 27.07, marker: { date: bar.date, label: '入选' } }
  const { host, chart } = await mount(options)
  await ready(() => expect(received).toHaveBeenCalled())
  expect(weekly).toHaveBeenCalledWith(stock.symbol, '1w', expect.objectContaining({ end: stock.asOf }))
  expect(received.mock.lastCall![0]).toMatchObject({
    externalRows: [bar], customIndicators: true, fitHeight: true, rightOffsetPixels: 20, visibleBars: 52, timeframe: '1w',
    markers: [expect.objectContaining({ date: bar.date })], priceLines: [expect.objectContaining({ value: 27.07 })],
  })
  act(() => host.querySelector('button')!.click())
  await ready(() => expect(received.mock.lastCall![0].period.id).toBe('daily'))
  act(() => chart.update({ ...options, symbol: '000001.SZ', marker: { date: later.date, label: 'future' } }))
  await ready(() => expect(received.mock.lastCall![0].symbol).toBe('000001.SZ'))
  expect(daily.mock.lastCall![2]?.end).toBe(stock.asOf)
  expect(received.mock.lastCall![0].markers).toEqual([])
  expect(weekly).toHaveBeenCalledOnce()
})

it('expands history without moving the cutoff, leaking future bars or resetting the selected period', async () => {
  const older = { ...bar, date: '2010-01-08' }
  const daily = vi.spyOn(api, 'klineDaily').mockResolvedValue({ symbol: stock.symbol, rows: [older, bar, later] })
  const { host } = await mount({ ...stock, mode: 'detail', period: 'daily' })
  await ready(() => expect(received.mock.lastCall?.[0].externalRows).toEqual([bar]))
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="查看全部历史"]')!.click())
  await ready(() => expect(received.mock.lastCall?.[0]).toMatchObject({ externalRows: [older, bar], visibleBars: 'all' }))
  expect(daily.mock.lastCall![2]?.end).toBe(stock.asOf)
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="对数坐标"]')!.click())
  await ready(() => expect(received.mock.lastCall?.[0].logarithmic).toBe(true))
})

it('maps lifecycle events to a single bar without leaking later dates', async () => {
  const weekly = { ...bar, bar_start_date: '2026-12-07', bar_end_date: stock.asOf }
  vi.spyOn(api, 'klinePeriod').mockResolvedValue({ symbol: stock.symbol, rows: [weekly, later] } as KlineDailyResponse)
  await mount({ ...stock, mode: 'detail', markers: [
    { date: '2026-12-08', label: '达标', above: false },
    { date: '2026-12-10', label: '前百' },
    { date: '2026-12-18', label: '未来' },
  ] })
  await ready(() => expect(received).toHaveBeenCalled())
  expect(received.mock.lastCall![0].markers).toEqual([
    { date: stock.asOf, label: '达标·前百', above: false, kind: 'neutral' },
  ])
})

it('labels the confirmed support separately from a prior high and hides it before confirmation', async () => {
  vi.spyOn(api, 'klineDaily').mockResolvedValue({ symbol: stock.symbol, rows: [bar, later] })
  const options: StockChartOptions = {
    ...stock, mode: 'detail', period: 'daily', support: { date: later.date, value: 25 },
  }
  const { chart } = await mount(options)
  await ready(() => expect(received.mock.lastCall?.[0].priceLines).toEqual([]))
  act(() => chart.update({ ...options, asOf: later.date }))
  await ready(() => expect(received.mock.lastCall?.[0]).toMatchObject({
    priceLines: [{ label: '前低 25.00', value: 25 }], rightOffsetPixels: 88,
  }))
})

it('keeps swing lines and the price zone on the confirmed daily view only', async () => {
  const data = { symbol: stock.symbol, rows: [bar, later] }
  vi.spyOn(api, 'klineDaily').mockResolvedValue(data)
  vi.spyOn(api, 'klinePeriod').mockResolvedValue(data)
  const pattern = {
    day: later.date, label: '中枢上沿', level: 27,
    points: [{ date: bar.date, value: 25 }, { date: later.date, value: 29 }],
    zone: { from: bar.date, to: later.date, low: 25, high: 27, label: '中枢' },
  }
  const options: StockChartOptions = { ...stock, mode: 'detail', period: 'daily', pattern, markers: [{ date: bar.date, label: '低点' }] }
  const { chart, host } = await mount(options)
  await ready(() => expect(received.mock.lastCall?.[0]).toMatchObject({ markers: [], priceLines: [], pattern: undefined }))
  act(() => chart.update({ ...options, asOf: later.date }))
  await ready(() => expect(received.mock.lastCall?.[0]).toMatchObject({
    pattern, priceLines: [{ label: '中枢上沿 27.00', value: 27 }],
  }))
  act(() => Array.from(host.querySelectorAll('button')).find(b => b.textContent === '周K')!.click())
  await ready(() => expect(received.mock.lastCall?.[0]).toMatchObject({ markers: [], priceLines: [], pattern: undefined, timeframe: '1w' }))
})
