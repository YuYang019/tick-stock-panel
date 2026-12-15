import { useMemo, useState } from 'react'
import type { EChartsOption } from 'echarts'
import { ChevronRight } from 'lucide-react'
import type { LedgerPerformance, TradeReviewTrade } from '@/lib/api'
import { useChartTheme } from '@/lib/theme'
import { useECharts } from '@/pages/backtest/charts/useECharts'
import { amount, box, caption, percent, pnlColor, signed } from './presentation'

export type Drill = { label: string; includes: (t: TradeReviewTrade) => boolean }

function ProfitCurve({ daily }: Pick<LedgerPerformance, 'daily'>) {
  const ct = useChartTheme()
  const option = useMemo<EChartsOption>(() => ({
    animation: false,
    grid: { left: 4, right: 16, bottom: 6, top: 16, containLabel: true },
    tooltip: {
      trigger: 'axis', confine: true, backgroundColor: ct.tooltipBg, borderColor: ct.tooltipBorder,
      textStyle: { color: ct.tooltipText, fontSize: 12 },
      formatter: params => {
        const point = daily[(Array.isArray(params) ? params[0] : params).dataIndex]
        return point ? [point.date, '累计 ' + signed(point.cumulative_pnl), '当日 ' + signed(point.realized_pnl),
          point.cycles + ' 个平仓周期'].join('<br/>') : ''
      },
    },
    xAxis: { type: 'category', data: daily.map(r => r.date), boundaryGap: daily.length === 1,
      axisLabel: { color: ct.text, hideOverlap: true, fontSize: 10 }, axisLine: { onZero: false, lineStyle: { color: ct.border } },
      axisTick: { show: false } },
    yAxis: { type: 'value', axisLabel: { color: ct.text, fontSize: 11 }, splitLine: { lineStyle: { color: ct.grid } } },
    series: [{
      name: '累计已实现盈亏', type: 'line', data: daily.map(r => r.cumulative_pnl),
      showSymbol: daily.length <= 20, symbolSize: 6, color: '#3b82f6',
      areaStyle: { origin: 'auto', color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [
        { offset: 0, color: 'rgba(59,130,246,.26)' }, { offset: 1, color: 'rgba(59,130,246,.02)' },
      ] } },
    }],
  }), [ct, daily])
  const ref = useECharts(option)
  return <div ref={ref} className="h-64 w-full" role="img" aria-label="按平仓记录日累计的已实现净盈亏曲线" />
}

type Props = { metrics: LedgerPerformance; drill: (selection: Drill) => void }

function MonthGrid({ metrics: { monthly }, drill }: Props) {
  const rows = new Map(monthly.map(row => [row.month, row]))
  const years = [...new Set(monthly.map(r => r.month.slice(0, 4)))].reverse()
  const max = Math.max(1, ...monthly.map(r => Math.abs(r.realized_pnl)))
  const [hovered, setHovered] = useState('')
  const active = rows.get(hovered) ?? monthly.at(-1)
  return <section className={box}>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold text-foreground">月度盈亏</h2>
      <span className={caption} aria-live="polite">{active && <>{active.month} · {active.cycles} 笔 · <b className={pnlColor(active.realized_pnl)}>{signed(active.realized_pnl)}</b></>}</span>
    </div>
    <div className="max-h-72 overflow-auto">
      <div className="grid min-w-[720px] grid-cols-[3rem_repeat(12,minmax(0,1fr))] items-center gap-1 text-center text-xs tabular-nums">
        <span />{Array.from({ length: 12 }, (_, i) => <span key={i} className="pb-1 text-secondary">{i + 1} 月</span>)}
        {years.map(year => <div className="contents" key={year}>
          <span className="font-medium text-secondary">{year}</span>
          {Array.from({ length: 12 }, (_, i) => {
            const month = year + '-' + String(i + 1).padStart(2, '0')
            const row = rows.get(month)
            if (!row) return <span key={month} className="rounded bg-base py-3 text-muted">—</span>
            const value = row.realized_pnl
            const label = month + ' 平仓 ' + row.cycles + ' 笔，净盈亏 ' + signed(value)
            return <button key={month} aria-label={label} title={label}
              className="truncate rounded px-1 py-3 font-medium hover:ring-1 hover:ring-accent focus:ring-1 focus:ring-accent"
              style={{ backgroundColor: value ? 'hsl(var(--' + (value > 0 ? 'bull' : 'bear') + ') / ' + (0.09 + Math.sqrt(Math.abs(value) / max) * 0.37) + ')' : 'hsl(var(--elevated))' }}
              onMouseEnter={() => setHovered(month)} onFocus={() => setHovered(month)}
              onClick={() => drill({ label: month + ' 平仓', includes: t => !!t.net_outcome && t.end?.slice(0, 7) === month })}>
              {value > 0 ? '+' : ''}{Math.abs(value) >= 10000 ? (value / 10000).toFixed(1) + '万' : Math.abs(value) < 1 ? amount(value) : Math.round(value)}
            </button>
          })}
        </div>)}
      </div>
    </div>
    <p className={caption + ' mt-2'}>按平仓记录日归期 · 点击月份查看交易 · “—” 表示无可核算样本</p>
  </section>
}

