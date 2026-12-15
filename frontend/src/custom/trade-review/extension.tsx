import { useRef, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BookOpen, Camera, Upload } from 'lucide-react'
import { EmptyState } from '@/components/EmptyState'
import { ErrorState } from '@/components/ErrorState'
import { EChartsCandlestick, type ChartMarker } from '@/components/EChartsCandlestick'
import { Modal } from '@/components/Modal'
import { PageHeader } from '@/components/PageHeader'
import { api, type TradeReviewAccount, type TradeReviewScope, type TradeReviewTrade } from '@/lib/api'
import { ImportDialog, type ImportReceipt } from './ImportDialog'
import { action, amount, box, button, caption, coverage, dialog, errorHint, field, occurrence, pnlColor, signed, Warnings } from './presentation'
import { AccountEquity } from './AccountEquity'
import { StrategyMatches } from './StrategyMatches'
import { TradeFeatures } from './TradeFeatures'
import { CycleList } from './CycleList'
import { Performance, type Drill } from './Performance'
import { ResearchSnapshot } from './ResearchSnapshot'
import { QK } from '@/lib/queryKeys'
import { FRONTEND_EXTENSION_API_VERSION, type FrontendExtension } from '@/extensions/types'

const review = api.tradeReview
const chartFrame = 'w-full min-w-0 max-w-full overflow-hidden'
const minComparisonSamples = 5
const tabs = ['复盘总览', '账户净值', '交易特征', '策略匹配', '行为分析', '交易明细', '数据管理'] as const
type Tab = typeof tabs[number]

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

