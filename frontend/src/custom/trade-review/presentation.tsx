import { ApiError } from '@/lib/api'

export const box = 'min-w-0 rounded-card border border-border bg-surface p-4 sm:p-5'
export const button = 'min-h-9 rounded-btn border border-border px-3 py-1.5 text-sm font-medium hover:bg-elevated disabled:opacity-50'
export const action = `${button} bg-accent text-white hover:bg-accent/90`
export const field = 'block min-h-9 w-full min-w-0 rounded-btn border border-border bg-base px-2 py-1 text-sm text-foreground'
export const caption = 'text-xs leading-relaxed text-secondary'
export const dialog = 'min-w-0 w-[94vw] max-h-[90dvh] overflow-x-hidden overflow-y-auto rounded-card border border-border bg-surface p-4 shadow-xl sm:p-6'
const amountFormat = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const amount = (n?: number | null) => n == null ? '—' : amountFormat.format(n)
export const coverage = (start?: string | null, end?: string | null) => start && end ? `${start} 至 ${end}` : start || end ? `${start || end}（另一端未知）` : '暂无日期覆盖'
export const occurrence = (count?: number | null, total?: number | null) => count == null || total == null || total <= 0 ? '暂无可比样本' : `${count}/${total} · ${(100 * count / total).toFixed(1)}%`

export function errorHint(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 404) return '接口或数据不存在。请确认服务端已安装并启用交割单复盘扩展。'
    if (error.status === 401 || error.status === 403) return '没有访问权限，请检查登录状态。'
    if (error.status > 0) return `服务未能完成请求（HTTP ${error.status}）。`
  }
  return '请检查服务连接后重试。'
}

export function Warnings({ warnings }: { warnings?: string[] }) {
  return !!warnings?.length && <ul className="my-2 list-disc space-y-1 break-words pl-5 text-sm text-warning">
    {warnings.map((item, index) => <li key={index}>{item}</li>)}
  </ul>
}

export function pnlColor(value?: number | null) { return value == null || value === 0 ? '' : value > 0 ? 'text-bull' : 'text-bear' }
export function signed(value?: number | null) { return value != null && value > 0 ? '+' + amount(value) : amount(value) }
export const percent = (value?: number | null) => value == null ? '—' : (value * 100).toFixed(1) + '%'
