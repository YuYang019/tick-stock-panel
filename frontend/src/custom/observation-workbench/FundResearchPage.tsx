import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { PageHeader } from '@/components/PageHeader'
import { api } from '@/lib/api'
import { cnToday } from '@/lib/kline'
import { QK } from '@/lib/queryKeys'
import { FundDisclosure } from './FundDisclosure'
import { buttonClass, inputClass } from './ui'

export default function FundResearchPage() {
  const today = cnToday()
  const [params] = useSearchParams()
  const initialDay = params.get('as_of')
  const [day, setDay] = useState(initialDay && /^\d{4}-\d{2}-\d{2}$/.test(initialDay) && initialDay <= today ? initialDay : today)
  const catalog = useQuery({ queryKey: QK.observationCatalog, queryFn: api.observationCatalog, staleTime: 60_000 })
  return <div className="space-y-3 px-3 pb-6 pt-12 text-sm md:px-4 md:pt-0">
    <PageHeader title="公募季报研究" subtitle="比较单只基金持仓或固定基金样本的季度披露" />
    <label className="flex flex-wrap items-center gap-2">截至日期
      <input className={inputClass} type="date" max={today} value={day} onChange={event => setDay(event.target.value)} />
    </label>
    {catalog.isPending ? <p role="status">正在加载数据目录…</p> : catalog.isError ? <p role="alert">数据目录加载失败 <button className={buttonClass} onClick={() => void catalog.refetch()}>重试</button></p>
      : <FundDisclosure sources={catalog.data.fund_disclosure_sources ?? []} day={day && day <= today ? day : today} />}
  </div>
}
