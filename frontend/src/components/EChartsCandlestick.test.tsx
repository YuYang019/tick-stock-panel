// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EChartsCandlestick, type OHLC } from './EChartsCandlestick'

const chart = vi.hoisted(() => ({
  handlers: {} as Record<string, (event?: any) => void>,
  setOption: vi.fn(),
  on: vi.fn(),
  off: vi.fn(),
  dispatchAction: vi.fn(),
  resize: vi.fn(),
  dispose: vi.fn(),
  getZr: () => ({ on: vi.fn(), off: vi.fn() }),
  getOption: vi.fn(() => ({ dataZoom: [{ start: 0, end: 100 }] })),
  containPixel: () => false,
  convertFromPixel: () => [0, 0],
}))

vi.mock('echarts', () => ({ init: () => chart }))

// 超过 COMPACT_THRESHOLD(60): 切标的后 dataZoom 一响就会走紧凑态转换, 进而重写 markPoint
const DAYS = Array.from({ length: 62 }, (_, i) =>
  new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10))
const rows = (base: number): OHLC[] =>
  DAYS.map(date => ({ date, open: base, high: base + 1, low: base - 1, close: base, volume: 1 }))

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  chart.handlers = {}
  chart.setOption.mockClear()
  chart.on.mockImplementation((name: string, callback: (event?: any) => void) => {
    chart.handlers[name] = callback
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

/** 最后一次 setOption 里 K 线的 markPoint (买卖箭头来源) */
function lastMarkPoint(): string {
  const option = chart.setOption.mock.calls.at(-1)?.[0] as any
  const k = option?.series?.find((s: any) => s.name === 'K')
  return JSON.stringify(k?.markPoint ?? null)
}

/** 模拟竖虚线命中某根 K 线 (鼠标在数据区内移动时 echarts 派发的事件) */
async function hoverCandle(index: number) {
  await act(async () => { chart.handlers.updateAxisPointer?.({ axesInfo: [{ value: index }] }) })
}

it('inverts the main axis and keeps price data, volume, and marker sides intact', async () => {
  const data = [12, 10, 8].map((close, index) => ({ date: `2026-11-0${index + 3}`, open: close + 1,
    high: close + 2, low: close - 1, close, volume: 100 }))
  const markers = [{ date: data[1].date, kind: 'buy' as const, label: '买点' }]
  const render = (invertPriceScale: boolean) => act(async () => root.render(<EChartsCandlestick
    data={data} markers={markers} activeIndicators={['vol']} invertPriceScale={invertPriceScale} />))
  await render(false)
  const option = () => chart.setOption.mock.calls.filter(([value]) => value.yAxis).at(-1)![0]
  const normal = option()
  chart.getOption.mockReturnValueOnce({ dataZoom: [{ start: 25, end: 90 }] })
  chart.handlers.dataZoom()
  await render(true)
  const inverted = option()
  expect(inverted.yAxis[0].inverse).toBe(true)
  expect(inverted.yAxis[1]).toEqual(normal.yAxis[1])
  expect(inverted.xAxis[0].data).toEqual(data.map(row => row.date))
  expect(inverted.series[0].data).toEqual(normal.series[0].data)
  expect(inverted.series[0].markPoint.data[0]).toMatchObject({ coord: [data[1].date, data[1].high], label: { position: 'bottom' } })
  expect(chart.dispatchAction).toHaveBeenLastCalledWith({ type: 'dataZoom', start: 25, end: 90 })
  expect(host.textContent).toContain('-20.00%')
  await render(false)
  expect(option().yAxis[0].inverse).toBe(false)
})

it('ETF 日K信息栏和价格轴保留三位, 切换股票后恢复两位', async () => {
  const data = [
    { date: '2026-11-04', open: 0.752, high: 0.812, low: 0.741, close: 0.799, ma5: 0.793 },
    { date: '2026-11-05', open: 0.751, high: 0.828, low: 0.747, close: 0.827, ma5: 0.801,
      boll_upper: 0.847, ma20: 0.786, boll_lower: 0.724 },
  ]
  const activeIndicators = ['boll']
  const render = (assetType: 'etf' | 'stock') => act(async () => root.render(<EChartsCandlestick
    data={data} assetType={assetType} height={400} activeIndicators={activeIndicators} />))
  const readouts = () => Array.from(host.querySelectorAll('span'), span => span.textContent)
  await render('etf')
  expect(host.textContent).toContain('0.827')
  expect(readouts()).toContain('MA5:0.801')
  expect(readouts()).toContain('BOLL:0.847/0.786/0.724')
  expect(chart.setOption.mock.calls.at(-1)![0].yAxis[0].axisLabel.formatter(0.827)).toBe('0.827')
  await hoverCandle(0)
  expect(readouts()).toContain('MA5:0.793')
  await hoverCandle(1)
  await render('stock')
  expect(host.textContent).toContain('0.83')
  expect(readouts()).toContain('MA5:0.80')
  expect(readouts()).toContain('BOLL:0.85/0.79/0.72')
  expect(chart.setOption.mock.calls.at(-1)![0].yAxis[0].axisLabel.formatter(0.827)).toBe('0.83')
  await hoverCandle(0)
  expect(readouts()).toContain('MA5:0.79')
})

it('切标的后响应 dataZoom 仍用当前标的的买卖标记, 不回退到上一只', async () => {
  const render = async (symbol: string, data: OHLC[], markerLabel: string, markerDate: string) => {
    await act(async () => root.render(
      <EChartsCandlestick
        data={data}
        markers={[{ date: markerDate, kind: 'buy', label: markerLabel }]}
        symbol={symbol}
        height={400}
        showInfoBar={false}
        visibleBars="all"
        activeIndicators={['vol']}
      />,
    ))
  }

  await render('600000', rows(10), 'A-BUY', DAYS[10])
  await render('000001', rows(100), 'B-SELL', DAYS[20])

  // 切换标的后图表实例被复用, dataZoom 监听仍是最初注册的那个; 首次 setOption 已是当前标的
  expect(lastMarkPoint()).toContain('B-SELL')

  await act(async () => { chart.handlers.dataZoom?.() })

  expect(lastMarkPoint()).toContain('B-SELL')
  expect(lastMarkPoint()).not.toContain('A-BUY')
})

it('切股后鼠标未离开图表, 竖虚线重新命中即恢复「至今/周期」', async () => {
  const render = async (symbol: string) => {
    await act(async () => root.render(
      <EChartsCandlestick data={rows(10)} symbol={symbol} height={400} visibleBars="all" />,
    ))
  }

  await render('600000')
  const surface = host.firstElementChild as HTMLElement
  await act(async () => { surface.dispatchEvent(new MouseEvent('mouseenter')) })
  await hoverCandle(30)
  expect(host.textContent).toContain('至今')

  // 切股: 上一只的悬停上下文作废, 清掉「至今/周期」
  await render('000001')
  expect(host.textContent).not.toContain('至今')

  // 鼠标没离开图表区 (只是切股), 竖虚线重新命中即恢复, 不靠 mouseenter
  await hoverCandle(20)
  expect(host.textContent).toContain('至今')
  expect(host.textContent).toContain('周期')

  // 移出图表区 → 重新收起
  await act(async () => { surface.dispatchEvent(new MouseEvent('mouseleave')) })
  expect(host.textContent).not.toContain('至今')
})

it('一字跌停画绿K线与绿量柱，一字涨停保持红色', async () => {
  const flatData: OHLC[] = [
    { date: '2026-12-07', open: 5.4, high: 5.55, low: 5.35, close: 5.5, volume: 1000 },
    { date: '2026-12-08', open: 4.95, high: 4.95, low: 4.95, close: 4.95, volume: 300 },
    { date: '2026-12-09', open: 5.45, high: 5.45, low: 5.45, close: 5.45, volume: 800 },
  ]
  await act(async () => root.render(
    <EChartsCandlestick data={flatData} height={420} activeIndicators={['vol']} visibleBars="all" />,
  ))
  const option = chart.setOption.mock.calls.at(-1)?.[0] as any
  const kSeries = option.series.find((s: any) => s.name === 'K')
  const volSeries = option.series.find((s: any) => s.name === '成交量')

  expect(kSeries.data[0]).toEqual([5.4, 5.5, 5.35, 5.55])
  expect(kSeries.data[1]).toEqual({
    value: [4.95, 4.95, 4.95, 4.95],
    itemStyle: {
      color: '#2D9B65',
      color0: '#2D9B65',
      borderColor: '#2D9B65',
      borderColor0: '#2D9B65',
      borderColorDoji: '#2D9B65',
    },
  })
  expect(kSeries.data[2]).toEqual([5.45, 5.45, 5.45, 5.45])
  expect(volSeries.data.map((bar: any) => bar.itemStyle.color)).toEqual([
    'rgba(240,68,56,0.6)',
    'rgba(18,183,106,0.6)',
    'rgba(240,68,56,0.6)',
  ])

  await hoverCandle(1)
  const hoverOption = chart.setOption.mock.calls.at(-1)?.[0] as any
  const volInfoGraphic = hoverOption.graphic?.find((item: any) => item.id === 'sub-val-vol')
  expect(volInfoGraphic?.style?.text).toContain('量:')
  expect(volInfoGraphic?.style?.rich?.s0?.fill).toBe('#2D9B65')
})
