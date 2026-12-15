import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ErrorState } from '@/components/ErrorState'
import { api, type StrategyMatch, type TradeReviewScope } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { action, box, button, caption, errorHint, field, percent, pnlColor, signed } from './presentation'
import type { Drill } from './Performance'

type DrillInto = (selection: Drill) => void

const reasons: Record<string, string> = {
  unverified_dates: '缺完整成交日', unverified_cycle: '周期待核', market_unsupported: '市场不支持',
  asset_unsupported: '非股票', no_matching_session: '无对应交易日', short_history: '历史不足',
  missing_bar: '缺日线', missing_strategy_session: '缺策略日线', missing_strategy_symbol: '策略日线无该标的',
  strategy_evaluation_failed: '策略执行失败', benchmark_not_configured: '缺基准', volume_unavailable: '缺成交量',
  integrity_blocked: '行情待修复', close_unconfirmed: '收盘未确认',
}
function Comparison({ item, drill }: { item: StrategyMatch; drill: DrillInto }) {
  const { matched, control } = item
  function show(label: string, ids: string[]) {
    const selected = new Set(ids)
    drill({ label: item.name + ' · ' + label, includes: t => selected.has(t.cycle_id) })
  }
  const pct = item.match_rate == null ? '—' : percent(item.match_rate)
  return <section className={box + ' space-y-3'}>
    <div className="flex flex-wrap items-baseline justify-between gap-1">
      <h3 className="font-semibold text-foreground">{item.name}</h3>
      <span className={caption}>命中 {matched.cycles} / {item.eligible} · {pct}</span>
    </div>
    <p className={caption}>{item.rule}</p>
    <div className="h-1.5 overflow-hidden rounded-full bg-elevated" aria-hidden>
      <div className="h-full bg-accent" style={{ width: item.match_rate == null ? '0%' : pct }} />
    </div>
    <table className="w-full table-fixed text-right text-sm tabular-nums">
      <thead><tr className={caption}><th className="w-[38%] text-left font-normal">分组对比</th>
        <th className="font-medium text-accent">命中</th><th className="font-medium">未命中</th></tr></thead>
      <tbody>{([
        ['交易周期', (g: typeof matched) => g.cycles],
        ['可核算平仓', (g: typeof matched) => g.realized_cycles],
        ['胜率', (g: typeof matched) => percent(g.win_rate)],
        ['平均净盈亏', (g: typeof matched) => <span className={pnlColor(g.expectancy)}>{signed(g.expectancy)}</span>],
        ['已实现净盈亏', (g: typeof matched) => <span className={pnlColor(g.realized_pnl)}>{signed(g.realized_pnl)}</span>],
        ['买后 5 日超额', (g: typeof matched) => <span className={pnlColor(g.mean_excess_5d)}>{percent(g.mean_excess_5d)}</span>],
        ['超额样本', (g: typeof matched) => g.paired_5d],
      ] as const).map(([key, format]) => <tr key={key} className="border-b border-border">
        <th className={caption + ' py-1.5 text-left font-normal'}>{key}</th>
        <td className="break-all">{format(matched)}</td><td className="break-all">{format(control)}</td>
      </tr>)}</tbody>
    </table>
    {!!Object.keys(item.excluded).length && <p className={caption}>未参与比较 · {Object.entries(item.excluded)
      .map(([key, n]) => (reasons[key] ?? '资料不足') + ' ' + n).join(' · ')}</p>}
    {Math.min(matched.realized_cycles, control.realized_cycles) < 5 && <p className="text-xs text-warning">有一组可核算平仓不足 5 个，比较需谨慎。</p>}
    <div className="flex flex-wrap gap-2">
      <button className={button + ' text-accent'} disabled={!matched.cycles} onClick={() => show('命中', matched.cycle_ids)}>查看命中 · {matched.cycles}</button>
      <button className={button} disabled={!control.cycles} onClick={() => show('未命中', control.cycle_ids)}>查看未命中 · {control.cycles}</button>
    </div>
  </section>
}

