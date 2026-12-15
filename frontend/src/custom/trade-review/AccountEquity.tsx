import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { EChartsOption } from 'echarts'
import { ErrorState } from '@/components/ErrorState'
import { api, type LedgerValuation, type TradeReviewAccount, type TradeReviewScope } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { useChartTheme } from '@/lib/theme'
import { useECharts } from '@/pages/backtest/charts/useECharts'
import { amount, box, button, caption, errorHint, field, percent, pnlColor, signed } from './presentation'

const pageSize = 15
const reasons: Record<string, string> = {
  missing_opening_cash: '缺期初现金', stale_opening_cash: '补入了更早的记录，请重设期初现金',
  missing_bar: '缺少日线', unsupported_market: '港股缺人民币估值', unverified_currency: '币种待核',
  missing_previous_close: '缺上期总资产', cash_discontinuity: '资金余额不连续', invalid_capital: '收益率基数无效',
  share_action: '股份变动待核', unverified_position: '股份余额待核', ambiguous_order: '同日顺序待核',
  settlement_proxy: '缺成交日', position_discontinuity: '持仓不连续', missing_position_balance: '缺股份余额',
  unverified_cash_event: '回购或冻结待核', duplicate_bar: '日线重复', close_unconfirmed: '收盘未确认',
  invalid_bar: '日线无效', integrity_blocked: '行情校验未通过', source_read_failed: '日线读取失败',
  no_local_partition: '本地无日线',
}
const reason = (key: string) => reasons[key] ?? '暂不可估值'
const nav = (value: number | null) => value == null ? '—' : value.toFixed(4)

function EquityChart({ rows }: { rows: LedgerValuation[] }) {
  const [mode, setMode] = useState<'nav' | 'equity' | 'cash'>('nav')
  const theme = useChartTheme()
  const names = { nav: '单位净值', equity: '总资产', cash: '现金' }
  const option = useMemo<EChartsOption>(() => ({
    animation: false,
    grid: [{ top: 14, left: 6, right: 12, height: 160, containLabel: true },
      { top: 206, left: 6, right: 12, height: 90, containLabel: true }],
    axisPointer: { link: [{ xAxisIndex: 'all' }] },
    tooltip: {
      trigger: 'axis', confine: true, backgroundColor: theme.tooltipBg, borderColor: theme.tooltipBorder,
      textStyle: { color: theme.tooltipText, fontSize: 12 },
      formatter: params => {
        const p = rows[(Array.isArray(params) ? params[0] : params).dataIndex]
        return p ? [p.date, '净值 ' + nav(p.nav), '回撤 ' + percent(p.drawdown), '总资产 ' + amount(p.equity),
          '现金 ' + amount(p.cash), '当日净入金 ' + signed(p.net_flow), p.reason ? reason(p.reason) : ''].filter(Boolean).join('<br/>') : ''
      },
    },
    xAxis: [0, 1].map(i => ({
      type: 'category' as const, gridIndex: i, data: rows.map(r => r.date), boundaryGap: rows.length === 1,
      axisLabel: { show: i === 1, hideOverlap: true, color: theme.text, fontSize: 10 },
      axisLine: { onZero: false, lineStyle: { color: theme.border } }, axisTick: { show: false },
    })),
    yAxis: [0, 1].map(i => ({
      type: 'value' as const, gridIndex: i, scale: i === 0, max: i === 1 ? 0 : undefined,
      axisLabel: { color: theme.text, fontSize: 10, formatter: i === 1 ? '{value}%' : undefined },
      splitLine: { lineStyle: { color: theme.grid } },
    })),
    series: [
      { type: 'line', name: names[mode], color: '#3b82f6', data: rows.map(r => r[mode]), symbolSize: 4, showSymbol: rows.length < 36, connectNulls: false },
      { type: 'line', name: '回撤', color: '#e58a38', areaStyle: { opacity: 0.23 }, xAxisIndex: 1, yAxisIndex: 1,
        data: rows.map(r => r.drawdown == null ? null : +(r.drawdown * 100).toFixed(3)), symbolSize: 3, showSymbol: rows.length < 36, connectNulls: false },
    ],
  }), [theme, mode, rows])
  const ref = useECharts(option)
  return <>
    <div className="flex flex-wrap items-center gap-2">
      {(['nav', 'equity', 'cash'] as const).map(key => <button key={key} aria-pressed={mode === key}
        className={button + (key === mode ? ' border-accent text-accent' : '')} onClick={() => setMode(key)}>{names[key]}</button>)}
      <span className={caption}>下图为净值回撤</span>
    </div>
    <div ref={ref} role="img" aria-label={names[mode] + '与净值回撤曲线'} className="h-[300px] w-full" />
  </>
}

