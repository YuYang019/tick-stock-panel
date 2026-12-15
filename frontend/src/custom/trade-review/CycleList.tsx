import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { TradeReviewTrade } from '@/lib/api'
import { amount, button, caption, coverage, field, pnlColor, signed } from './presentation'
import type { Drill } from './Performance'

const pageSize = 30

export function CycleList({ trades, accountName, open, selection, clear }: {
  trades: TradeReviewTrade[]; accountName: (id: string) => string; open: (id: string) => void
  selection: Drill | null; clear: () => void
}) {
  const [sort, setSort] = useState('latest')
  const [page, setPage] = useState(0)
  const rows = selection ? trades.filter(selection.includes) : trades.slice()
  if (sort !== 'latest') rows.sort((a, b) => {
    const left = a.net_outcome ? a.pnl : null
    const right = b.net_outcome ? b.pnl : null
    if (left == null || right == null) return Number(left == null) - Number(right == null)
    return sort === 'profit' ? right - left : left - right
  })
  const pages = Math.max(1, Math.ceil(rows.length / pageSize))
  const current = Math.min(pages - 1, page)
  return <>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <span className="flex flex-wrap items-center gap-2 text-sm">
        {selection && <button className={button + ' text-accent'} onClick={clear}>{selection.label} ×</button>}
        {rows.length} 个周期
      </span>
      <select className={field + ' max-w-36'} aria-label="交易排序" value={sort} onChange={e => { setPage(0); setSort(e.target.value) }}>
        <option value="latest">最近交易优先</option><option value="profit">盈利优先</option><option value="loss">亏损优先</option>
      </select>
    </div>
    <ul className="divide-y divide-border">
      {rows.slice(current * pageSize, (current + 1) * pageSize).map(t => <li key={t.id}>
        <button className="grid min-h-14 w-full grid-cols-2 items-center gap-2 rounded-btn px-2 py-3 text-left text-sm hover:bg-elevated lg:grid-cols-[1fr_1.65fr_1fr_1fr]" onClick={() => open(t.id)}>
          <span className="min-w-0 break-all font-medium">{t.name || t.symbol} {t.name && <span className="font-mono text-xs text-secondary">{t.symbol}</span>}</span>
          <span className={caption + ' min-w-0 break-words'}>{accountName(t.account_id)} · {coverage(t.start, t.end)}</span>
          <span className={caption}>{t.status === 'open' ? '仍持仓' : t.status !== 'closed' ? '成本或顺序未知' : t.cash_currency === null ? '币种待核' : '已平仓'} · {t.fills.length} 笔成交</span>
          <span className="flex flex-wrap items-center justify-end gap-2 tabular-nums">
            {t.buy_capital_return_pct != null && <span title="净盈亏 ÷ 累计买入支出" className={caption}>{amount(t.buy_capital_return_pct)}%</span>}
            <strong className={pnlColor(t.pnl)}>{signed(t.pnl)}</strong><ChevronRight className="text-secondary" size={14} />
          </span>
        </button>
      </li>)}
    </ul>
    {pages > 1 && <div className="mt-3 flex items-center justify-end gap-3 text-sm">
      <button className={button} disabled={!current} onClick={() => setPage(current - 1)}>上一页</button>
      {current + 1} / {pages}
      <button className={button} disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>下一页</button>
    </div>}
  </>
}
