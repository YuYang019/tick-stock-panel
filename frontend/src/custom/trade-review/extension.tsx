import { useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BookOpen, Upload } from 'lucide-react'
import { EmptyState } from '@/components/EmptyState'
import { ErrorState } from '@/components/ErrorState'
import { EChartsCandlestick, type ChartMarker } from '@/components/EChartsCandlestick'
import { Modal } from '@/components/Modal'
import { PageHeader } from '@/components/PageHeader'
import { api, type TradeReviewAccount, type TradeReviewScope, type TradeReviewTrade } from '@/lib/api'
import { ImportDialog, type ImportReceipt } from './ImportDialog'
import { action, amount, box, button, caption, coverage, dialog, errorHint, field, occurrence, Warnings } from './presentation'
import { QK } from '@/lib/queryKeys'
import { FRONTEND_EXTENSION_API_VERSION, type FrontendExtension } from '@/extensions/types'

const review = api.tradeReview
const chartFrame = 'w-full min-w-0 max-w-full overflow-hidden'
const minComparisonSamples = 5
const emptyDates = { start: '', end: '' }
const allScope = { kind: 'all' } satisfies ReviewScope
type ReviewScope =
  | { kind: 'all' }
  | { kind: 'source-date'; accountId: string; dates: typeof emptyDates }
  | { kind: 'batch'; id: string }
  | { kind: 'batch-group'; ids: readonly [string, ...string[]] }

function scopeParams(scope: ReviewScope): TradeReviewScope {
  switch (scope.kind) {
    case 'all': return {}
    case 'source-date': return {
      account_id: scope.accountId || undefined, start: scope.dates.start || undefined, end: scope.dates.end || undefined,
    }
    case 'batch': return { batch_id: scope.id }
    case 'batch-group': return { batch_ids: scope.ids }
  }
}

function pnlColor(value: number | null) { return value == null || value === 0 ? '' : value > 0 ? 'text-bull' : 'text-bear' }
function signed(value: number | null) { return value != null && value > 0 ? '+' + amount(value) : amount(value) }

