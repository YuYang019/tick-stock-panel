import { useEffect, useMemo, useRef } from 'react'
import * as echarts from 'echarts'
import type { BarSeriesOption, CustomSeriesOption, EChartsOption, LineSeriesOption } from 'echarts'
import type { ObservationPanel } from '@/lib/api'
import { useChartTheme } from '@/lib/theme'
import { formatValue } from './model'

export const CURVE_COLORS = ['#527cf4', '#a66de0', '#dd8c38', '#38a8b0', '#d96c95', '#839741']
const LINE_TYPES = ['solid', 'dashed', 'dotted'] as const
export const releaseChartGroup = (group: string) => echarts.disconnect(group)

export interface ChartCurve {
  id: string
  name: string
  style: 'line' | 'condition'
  values: (number | null)[]
  breaks?: string[]
  field?: string
  flow?: boolean
}

export function Chart({ dates, curves, panel, group, showDates, baseIndex, unit, onHover, onLock }: {
  dates: string[]
  curves: ChartCurve[]
  panel: ObservationPanel
  group: string
  showDates: boolean
  baseIndex: number
  unit: string
  onHover: (day: string | null) => void
  onLock?: (day: string) => void
}) {
  const container = useRef<HTMLDivElement>(null)
  const instance = useRef<echarts.ECharts | null>(null)
  const theme = useChartTheme()
  const pureCondition = curves.every(curve => curve.style === 'condition')
  const option = useMemo<EChartsOption>(() => {
    const anchors: { xAxis?: string; yAxis?: number; name: string }[] = panel.axis === 'base100' && baseIndex >= 0
      ? [{ yAxis: 100, name: '起算值 100' }, { xAxis: dates[baseIndex], name: '起算日' }] : []
    const references = [...anchors, ...panel.references.map(ref => ({ yAxis: ref.value, name: ref.label }))]
    const levels = references.flatMap(ref => ref.yAxis === undefined ? [] : [ref.yAxis])
    if (panel.axis === 'raw' && curves.some(curve => curve.flow)) levels.push(0)
    const firstLine = curves.findIndex(curve => curve.style === 'line')
    const fields = curves.filter(curve => curve.style === 'line').map(curve => curve.field)
    const normAxis = panel.axis === 'raw' && (unit === '分位' || (fields.length > 0 && fields.every(field => field === 'breadth_up_pct' || field === 'breadth_above_ma20_pct')))
    const showEnds = fields.length <= 2 && fields.length > 0
    const zeroMin = normAxis || (panel.axis === 'raw' && fields.every(field => field === 'breadth_limit_down_pct'))
    const lower = curves.find(curve => curve.field === 'breadth_return_p10')
    const upper = curves.find(curve => curve.field === 'breadth_return_p90')
    const band: CustomSeriesOption[] = !lower || !upper || panel.axis !== 'raw' ? [] : [{ type: 'custom', silent: true, name: '当日股票分布 P10–P90',
      encode: { x: 0, y: [1, 2] },
      data: dates.slice(1).flatMap((_, index) => {
        const low = lower.values[index], high = upper.values[index]
        if (low == null || high == null || lower.values[index + 1] == null || upper.values[index + 1] == null) return []
        return [[index, low, high]]
      }),
      renderItem: (_params, api) => { const index = Number(api.value(0)); return { type: 'polygon', shape: { points: [
        api.coord([index, lower.values[index]!]), api.coord([index + 1, lower.values[index + 1]!]),
        api.coord([index + 1, upper.values[index + 1]!]), api.coord([index, upper.values[index]!]) ] }, style: { fill: CURVE_COLORS[0], opacity: 0.13 } } } }]
    return {
      animation: false,
      grid: { left: 52, right: showEnds ? 88 : 22, top: 8, bottom: showDates ? 26 : 4 },
      tooltip: { trigger: 'axis', showContent: false, triggerOn: 'mousemove|click' },
      xAxis: { type: 'category', boundaryGap: true, data: dates, axisPointer: { show: true, snap: true, label: { show: false } },
        axisLabel: { show: showDates, color: theme.text, hideOverlap: true, fontSize: 12 }, axisTick: { show: showDates } },
      yAxis: [{ type: 'value', show: !pureCondition, scale: true, splitNumber: 4,
        // 只在参考线超出数据范围时固定端点；返回 undefined 时保留 ECharts 的整齐刻度。
        min: zeroMin ? 0 : !pureCondition && levels.length ? ({ min }) => Math.min(...levels) < min ? Math.min(...levels) : undefined as unknown as number : undefined,
        max: normAxis ? 100 : !pureCondition && levels.length ? ({ max }) => Math.max(...levels) > max ? Math.max(...levels) : undefined as unknown as number : undefined,
        axisLabel: { color: theme.text, fontSize: 11, formatter: value => formatValue(value, unit) }, splitLine: { lineStyle: { color: theme.grid, opacity: 0.5 } } },
        // 条件色带用独立隐藏轴，避免 0/1/-1 状态值撑大数值轴。
        { type: 'value', show: false, min: 0, max: 1 }],
      series: [...band, ...curves.flatMap((curve, index): (LineSeriesOption | BarSeriesOption | CustomSeriesOption)[] => {
        const color = CURVE_COLORS[index]
        if (curve.style === 'condition') {
          return [{ id: curve.id, name: curve.name, type: 'custom', z: 1, silent: true, yAxisIndex: 1, encode: { x: 0, y: 1 },
            data: dates.map((_, dayIndex) => [dayIndex, curve.values[dayIndex] ?? -1]),
            renderItem: (params, api) => {
              if (params.coordSys.type !== 'cartesian2d') return
              const value = api.value(1)
              if (!pureCondition && value !== 1) return
              const { y, height, width } = params.coordSys as unknown as { y: number; height: number; width: number }
              const dayWidth = width / dates.length
              const rowHeight = pureCondition ? height / curves.length : height
              return { type: 'rect', shape: { x: api.coord([api.value(0), 0])[0] - dayWidth / 2,
                y: y + (pureCondition ? index * rowHeight + 2 : 0), width: dayWidth, height: pureCondition ? rowHeight - 4 : rowHeight },
                style: { fill: color, opacity: pureCondition ? (value === 1 ? 0.85 : value === 0 ? 0.28 : 0.08) : 0.16 } }
            } }]
        }
        const boundaries = new Set(curve.breaks)
        if (panel.axis === 'raw' && curve.flow) return [{ id: curve.id, type: 'bar', name: curve.name, data: curve.values,
          itemStyle: { color }, markLine: { silent: true, symbol: 'none', label: { show: false }, data: [
            { yAxis: 0, name: '净买入为零' }, ...(index === firstLine ? references : [])] } }]
        if (panel.axis === 'raw' && curve.field === 'breadth_relative_amount') return [{ type: 'bar', name: curve.name, data: curve.values,
          itemStyle: { color }, markLine: { symbol: 'none', data: [{ yAxis: 1, name: '近期典型水平' }] } }]
        const pieces: ChartCurve['values'][] = []
        let segmentStart = 0
        for (let dayIndex = 1; dayIndex < dates.length; dayIndex++) {
          if (!boundaries.has(dates[dayIndex])) continue
          pieces.push(curve.values.map((value, valueIndex) => valueIndex >= segmentStart && valueIndex < dayIndex ? value : null))
          segmentStart = dayIndex
        }
        pieces.push(curve.values.map((value, valueIndex) => valueIndex >= segmentStart ? value : null))
        return pieces.map((data, part) => ({ id: `${curve.id}:${part}`, name: curve.name, type: 'line', showSymbol: false, connectNulls: false,
          lineStyle: { color, width: index === firstLine ? 2 : 1.5, type: LINE_TYPES[index % LINE_TYPES.length] }, data,
          endLabel: showEnds && part === pieces.length - 1 && data.at(-1) != null ? { show: true, color, fontSize: 11, formatter: () => formatValue(data.at(-1), unit) } : undefined,
          labelLayout: { moveOverlap: 'shiftY', hideOverlap: true },
          markArea: index === firstLine && part === 0 && unit === '分位' && panel.axis === 'raw' ? {
            silent: true, data: [
              [{ yAxis: 0, itemStyle: { color: '#527cf4', opacity: 0.08 } }, { yAxis: 10 }],
              [{ yAxis: 10, itemStyle: { color: '#527cf4', opacity: 0.04 } }, { yAxis: 30 }],
              [{ yAxis: 70, itemStyle: { color: '#dd8c38', opacity: 0.04 } }, { yAxis: 90 }],
              [{ yAxis: 90, itemStyle: { color: '#dd8c38', opacity: 0.08 } }, { yAxis: 100 }],
            ],
          } : undefined,
          areaStyle: index === firstLine ? { origin: 'start', opacity: 0.06, color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
            colorStops: [{ offset: 0, color }, { offset: 1, color: `${color}00` }] } } : undefined,
          markLine: index === firstLine && part === 0 && references.length ? {
            silent: true, symbol: 'none', lineStyle: { color: theme.text, opacity: 0.6, type: 'dashed' },
            label: { formatter: '{b}', color: theme.text, position: 'insideEndTop', fontSize: 11 }, data: references,
          } : undefined,
        }))
      })],
    }
  }, [dates, curves, panel, showDates, baseIndex, unit, theme, pureCondition])

  useEffect(() => {
    if (!container.current) return
    const chart = echarts.init(container.current)
    instance.current = chart
    chart.group = group
    echarts.connect(group)
    const observer = new ResizeObserver(() => chart.resize())
    observer.observe(container.current)
    return () => { observer.disconnect(); chart.dispose(); instance.current = null }
  }, [group])

  useEffect(() => { instance.current?.setOption(option, { notMerge: true }) }, [option])

  useEffect(() => {
    const chart = instance.current
    if (!chart) return
    const zr = chart.getZr()
    let frame = 0
    const report = (day: string | null) => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => onHover(day))
    }
    const update = (event: unknown) => {
      const value = (event as { axesInfo?: { value: number }[] }).axesInfo?.[0]?.value
      if (typeof value === 'number' && dates[value]) report(dates[value])
    }
    const leave = () => report(null)
    const click = (event: { offsetX: number; offsetY: number }) => {
      if (!onLock || !chart.containPixel({ gridIndex: 0 }, [event.offsetX, event.offsetY])) return
      const point = chart.convertFromPixel({ gridIndex: 0 }, [event.offsetX, event.offsetY]) as number[]
      const day = dates[Math.round(point[0])]
      if (day) onLock(day)
    }
    chart.on('updateAxisPointer', update)
    zr.on('globalout', leave)
    zr.on('click', click)
    return () => {
      cancelAnimationFrame(frame)
      if (!chart.isDisposed()) {
        chart.off('updateAxisPointer', update)
        zr.off('globalout', leave)
        zr.off('click', click)
      }
    }
  }, [dates, group, onHover, onLock])

  return <div ref={container} style={{ height: (pureCondition ? 48 : panel.size === 'main' ? 240 : 180) + (showDates ? 34 : 12) }}
    className="w-full" role="img" aria-label={`走势图：${curves.map(curve => curve.name).join('、')}`} />
}