function Library({ scope, dirty, frozen, onSnapshot }: {
  scope: TradeReviewScope; dirty: boolean; frozen: string; onSnapshot: (id: string) => void
}) {
  const [selected, select] = useState('')
  const choices = useQuery({ queryKey: QK.strategyList('stock', '1d'), queryFn: () => api.strategyList('stock', '1d'), retry: false })
  const replay = useMutation({
    mutationFn: () => api.tradeReview.strategySnapshot(scope, selected),
    onSuccess: data => onSnapshot(data.snapshot_id),
    retry: false,
  })
  const options = choices.data?.strategies ?? []
  return <section className={box + ' space-y-3'}>
    <h2 className="font-semibold">策略库重放</h2>
    <div className="flex flex-wrap items-end gap-2">
      <label className={caption + ' min-w-44 flex-1'}>股票日线策略
        <select className={field} value={selected} onChange={e => { select(e.target.value); onSnapshot(''); replay.reset() }}
          disabled={replay.isPending || !options.length}>
          <option value="">{choices.isPending ? '加载中…' : options.length ? '选择已发布的策略' : '暂无已发布的日线策略'}</option>
          {options.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      <button className={action} disabled={dirty || !selected || replay.isPending} onClick={() => replay.mutate()}>
        {replay.isPending ? '正在按交易日重放…' : '重放并保存快照'}
      </button>
    </div>
    <p className={caption}>用当前策略及已保存参数，逐日重算首买前一交易日的入场信号。历史数据可能有修订，结果无法证明当时收到过信号。快照保存匹配结果，拥有账本读取权限的客户端可访问。</p>
    {choices.isError && <button className={button} onClick={() => void choices.refetch()}>重试加载策略</button>}
    {replay.isError && <p className="text-warning" role="alert">重放失败。{errorHint(replay.error)}</p>}
    {frozen && <div className="space-y-2">
      <p className={caption} role="status">已保存策略快照。下方对照均来自该快照。</p>
      <code className="block select-all break-all rounded-btn bg-base p-3 text-xs">tsp ledger strategy-matches --snapshot-id {frozen} --strategy-id library_entry</code>
      <button className={button} onClick={() => onSnapshot('')}>返回实时规则</button>
    </div>}
  </section>
}

export function StrategyMatches({ scope, dirty, drill }: { scope: TradeReviewScope; dirty: boolean; drill: DrillInto }) {
  const [frozen, setFrozen] = useState('')
  const query = useQuery({
    queryKey: frozen ? QK.tradeReviewFrozen(frozen) : QK.tradeReviewMatches(scope),
    queryFn: () => frozen ? api.tradeReview.frozenMatches(frozen) : api.tradeReview.strategyMatches(scope),
    retry: false,
  })
  const rows = query.data?.rows ?? []
  const custom = rows.find(r => r.source === 'strategy_engine')
  return <>
    {scope.batch_id || scope.batch_ids ? <p className={caption}>批次范围仅比较参考规则。清除批次筛选后可以重放策略库。</p> :
      <Library scope={scope} dirty={dirty} frozen={frozen} onSnapshot={setFrozen} />}
    {query.isPending ? <p role="status" className={caption}>正在核对入场前数据…</p> :
      query.isError ? <ErrorState title="策略匹配加载失败" hint={errorHint(query.error)} onRetry={() => void query.refetch()} /> : <>
        {custom && <Comparison item={custom} drill={drill} />}
        <div className="space-y-1">
          <h2 className="font-semibold">入场参考规则</h2>
          <p className={caption}>每个周期按首买前一交易日的数据判断。未命中组只含可判断的周期，各规则可以重叠。盈亏只计可核算的人民币平仓，买后超额按可配对样本等权平均。结果只反映已发生的交易。</p>
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          {rows.filter(r => r.source === 'reference_rule').map(item => <Comparison key={item.strategy_id} item={item} drill={drill} />)}
        </div>
      </>}
  </>
}