function Supplement({ account }: { account: TradeReviewAccount }) {
  const client = useQueryClient()
  const [cash, setCash] = useState(account.opening_cash ?? '')
  const [text, setText] = useState('')
  const [invalid, setInvalid] = useState('')
  const save = useMutation({
    mutationFn: (kind: 'cash' | 'clear' | 'assets') => {
      if (kind !== 'assets') return api.tradeReview.setOpeningCash(account.id, kind === 'clear' ? null : cash)
      return api.tradeReview.setEquityMarks(account.id, text.trim().split(/\r?\n/).map(line => {
        const [date, value] = line.trim().split(/[\s,，]+/)
        return { date, equity: value === '-' ? null : value }
      }))
    },
    onSuccess: async (_, kind) => {
      if (kind === 'clear') setCash('')
      if (kind === 'assets') setText('')
      await Promise.all([QK.tradeReviewAccounts, QK.tradeReviewOverviews].map(queryKey => client.invalidateQueries({ queryKey })))
    },
  })
  function saveMarks() {
    const lines = text.trim().split(/\r?\n/)
    if (lines.some(line => !/^\d{4}-\d{2}-\d{2}[\s,，]+(\d+(\.\d{1,2})?|-)$/.test(line.trim()))) {
      setInvalid('每行填写日期和非负金额，金额最多两位小数。')
      return
    }
    setInvalid('')
    save.mutate('assets')
  }
  return <div className={box + ' space-y-3 text-sm'}>
    <h3 className="font-semibold">{account.name} · 补录资产</h3>
    <form className="flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); save.mutate('cash') }}>
      <label className={caption + ' min-w-36 flex-1'}>期初现金（元）<input required type="number" step="0.01" min="0" value={cash}
        className={field} onChange={e => setCash(e.target.value)} /></label>
      <button className={button} disabled={save.isPending}>保存期初现金</button>
      {account.opening_cash != null && <button type="button" className={button} disabled={save.isPending} onClick={() => save.mutate('clear')}>恢复自动推算</button>}
    </form>
    <p className={caption}>旧账本缺资金余额时，填写首条流水（{account.start}）发生前的人民币现金。补入更早的记录后需重设。若期初有持仓，请补录日终总资产并核对股份余额。</p>
    <label className={caption + ' block'}>券商日终总资产（日期、人民币元）<textarea className={field + ' h-24 font-mono'} value={text}
      onChange={e => { setText(e.target.value); setInvalid('') }} placeholder={'2025-01-02,100000.00\n2025-01-03,101000.00'} /></label>
    <p className={caption}>每行一天，日期从首条流水开始，同日以补录值为准。金额填 “-” 可撤销该日补录。净入金仍取交割单，原始流水保持不变。</p>
    <button className={button} disabled={save.isPending || !text.trim()} onClick={saveMarks}>保存日终资产</button>
    {invalid && <p role="alert" className="text-warning">{invalid}</p>}
    {save.isError && <p role="alert" className="text-warning">保存失败，请核对日期、金额和重复日期。</p>}
    {save.isSuccess && <p role="status" className={caption}>已保存并重新估值。</p>}
  </div>
}

