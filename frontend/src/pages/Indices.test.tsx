// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Indices } from './Indices'

type MinuteResponse = {
  symbol: string
  date: string
  rows: { datetime: string; close: number }[]
}
const fixtures = vi.hoisted(() => ({
  pending: [] as { symbol: string; day: string; resolve: (value: MinuteResponse) => void; reject: (error: Error) => void }[],
  mounts: 0,
  hasMinuteCap: true,
  daily: vi.fn(async (symbol: string) => ({
    symbol,
    rows: ['2026-09-09', '2026-09-10', '2026-09-11'].map(date => ({
      date, open: 10, high: 12, low: 9, close: 11, volume: 1,
    })),
  })),
}))

vi.mock('@/lib/api', () => ({
  api: {
    indexQuotes: async () => ({ rows: [] }),
    syncIndexDaily: async () => ({
      status: 'partial', rows_written: 3004, index_count: 599,
      custom_coverage: { received: 599, requested: 599, missing: 0, missing_symbol_days: 590, earliest_gap: '2026-12-18' },
    }),
    indexDaily: fixtures.daily,
    indexMinute: (symbol: string, day: string) => new Promise<MinuteResponse>((resolve, reject) => {
      fixtures.pending.push({ symbol, day, resolve, reject })
    }),
  },
}))
vi.mock('@/lib/useSharedQueries', () => ({
  useCapabilities: () => ({ data: { capabilities: { 'kline.minute.batch': fixtures.hasMinuteCap } } }),
}))
vi.mock('@/components/charts/LightweightDaily', () => ({
  LightweightDaily: ({ data, invertPriceScale, linkedPrice, onDateClick }: {
    data: { date: string }[]; invertPriceScale?: boolean; linkedPrice?: number | null; onDateClick: (date: string) => void
  }) => <div data-daily-chart data-inverted={invertPriceScale} data-linked-price={linkedPrice}>{data.map(row => (
    <button key={row.date} data-day={row.date} onClick={() => onDateClick(row.date)}>{row.date}</button>
  ))}</div>,
}))
vi.mock('@/components/charts/LightweightIntraday', () => ({
  LightweightIntraday: ({ data, date, onPriceHover }: {
    data: MinuteResponse['rows']; date: string; onPriceHover: (price: number) => void
  }) => {
    const [mount] = useState(() => ++fixtures.mounts)
    return <div data-chart data-mount={mount} onMouseOver={() => onPriceHover(data[0].close)}>{`${date}|${data[0].datetime}|${data[0].close}`}</div>
  },
}))

let host: HTMLDivElement
let root: Root
let client: QueryClient

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  fixtures.pending.length = 0
  fixtures.mounts = 0
  fixtures.hasMinuteCap = true
  fixtures.daily.mockClear()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  client = new QueryClient({ defaultOptions: { queries: {
    retry: false, staleTime: Infinity, gcTime: Infinity,
  } } })
})

afterEach(async () => {
  await act(async () => root.unmount())
  client.clear()
  host.remove()
})

// React Query batches observer notifications on the next timer tick.
async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
  }
}

function pendingDay(day: string) {
  const index = fixtures.pending.findIndex(call => call.day === day)
  expect(index).toBeGreaterThanOrEqual(0)
  return fixtures.pending.splice(index, 1)[0]
}

async function resolveDay(day: string, close: number | null) {
  const call = pendingDay(day)
  await act(async () => call.resolve({
    symbol: call.symbol, date: day, rows: close == null ? [] : [{ datetime: `${day}T09:35:00`, close }],
  }))
  await settle()
}

async function clickDay(day: string) {
  const button = host.querySelector<HTMLButtonElement>(`[data-day="${day}"]`)
  expect(button).not.toBeNull()
  await act(async () => button!.click())
  await settle()
}

it('shows missing daily rows even when every requested index was returned', async () => {
  await act(async () => root.render(
    <MemoryRouter><QueryClientProvider client={client}><Indices /></QueryClientProvider></MemoryRouter>,
  ))
  await settle()
  const sync = Array.from(host.querySelectorAll('button')).find(button => button.textContent?.includes('同步指数日K'))
  expect(sync).toBeDefined()
  await act(async () => sync!.click())
  await settle()
  expect(host.textContent).toContain('指数日 K 还有 590 条待核实，最早 2026-12-18')
  expect(host.textContent).not.toContain('599/599')
})

async function renderIndices() {
  await act(async () => root.render(
    <MemoryRouter><QueryClientProvider client={client}><Indices /></QueryClientProvider></MemoryRouter>,
  ))
  await settle()
}

const invertToggle = () => [...host.querySelectorAll('button')].find(button => button.textContent === '倒置')
const minutePane = () => host.querySelector('[aria-label="指数分时"]')

