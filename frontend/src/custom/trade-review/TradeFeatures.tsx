import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown } from 'lucide-react'
import { ErrorState } from '@/components/ErrorState'
import { api, type TradeReviewFeature, type TradeReviewScope, type TradeReviewTrade } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { amount, box, button, caption, errorHint, pnlColor, signed } from './presentation'

const pageSize = 20
const reasons: Record<string, string> = {
  unverified_dates: '缺完整成交日', unverified_cycle: '成本或顺序待核', market_unsupported: '市场暂不支持',
  no_matching_session: '成交日不在本地交易日历', missing_bar: '缺对应日线', short_history: '入场前历史不足',
  beyond_coverage: '超出观察期', volume_unavailable: '成交量不可用', benchmark_not_configured: '未配置基准',
  no_local_partition: '本地无日线', duplicate_bar: '日线重复', close_unconfirmed: '收盘未确认',
  invalid_bar: '日线无效', integrity_blocked: '日线未通过校验', source_read_failed: '读取日线失败',
}
const why = (reason: string) => reasons[reason] ?? '数据暂不可用'
function Rate({ value }: { value?: number | null }) {
  return <span className={'tabular-nums ' + pnlColor(value)}>{value == null ? '—' : signed(value * 100) + '%'}</span>
}

function Evidence({ row }: { row: TradeReviewFeature }) {
  const ctx = row.entry_context
  const observations = [
    ['持仓期', row.holding] as const,
    ...row.post_entry.map(item => [`买后 ${item.sessions} 日`, item] as const),
    ...row.post_exit.map(item => [`卖后 ${item.sessions} 日`, item] as const),
  ]
  return <div className="space-y-3">
    <div>
      <h4 className="mb-2 text-sm font-medium">入场前 · {ctx?.as_of ?? '无可用日期'}</h4>
      <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        <div><dt className={caption}>距 20 日均线</dt><dd><Rate value={ctx?.ma20_deviation} /></dd></div>
        <div><dt className={caption}>近 5 日涨跌</dt><dd><Rate value={ctx?.momentum_5d} /></dd></div>
        <div><dt className={caption}>成交量 / 前 5 日均量</dt><dd>{ctx?.volume_ratio_5d == null ? '—' : amount(ctx.volume_ratio_5d) + ' 倍'}</dd></div>
        <div><dt className={caption}>基准距 20 日均线</dt><dd><Rate value={ctx?.benchmark_ma20_deviation} /></dd></div>
      </dl>
      {ctx?.reason && <p className={caption}>{why(ctx.reason)}</p>}
      {ctx?.benchmark_reason && <p className={caption}>基准 · {why(ctx.benchmark_reason)}</p>}
    </div>
    <div>
      <h4 className="mb-2 text-sm font-medium">事后表现 · {row.benchmark_symbol ? '基准 ' + row.benchmark_symbol : '暂无基准'}</h4>
      <table className="w-full table-fixed text-right text-xs sm:text-sm">
        <thead className={caption}><tr><th className="w-[30%] text-left font-normal sm:w-2/5">观察期</th>
          <th className="font-normal">标的</th><th className="font-normal">基准</th><th className="font-normal">超额</th></tr></thead>
        <tbody>{observations.map(([label, point]) => point && (
          <tr key={label} className="border-t border-border">
            <th className="py-1.5 text-left font-normal">{label} <span className={caption + ' block sm:inline'}>{point.date}</span></th>
            <td><Rate value={point.asset_return} />{point.reason && <span className={caption + ' block'}>{why(point.reason)}</span>}</td>
            <td><Rate value={point.benchmark_return} />{point.benchmark_reason && <span className={caption + ' block'}>{why(point.benchmark_reason)}</span>}</td>
            <td><Rate value={point.excess_return} /></td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  </div>
}

export function TradeFeatures({ scope, trades, accountName, open }: {
  scope: TradeReviewScope; trades: Map<string, TradeReviewTrade>; accountName: (id: string) => string; open: (id: string) => void
}) {
  const [excess, setExcess] = useState(false)
  const [horizon, setHorizon] = useState(5)
  const [expanded, setExpanded] = useState('')
  const [page, setPage] = useState(0)
  const query = useQuery({ queryKey: QK.tradeReviewFeatures(scope), queryFn: () => api.tradeReview.features(scope), retry: false })
  if (query.isPending) return <p role="status" className={caption}>正在对齐本地日线与基准…</p>
  if (query.isError) return <ErrorState title="交易特征加载失败" hint={errorHint(query.error)} onRetry={() => void query.refetch()} />
  const { rows, coverage: { summary, last_session } } = query.data
  if (!rows.length) return <p className={box + ' text-sm'}>当前范围没有交易，请调整筛选条件或导入交割单。</p>
  const pages = Math.ceil(rows.length / pageSize)
  const current = Math.min(page, pages - 1)
  const metric = excess ? 'excess_return' : 'asset_return'
  return <>
    <section className={box}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-foreground">买卖后平均表现</h2>
        <div className="flex rounded-btn bg-base p-1">
          {['标的涨跌', '超额涨跌'].map((label, i) => <button key={label} aria-pressed={excess === !!i}
            className={'min-h-8 rounded-btn px-3 text-sm ' + (excess === !!i ? 'bg-surface font-medium text-accent shadow-sm' : 'text-secondary')}
            onClick={() => setExcess(!!i)}>{label}</button>)}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {summary.post_entry.map((item, i) => <button key={item.sessions} aria-pressed={horizon === item.sessions}
          className={'min-w-0 rounded-card border p-2 text-left sm:p-3 ' + (horizon === item.sessions ? 'border-accent bg-accent/5' : 'border-border hover:bg-elevated')}
          onClick={() => setHorizon(item.sessions)}>
          <span className={'text-sm font-medium ' + (horizon === item.sessions ? 'text-accent' : 'text-secondary')}>{item.sessions} 日</span>
          {[item, summary.post_exit[i]].map((point, j) => <span key={j} className="mt-2 flex flex-wrap items-baseline justify-between gap-x-1">
            <span className={caption}>{j === 0 ? '首买后' : '清仓后'}</span>
            <strong className="text-sm sm:text-base"><Rate value={excess ? point.mean_excess : point.mean_return} /></strong>
            <span className={caption + ' w-full text-right'}>{excess ? point.paired_samples : point.samples} 个样本</span>
          </span>)}
        </button>)}
      </div>
      <p className={'mt-3 ' + caption}>按周期等权，超额为标的减同期基准。选择交易日数可切换下方明细。{last_session ? '本地日历截至 ' + last_session : '本地暂无交易日历，请先同步日线。'}</p>
      <details className={'mt-1 ' + caption}>
        <summary className="cursor-pointer text-accent">计算口径与缺失处理</summary>
        <p className="mt-1">从首买或清仓当日收盘起算，按本地市场日线日期定位。缺失或超出筛选截止日的端点不补值，全市场缺少分区时交易日数可能有偏差。价格不复权，跨除权日会受影响。</p>
        <p>持仓最大有利变动（MFE）与最大不利变动（MAE）始终显示标的涨跌。两项均以首买日收盘为基准，取首尾收盘和中间完整交易日高低点，包含零。仅对日线完整的平仓周期估算，无法反映实际成交时刻或仓位变化。</p>
        <p>入场前数据截至前一交易日。持仓和买卖后表现只供复盘，不能用作当时的交易信号。</p>
      </details>
    </section>
    <section className={box}>
      <h2 className="font-semibold text-foreground">周期明细 · {horizon} 日{excess ? '超额' : '涨跌'}</h2>
      <p className={caption + ' mb-3 mt-1'}>{rows.length} 个周期 · 可估算持仓极值 {summary.holding_samples} 个
        {Object.entries(summary.excluded).map(([reason, n]) => <span key={reason}> · {why(reason)} {n} 个</span>)}</p>
      <ul className="divide-y divide-border">
        {rows.slice(current * pageSize, (current + 1) * pageSize).map(row => {
          const trade = trades.get(row.trade_id)
          const active = expanded === row.trade_id
          const values = [
            ['最大有利', row.holding?.mfe], ['最大不利', row.holding?.mae],
            ['首买后', row.post_entry.find(p => p.sessions === horizon)?.[metric]],
            ['清仓后', row.post_exit.find(p => p.sessions === horizon)?.[metric]],
          ] as const
          return <li key={row.trade_id}>
            <button className="grid w-full grid-cols-[1fr_auto] items-center gap-2 rounded-btn py-3 text-left hover:bg-elevated sm:px-2 md:grid-cols-[2fr_3fr_auto]"
              aria-expanded={active} onClick={() => setExpanded(active ? '' : row.trade_id)}>
              <span className="min-w-0 break-words text-sm font-medium">{trade?.name} <span className="font-mono text-xs text-secondary">{row.symbol}</span>
                <span className={caption + ' block'}>{trade && accountName(trade.account_id)} · {row.start} {row.closed ? '至 ' + row.end : row.status === 'unknown' ? '· 待核算' : '· 仍持仓'}</span>
              </span>
              <ChevronDown size={16} className={'text-secondary md:order-last ' + (active ? 'rotate-180' : '')} />
              <span className="col-span-2 md:col-span-1">{row.reason ? <span className={caption}>{why(row.reason)}</span> :
                <span className="grid grid-cols-4 text-xs md:text-right lg:text-sm">
                  {values.map(([label, value]) => <span key={label}><span className={caption + ' block'}>{label}</span><Rate value={value} /></span>)}
                </span>}</span>
            </button>
            {active && <div className="mb-3 space-y-3 rounded-card bg-base p-2 sm:p-4">
              {!row.reason && <Evidence row={row} />}
              {trade && <button className={button} onClick={() => open(row.trade_id)}>查看成交与行情</button>}
            </div>}
          </li>
        })}
      </ul>
      {pages > 1 && <div className="mt-3 flex items-center justify-end gap-3 text-sm">
        <button className={button} disabled={!current} onClick={() => setPage(current - 1)}>上一页</button>
        {current + 1} / {pages}
        <button className={button} disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>下一页</button>
      </div>}
    </section>
  </>
}