function TradeDetail({ trade, end, account, onClose }: { trade: TradeReviewTrade; end?: string; account?: TradeReviewAccount; onClose: () => void }) {
  const fills = trade.fills.map(fill => ({ ...fill, reviewDate: fill.review_date ?? null, proxy: fill.review_basis !== 'trade_date' }))
  const reviewDates = fills.flatMap(fill => fill.reviewDate ? [fill.reviewDate] : []).sort()
  const hasDates = reviewDates.length > 0
  const hasProxy = fills.some(fill => fill.proxy)
  const market = useQuery({ queryKey: QK.tradeReviewMarket(trade.id, end), queryFn: () => review.market(trade.id, end), enabled: hasDates, retry: false })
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
  const comparison = market.data?.comparison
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
          <p className={caption}>{comparison ? `共同交易日 ${comparison.start} 至 ${comparison.end} · 收盘涨跌：个股 ${amount(comparison.asset_return * 100)}% / 指数 ${amount(comparison.benchmark_return * 100)}%${hasProxy ? '（含交收日代理）' : ''}` : '首尾日期相同或缺少对应日线，无法比较区间涨跌。'}</p>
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
  const scrollArea = useRef<HTMLElement>(null)
  const [scope, setScope] = useState<TradeReviewScope>({})
  const [draft, setDraft] = useState<TradeReviewScope>({})
  const [tab, setTab] = useState<Tab>('复盘总览')
  const [selection, setSelection] = useState<Drill | null>(null)
  const [snapshot, setSnapshot] = useState(false)
  const [dateError, setDateError] = useState('')
  const [receipts, setReceipts] = useState<ImportReceipt[]>([])
  const [importOpen, setImportOpen] = useState(false)
  const [accountDialog, setAccountDialog] = useState<{ account: TradeReviewAccount | null; rename?: boolean; assign?: (account: TradeReviewAccount) => void } | null>(null)
  const [tradeId, setTrade] = useState('')
  const overview = useQuery({ queryKey: QK.tradeReviewOverview(scope), queryFn: () => review.overview(scope), retry: false })
  const isEquity = tab === '账户净值'
  const isBatch = !!(scope.batch_id || scope.batch_ids)
  const equityConflict = isEquity && (isBatch || !!(scope.symbol || scope.market || scope.status || scope.outcome))
  function changeScope(next: TradeReviewScope) {
    setScope(next)
    setDraft(next)
    setDateError('')
    setTrade('')
    setSelection(null)
  }
  function drill(next: Drill) {
    if (scrollArea.current) scrollArea.current.scrollTop = 0
    setSelection(next)
    setTab('交易明细')
  }
  function update(key: keyof TradeReviewScope, value: string) {
    setDraft({ ...draft, [key]: value || undefined })
    setDateError('')
  }
  function imported(results: ImportReceipt[]) {
    setReceipts(old => [...old, ...results])
    if (!results.some(({ result }) => result.new_count > 0)) return
    changeScope({})
    setTab('复盘总览')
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
  const selectedBatch = batches.find(batch => batch.id === scope.batch_id)
  const accountName = (id: string) => accounts.find(account => account.id === id)?.name ?? id
  const caseButton = (id: string) => {
    const trade = tradesById.get(id)
    return trade ? <button key={id} className={button} onClick={() => setTrade(trade.id)}>查看交易：{tradeLabel(trade)}</button> : null
  }

  const dirty = draft !== scope && JSON.stringify(scope) !== JSON.stringify(draft)
  return <div className="flex h-full min-w-0 flex-col">
    <PageHeader title="实盘复盘" subtitle="交割单账本" className="flex-wrap gap-x-2 gap-y-2 pl-16 pr-3 md:px-5" right={<div className="flex flex-wrap gap-2">
      <button className={button + ' inline-flex items-center gap-2'} disabled={isBatch || !!selection || dirty || equityConflict || (!isEquity && !data?.trades.length) || overview.isError}
        title={selection ? '请先退出明细下钻' : isBatch ? '请先退出批次筛选' : dirty ? '请先应用筛选' : '按当前范围创建研究快照'} onClick={() => setSnapshot(true)}>
        <Camera size={15} className="hidden sm:block" aria-hidden />研究快照
      </button>
      <button className={action + ' inline-flex items-center gap-2'} onClick={() => { setReceipts([]); setImportOpen(true) }}>
        <Upload size={15} className="hidden sm:block" aria-hidden />导入交割单
      </button>
    </div>} />
    <section aria-label="复盘内容" ref={scrollArea} className="min-w-0 flex-1 overflow-y-auto px-3 pb-5 sm:px-5">
      <div className="mx-auto max-w-7xl space-y-3">
        <nav aria-label="复盘视图" className="grid grid-cols-4 gap-x-1 border-b border-border sm:flex sm:gap-5 lg:gap-7">
          {tabs.map(item => <button key={item} aria-pressed={tab === item} onClick={() => { setTab(item); setSelection(null) }}
            className={'whitespace-nowrap border-b-2 py-2.5 text-sm font-medium sm:py-3 ' + (tab === item ? 'border-accent text-accent' : 'border-transparent text-secondary hover:text-foreground')}>{item}</button>)}
        </nav>
        {tab !== '数据管理' && <>
          {equityConflict ? <div className={box + ' flex flex-wrap items-center gap-3 text-sm'}>
            <p>账户净值需要完整的资金流水和持仓。请退出批次、标的或交易结果筛选。</p>
            <button className={button} onClick={() => changeScope({ account_id: scope.account_id, start: scope.start, end: scope.end })}>仅保留账户与日期</button>
          </div> : <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
            event.preventDefault()
            if (draft.start && draft.end && draft.start > draft.end) { setDateError('起始日期不能晚于结束日期。'); return }
            changeScope(isEquity ? { account_id: draft.account_id, start: draft.start, end: draft.end } : draft)
          }}>
            <label className={caption + ' min-w-28 flex-1'}>账本账户<select className={field} value={draft.account_id ?? ''} disabled={isBatch || accountsQuery.isPending || accountsQuery.isError} onChange={e => update('account_id', e.target.value)}>
              <option value="">{isBatch ? '所选批次' : '全部账户'}</option>{accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
            </select></label>
            {!isEquity && <>
            <label className={caption + ' min-w-28 flex-1'}>证券代码<input className={field} placeholder="600000.SH" pattern="[0-9]{5,6}(\.(SH|SZ|BJ|HK))?" title="输入 5 或 6 位代码，可带市场后缀" value={draft.symbol ?? ''} onChange={e => update('symbol', e.target.value.trim().toUpperCase())} /></label>
            <label className={caption + ' min-w-24 flex-1'}>交易市场<select className={field} value={draft.market ?? ''} onChange={e => update('market', e.target.value)}>
              <option value="">全部市场</option><option value="SH">沪市</option><option value="SZ">深市</option><option value="BJ">北交所</option><option value="HK">港股</option>
            </select></label>
            <label className={caption + ' min-w-24 flex-1'}>周期状态<select className={field} value={draft.status ?? ''} onChange={e => setDraft({ ...draft, status: e.target.value || undefined, outcome: undefined })}>
              <option value="">全部状态</option><option value="closed">已平仓</option><option value="open">仍持仓</option><option value="unknown">待核算</option>
            </select></label>
            <label className={caption + ' min-w-24 flex-1'}>盈亏结果<select className={field} value={draft.outcome ?? ''} disabled={!!draft.status && draft.status !== 'closed'} onChange={e => update('outcome', e.target.value)}>
              <option value="">全部结果</option><option value="win">盈利</option><option value="loss">亏损</option><option value="flat">打平</option>
            </select></label>
            </>}
            <label className={caption + ' min-w-36 flex-1'}>起始日期<input type="date" className={field} value={draft.start ?? ''} onChange={e => update('start', e.target.value)} /></label>
            <label className={caption + ' min-w-36 flex-1'}>结束日期<input type="date" className={field} value={draft.end ?? ''} onChange={e => update('end', e.target.value)} /></label>
            <button className={button + ' text-accent'}>应用筛选</button>
            <button className={button} type="button" onClick={() => changeScope({})}>清除筛选</button>
          </form>}
          {dirty && <p role="status" className={caption}>筛选已修改，当前结果仍按上次应用的条件展示。</p>}
          {dateError && <p role="alert" className="text-sm text-warning">{dateError}</p>}
          {isBatch && <p className={caption}>批次范围 · {selectedBatch?.filename ?? ('本次导入 ' + (scope.batch_ids?.length ?? 1) + ' 批')} · 清除筛选后可切换账户或创建快照</p>}
        </>}
        {accountsQuery.isError && <ErrorState title="账户加载失败" hint={errorHint(accountsQuery.error)} onRetry={() => void accountsQuery.refetch()} />}
        {tab === '数据管理' && <Section title="账户与导入记录" right={<button className={button} onClick={() => setAccountDialog({ account: null })}>新增账户</button>}>
          <label className={caption}>历史批次<select className={field} disabled={batchesQuery.isPending} value={scope.batch_id ?? ''} onChange={event => {
            changeScope(event.target.value ? { batch_id: event.target.value } : {})
            setTab('复盘总览')
          }}>
            <option value="">选择批次查看复盘</option>
            {batches.map(batch => <option key={batch.id} value={batch.id}>{batch.created_at?.slice(0, 10)} · {accountName(batch.account_id)} · {batch.filename}（{batch.count}）</option>)}
          </select></label>
          {batchesQuery.isError && <p role="alert" className={caption}>历史批次加载失败。<button className={button} onClick={() => void batchesQuery.refetch()}>重试批次</button></p>}
          <div className="mt-4 border-t border-border pt-3">
            <p className={caption}>账户日期覆盖（不随筛选变化）</p>
            {accountsQuery.isPending ? <p role="status">加载账户…</p> : !accounts.length && !accountsQuery.isError && <p className={caption}>暂无账户，请先新增账户。</p>}
            <ul className="mt-2 grid gap-x-4 gap-y-2 sm:grid-cols-2">
              {accounts.map(account => <li key={account.id} className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                <strong className="break-all">{account.name}</strong><span className={caption}>{coverage(account.start, account.end)}</span>
                <button className={button} onClick={() => setAccountDialog({ account, rename: true })}>改名</button>
              </li>)}
            </ul>
          </div>
        </Section>}
        {!!receipts.length && <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-border bg-surface px-3 py-2 text-sm">
          <p>本次收据 · 新增 {receipts.reduce((sum, { result }) => sum + result.new_count, 0)} · 重复 {receipts.reduce((sum, { result }) => sum + result.duplicate_count, 0)} · 异常或待核对 {receipts.reduce((sum, { result }) => sum + result.uncertain_count, 0)}</p>
          {firstImported && <button className={button} onClick={() => { changeScope({ batch_ids: [firstImported, ...otherImported] }); setTab('复盘总览') }}>只看本次导入</button>}
        </div>}
        {tab !== '数据管理' && (overview.isPending ? <p role="status" className={caption}>加载账本…</p> : overview.isError ?
          <ErrorState title="账本加载失败" hint={errorHint(overview.error)} onRetry={() => void overview.refetch()} /> : <>
          {tab === '复盘总览' && data && <>
            <Performance metrics={data.performance} drill={drill} />
            {!data.trades.length && <EmptyState icon={BookOpen} title="当前范围没有交易" hint="选择其他账户、批次或日期，也可以导入新的交割单。" />}
          </>}
        {tab === '复盘总览' && !!data?.performance.realized_cycles && data.realized_groups && <Section title="已实现盈亏汇总">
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

        {isEquity && !equityConflict && <AccountEquity key={JSON.stringify(scope)} scope={scope} accounts={accounts} />}
        {tab === '策略匹配' && <StrategyMatches key={JSON.stringify(scope)} scope={scope} drill={drill} dirty={dirty} />}
        {tab === '交易特征' && <TradeFeatures key={JSON.stringify(scope)} scope={scope} trades={tradesById} accountName={accountName} open={setTrade} />}
        {tab === '行为分析' && <Section title="行为与核算异常">
          <div className="text-sm text-secondary">
              <Warnings warnings={data?.warnings} />
              {!!data?.corporate_actions?.length && <ul className="mb-3 space-y-1" aria-label="公司行为">
                {data.corporate_actions.map(row => <li key={row.id}>{row.date} · {accountName(row.account_id)} · {row.symbol} · {row.operation}</li>)}
              </ul>}
              {!!data?.trades.length && <p className={`mb-3 ${caption}`}>按账户独立核算后汇总；同一时段跨账户交易同一标的，不一定是独立判断。</p>}
              {data?.findings.length ? <ul className="grid gap-3 lg:grid-cols-2">
                {data.findings.map(finding => {
                  const controlCount = finding.control_count
                  const matchedMean = finding.matched_mean_pnl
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
                    {!!cases.length && <button className="text-xs text-accent hover:underline" onClick={() => {
                      const ids = new Set(finding.trade_ids)
                      drill({ label: finding.title, includes: t => ids.has(t.id) })
                    }}>查看全部命中周期 →</button>}
                    <div className="flex flex-wrap gap-2">{cases.length ? cases.map(caseButton) : <span className={caption}>当前范围没有可打开的代表交易。</span>}</div>
                  </li>
                })}
              </ul> : <p className={caption}>当前范围暂无规则发现。</p>}
          </div>
        </Section>}

        {tab === '交易明细' && data && <Section title="交易明细">
          {data.trades.length ? <CycleList key={JSON.stringify(scope) + (selection?.label ?? '')}
            trades={data.trades} accountName={accountName} open={setTrade} selection={selection} clear={() => setSelection(null)} />
            : <EmptyState icon={BookOpen} title="当前范围没有交易" hint="选择其他账户、批次或日期，也可以导入新的交割单。" />}
            {!selection && !!data.transfers?.length && <div className="mt-4 border-t border-border pt-3">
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
        </Section>}
        </>)}

      </div>
    </section>
    {snapshot && <ResearchSnapshot scope={scope} account={scope.account_id ? accountName(scope.account_id) : '全部账户'} close={() => setSnapshot(false)} />}
    {importOpen && <ImportDialog accounts={accounts} choosingSource={!!accountDialog} onClose={() => setImportOpen(false)} onNewSource={assign => setAccountDialog({ account: null, assign })} onResults={imported} />}
    {accountDialog && <AccountDialog account={accountDialog.account} rename={accountDialog.rename} onClose={() => setAccountDialog(null)} onSaved={accountSaved} />}
    {selectedTrade && <TradeDetail key={selectedTrade.id} trade={selectedTrade} end={scope.end} account={accounts.find(account => account.id === selectedTrade.account_id)} onClose={() => setTrade('')} />}
  </div>
}

const extension: FrontendExtension = {
  id: 'custom.trade-review',
  apiVersion: FRONTEND_EXTENSION_API_VERSION,
  routes: [{ id: 'trade-review', path: '/trade-review', component: TradeReviewPage }],
  navigation: [{ id: 'trade-review', routeId: 'trade-review', label: '实盘复盘', icon: BookOpen, order: 510 }],
}

export default extension