export function Performance({ metrics: m, drill }: Props) {
  const top = m.by_symbol.slice(0, 5)
  const largest = Math.abs(top[0]?.realized_pnl ?? 0)
  return <>
    <section className={box}>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-4 tabular-nums sm:grid-cols-3 xl:grid-cols-[1.45fr_repeat(5,minmax(0,1fr))]">
        {[
          ['已实现净盈亏', signed(m.realized_pnl), '人民币 · 已扣费', pnlColor(m.realized_pnl)],
          ['胜率', percent(m.win_rate), m.win_cycles + ' 胜 / ' + m.loss_cycles + ' 负 / ' + m.flat_cycles + ' 平'],
          ['盈亏比', amount(m.payoff_ratio), '平均盈利 ÷ 平均亏损绝对值'],
          ['利润因子', amount(m.profit_factor), '总盈利 ÷ 总亏损绝对值'],
          ['单笔期望', signed(m.expectancy), '每个平仓周期', pnlColor(m.expectancy)],
          ['交易费用', amount(m.fees), '占毛利 ' + percent(m.fee_to_gross_profit)],
        ].map(([key, value, note, color]) => <div key={key} className="min-w-0">
          <dt className={caption}>{key}</dt>
          <dd className={'my-1 break-words text-xl font-semibold tracking-tight sm:text-2xl ' + (color || '')}>{value}</dd>
          <dd className={caption}>{note}</dd>
        </div>)}
      </dl>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border pt-3 text-xs text-secondary">
        <button className="font-medium text-accent hover:underline" onClick={() => drill({ label: '可核算平仓', includes: t => !!t.net_outcome })}>
          可核算平仓 {m.realized_cycles} / {m.cycles}（{percent(m.realized_ratio)}）
        </button>
        <span>仍持仓 {m.open_cycles}</span><span>成本或顺序未知 {m.unknown_cycles}</span>
        {!!m.unverified_currency_cycles && <span>平仓币种待核 {m.unverified_currency_cycles}</span>}
        {!!m.proxy_cycles && <span className="text-warning">{m.proxy_cycles} 个核算周期含交收日代理</span>}
        <details className="w-full">
          <summary className="mt-1 cursor-pointer">核算说明与费用范围</summary>
          <p className="mt-1 leading-5">仅计成本可核算、人民币结算的完整平仓周期，胜率分母含打平。按截止日重建持仓，范围内有成交的周期会包含此前的建仓成本。无样本或分母为零显示“—”。毛利为净盈亏加费用，毛利非正时不计算费用占比。所选人民币周期全部费用为 {amount(m.all_cycle_fees)} 元，含未平仓及待核周期。持仓天数按自然日差，混合日期口径不计入中位数。同日平仓按最后成交记录编号排序。</p>
        </details>
      </div>
    </section>
    {m.realized_cycles > 0 ? <>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1.8fr)_minmax(290px,1fr)]">
        <section className={box}>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-foreground">累计已实现盈亏</h2>
            <span className={caption}>{m.close_days} 个平仓日 · 单位 元</span>
          </div>
          <ProfitCurve daily={m.daily} />
        </section>
        <section className={box}>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold text-foreground">标的盈亏贡献</h2>
            <span className={caption}>按绝对额排序</span>
          </div>
          <div className="space-y-1">{top.map(row => <button key={row.symbol} className="block w-full rounded-btn px-1 py-2 text-left hover:bg-elevated"
            onClick={() => drill({ label: row.symbol + ' 平仓', includes: t => !!t.net_outcome && t.symbol === row.symbol })}>
            <span className="flex items-center gap-2 text-sm">
              <span className="font-mono">{row.symbol}</span>
              <span className={caption}>{row.cycles} 笔</span>
              <strong className={'ml-auto tabular-nums ' + pnlColor(row.realized_pnl)}>{signed(row.realized_pnl)}</strong>
              <ChevronRight className="text-secondary" size={14} />
            </span>
            <span className="mt-2 block h-1 overflow-hidden rounded-full bg-elevated">
              <span className={'block h-full rounded-full ' + (row.realized_pnl > 0 ? 'bg-bull' : 'bg-bear')} style={{ width: (largest ? Math.abs(row.realized_pnl) / largest * 100 : 0) + '%' }} />
            </span>
          </button>)}</div>
        </section>
      </div>
      <MonthGrid metrics={m} drill={drill} />
      <dl className={box + ' grid grid-cols-2 gap-4 tabular-nums md:grid-cols-3 xl:grid-cols-6'}>
        {[
          ['平均盈利', signed(m.avg_net_win)], ['平均亏损', signed(m.avg_net_loss)],
          ['最大连续亏损', m.max_consecutive_losses + ' 笔'], ['最大单笔占总盈利', percent(m.largest_win_share)],
          ['持仓中位数（' + m.holding_samples + ' 笔）', m.median_holding_calendar_days == null ? '—' : m.median_holding_calendar_days + ' 天'],
          ['每个平仓日平均周期数', amount(m.avg_cycles_per_close_day)],
        ].map(([label, value]) => <div key={label}><dt className={caption}>{label}</dt><dd className="mt-1 font-semibold">{value}</dd></div>)}
      </dl>
    </> : m.cycles > 0 && <div className={box + ' text-center text-sm text-secondary'}>当前范围暂无可核算的人民币平仓周期。可切换筛选或在交易明细中核对成本与持仓。</div>}
  </>
}
