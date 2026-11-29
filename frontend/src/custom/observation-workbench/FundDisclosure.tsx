import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { cnToday } from '@/lib/kline'
import { QK } from '@/lib/queryKeys'
import { buttonClass, inputClass } from './ui'
import { formatValue } from './model'
import { CrowdingTable } from './CrowdingTable'

function quarterEnds(day: string) {
  const year = Number(day.slice(0, 4))
  return [year, year - 1, year - 2].flatMap(value => ['12-31', '09-30', '06-30', '03-31'].map(end => `${value}-${end}`))
    .filter(period => period <= day).slice(0, 8)
}

export function FundDisclosure({ sources, day }: { sources: string[]; day: string }) {
  const [open, setOpen] = useState(false)
  return <details className="border-b border-border px-2 py-2" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">公募季报 · 单只持仓与共同重仓</summary>
    {open && (sources.length ? <FundLookup sources={sources} day={day || cnToday()} /> : <p className="py-2 text-secondary">未配置支持基金披露的数据源。</p>)}
  </details>
}

function FundLookup({ sources, day }: { sources: string[]; day: string }) {
  const [code, setCode] = useState('005827')
  const [quarter, setQuarter] = useState('')
  const [sample, setSample] = useState(false)
  const periods = quarterEnds(day)
  const period = periods.includes(quarter) ? quarter : periods[0]
  const provider = sources[0]
  const symbol = `${code}.OF`
  const key = { symbol, period, provider }
  const valid = /^\d{6}$/.test(code)
  const prefix = QK.observationFundPrefix(provider, symbol)
  const client = useQueryClient()
  const report = useQuery({ queryKey: [...prefix, period, day], enabled: valid && !sample, retry: false,
    queryFn: ({ signal }) => api.observationFundReport(key, day, signal) })
  const sync = useMutation({ mutationFn: api.syncObservationFund, onSuccess: (_, saved) => Promise.all([
    client.invalidateQueries({ queryKey: QK.observationFundPrefix(saved.provider, saved.symbol) }),
    client.invalidateQueries({ queryKey: QK.observationCrowdingPrefix(saved.provider) }),
  ]) })
  const data = valid ? report.data : undefined
  return <div className="space-y-2 py-2 text-xs">
    <div className="flex flex-wrap items-center gap-2"><label>观察对象 <select className={inputClass} value={sample ? 'sample' : 'fund'} onChange={event => setSample(event.target.value === 'sample')}><option value="fund">单只基金</option><option value="sample">共同重仓 · 主动基金样本</option></select></label>
      {!sample && <label>基金代码 <input className={`${inputClass} w-24`} inputMode="numeric" maxLength={6} value={code} onChange={event => setCode(event.target.value.trim())} /></label>}
      <label>报告期 <select className={inputClass} value={period} onChange={event => setQuarter(event.target.value)}>{periods.map(end => <option key={end}>{end}</option>)}</select></label>
      <span>图表来源 · {provider}</span>
      {!sample && <button className={buttonClass} disabled={!valid || sync.isPending} onClick={() => sync.mutate(key)}>{sync.isPending ? '同步中…' : '同步此季'}</button>}</div>
    {sample ? <CrowdingTable key={`${provider}:${period}:${day}`} selection={{ provider, period, as_of: day, cohort: 'active-sample-v1' }} /> : <>
    <p className="text-secondary">按看板截止日 {day} 和本地快照回看。同一季只比较来源最早的持仓公告批次；后发补充清单不替换前十。这不是全市场抱团程度。</p>
    {!valid && <p>请输入 6 位基金代码。</p>}
    {valid && report.isFetching && <p role="status">正在读取本地披露…</p>}
    {report.error && valid && <p role="alert">{report.error.message}</p>}
    {sync.error && sync.variables?.period === period && sync.variables?.symbol === symbol && sync.variables?.provider === provider && <p role="alert">{sync.error.message}</p>}
    {data?.status === 'not_synced' && <p>本地还没有该季记录。点击「同步此季」只拉取这一只基金、这一个季度。</p>}
    {data?.status === 'not_disclosed' && <p>截至所选日期，没有可见的持仓公告。未披露不等于没有持仓。</p>}
    {data?.status === 'disclosed' && <><p>持仓公告 {data.ann_date} · 合计净资产公告 {data.nav_ann_date ?? '暂无'} · 前十占净资产 <strong>{formatValue(data.concentration_pct, '%')}</strong></p>
      {data.concentration_pct === null && <p>仅当首批恰有十个独立持仓且能核对同期合计净资产时计算占比；否则只列已披露股票中市值靠前的记录。</p>}
      <table className="w-full max-w-lg text-left tabular-nums"><thead><tr><th>披露股票</th><th>持仓市值（亿元）</th></tr></thead><tbody>
        {data.holdings.map(row => <tr key={row.symbol}><td>{row.symbol}</td><td>{formatValue(row.market_value_yuan / 1e8)}</td></tr>)}
      </tbody></table></>}
    {data?.history.some(point => point.status === 'disclosed') && <div><h3 className="font-medium">所选报告期及此前七季 · 同一截止日的前十占净资产</h3>
      <ul className="flex flex-wrap gap-2">{data.history.map(point => <li className="rounded border border-border px-2 py-1" key={point.period}>{point.period} · {point.status === 'not_synced' ? '未同步' : point.status === 'not_disclosed' ? '未披露' : formatValue(point.concentration_pct, '%')}</li>)}</ul></div>}
    </>}
  </div>
}
