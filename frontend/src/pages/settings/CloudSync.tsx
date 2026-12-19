import { useEffect, useState } from 'react'
import { Cloud, Save as CloudCheck, Database, History, RefreshCw, Settings2, ShieldCheck } from 'lucide-react'
import { api, type CloudConfig, type CloudStatus } from '@/lib/api'

const blank: CloudConfig = { bucket:'', region:'cn-shenzhen', enabled:true, personal:false, research:true, resources:true }
const date = (n?:number) => n ? new Date(n*1000).toLocaleString('zh-CN',{hour12:false}) : '暂无记录'
const input = 'w-full min-w-0 rounded-input border border-border bg-surface px-3 py-2 text-foreground'
const button = 'inline-flex items-center justify-center gap-2 rounded-input border border-border px-3 py-2 text-sm hover:bg-muted/10 disabled:opacity-50'

export default function CloudSync(){
  const [data,setData]=useState<CloudStatus>()
  const [draft,setDraft]=useState<CloudConfig>()
  const [ak,setAk]=useState(''),[sk,setSk]=useState('')
  const [busy,setBusy]=useState(false),[note,setNote]=useState('')
  const [error,setError]=useState('')
  useEffect(()=>{
    let active=true
    const poll=()=>api.cloudStatus().then(s=>{if(active)setData(s)}).catch(()=>{if(active)setError('暂时无法读取同步状态')})
    void poll()
    const timer=setInterval(poll,4000)
    return ()=>{active=false;clearInterval(timer)}
  },[])
  async function act(run:()=>Promise<unknown>,success:string){
    setBusy(true);setNote('');setError('')
    try{await run();setData(await api.cloudStatus());setNote(success)}catch(e){setError(e instanceof Error?e.message:'操作失败')}finally{setBusy(false)}
  }
  if(!data)return <p className="p-5 text-sm">{error||'正在读取云端配置…'}</p>
  const cfg=draft??(data.configured?data.config:blank)
  const save=(yes:boolean)=>act(async()=>{await api.cloudConfigure(cfg,ak,sk,yes);if(yes){setDraft(undefined);setAk('');setSk('')}},yes?'配置已保存':'连接正常')
  const attention=data.failed?.length||data.conflicts.length||data.pending_files
  const status=!data.configured?'未配置':!data.config.enabled?'已暂停':data.phase|| (attention?'待处理':data.last_success?'同步完成':'等待首次同步')
  const rows=[['股票日线',data.dates?.kline_daily],['指数日线',data.dates?.kline_index_daily],['ETF 日线',data.dates?.kline_etf_daily],...(data.config.research?[['周线研究 · P0',data.p0?.replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3')],['交易日历、限价与停牌',data.validation_through],['周榜及指数校验',data.weekly_through]]:[]),...(data.config.personal?[['交割单原件',data.statements==null?'待检查':`${data.statements} 份`],['自选股',data.symbols==null?'待检查':`${data.symbols} 只`]]:[])]
  return <section className="max-w-4xl min-w-0 space-y-5 text-sm text-foreground">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
      <div className="flex items-center gap-2"><Cloud size={21}/><h2 className="text-lg font-semibold">云端同步</h2><span className={attention?'text-amber-600':'text-muted'}>{status}</span></div>
      {data.configured&&<div className="flex gap-2"><button className={button} onClick={()=>setDraft(data.config)}><Settings2 size={15}/>配置</button><button disabled={busy||!!data.phase||!data.config.enabled} className={button} onClick={()=>act(api.cloudRun,'已提交同步任务')}><RefreshCw className={data.phase?'animate-spin':''} size={15}/>立即同步</button></div>}
    </div>
    {error&&<p role="alert" className="text-red-500">{error}</p>}{note&&<p role="status" className="text-emerald-600">{note}</p>}
    {(!data.configured||draft)&&<form className="space-y-4 border-b border-border pb-5" onSubmit={e=>{e.preventDefault();void save(true)}}>
      <h3 className="flex items-center gap-2 font-semibold"><Database size={16}/>阿里云 OSS</h3>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{(['bucket','region','ak','sk'] as const).map((k,i)=><label key={k} className="min-w-0 space-y-1.5 block"><span>{['存储桶','地域','AccessKey ID','AccessKey Secret'][i]}</span><input className={input} required={i<2} type={i>=2?'password':'text'} autoComplete="off" placeholder={i>=2?(data.configured?'留空沿用已保存凭据':'可使用系统环境变量'):undefined} value={k==='ak'?ak:k==='sk'?sk:cfg[k]} onChange={e=>k==='ak'?setAk(e.target.value):k==='sk'?setSk(e.target.value):setDraft({...cfg,[k]:e.target.value.trim()})}/></label>)}</div>
      <div className="flex flex-wrap gap-4">{(['enabled','research','personal'] as const).map((k,i)=><label className="flex items-center gap-2" key={k}><input type="checkbox" checked={cfg[k]} onChange={e=>setDraft({...cfg,[k]:e.target.checked})}/>{['自动同步行情','恢复周线研究数据','同步交割单、自选及偏好'][i]}</label>)}</div>
      {cfg.personal&&<><label className="flex items-center gap-2"><input type="checkbox" checked={!!cfg.resources} onChange={e=>setDraft({...cfg,resources:e.target.checked})}/>备份策略、信号和因子源码</label><p className="text-xs text-muted">交割单原件和账本快照以未加密文件保存到私有桶。有读取权限的设备可查看。</p></>}
      <div className="flex flex-wrap gap-2"><button disabled={busy} className={button} type="button" onClick={()=>save(false)}><ShieldCheck size={16}/>测试连接</button><button disabled={busy} className="flex items-center gap-2 rounded-input bg-emerald-700 px-4 py-2 text-white"><CloudCheck size={16}/>{data.configured?'保存配置':'保存并初始化'}</button>{draft&&data.configured&&<button className={button} type="button" onClick={()=>{setDraft(undefined);setAk('');setSk('')}}>取消</button>}</div>
    </form>}
    {data.configured&&<>
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">{[['上次成功同步',date(data.last_success)],['行情版本',data.version?`V${data.version}`:'待发布'],['已登记设备',data.devices??'待检查']].map(([k,v])=><div key={k}><dt className="text-xs text-muted">{k}</dt><dd className="mt-1 font-medium tabular-nums">{v}</dd></div>)}</dl>
      {!!data.failed?.length&&<p role="alert" className="text-amber-600">{data.failed.join('、')}，下次重试：{date(data.retry||data.research_retry)}</p>}
      {data.config.personal&&!!data.pending_files&&<details className="text-amber-600"><summary className="cursor-pointer">{data.pending_files} 份交割单有待核对记录，未确认的行未入账</summary>{Object.entries(data.pending_review??{}).map(([sha,count],i)=><div className="flex justify-between py-2" key={sha}><span>原件 {i+1} · {count} 行待确认</span><a className="underline" href={`/api/cloud-sync/statement/${sha}`}>下载原件</a></div>)}</details>}
      {data.conflicts.map(c=><div key={c.token} className="flex flex-wrap gap-2 items-center"><span className="break-all">版本冲突 · {c.name}</span>{(['local','remote'] as const).map(k=><button key={k} disabled={busy} className={button} onClick={()=>act(()=>api.cloudResolve(c.token,k),'已提交处理')}>{k==='local'?'保留本机':'采用云端'}</button>)}</div>)}
      <div><h3 className="font-semibold pb-2">数据覆盖</h3>{rows.map(([k,v])=><div key={k} className="flex justify-between gap-3 border-t border-border py-3"><span>{k}</span><span className="tabular-nums">{v||'待检查'}</span></div>)}</div>
      {data.config.personal&&<details><summary className="cursor-pointer font-medium">策略、信号及因子备份</summary>{data.bundles?.map(id=><div key={id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2"><span>设备 {id.slice(0,8)} · 版本 {id.slice(-8)}</span><a className={button} href={`/api/cloud-sync/bundle/${id}`}>下载导入包</a></div>)}<a href="/settings?tab=import" className="mt-3 inline-block underline">导入与备份</a></details>}
      <details><summary className="cursor-pointer font-medium">已登记设备</summary>{Object.entries(data.seen??{}).map(([device,day])=><div key={device} className="flex justify-between py-2"><span>{device===data.config.device?'本机':'设备'} · {device.slice(0,8)}</span><span>最近在线 {day}</span></div>)}</details>
      <details><summary className="cursor-pointer font-medium">行情文件容量</summary>{Object.entries(data.tables??{}).sort((a,b)=>b[1]-a[1]).map(([name,size])=><div className="flex justify-between gap-2 py-2" key={name}><span className="break-all">{name}</span><span className="shrink-0">{(size/1048576).toFixed(2)} MiB</span></div>)}</details>
      <details><summary className="cursor-pointer font-medium"><History size={16} className="mr-2 inline"/>同步记录</summary>{data.history?.map(row=><div key={row.time} className="flex flex-wrap justify-between gap-2 border-b border-border py-2"><span>{date(row.time)}</span><span>{row.failed.length?row.failed.join('、')+'重试中':`已检查 · V${row.version??0}`}</span></div>)}</details>
    </>}
  </section>
}