it('reserves no minute pane until there are rows and releases it again when rows disappear', async () => {
  await renderIndices()
  const dailyChart = host.querySelector<HTMLElement>('[data-daily-chart]')!
  expect(host.textContent).toContain('分时加载中')
  expect(minutePane()).toBeNull()
  await resolveDay('2026-09-11', null)
  expect(host.textContent).toContain('暂无分时数据')
  expect(minutePane()).toBeNull()

  await clickDay('2026-09-10')
  await resolveDay('2026-09-10', 10)
  const chart = minutePane()?.querySelector('[data-chart]')
  expect(chart).toBeTruthy()
  await act(async () => chart!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })))
  expect(dailyChart.dataset.linkedPrice).toBe('10')

  await act(async () => { void client.invalidateQueries({ queryKey: ['index-minute'] }) })
  await settle()
  expect(minutePane()?.querySelector('[data-chart]')).toBe(chart)
  await resolveDay('2026-09-10', null)
  expect(minutePane()).toBeNull()
  expect(host.querySelector('[data-daily-chart]')).toBe(dailyChart)
  expect(dailyChart.dataset.linkedPrice).toBeUndefined()
})

it('shows a compact status without requesting minute data when the capability is unavailable', async () => {
  fixtures.hasMinuteCap = false
  await renderIndices()
  expect(host.textContent).toContain('指数分时数据不可用')
  expect(minutePane()).toBeNull()
  expect(fixtures.pending).toHaveLength(0)
})

it('distinguishes a minute request failure from a day with no data', async () => {
  await renderIndices()
  await act(async () => pendingDay('2026-09-11').reject(new Error('minute unavailable')))
  await settle()
  expect(host.textContent).toContain('分时加载失败')
  expect(host.textContent).not.toContain('暂无分时数据')
  expect(minutePane()).toBeNull()
})

it('inverts only the daily chart, preserves the linked minute view, and keeps the mode when switching indices', async () => {
  await renderIndices()
  await resolveDay('2026-09-11', 11)
  const dailyChart = () => host.querySelector<HTMLElement>('[data-daily-chart]')
  const minuteChart = () => host.querySelector<HTMLElement>('[data-chart]')
  const linkedMinute = minuteChart()
  expect(dailyChart()?.dataset.inverted).toBe('false')
  expect(invertToggle()?.getAttribute('aria-pressed')).toBe('false')

  await act(async () => invertToggle()!.click())
  expect(invertToggle()?.getAttribute('aria-pressed')).toBe('true')
  expect(dailyChart()?.dataset.inverted).toBe('true')
  expect(dailyChart()?.textContent).toBe('2026-09-092026-09-102026-09-11')
  expect(minuteChart()).toBe(linkedMinute)
  expect(fixtures.daily).toHaveBeenCalledOnce()
  expect(fixtures.pending).toHaveLength(0)

  const nextIndex = [...host.querySelectorAll('button')].find(button => button.textContent?.includes('深证成指'))!
  await act(async () => nextIndex.click())
  await settle()
  expect(fixtures.daily).toHaveBeenLastCalledWith('399001.SZ', 180, expect.any(Object))
  expect(dailyChart()?.dataset.inverted).toBe('true')
  await act(async () => invertToggle()!.click())
  expect(dailyChart()?.dataset.inverted).toBe('false')
  expect(invertToggle()?.getAttribute('aria-pressed')).toBe('false')
})

it('does not show the inversion control without daily candles', async () => {
  fixtures.daily.mockResolvedValueOnce({ symbol: '000001.SH', rows: [] })
  await renderIndices()
  expect(host.textContent).toContain('暂无日K数据')
  expect(invertToggle()).toBeUndefined()
})

it('keeps selected dates isolated across delayed, out-of-order and cached responses', async () => {
  await renderIndices()
  const chart = () => host.querySelector<HTMLElement>('[data-chart]')
  await resolveDay('2026-09-11', 11)
  expect(chart()?.textContent).toBe('2026-09-11|2026-09-11T09:35:00|11')

  await clickDay('2026-09-10')
  expect(chart()).toBeNull()
  await clickDay('2026-09-09')
  await resolveDay('2026-09-10', 10)
  expect(chart()).toBeNull()
  await resolveDay('2026-09-09', 9)
  expect(chart()?.textContent).toBe('2026-09-09|2026-09-09T09:35:00|9')

  const mount9 = chart()?.dataset.mount
  await clickDay('2026-09-11')
  expect(chart()?.textContent).toBe('2026-09-11|2026-09-11T09:35:00|11')
  expect(chart()?.dataset.mount).not.toBe(mount9)

  const mount11 = chart()?.dataset.mount
  await act(async () => { void client.invalidateQueries({ queryKey: ['index-minute'] }) })
  await settle()
  expect(chart()?.textContent).toBe('2026-09-11|2026-09-11T09:35:00|11')
  await resolveDay('2026-09-11', 12)
  expect(chart()?.textContent).toBe('2026-09-11|2026-09-11T09:35:00|12')
  expect(chart()?.dataset.mount).toBe(mount11)

  await act(async () => { void client.invalidateQueries({ queryKey: ['index-minute'] }) })
  await settle()
  await act(async () => pendingDay('2026-09-11').reject(new Error('refresh unavailable')))
  await settle()
  expect(host.textContent).toContain('分时刷新失败，显示上次数据')
  expect(chart()?.textContent).toBe('2026-09-11|2026-09-11T09:35:00|12')
  expect(chart()?.dataset.mount).toBe(mount11)
})
