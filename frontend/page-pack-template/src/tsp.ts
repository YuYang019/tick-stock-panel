/**
 * tsp.ts — 宿主能力桥读取。
 *
 * window.__TSP_EXT__ 由宿主 main.tsx 在引导时安装; 页面插件经 mount(el, ctx)
 * 收到的 ctx 即本对象。api 为宿主完整 API 封装(同源 fetch, 自带登录态),
 * QK 为集中查询键, cn 为样式合并工具, format 为格式化工具集。
 *
 * 自包含说明: 页面插件产物自带 React/ReactDOM (由本模板的 vite 构建打入),
 * 与宿主不共享模块实例 —— 请勿 import 宿主内部模块, 只经由 ctx 取能力。
 */
export interface OpenStockPreviewOptions {
  symbol: string
  name?: string | null
  navList?: readonly { symbol: string; name?: string | null }[]
}

type Bar = { date: string; open: number; high: number; low: number; close: number; volume?: number; ma10?: number | null }
export type StockChartOptions = {
  symbol: string
  asOf: string
  level?: number
  marker?: { date: string; label: string }
} & (
  | { mode: 'mini'; rows: (Bar | null)[]; compact?: boolean; labelLevel?: boolean }
  | { mode: 'detail'; period?: 'daily' | 'weekly' | 'monthly'; visibleBars?: number; expectedClose?: number }
)

export type Bridge = {
  api: any
  QK: any
  cn: (...inputs: any[]) => string
  format: any
  /** 旧宿主可能没有此能力，调用前检测；不把宿主图表打进页面产物。 */
  ui?: {
    openStockPreview: (options: OpenStockPreviewOptions) => boolean
    closeStockPreview: () => void
    /** 仅由页面 mount(el, ctx) 的参数提供，不在全局对象上。 */
    mountStockChart?: (target: HTMLElement, options: StockChartOptions) => {
      update: (options: StockChartOptions) => void
      unmount: () => void
    }
  }
}

export const ctx = (window as unknown as { __TSP_EXT__: Bridge }).__TSP_EXT__