export function AccountEquity({ scope, accounts }: { scope: TradeReviewScope; accounts: TradeReviewAccount[] }) {
  const query = useQuery({ queryKey: QK.tradeReviewEquity(scope), queryFn: () => api.tradeReview.equity(scope), retry: false })
  const [selected, setSelected] = useState('')
  const [edit, setEdit] = useState(false)
  const [page, setPage] = useState(0)
  if (query.isPending) return <p role="status" className={caption}>正在核对资金与每日持仓…</p>
  if (query.isError) return <ErrorState title="净值加载失败" hint={errorHint(query.error)} onRetry={() => void query.refetch()} />
  const summaries = query.data.coverage.accounts
  const summary = summaries.find(item => item.account_id === selected) ?? summaries[0]
  if (!summary) return <p className={box + ' text-sm'}>当前范围没有可供估值的账户记录，请调整日期或导入交割单。</p>
  const rows = query.data.rows.filter(r => r.account_id === summary.account_id)
  const account = accounts.find(a => a.account_ref === summary.account_id)
  const last = rows.at(-1)!
  const pages = Math.ceil(rows.length / pageSize)
  const current = Math.min(page, pages - 1)
  return <>
    <section className={box + ' space-y-3'}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto font-semibold">账户净值 · 人民币</h2>
        {summaries.length > 1 ? <select aria-label="展示账户" className={field + ' max-w-48'} value={summary.account_id} onChange={e => {
          setSelected(e.target.value); setEdit(false); setPage(0)
        }}>{summaries.map(s => <option key={s.account_id} value={s.account_id}>{accounts.find(a => a.account_ref === s.account_id)?.name ?? '账户'}</option>)}</select>
          : <span className={caption + ' break-all'}>{account?.name}</span>}
        <button aria-expanded={edit} className={button + ' text-accent'} disabled={!account} onClick={() => setEdit(!edit)}>{edit ? '收起补录' : '补录资产'}</button>
      </div>
      <dl className="grid grid-cols-2 gap-3 tabular-nums sm:grid-cols-3 lg:grid-cols-6">
        {[
          ['期末总资产', amount(last.equity)], ['区间收益率', percent(summary.total_return), pnlColor(summary.total_return)],
          ['最大回撤', percent(summary.max_drawdown)], ['区间净盈亏', signed(summary.pnl), pnlColor(summary.pnl)],
          ['区间净入金', signed(summary.net_flow)], ['期末仓位', percent(last.exposure)],
        ].map(([label, value, color]) => <div key={label}><dt className={caption}>{label}</dt>
          <dd className={'break-all text-lg font-semibold ' + (color ?? '')}>{value}</dd></div>)}
      </dl>
      <p className={caption}>{rows[0].date} 至 {last.date} · 可估值 {summary.valued_days} / {summary.days} 天 ·
        {{ manual: ' 手动期初现金', broker: ' 券商余额推算', late_broker: ' 后续余额推算', missing: ' 缺期初现金' }[summary.opening_source]}
        {summary.trough_date && <> · 最大回撤从 {summary.peak_date ?? '区间期初'} 至 {summary.trough_date}</>}</p>
      {!!Object.keys(summary.issues).length && <div className="rounded-btn bg-base p-3 text-xs leading-5">
        <p className="text-warning">估值或收益存在缺口。净值分段起算，完整区间收益和最大回撤暂不可计算。</p>
        <p>{Object.entries(summary.issues).map(([key, n]) => reason(key) + ' ' + n + ' 天').join(' · ')}</p>
      </div>}
      <details className={caption}>
        <summary className="cursor-pointer text-accent">估值与现金流口径</summary>
        <p>按账户分别估值，基于已导入流水，假设最初未记录的持仓为零。总资产取现金加持仓不复权收盘市值，优先使用补录总资产。入金按日初、出金按日末处理。净值从 1 起算，低于历史峰值的幅度记为负回撤。</p>
        <p>本地交易日与流水日期共同构成观察期。未选截止日时止于最后一条账户记录。选了更晚日期时沿用最后已知持仓，请核对期间是否漏导交易。缺失整日行情分区可能使估值日期不完整。</p>
      </details>
    </section>
    {edit && account && <Supplement key={account.id} account={account} />}
    <section className={box}>
      <EquityChart key={summary.account_id} rows={rows} />
    </section>
    <section className={box}>
      <h2 className="mb-3 font-semibold">每日估值</h2>
      <ol className="divide-y divide-border">
        {rows.slice().reverse().slice(current * pageSize, (current + 1) * pageSize).map(r => <li key={r.date} className="grid grid-cols-2 gap-2 py-3 text-sm tabular-nums sm:grid-cols-4 xl:grid-cols-8">
          <div className="col-span-2"><strong>{r.date}</strong><div className={caption}>{r.valuation_source === 'reported' ? '补录总资产' : '估算'}
            {r.reason && <span className="text-warning"> · {reason(r.reason)}</span>}</div></div>
          {[
            ['总资产', amount(r.equity)], ['现金', amount(r.cash)], ['持仓市值', amount(r.market_value)],
            ['净入金', signed(r.net_flow)], ['单位净值', nav(r.nav)], ['净值回撤', percent(r.drawdown)],
          ].map(([label, value]) => <div key={label} className="break-all"><span className={caption + ' block'}>{label}</span>{value}</div>)}
        </li>)}
      </ol>
      {pages > 1 && <div className="mt-3 flex items-center justify-end gap-3 text-sm">
        <button className={button} disabled={!current} onClick={() => setPage(current - 1)}>上一页</button>
        {current + 1} / {pages}
        <button className={button} disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>下一页</button>
      </div>}
    </section>
  </>
}
