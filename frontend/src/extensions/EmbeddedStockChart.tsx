import { lazy, memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { MiniCandlestick } from '@/components/stock-table/MiniCandlestick'
import type { KlineRow, KlineDailyResponse } from '@/lib/api'
import { klineDailyQueryOptions, klinePeriodQueryOptions } from '@/lib/kline'
import { BUILTIN_PERIODS, defaultDateRangeForPeriod } from '@/lib/kline-periods'
import { mapDateToPeriodBar } from '@/lib/kline-resample'
import type { StockChartOptions } from './stockChart'

const StockDailyKChart = lazy(() => import('@/components/StockDailyKChart').then(m => ({ default: m.StockDailyKChart })))
const periods = BUILTIN_PERIODS.filter(p => ['daily', 'weekly', 'monthly'].includes(p.id))
type Mini = Extract<StockChartOptions, { mode: 'mini' }>
type Detail = Extract<StockChartOptions, { mode: 'detail' }>

function valid(r: KlineRow | null, options: StockChartOptions): r is KlineRow {
  return !!r && (!r.symbol || r.symbol === options.symbol) && r.date <= options.asOf &&
    (!r.bar_end_date || r.bar_end_date <= options.asOf) && r.volume !== 0 &&
    [r.open, r.high, r.low, r.close].every(v => Number.isFinite(v) && v > 0) &&
    r.high >= Math.max(r.open, r.close) && r.low <= Math.min(r.open, r.close)
}

function MiniChart({ options }: { options: Mini }) {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 180, height: 80 })
  const [index, setIndex] = useState(-1)
  useLayoutEffect(() => {
    if (!ref.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([{ contentRect }]) => {
      if (contentRect.width && contentRect.height) setSize({ width: contentRect.width, height: contentRect.height })
    })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  const rows = useMemo(() => options.rows.map(r => valid(r, options) ? r : null), [options])
  const overlay = useMemo(() => ({
    ma10: true, level: options.level, markerDate: options.marker?.date,
    markerLabel: options.marker?.label, labelLevel: options.labelLevel,
  }), [options])
  const r = rows[index]
  const short = size.height < 85
  return <div ref={ref} style={{ position: 'absolute', inset: 0 }}
    onPointerLeave={() => setIndex(-1)}
    onPointerMove={e => {
      if (options.compact || e.pointerType === 'touch') return
      const rect = e.currentTarget.getBoundingClientRect()
      setIndex(Math.floor((e.clientX - rect.left) / rect.width * rows.length))
    }}>
    <MiniCandlestick rows={rows} {...size} overlay={overlay} />
    {r && <>
      <i style={{ position: 'absolute', top: 0, bottom: 0, left: (index + 0.5) / rows.length * 100 + '%',
        borderLeft: '1px dashed currentColor', pointerEvents: 'none' }} />
      <output style={{ position: 'absolute', top: 0, [index > rows.length / 2 ? 'left' : 'right']: 0,
        padding: short ? '1px 4px' : '4px 7px', color: 'var(--ink)', background: 'var(--bg)', pointerEvents: 'none',
        fontSize: short ? 11 : 12, lineHeight: short ? 1.1 : 1.3, whiteSpace: 'pre' }}>
        {r.date + '\n开 ' + r.open.toFixed(2) + '  高 ' + r.high.toFixed(2) +
          '\n低 ' + r.low.toFixed(2) + '  收 ' + r.close.toFixed(2) + '\n量 ' + (r.volume?.toLocaleString() ?? '—')}
      </output>
    </>}
  </div>
}

function DetailChart({ options }: { options: Detail }) {
  const { symbol, asOf, marker, level, visibleBars = 52 } = options
  const [choice, setChoice] = useState(options.period ?? 'weekly')
  const [full, setFull] = useState(false)
  const [logarithmic, setLogarithmic] = useState(false)
  const period = periods.find(p => p.id === choice)!
  const timeframe = choice === 'weekly' ? '1w' : choice === 'monthly' ? '1mo' : undefined
  const range = useMemo(() => full ? { start: '1990-12-19', end: asOf }
    : defaultDateRangeForPeriod(period, asOf, visibleBars, marker?.date), [full, period, asOf, visibleBars, marker?.date])
  const query = useQuery<KlineDailyResponse>({
    ...(timeframe ? klinePeriodQueryOptions(symbol, timeframe, range) : klineDailyQueryOptions(symbol, range)),
    placeholderData: undefined,
  })
  const rows = useMemo(() => query.data?.rows.filter(r => valid(r, options) && r.date >= range.start) ?? [],
    [query.data, options, range.start])
  const marked = marker && marker.date <= asOf && (mapDateToPeriodBar(rows, marker.date) ??
    (choice === 'monthly' ? rows.find(r => r.date.slice(0, 7) === marker.date.slice(0, 7))?.date : undefined))
  // Resolve dated notes against the actual bars (including shortened weeks).
  // Multiple facts on one candle share a label, never a future bar.
  const annotations = useMemo(() => {
    const dates = new Map<string, { date: string; label: string; above: boolean; kind: 'neutral' }>()
    for (const item of [...(options.markers ?? []), ...(marker ? [marker] : [])]) {
      if (typeof item.label !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(item.date) || item.date > asOf) continue
      const date = mapDateToPeriodBar(rows, item.date) ??
        (choice === 'monthly' ? rows.find(r => r.date.slice(0, 7) === item.date.slice(0, 7))?.date : undefined)
      if (!date) continue
      const prior = dates.get(date)
      const label = item.label.slice(0, 12)
      if (prior) {
        if (!prior.label.split('·').includes(label) && prior.label.length + label.length < 10) prior.label += '·' + label
      } else dates.set(date, { date, label, kind: 'neutral', above: !('above' in item) || item.above !== false })
    }
    return [...dates.values()].sort((a, b) => a.date.localeCompare(b.date))
  }, [asOf, choice, marker, options.markers, rows])
  const last = rows.at(-1)
  const mismatch = query.data && (query.data.symbol !== symbol || (last?.date === asOf &&
    options.expectedClose != null && Math.abs(last.close - options.expectedClose) > 0.005))
  const p = options.pattern
  const pattern = p && choice === 'daily' && p.day <= asOf && Number.isFinite(p.level) && p.level > 0 &&
    Array.isArray(p.points) && p.points.length <= 64 && p.points.every((pt, i) =>
      pt.date <= p.day && (!i || pt.date > p.points[i - 1].date) && Number.isFinite(pt.value) && pt.value > 0) &&
    (!p.zone || (p.zone.from <= p.zone.to && p.zone.to <= p.day && Number.isFinite(p.zone.high) &&
      p.zone.high > p.zone.low && p.zone.low > 0)) ? p : undefined
  const support = options.support
  const showSupport = support && support.date <= asOf && Number.isFinite(support.value) && support.value > 0
  const controls = <div className="flex flex-wrap items-center gap-1 mr-2" aria-label="图表周期">
    {periods.map(p => <button type="button" key={p.id} aria-pressed={choice === p.id}
      className={choice === p.id ? 'px-2 py-1 font-semibold text-accent bg-accent/10 rounded' : 'px-2 py-1 text-secondary hover:text-foreground'}
      onClick={() => setChoice(p.id as typeof choice)}>{p.label}K</button>)}
    <button type="button" aria-label="查看全部历史" aria-pressed={full} className="px-2 py-1 text-accent"
      onClick={() => setFull(value => !value)}>{full ? '回到近期' : '全部历史'}</button>
    <button type="button" aria-label="对数坐标" aria-pressed={logarithmic}
      className={logarithmic ? 'px-2 py-1 text-accent bg-accent/10 rounded' : 'px-2 py-1 text-secondary'}
      onClick={() => setLogarithmic(value => !value)}>对数</button>
  </div>
  const outer = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState(450)
  const [supportGutter, setSupportGutter] = useState(88)
  useLayoutEffect(() => {
    if (!outer.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([{ contentRect }]) => {
      setHeight(Math.max(400, Math.floor(contentRect.height)))
      // Keep room for the price label without pushing 44 candles past the
      // native 60-bar threshold that collapses text to dots on narrow plots.
      setSupportGutter(Math.min(88, Math.max(32, Math.floor((contentRect.width - 72) * 0.24))))
    })
    observer.observe(outer.current)
    return () => observer.disconnect()
  }, [])
  return <div ref={outer} style={{ height: '100%' }}>
    {query.isLoading || query.isError || !rows.length || mismatch ? <>
      {controls}
      <div role="status" className="py-10 text-center text-secondary">
        {query.isLoading ? '加载中…' : mismatch ? '行情版本不一致' : query.isError ? '行情加载失败' : '暂无该周期的行情'}
        {!query.isLoading && <button type="button" className="ml-3 text-accent" onClick={() => query.refetch()}>重试</button>}
      </div>
    </> : <StockDailyKChart key={symbol + choice + asOf + full} logarithmic={logarithmic} renderer="lightweight" customIndicators fitHeight
      symbol={symbol} period={period} timeframe={timeframe} dateRange={range} visibleBars={full ? 'all' : visibleBars}
      externalRows={rows} externalState={{ revision: query.dataUpdatedAt, stockInfo: query.data?.stock_info, assetType: query.data?.asset_type }}
      rangeControl={controls} height={height} rightOffsetPixels={pattern || showSupport ? supportGutter : marked ? 20 : undefined}
      markers={options.pattern && !pattern ? [] : annotations}
      pattern={pattern}
      priceLines={pattern ? [{ value: pattern.level, label: pattern.label + ' ' + pattern.level.toFixed(2), color: '#d99b33' }]
        : showSupport
        ? [{ value: support.value, label: '前低 ' + support.value.toFixed(2), color: '#d99b33' }]
        : level && level > 0 ? [{ value: level, label: '前高 ' + level.toFixed(2), color: '#d99b33' }] : []}
    />}
  </div>
}

export default memo(function EmbeddedStockChart({ options }: { options: StockChartOptions }) {
  if (!/^\d{6}\.(SH|SZ|BJ)$/.test(options.symbol) || !/^\d{4}-\d{2}-\d{2}$/.test(options.asOf)) {
    return <span role="alert">代码或截止日期无效</span>
  }
  return options.mode === 'mini' ? <MiniChart options={options} /> : <DetailChart key={options.period} options={options} />
})
