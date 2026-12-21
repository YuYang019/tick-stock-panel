import { lazy, Suspense, useCallback, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { KlineRow } from '@/lib/api'

import type { ChartPattern } from '@/lib/chart-types'

export type StockChartOptions = {
  symbol: string
  asOf: string
  level?: number
  marker?: { date: string; label: string }
  markers?: readonly { date: string; label: string; above?: boolean }[]
} & (
  | { mode: 'mini'; rows: (KlineRow | null)[]; compact?: boolean; labelLevel?: boolean }
  | { mode: 'detail'; period?: 'daily' | 'weekly' | 'monthly'; visibleBars?: number; expectedClose?: number; pattern?: ChartPattern; support?: { date: string; value: number } }
)
export type MountStockChart = (target: HTMLElement, options: StockChartOptions) => {
  update: (options: StockChartOptions) => void
  unmount: () => void
}

const Chart = lazy(() => import('./EmbeddedStockChart'))
type MountedChart = { id: number; target: HTMLElement; options: StockChartOptions }

/** Page-scoped portals keep the host query client, preferences and React instance.
 * The pack owns only the empty target and its surrounding layout. */
export function useStockChartPortals() {
  const nextId = useRef(0)
  const [charts, setCharts] = useState<MountedChart[]>([])
  const mountStockChart = useCallback<MountStockChart>((target, options) => {
    const id = ++nextId.current
    setCharts(all => [...all, { id, target, options }])
    let active = true
    return {
      update(next) {
        if (active) setCharts(all => all.map(c => c.id === id ? { ...c, options: next } : c))
      },
      unmount() {
        if (!active) return
        active = false
        setCharts(all => all.filter(c => c.id !== id))
      },
    }
  }, [])
  const portals = charts.map(({ id, target, options }) => createPortal(
    <Suspense fallback={<span role="status">加载图表…</span>}><Chart options={options} /></Suspense>,
    target, String(id),
  ))
  return { mountStockChart, portals }
}