function Section({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return <section className={box}>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-[16px] font-semibold leading-6 text-foreground">{title}</h2>
      {right}
    </div>
    {children}
  </section>
}

function AccountDialog({ account, rename, onClose, onSaved }: { account: TradeReviewAccount | null; rename?: boolean; onClose: () => void; onSaved: (account: TradeReviewAccount) => void }) {
  const [name, setName] = useState(rename ? account?.name ?? '' : '')
  const save = useMutation({
    mutationFn: () => account ? review.renameAccount(account.id, name.trim()) : review.createAccount(name.trim()),
    onSuccess: onSaved,
  })
  const title = rename ? '修改来源别名' : '新增账户'
  return <Modal ariaLabel={title} onClose={() => { if (!save.isPending) onClose() }} panelClassName={`${dialog} max-w-lg`}>
    <form className="space-y-4" onSubmit={event => {
      event.preventDefault()
      if (!save.isPending && name.trim()) save.mutate()
    }}>
      <h2 className="break-words text-lg font-semibold text-foreground">{title}</h2>
      <label className={caption}>账户名称<input className={field} value={name} onChange={event => setName(event.target.value)} required maxLength={80} /></label>
      {save.isError && <p role="alert" className="text-sm text-danger">保存失败。{errorHint(save.error)}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={button} disabled={save.isPending} onClick={onClose}>取消</button>
        <button className={action} disabled={save.isPending || !name.trim()}>{save.isPending ? '保存中…' : rename ? '保存别名' : '创建账户'}</button>
      </div>
    </form>
  </Modal>
}

const tradeLabel = (trade: TradeReviewTrade) => trade.name || trade.symbol
const tradeStatus = (trade: TradeReviewTrade) => {
  switch (trade.status) {
    case 'closed': return '已实现盈亏（已平仓周期）'
    case 'open': return '仍持仓'
    case 'unknown': case 'unknown_cost': case 'missing_opening_cost': return '成本/顺序未知'
    default: return '交易状态未识别'
  }
}
const costFlag = (flag: string) => ({
  missing_opening_cost: '缺期初成本', position_discontinuity: '持仓不连续', missing_position_balance: '缺持仓余额',
  ambiguous_fill_order: '同日成交顺序不明', corporate_action: '含分红送转等公司行为',
} as Record<string, string>)[flag] ?? flag
const fillSide = (side: string) => side === 'buy' ? '买入' : side === 'sell' ? '卖出' : '未知方向'

function TradeDetail({ trade, account, onClose }: { trade: TradeReviewTrade; account?: TradeReviewAccount; onClose: () => void }) {
  const fills = trade.fills.map(fill => ({ ...fill, reviewDate: fill.review_date ?? null, proxy: fill.review_basis !== 'trade_date' }))
  const reviewDates = fills.flatMap(fill => fill.reviewDate ? [fill.reviewDate] : []).sort()
  const hasDates = reviewDates.length > 0
  const hasProxy = fills.some(fill => fill.proxy)
  const market = useQuery({ queryKey: QK.tradeReviewMarket(trade.id), queryFn: () => review.market(trade.id), enabled: hasDates, retry: false })
  const stock = (market.data?.stock ?? []).map(bar => ({ ...bar, volume: bar.volume ?? undefined })).sort((a, b) => a.date.localeCompare(b.date))
  const index = (market.data?.index ?? []).map(bar => ({ ...bar, volume: bar.volume ?? undefined })).sort((a, b) => a.date.localeCompare(b.date))
  const stockDates = new Set(stock.map(bar => bar.date))
  const markerDates = market.data?.marker_dates ? new Set(market.data.marker_dates) : stockDates
  const marketReason = market.data?.reason
  // 找不到对应日 K 的日期只列出，不平移到相邻交易日。
  const omittedDates = new Set<string>()
  const markers = new Map<string, ChartMarker>()
  for (const { reviewDate: date, side } of fills) {
    if (!date || (side !== 'buy' && side !== 'sell')) continue
    if (!stockDates.has(date) || !markerDates.has(date)) {
      omittedDates.add(date)
      continue
    }
    markers.set(`${date}:${side}`, { date, kind: side })
  }
  const indexByDate = new Map(index.map(bar => [bar.date, bar]))
  const common = stock.flatMap(bar => {
    const peer = indexByDate.get(bar.date)
    const withinTrade = bar.date >= reviewDates[0] && bar.date <= (reviewDates.at(-1) ?? '')
    return withinTrade && peer && peer.close > 0 && bar.close > 0 ? [{ date: bar.date, stock: bar.close, index: peer.close }] : []
  })
  const first = common[0]
  const last = common.at(-1)
  const comparison = first && last && first.date !== last.date ? {
    start: first.date, end: last.date, stock: ((last.stock / first.stock - 1) * 100).toFixed(2), index: ((last.index / first.index - 1) * 100).toFixed(2),
  } : null
  return <Modal ariaLabel={`交易案例：${tradeLabel(trade)}`} onClose={onClose} panelClassName={`${dialog} max-w-5xl`}>
    <header className="flex justify-between gap-3 border-b border-border pb-3">
      <div className="min-w-0"><h2 className="break-words text-lg font-semibold text-foreground">{tradeLabel(trade)} <span className="font-mono text-sm text-muted">{trade.symbol}</span></h2>
        <p className={caption}>{account?.name ?? '账户未识别'} · {coverage(trade.start, trade.end)}</p></div>
      <button className={`${button} shrink-0 self-start`} onClick={onClose}>关闭</button>
    </header>
    <div className="my-4 space-y-1 text-sm">
      <p className="font-medium">{tradeStatus(trade)}{trade.position_status === 'open' && trade.remaining_qty != null && ` · 余 ${trade.remaining_qty} 股`}{trade.pnl != null ? ` · ${trade.status === 'closed' ? '' : '已实现部分 '}${amount(trade.pnl)}` : ' · 未知'}</p>
      <p className={caption}>手续费 {amount(trade.fees)}{trade.cash_currency === null && ' · 结算币种待核验，金额未计入人民币汇总'}</p>
      {!!trade.cost_flags?.length && <p className={caption}>成本不可核算原因：{trade.cost_flags.map(costFlag).join('、')}。</p>}
      {!hasDates && <p className="text-warning">没有可用于对齐行情的日期。</p>}
      {hasProxy && <p className="text-warning">{trade.review_basis === 'mixed' ? '部分' : '全部'}成交只有交收日：图表按交收日代理定位，不是实际成交日，也不代表当时已知。</p>}
    </div>
    <h3 className="mb-2 text-sm font-semibold text-foreground">买卖明细</h3>
    {fills.length ? <ul className="divide-y divide-border rounded-card border border-border text-xs">
      {fills.map(fill => <li key={fill.id} className="grid grid-cols-2 gap-x-3 gap-y-1 p-2 sm:grid-cols-6">
        <strong className="text-foreground">{fillSide(fill.side)}</strong>
        <span>成交日 {fill.trade_date ?? '未提供'}</span><span>交收日 {fill.settlement_date ?? '未提供'}</span>
        <span>数量 {fill.qty ?? '—'}</span><span>价格 {amount(fill.price)}</span><span>费用 {amount(fill.fees)}</span>
      </li>)}
    </ul> : <p className={caption}>没有买卖明细。</p>}
    {hasDates && <div className="mt-5 space-y-3">
      <h3 className="text-sm font-semibold text-foreground">历史日 K 与指数对比</h3>
      {market.isPending && <p role="status" className={caption}>加载历史行情…</p>}
      {market.isError && <ErrorState title="历史行情加载失败" hint={errorHint(market.error)} onRetry={() => void market.refetch()} />}
      {market.data && <>
        <p className={caption}>标记按{hasProxy ? '成交日或交收日（代理）' : '实际成交日'}定位到同日日 K，不代表成交价格。</p>
        {market.data.price_basis === 'raw' && <p className={caption}>与 Core CLI 使用同一份不复权日线。跨除权日的收盘涨跌不等于持有收益。</p>}
        {marketReason && <p className="break-words text-sm text-warning">{marketReason}</p>}
        {stock.length ? <>
          {!!omittedDates.size && <p className="break-words text-xs text-warning">以下日期没有对应日 K，未标记：{[...omittedDates].sort().join('、')}</p>}
          <div className={chartFrame}><EChartsCandlestick data={stock} markers={[...markers.values()]} height={260} showMA={false} visibleBars="all" /></div>
        </> : <p className={caption}>缺个股历史行情，无法绘制买卖标记。</p>}
        <h4 className="text-sm font-medium text-foreground">{market.data.index_name || '对比指数'}</h4>
        {index.length ? <>
          <p className={caption}>{comparison ? `共同交易日 ${comparison.start} 至 ${comparison.end} · 收盘涨跌：个股 ${comparison.stock}% / 指数 ${comparison.index}%${hasProxy ? '（含交收日代理）' : ''}` : '不足两个共同交易日，无法比较区间涨跌。'}</p>
          <div className={chartFrame}><EChartsCandlestick data={index} height={220} showMA={false} visibleBars="all" /></div>
        </> : <p className={caption}>缺指数历史行情，无法进行指数对比。</p>}
      </>}
    </div>}
  </Modal>
}

function TradeReviewPage() {
  const client = useQueryClient()
  const accountsQuery = useQuery({ queryKey: QK.tradeReviewAccounts, queryFn: review.accounts, retry: false })
  const batchesQuery = useQuery({ queryKey: QK.tradeReviewBatches, queryFn: review.batches, retry: false })
  const accounts = accountsQuery.data?.accounts ?? []
  const batches = batchesQuery.data?.batches ?? []
  const [scope, setScope] = useState<ReviewScope>(allScope)
  const [dates, setDates] = useState(emptyDates)
  const [dateError, setDateError] = useState('')
  const [receipts, setReceipts] = useState<ImportReceipt[]>([])
  const [importOpen, setImportOpen] = useState(false)
  const [accountDialog, setAccountDialog] = useState<{ account: TradeReviewAccount | null; rename?: boolean; assign?: (account: TradeReviewAccount) => void } | null>(null)
  const [tradeId, setTrade] = useState('')
  const accountId = scope.kind === 'source-date' ? scope.accountId : ''
  const batchId = scope.kind === 'batch' ? scope.id : ''
  const params = scopeParams(scope)
  const overview = useQuery({ queryKey: QK.tradeReviewOverview(params), queryFn: () => review.overview(params), retry: false })
  function changeScope(next: ReviewScope, nextDates = emptyDates) {
    setScope(next); setDates(nextDates); setDateError(''); setTrade('')
  }
  function sourceDate(id: string, range: typeof emptyDates) {
    changeScope(id || range.start || range.end ? { kind: 'source-date', accountId: id, dates: range } : allScope, range)
  }
  function imported(results: ImportReceipt[]) {
    setReceipts(old => [...old, ...results])
    if (!results.some(({ result }) => result.new_count > 0)) return
    changeScope(allScope)
    void client.invalidateQueries({ queryKey: QK.tradeReviewAccounts })
    void client.invalidateQueries({ queryKey: QK.tradeReviewBatches })
    void client.invalidateQueries({ queryKey: QK.tradeReviewOverviews })
    client.removeQueries({ queryKey: QK.tradeReviewMarkets })
  }
  function accountSaved(saved: TradeReviewAccount) {
    client.setQueryData(QK.tradeReviewAccounts, (old?: { accounts: TradeReviewAccount[] }) => ({
      accounts: old?.accounts.some(item => item.id === saved.id) ? old.accounts.map(item => item.id === saved.id ? { ...item, ...saved } : item) : [...old?.accounts ?? [], saved],
    }))
    void client.invalidateQueries({ queryKey: QK.tradeReviewAccounts })
    setAccountDialog(null)
    accountDialog?.assign?.(saved)
  }
  const data = overview.data
  const tradesById = new Map(data?.trades.map(trade => [trade.id, trade]))
  const selectedTrade = tradesById.get(tradeId)
  const importedIds = [...new Set(receipts.flatMap(({ result }) => result.new_count && result.batch_id ? [result.batch_id] : []))].sort()
  const [firstImported, ...otherImported] = importedIds
  const selectedBatch = batches.find(batch => batch.id === batchId)
  const accountName = (id: string) => accounts.find(account => account.id === id)?.name ?? id
  const caseButton = (id: string) => {
    const trade = tradesById.get(id)
    return trade ? <button key={id} className={button} onClick={() => setTrade(trade.id)}>查看交易：{tradeLabel(trade)}</button> : null
  }

  return <div className="flex h-full min-w-0 flex-col">
    <PageHeader title="交割单账本" subtitle="个人交易账本" className="flex-wrap gap-x-3 gap-y-2 px-3 sm:px-5" right={
      <button className={`${action} inline-flex items-center gap-2`} onClick={() => { setReceipts([]); setImportOpen(true) }}><Upload size={15} aria-hidden />导入交割单</button>
    } />
    <main className="min-w-0 flex-1 overflow-y-auto px-3 py-3 sm:px-5">
      <div className="mx-auto max-w-6xl space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
          <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
            event.preventDefault()
            if (dates.start && dates.end && dates.start > dates.end) { setDateError('起始日期不能晚于结束日期。'); return }
            sourceDate(accountId, dates)
          }}>
            <label className={caption}>起始日期<input type="date" className={field} value={dates.start} onChange={event => setDates({ ...dates, start: event.target.value })} /></label>
            <label className={caption}>结束日期<input type="date" className={field} value={dates.end} onChange={event => setDates({ ...dates, end: event.target.value })} /></label>
            <button className={button}>应用日期</button>
          </form>
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 break-words text-xs text-secondary">{scope.kind === 'batch-group' ? `本次导入 · ${scope.ids.length} 批` : selectedBatch?.filename ?? (accountId ? accountName(accountId) : '全部账户')}</span>
            {scope.kind !== 'all' && <button className={button} onClick={() => changeScope(allScope)}>清除筛选</button>}
          </div>
        </div>
        {dateError && <p role="alert" className="text-sm text-warning">{dateError}</p>}
        <details className="rounded-card border border-border bg-surface px-3 py-2 text-sm">
          <summary className="cursor-pointer text-secondary">筛选 / 导入记录</summary>
          <div className="mt-3 space-y-3">
            {accountsQuery.isPending ? <p role="status" className={caption}>加载账户…</p> : accountsQuery.isError ?
              <ErrorState title="账户加载失败" hint={errorHint(accountsQuery.error)} onRetry={() => void accountsQuery.refetch()} /> : <>
                <div className="grid gap-2 sm:grid-cols-2">
                  <label className={caption}>账本账户<select className={field} value={accountId} onChange={event => sourceDate(event.target.value, scope.kind === 'source-date' ? scope.dates : emptyDates)}>
                    <option value="">全部账户</option>{accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
                  </select></label>
                  <label className={caption}>历史批次<select className={field} disabled={batchesQuery.isPending} value={batchId} onChange={event => changeScope(event.target.value ? { kind: 'batch', id: event.target.value } : allScope)}>
                    <option value="">不限定批次</option>
                    {batches.map(batch => <option key={batch.id} value={batch.id}>{batch.created_at?.slice(0, 10)} · {accountName(batch.account_id)} · {batch.filename}（{batch.count}）</option>)}
                  </select></label>
                </div>
                {batchesQuery.isError && <p role="alert" className={caption}>历史批次加载失败。<button className={button} onClick={() => void batchesQuery.refetch()}>重试批次</button></p>}
                <button className={button} onClick={() => setAccountDialog({ account: null })}>新增账户</button>
              <div className="mt-3 border-t border-border pt-3">
                <p className={`${caption} font-medium`}>账户日期覆盖（不随筛选变化）</p>
                {!accounts.length && <p className={caption}>暂无账户，请先新增账户。</p>}
                <ul className="mt-1 grid gap-x-4 gap-y-2 sm:grid-cols-2">
                  {accounts.map(account => <li key={account.id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <strong className="break-all">{account.name}</strong> <span className="font-mono text-secondary">{coverage(account.start, account.end)}</span>
                    <button className={button} onClick={() => setAccountDialog({ account, rename: true })}>改名</button>
                  </li>)}
                </ul>
              </div>
              </>}
          </div>
        </details>
        {!!receipts.length && <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-border bg-surface px-3 py-2 text-sm">
          <p>本次收据 · 新增 {receipts.reduce((sum, { result }) => sum + result.new_count, 0)} · 重复 {receipts.reduce((sum, { result }) => sum + result.duplicate_count, 0)} · 异常或待核对 {receipts.reduce((sum, { result }) => sum + result.uncertain_count, 0)}</p>
          {firstImported && <button className={button} onClick={() => changeScope({ kind: 'batch-group', ids: [firstImported, ...otherImported] })}>只看本次导入</button>}
        </div>}
        {data && !overview.isError && <div className={box}>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-[2fr_1fr_1fr] sm:gap-6">
            <div className="col-span-2 min-w-0 sm:col-span-1"><dt className={caption}>已实现净盈亏</dt><dd className={`break-words text-3xl font-semibold tabular-nums ${pnlColor(data.summary.realized_pnl)}`}>{signed(data.summary.realized_pnl)}</dd></div>
            <div><dt className={caption}>手续费</dt><dd className="text-lg font-semibold tabular-nums">{amount(data.summary.fees)}</dd></div>
            <div><dt className={caption}>交易周期</dt><dd className="text-lg font-semibold tabular-nums">{data.summary.count}</dd></div>
          </dl>
          <p className={`mt-2 ${caption}`}>仍持仓 {data.summary.open_count} · 成本/顺序未知 {data.summary.unknown_count}。净盈亏仅计结算币种为人民币且成本可核算的已平仓周期。</p>
        </div>}

        {data?.realized_groups && !overview.isError && <Section title="已实现盈亏汇总">
          <p className={`${caption} mb-3`}>按所选范围内可核算的平仓周期汇总，以平仓记录日归期；缺成交日时使用交收日。</p>
          <div className="grid gap-4 sm:grid-cols-3">
            {([
              ['close_year', '按年度'], ['close_quarter', '按季度'], ['account', '按账户'],
            ] satisfies [keyof NonNullable<typeof data.realized_groups>, string][]).map(([group, title]) => {
              const rows = data.realized_groups?.[group] ?? []
              return <div key={group}>
                <h3 className="mb-1 text-sm font-semibold text-foreground">{title}</h3>
                {rows.length ? <ul className="divide-y divide-border text-sm tabular-nums">
                  {rows.map(row => <li key={row.key} className="flex flex-wrap justify-between gap-2 py-1.5">
                    <span className="min-w-0 break-all">{group === 'account' ? accountName(row.key) : row.key} · {row.count} 笔</span>
                    <strong className={pnlColor(row.realized_pnl)}>{signed(row.realized_pnl)}</strong>
                  </li>)}
                </ul> : <p className={caption}>暂无可核算的平仓周期</p>}
              </div>
            })}
          </div>
        </Section>}

        <Section title="统计与异常">
          {overview.isPending ? <p role="status" className={caption}>加载账本…</p> : overview.isError ?
            <ErrorState title="账本加载失败" hint={errorHint(overview.error)} onRetry={() => void overview.refetch()} /> : <details className="mt-4 text-sm text-secondary">
              <summary className="mb-2 cursor-pointer">查看统计与核算口径</summary>
              <Warnings warnings={data?.warnings} />
              {!!data?.corporate_actions?.length && <ul className="mb-3 space-y-1" aria-label="公司行为">
                {data.corporate_actions.map(row => <li key={row.id}>{row.date} · {accountName(row.account_id)} · {row.symbol} · {row.operation}</li>)}
              </ul>}
              {!!data?.trades.length && <p className={`mb-3 ${caption}`}>按账户独立核算后汇总；同一时段跨账户交易同一标的，不一定是独立判断。</p>}
              {data?.findings.length ? <ul className="grid gap-3 lg:grid-cols-2">
                {data.findings.map(finding => {
                  const controlCount = finding.control_count ?? Math.max(0, finding.total - finding.count)
                  const matchedMean = finding.matched_mean_pnl === undefined && finding.count > 0 && finding.pnl != null
                    ? finding.pnl / finding.count : finding.matched_mean_pnl
                  const cases = [...new Set(finding.trade_ids)].filter(id => tradesById.has(id)).slice(0, 5)
                  return <li key={finding.id} className="min-w-0 space-y-2 rounded-card border border-border bg-base p-3">
                    <h3 className="break-words font-medium text-foreground">{finding.title}</h3>
                    {finding.largest_share != null && (finding.id === 'net-win' || finding.id === 'net-loss') && <p className={caption}>
                      最大一笔占本组{finding.id === 'net-win' ? '总盈利' : '总亏损'} {(finding.largest_share * 100).toFixed(1)}%
                    </p>}
                    {finding.detail && <p className="whitespace-pre-wrap break-words text-sm text-secondary">{finding.detail}</p>}
                    <dl className={`grid grid-cols-2 gap-2 ${caption} tabular-nums`}>
                      <div><dt>命中 {finding.total > 0 ? occurrence(finding.count, finding.total) : `${finding.count} 笔`}</dt><dd>均笔盈亏 {amount(matchedMean)}</dd></div>
                      <div><dt>对照 {controlCount} 笔</dt><dd>均笔盈亏 {amount(finding.control_mean_pnl)}</dd></div>
                    </dl>
                    <p className={`${caption} tabular-nums`}>历史命中 {occurrence(finding.history_count, finding.history_total)}{finding.pnl != null && ` · 命中合计盈亏 ${amount(finding.pnl)}`}</p>
                    {(finding.count < minComparisonSamples || controlCount < minComparisonSamples) && <p className="text-xs text-secondary">样本不足：命中、对照任一组少于 {minComparisonSamples} 笔，比较仅供参考。</p>}
                    {!!finding.by_account?.length && <details className={caption}>
                      <summary>按账户展开证据</summary>
                      <ul className={`${caption} break-words tabular-nums`}>
                        {finding.by_account.map(account => <li key={account.account_id}>{accountName(account.account_id)} · 命中 {account.count}/{account.total} · 对照 {account.total - account.count} 笔 · 命中合计盈亏 {amount(account.pnl)}</li>)}
                      </ul>
                    </details>}
                    <div className="flex flex-wrap gap-2">{cases.length ? cases.map(caseButton) : <span className={caption}>当前范围没有可打开的代表交易。</span>}</div>
                  </li>
                })}
              </ul> : <p className={caption}>当前范围暂无规则发现。</p>}
            </details>}
        </Section>

        <Section title="交易明细">
          {selectedBatch && <p className={`mb-2 break-all ${caption}`}>{selectedBatch.filename} · {coverage(selectedBatch.start, selectedBatch.end)}</p>}
          {data && !overview.isError && <>
            {data.trades.length ? <ul className="divide-y divide-border">
              {data.trades.map(trade => <li key={trade.id}>
                <button className="flex min-h-12 w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-btn px-2 py-2 text-left text-sm hover:bg-elevated" onClick={() => setTrade(trade.id)}>
                  <span className="min-w-0 break-all font-medium">{tradeLabel(trade)} {trade.name && <span className="font-mono text-xs text-muted">{trade.symbol}</span>}</span>
                  <span className={caption}>{accounts.find(account => account.id === trade.account_id)?.name ?? '未知账户'} · {coverage(trade.start, trade.end)}</span>
                  <span className={caption}>{tradeStatus(trade)}{trade.pnl != null && <> · <strong className={pnlColor(trade.pnl)}>{signed(trade.pnl)}</strong></>}</span>
                </button>
              </li>)}
            </ul> : <EmptyState icon={BookOpen} title="当前范围没有交易" hint="选择其他账户、批次或日期，也可以导入新的交割单。" />}
            {!!data.transfers?.length && <div className="mt-4 border-t border-border pt-3">
              <h3 className="text-sm font-semibold text-foreground">资金划转（{data.transfers.length} 笔）</h3>
              <p className={caption}>单独列示，不计入盈亏。</p>
              <ul className="mt-2 divide-y divide-border text-sm">
                {data.transfers.map(item => <li key={item.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2">
                  <span className="min-w-0 break-words">{item.operation}</span>
                  <span className={`${caption} min-w-0 break-words`}>{accountName(item.account_id)} · {item.date}</span>
                  <span className="break-all font-mono">{amount(item.amount)}</span>
                </li>)}
              </ul>
            </div>}
          </>}
        </Section>

      </div>
    </main>
    {importOpen && <ImportDialog accounts={accounts} choosingSource={!!accountDialog} onClose={() => setImportOpen(false)} onNewSource={assign => setAccountDialog({ account: null, assign })} onResults={imported} />}
    {accountDialog && <AccountDialog account={accountDialog.account} rename={accountDialog.rename} onClose={() => setAccountDialog(null)} onSaved={accountSaved} />}
    {selectedTrade && <TradeDetail key={selectedTrade.id} trade={selectedTrade} account={accounts.find(account => account.id === selectedTrade.account_id)} onClose={() => setTrade('')} />}
  </div>
}

const extension: FrontendExtension = {
  id: 'custom.trade-review',
  apiVersion: FRONTEND_EXTENSION_API_VERSION,
  routes: [{ id: 'trade-review', path: '/trade-review', component: TradeReviewPage }],
  navigation: [{ id: 'trade-review', routeId: 'trade-review', label: '交割单账本', icon: BookOpen, order: 510 }],
}

export default extension
