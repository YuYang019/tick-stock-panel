// The research queue never reads a user's account or re-ranks the archived picks.
const swingStates={
  dry:['缩量下跌','仅观察，暂停新增'],
  up:['强市','复核趋势，另看持仓约束'],
  transition:['过渡','优先观察放量收复'],
  down:['下跌','暂停新增，复核已有风险'],
  side:['震荡','暂停新增，跟踪原名单'],
  missing:['数据不足','仅观察，待补齐指数数据']
}
const swingRoutes={trend:'趋势突破',reversal:'放量收复',lead:'背离与轮动'}
const swingRank=n=>Number.isSafeInteger(n)&&n>0?n:null
const swingNumber=x=>Number.isFinite(x)?x:null
const swingString=s=>typeof s==='string'?s:null
const swingValidDay=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d
const swingCode=s=>typeof s==='string'&&/^\d{6}\.(SH|SZ|BJ)$/.test(s)
const swingGap=(c,line)=>Number.isFinite(c)&&line>0?c/line-1:null
const swingRate=x=>Number.isFinite(x)?(x*100).toFixed(2)+'%':'—'
const swingTimes=x=>Number.isFinite(x)?x.toFixed(2)+' 倍':'—'

function swingModel(snapshot,lead){
  const b=snapshot?.swing,day=snapshot?.day
  if(!b?.ready||b.day!==day||!swingValidDay(day)||!Array.isArray(snapshot.stocks)||!Array.isArray(b.candidates))return null
  if(b.since!=null&&(!swingValidDay(b.since)||b.since>day))return null
  const m=b.market
  const market=m?.day===day&&Object.hasOwn(swingStates,m.state)&&
    (m.state==='missing'||[m.close,m.ma10,m.ma20,m.ma20_prev,m.return4,m.volume_ratio].every(Number.isFinite))
    ?m:{state:'missing',day}
  const stocks=new Map(snapshot.stocks.map(s=>[s.symbol,s]))
  const rows=new Map()
  for(const candidate of b.candidates){
    const {symbol}=candidate
    if(!swingCode(symbol)||rows.has(symbol))return null
    for(const k of ['first_trend','last_trend','first_reversal','last_reversal']){
      const d=candidate[k]
      if(d!=null&&(!swingValidDay(d)||d>day))return null
    }
    rows.set(symbol,{...candidate})
  }
  if(Array.isArray(lead))for(const item of lead){
    if(!swingCode(item?.symbol)||!swingRank(item.rank)||item.rank>10)continue
    const row=rows.get(item.symbol)||{symbol:item.symbol,name:item.name,reason:'仅在背离与轮动交集入选'}
    row.lead_rank=item.rank
    rows.set(item.symbol,row)
  }
  for(const r of rows.values()){
    const s=stocks.get(r.symbol)||{}
    r.name=s.name||r.name||r.symbol
    r.stock=s
    r.routes=Object.keys(swingRoutes).filter(key=>swingRank(r[key+'_rank']))
    const route=r.trend_rank?'trend':r.reversal_rank?'reclaim':null
    r.phase=typeof phaseForRoute==='function'?phaseForRoute(s.phase_v1,day,route):null
    r.risk=!!(s.danger||s.twice||r.phase?.risk)
    r.fresh=r.routes.filter(key=>r['first_'+key]===day)
    r.repeat=r.routes.filter(key=>r['first_'+key]&&r['first_'+key]<day)
  }
  const list=a=>Array.isArray(a)?a.filter(symbol=>rows.has(symbol)):[]
  const picks=list(b.picks),cap_picks=list(b.cap_picks)
  if(!Array.isArray(b.picks)||picks.length!==b.picks.length||new Set(picks).size!==picks.length||picks.length>3)return null
  if(b.focus_picks!==undefined&&!Array.isArray(b.focus_picks))return null
  const focus=list(b.focus_picks??b.picks)
  if(focus.length!==(b.focus_picks??b.picks).length||focus.length>8||new Set(focus).size!==focus.length)return null
  const tracks=new Map()
  for(const t of Array.isArray(b.tracking)?b.tracking:[]){
    const {symbol,path,entries}=t||{}
    if(!swingCode(symbol)||!Array.isArray(path)||path.length!==26||path.at(-1)?.day!==day||
      !Array.isArray(entries)||!entries.length||entries.some((e,i)=>!swingValidDay(e?.day)||e.day>day||!(e.close>0)||i&&entries[i-1].day>=e.day)||
      path.some((p,i)=>!swingValidDay(p?.day)||!Array.isArray(p.events)||i&&path[i-1].day>=p.day))continue
    const stock=stocks.get(symbol)||{}
    const last=path.at(-1),entry=entries.at(-1)
    if(Number.isFinite(stock.close)&&Number.isFinite(last.close)&&Math.abs(stock.close-last.close)>.005)continue
    tracks.set(symbol,{symbol,stock,name:stock.name||symbol,path,entries,entry,last,changed:t.changed===true})
  }
  const groups=(b.groups||[]).slice(0,3).map(g=>({...g,symbols:list(g.symbols)}))
  return {day,focus,tracks,expanded:Array.isArray(b.focus_picks),version:b.version,revision:b.revision,since:b.since,market,
    picks,cap_picks,groups,shortlist:list(b.shortlist),reversal:list(b.reversal),
    rows:[...rows.values()],index:rows,leadStatus:Array.isArray(lead)?'ready':lead===null?'missing':'pending'}
}
function swingList(model,route='all',filter='all',query=''){
  const base=route==='shortlist'?model.shortlist.map(s=>model.index.get(s)):model.rows
  const search=query.trim().toLowerCase()
  const matches=base.filter(r=>{
    if(swingRoutes[route]&&!r.routes.includes(route))return false
    if(filter==='new'||filter==='repeat'){
      const hits=filter==='new'?r.fresh:r.repeat
      if(swingRoutes[route]?!hits.includes(route):!hits.length)return false
    }
    if(filter==='pull'&&!r.stock.pull||filter==='risk'&&!r.risk)return false
    return !search||[r.name,r.symbol,r.stock.l3_name,r.stock.l2_name,r.stock.l1_name]
      .some(x=>String(x||'').toLowerCase().includes(search))
  })
  if(swingRoutes[route])matches.sort((a,b)=>a[route+'_rank']-b[route+'_rank'])
  return matches
}
function swingBreadth(model,route){
  if(route==='lead'&&model.leadStatus!=='ready')return {total:null,fresh:null}
  const rows=swingList(model,route)
  const known=route!=='lead'&&rows.every(r=>r['first_'+route])
  return {total:rows.length,fresh:known?rows.filter(r=>r.fresh.includes(route)).length:null}
}
function swingJournal(model){
  const candidates=model.rows.map(r=>({
    symbol:r.symbol,name:r.name,rank:r.trend_rank||r.reversal_rank||r.lead_rank,
    routes:r.routes.map(key=>swingRoutes[key])
  }))
  const byCode=new Map(candidates.map(r=>[r.symbol,r]))
  return {candidates,picks:model.focus.map(symbol=>byCode.get(symbol)),market:swingStates[model.market.state][0],
    day:model.day,version:model.expanded?model.version+'-focus8':model.version}
}

// Select only public primitives, even if later hosts attach private or outcome fields.
function swingTask(model){
  const m=model.market
  return {
    schema:'weekly-desk.swing.v1',day:model.day,version:swingString(model.version),
    revision:swingString(model.revision),since:model.since??null,price_basis:'qfq',
    market:{day:m.day,state:m.state,close:swingNumber(m.close),ma10:swingNumber(m.ma10),
      ma20:swingNumber(m.ma20),ma20_prev:swingNumber(m.ma20_prev),return4:swingNumber(m.return4),
      volume_ratio:swingNumber(m.volume_ratio)},
    focus_picks:[...model.focus],lead_status:model.leadStatus,picks:[...model.picks],cap_picks:[...model.cap_picks],
    shortlist:[...model.shortlist],reversal:[...model.reversal],
    groups:model.groups.map(g=>({code:swingString(g.code),name:swingString(g.name),count:swingNumber(g.count),
      total:swingNumber(g.total),symbols:[...g.symbols]})),
    candidates:model.rows.map(r=>{
      const s=r.stock,p=r.phase
      return {symbol:r.symbol,name:swingString(r.name),industry:swingString(s.l3_name),routes:[...r.routes],
        strong_weeks:swingNumber(r.strong_weeks),trend_rank:swingRank(r.trend_rank),cap_rank:swingRank(r.cap_rank),
        reversal_rank:swingRank(r.reversal_rank),lead_rank:swingRank(r.lead_rank),reason:swingString(r.reason),focus_reason:swingString(r.focus_reason),
        first_trend:r.first_trend??null,last_trend:r.last_trend??null,
        first_reversal:r.first_reversal??null,last_reversal:r.last_reversal??null,
        first_trend_close:swingNumber(r.first_trend_close),first_reversal_close:swingNumber(r.first_reversal_close),
        initial_close:swingNumber(r.initial_close),adv20:swingNumber(r.adv20),
        close:swingNumber(s.close),m10:swingNumber(s.m10),m24:swingNumber(s.m24),vol:swingNumber(s.vol),
        r13:swingNumber(s.r13),rps:swingNumber(s.rps),c4:swingNumber(p?.c4),h4:swingNumber(p?.h4)}
    }),
    definitions:'focus_picks 是本周重点（最多八只，独立四周去重），picks 是持续强度三只，cap_picks 是趋势池市值前三。strong_weeks 统计近 13 周的滚动 13 周涨幅进入同期前 20% 的周数。价格前复权，成交额为元，收益为小数。背离轮动仅有本周前十，无历史首次信息。',
    questions:['仅用截至观察日已公开的资料，列出来源与发布日期。','比较同业扩散、共同风险和市场反弹的解释，提供最强反证。','下个完整交易周用什么条件复核？仅供研究，不下单。']
  }
}
// Plot only a complete series whose closing observation matches the headline.
function swingChart(m){
  const series=m.weekly
  if(m.state==='missing'||!Array.isArray(series)||series.length!==24||
    series.some((v,i)=>!Array.isArray(v)||!swingValidDay(v[0])||!Number.isFinite(v[1])||v[1]<=0||i&&series[i-1][0]>=v[0])||
    series.at(-1)[0]!==m.day||series.at(-1)[1]!==m.close)return ''
  const values=series.map(v=>v[1])
  const levels=Number.isFinite(m.ma20)?[...values,m.ma20]:values
  const low=Math.min(...levels),range=Math.max(...levels)-low
  const ref=range?63-53*(m.ma20-low)/range:36
  const points=values.map((v,i)=>[5+i*10,range?+(63-53*(v-low)/range).toFixed(1):36])
  const path='M'+points.join(' L')
  return `<figure class="sw-plot">
    <svg role="img" viewBox="0 0 240 76" aria-label="中证全指近 24 周收盘，${series[0][0]} 至 ${m.day}，从 ${money(values[0])} 至 ${money(m.close)}">
      ${Number.isFinite(m.ma20)?`<path d="M5 ${ref}H235" stroke="var(--caution)" stroke-dasharray="4 4"><title>本周二十周线 ${money(m.ma20)}</title></path>`:''}

      <path d="${path}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/>
      <circle cx="235" cy="${points.at(-1)[1]}" r="5" fill="currentColor" opacity=".28"/>
      ${points.map(([x,y],i)=>`<g><title>${series[i][0]} 周收 ${money(values[i])}</title><rect x="${x-5}" y="0" width="10" height="76" fill="transparent"/><circle cx="${x}" cy="${y}" r="3" fill="currentColor"/></g>`).join('')}
    </svg>
    <figcaption>中证全指 · 24 周 <span>┄ 20 周线</span></figcaption>
  </figure>`
}
function swingMarket(m){
  const [state,note]=swingStates[m.state]||swingStates.missing
  const chart=swingChart(m)
  return `<section class="sw-market ${chart?'has-plot':''}" aria-label="市场环境">
    <div class="sw-brief">
      <div class="fields"><h2>${state}</h2><span class="tag ${m.state==='up'?'up':'hot'}">${note}</span></div>
      <details><summary>为什么这样判断</summary><p>${esc(m.reason||'暂无完整指数数据。')} 十周线 ${money(m.ma10)}，二十周线 ${money(m.ma20)}，四周前二十周线 ${money(m.ma20_prev)}。成交额比比较最近四周与此前二十周的日均成交额。</p></details>
    </div>
    <div class="sw-index">
      <span><small>中证全指</small><b>${money(m.close)}</b></span>
      <span><small>近 4 周涨跌</small><b class="${changeTone(m.return4)}">${pct(m.return4)}</b></span>
      <span><small>成交额比</small><b>${swingRate(m.volume_ratio)}</b></span>
    </div>
    ${chart}
  </section>`
}
function swingStrong(r){
  return Number.isInteger(r.strong_weeks)?r.strong_weeks+' / 13 周':'—'
}
function swingHistory(r,key){
  if(!r['first_'+key])return ''
  return `<small>${swingRoutes[key]}　首次 ${esc(r['first_'+key])} · ${money(r['first_'+key+'_close'])} 元　最近 ${esc(r['last_'+key]||'—')}</small>`
}
// An account-free check. Keep ineligible stocks visible in the public evidence.
function swingReview(model,row){
  const state=model.market.state
  if(state==='transition'&&row.reversal_rank)return '只跟踪空仓模拟，单只目标 10%，不自动开仓。'
  if(state!=='up')return '当前只观察，暂停新增。'
  if(!row.trend_rank)return '未触发本周趋势条件，保留观察。'
  if(!Number.isFinite(row.stock.r13)||!(row.adv20>0))return '涨幅或成交额不足以核对，暂停新增。'
  if(row.stock.r13>.50)return '13 周涨幅已超过 50%，保留研究，跳过本次趋势开仓。'
  return '趋势条件符合，仍需核对账户空位、现金和回撤。'
}
function swingDetail(model,row){
  const s=row.stock
  const phase=row.phase
  const adv=Number.isFinite(row.adv20)?(row.adv20/1e8).toFixed(2)+' 亿元':'—'
  const info=[
    ['强势周数',swingStrong(row)],['13 周涨幅',pct(s.r13)],['周量比',swingTimes(s.vol)],
    ['距十周线',pct(swingGap(s.close,s.m10))],['前四周最高周收',money(phase?.c4)],
    ['前四周盘中高',money(phase?.h4)],['20 日均成交额',adv],['周收',money(s.close)]
  ]
  const ranks=[['持续强度',row.trend_rank],['趋势市值',row.cap_rank],['收复市值',row.reversal_rank],['交集',row.lead_rank]]
    .filter(([,n])=>swingRank(n)).map(([label,n])=>label+'第 '+n).join(' · ')
  return `<div class="heading"><b>${esc(row.name)}　${esc(row.symbol)} · ${esc(s.l3_name||'行业未知')}</b>
    <button data-sw-close>收起</button></div>
    <div class="sw-facts">${info.map(([label,value])=>`<span><small>${label}</small><b>${esc(value)}</b></span>`).join('')}</div>
    <p>${esc(model.day)}　${ranks}</p>
    <p><b>入选依据</b>　${esc(row.focus_reason||row.reason||'未提供原因')}。${row.trend_rank&&Number.isInteger(row.strong_weeks)?'近 13 周里有 '+row.strong_weeks+' 周的 13 周涨幅排进市场前 20%。':''}
      ${Number.isFinite(phase?.h4)?'周收相对前四周盘中高点 '+pct(swingGap(s.close,phase.h4))+'。':''}</p>
    <p>模拟复核 · ${swingReview(model,row)}${row.adv20>0?' 成交额约束为近 20 日日均额的 1%，上限 '+money(row.adv20/1e6)+' 万元。':''}</p>
    ${swingHistory(row,'trend')}${swingHistory(row,'reversal')}
    ${row.lead_rank?'<small>本周背离与轮动交集前十，首次入选周未知。</small>':''}
    ${s.twice||s.danger?'<b class="tag risk">已有转弱信号，请复核</b>':''}
    ${phase&&typeof phaseDetail==='function'?phaseDetail(phase):''}`
}
const swLabels={entry:'入选',strong:'持续走强',breakout:'再次突破',held:'回踩企稳',lost:'跌回突破位',weak:'跌破十周线',confirmed:'连续两周线下',missing:'数据不足'}
const swKnown=x=>Number.isFinite(x)&&x>0
function swPath(rows,key,x,y){
  return rows.map((p,i)=>swKnown(p[key])?((i&&swKnown(rows[i-1][key]))?'L':'M')+x(i).toFixed(1)+' '+y(p[key]).toFixed(1):'').join(' ')
}
function swingSpark(t){
  const rows=t.path.slice(-13),prices=rows.map(p=>p.close).filter(swKnown)
  if(prices.length<2)return '<span></span>'
  const lo=Math.min(...prices),span=Math.max(...prices)-lo
  const d=swPath(rows,'close',i=>2+i*5,v=>span?24-21*(v-lo)/span:13)
  return `<svg viewBox="0 0 64 27" aria-hidden="true" class="sw-spark"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>`
}
function swStatus(t){
  const e=t.last.events
  return ['missing','confirmed','weak','lost','strong','breakout','held','entry'].find(k=>e.includes(k))||'watch'
}
function swLabel(t){
  return swLabels[swStatus(t)]||'继续观察'
}
function swingPlot(t){
  const rows=t.path,level=t.entry.h4
  const values=[level,...rows.flatMap(p=>[p.close,p.ma10])].filter(swKnown)
  if(values.length<2)return '<p class="note">周线数据不足</p>'
  const lo=Math.min(...values),span=Math.max(...values)-lo
  const x=i=>7+i*19.6,y=v=>span?171-148*(v-lo)/span:95
  const last=t.last
  const entry=rows.findIndex(p=>p.day===t.entry.day)
  const marks=rows.map((p,i)=>{
    if(!swKnown(p.close))return ''
    const kind=i===entry?'entry':['confirmed','weak','breakout','held'].find(k=>p.events.includes(k)&&!rows[i-1]?.events.includes(k))
    if(!kind)return ''
    const color=kind==='entry'?'var(--brand)':kind==='breakout'?'var(--gain)':kind==='held'?'var(--caution)':'var(--loss)'
    return `<circle cx="${x(i)}" cy="${y(p.close)}" r="4" fill="${color}" stroke="var(--wash)"><title>${p.day} ${swLabels[kind]}</title></circle>`
  }).join('')
  const pins=rows.flatMap((p,i)=>{
    if(!swKnown(p.close)||!t.entries.some(e=>e.day===p.day))return []
    const cx=x(i),cy=y(p.close),ty=cy<92?181:12
    return [`<path d="M${cx} ${cy}V${ty}" stroke="var(--brand)" stroke-dasharray="2 3"/>
      <circle cx="${cx}" cy="${cy}" r="6" stroke="var(--brand)" fill="none" stroke-width="2"/>
      <text class="sw-pin" x="${cx}" y="${ty}" text-anchor="${i<2?'start':i>23?'end':'middle'}">${i===entry?'入选':'曾入选'}</text>`]
  }).join('')
  const levelY=swKnown(level)?y(level):0
  const levelText=levelY<40?levelY+16:levelY-6
  const now=swKnown(last.close)
  return `<div class="sw-key"><span>周收盘</span><span class="ma">十周线 ${money(last.ma10)}</span>${levelY?'<span class="limit">突破位 '+money(level)+'</span>':''}</div>
  <div class="sw-visual">
    <svg role="img" aria-label="近 26 周收盘与十周线，${t.entry.day}入选，${swLabel(t)}" viewBox="0 0 565 202">
      ${(span?[0,.33,.66,1]:[0]).map(f=>{
        const v=lo+f*span
        return `<path d="M7 ${y(v)}H498" stroke="var(--line)"/>${now&&Math.abs(y(last.close)-y(v))<19?'':`<text x="561" y="${y(v)+4}" text-anchor="end">${money(v)}</text>`}`
      }).join('')}
      ${levelY?`<path d="M7 ${levelY}H498" stroke="var(--caution)" stroke-dasharray="5 4"/><text x="9" y="${levelText}" style="fill:var(--caution)">前高 ${money(level)}</text>`:''}
      <path d="${swPath(rows,'ma10',x,y)}" fill="none" stroke="var(--brand)" stroke-width="1.8"/>
      <path d="${swPath(rows,'close',x,y)}" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="2.4"/>
      ${marks}${pins}
      ${now?`<circle cx="497" cy="${y(last.close)}" r="3.6" fill="currentColor"/>
        <rect x="502" y="${y(last.close)-10}" width="63" height="20" rx="4" fill="var(--tint)"/>
        <text x="533" y="${y(last.close)+4}" text-anchor="middle" style="fill:var(--brand);font-weight:bold">${money(last.close)}</text>`:''}
      ${[0,6,12,18,25].map(i=>`<text x="${x(i)}" text-anchor="${i?'middle':'start'}" y="199">${rows[i].day.slice(5)}</text>`).join('')}
      ${rows.map((p,i)=>`<g class="sw-cursor"><rect x="${x(i)-9.8}" y="0" width="19.6" height="180" fill="transparent" data-sw-point="${i}"/>
        <path d="M${x(i)} 6V180" stroke="var(--muted)" stroke-dasharray="3 3" pointer-events="none"/></g>`).join('')}
    </svg><output hidden></output>
  </div>`
}
function swHistory(model){
  const prior=[...model.tracks.values()].filter(t=>t.entry.day<model.day)
  if(!prior.length)return {prior,highlights:[]}
  const recent=prior[0].path.at(-14).day
  const priority=t=>(t.entry.day>=recent?8:0)+(t.changed?4:0)+(t.last.events.includes('strong')?2:0)+(t.last.events.includes('breakout')?1:0)
  prior.sort((a,b)=>priority(b)-priority(a)||b.entry.day.localeCompare(a.entry.day))
  const highlights=[]
  for(const types of [['strong','breakout'],['confirmed','weak','lost'],['held','breakout','strong']]){
    const hit=prior.find(t=>!highlights.includes(t)&&types.includes(swStatus(t)))
    if(hit)highlights.push(hit)
  }
  if(!highlights.length)highlights.push(...prior.slice(0,3))
  return {prior,highlights}
}
function swFollow(model){
  const {prior,highlights}=swHistory(model)
  if(!prior.length)return ''
  function item(t){
    const change=swKnown(t.last.close)?swingGap(t.last.close,t.entry.close):null
    return `<button data-sw-stock="${t.symbol}" data-sw-state="${swStatus(t)}" class="sw-prior" aria-expanded="false">
      <span><b>${esc(t.name)}</b><small>${t.entry.day} · ${money(t.entry.close)} 元入选</small></span>
      <span class="sw-state">${swLabel(t)}</span>
      <strong class="${changeTone(change)}">${pct(change)}</strong></button>`
  }
  return `<section class="sw-follow"><div class="heading"><h3>往期追踪</h3><small>自动复核 · 涨跌自最近入选起算</small></div>
    <div class="sw-highlights">${highlights.map(item).join('')}</div>
    <details><summary>查看全部追踪 · ${prior.length} 只</summary>
      <div class="fields"><input data-sw-track-search type="search" placeholder="股票名称或代码" aria-label="查找往期股票"/>
      <select data-sw-track-state aria-label="追踪状态"><option value="">所有状态</option>${Object.entries(swLabels).filter(([k])=>k!=='entry').map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select>
      <small>近 13 周入选及更早仍走强的股票 · 本周变化优先</small></div>
      <div class="sw-tracks">${prior.map(item).join('')}</div><small data-sw-no-track hidden>没有符合条件的往期股票</small>
    </details></section>`
}
function swReading(t){
  const {entry,last}=t
  const gap=swingGap(entry.close,entry.h4)
  const why=swKnown(entry.h4)?`周收 ${money(entry.close)} 元，突破前四周高点 ${money(entry.h4)} 元（${pct(gap)}）。`:'入选时符合趋势条件，原突破位缺数。'
  const latest=last.events.map(k=>swLabels[k]).filter(Boolean).join(' · ')||'继续观察'
  const change=swKnown(last.close)?swingGap(last.close,entry.close):null
  const current=entry.day===last.day
  const changes=t.path.filter(p=>p.day>entry.day&&p.events.length).reverse()
  return `<div class="sw-reading">
    <p><span>为什么入选</span>${why}</p>
    <p><span>系统跟踪</span>${swKnown(entry.h4)?'每周核对 '+money(entry.h4)+' 元和十周线是否守住。':'每周复核是否跌破十周线。'}</p>
    <p><span>最新变化</span><span>${current?'本周入选，下周打开时自动复核。':`${latest} · 自 ${entry.day} 入选 <b class="${changeTone(change)}">${pct(change)}</b>`}</span></p>
  </div>
  <details class="sw-timeline"><summary>入选与复核记录 · ${t.entries.length} 次入选</summary>
    ${t.entries.map(e=>`<small>${e.day} 入选 · 周收 ${money(e.close)} · 突破位 ${money(e.h4)}</small>`).join('')}
    ${changes.map(p=>`<small>${p.day} · ${p.events.map(k=>swLabels[k]).filter(Boolean).join('、')} · 周收 ${money(p.close)}</small>`).join('')}
    <small>图上圆点标记最近入选及后续变化，复核记录展示最近一次入选后的近 26 周事件。按当前前复权数据复算。</small></details>`
}
function swingCards(model,order){
  const codes=model[order]
  const industries=new Map()
  const cards=codes.map((code,i)=>{
    const r=model.index.get(code),s=r.stock,group=s.l1_name
    if(group)industries.set(group,(industries.get(group)||0)+1)
    const t=model.tracks.get(code)
    return `<button class="sw-pick" data-sw-stock="${code}" aria-expanded="false">
      <span class="sw-rank">${i+1}</span>
      <span class="sw-name"><b>${esc(r.name)}</b><small>${esc(s.l3_name||code)}</small></span>
      ${t?swingSpark(t):'<span></span>'}
      <strong class="${changeTone(s.r13)}">${pct(s.r13)}</strong>
    </button>`
  })
  const overlap=[...industries].filter(([,n])=>n>=2).sort((a,b)=>b[1]-a[1])[0]
  return `<div class="sw-cards">${cards.join('')||'<p class="note">本周暂无符合条件的股票。</p>'}</div>
    ${overlap?`<small class="sw-alert">${overlap[1]} 只同属${esc(overlap[0])}，注意集中风险</small>`:''}`
}
function swingGroups(model){
  if(!model.groups.length)return '<small>本周暂无可分组的趋势信号。</small>'
  return model.groups.map(g=>`<details><summary>${esc(g.name||'未知行业')} · ${esc(g.count)} / ${esc(g.total)}</summary>
    <div class="fields">${g.symbols.map(sym=>`<button data-sw-stock="${sym}">${esc(model.index.get(sym).name)} · ${swingStrong(model.index.get(sym))}</button>`).join('')}</div>
    </details>`).join('')
}
function swingCounts(model){
  return Object.entries(swingRoutes).map(([key,label])=>{
    const {total,fresh}=swingBreadth(model,key)
    const count=total===null?(model.leadStatus==='pending'?'同步中':'缺数'):total+' 只'
    const hint=fresh===null?'':'首次 '+fresh
    return `<button data-sw-route="${key}" aria-pressed="false">${label} <b>${count}</b><small>${hint}</small><span aria-hidden="true">›</span></button>`
  }).join('')
}
function swingView(model,order){
  const transition=model.market.state==='transition'
  return `<section class="wd-swing">
    ${swingMarket(model.market)}
    ${transition?`<div class="fields sw-transition"><b>过渡期 · 放量收复 ${model.reversal.length} 只</b>
      <button data-sw-route="reversal">查看收复名单</button><small>已在十周线和三十周线上，不自动开仓。</small></div>`:''}
    <div class="sw-main">
      <section class="sw-left"><div class="heading"><h3 data-sw-title>${model.expanded?'本周新发现':'本周研究'} <small>${model[order].length} 只</small></h3><small>13 周涨幅</small></div>
      <div data-sw-cards>${swingCards(model,order)}</div>
      <div class="sw-foot"><button data-sw-route="all">全部候选 →</button>${model.tracks.size>model.focus.length?'<button data-sw-follow>往期追踪 ↓</button>':''}
        <details class="sw-order"><summary>名单对照</summary><div>
          ${model.expanded?'<button data-sw-order="focus">本周新发现</button>':''}
          <button data-sw-order="picks">持续强度前三</button>
          <button data-sw-order="cap_picks">市值对照</button>
        </div></details>
      </div></section>
      <section class="sw-chart"><div data-sw-evidence hidden></div>
        <div class="sw-idle">${model[order].length?'选择股票查看周线':'本周暂无新发现，可查看往期追踪或全部候选。'}</div></section>
    </div>
    ${swFollow(model)}
    <div data-sw-journal><small>正在核对人工决策的当周候选…</small></div>
    <details data-sw-advanced><summary>更多研究工具</summary>
    <div class="sw-counts" data-sw-counts>${swingCounts(model)}</div>
    <details data-sw-all><summary>完整候选与未展示原因</summary>
      <div class="fields">
        <input type="search" data-sw-query aria-label="查找本周研究候选" placeholder="名称、代码或行业">
        <select data-sw-which aria-label="研究路线"><option value="all">全部路线</option>
          <option value="trend">趋势突破</option><option value="reversal">放量收复</option>
          <option value="lead">背离与轮动</option><option value="shortlist">独立去重前 30</option></select>
        <select data-sw-filter aria-label="研究状态"><option value="all">全部状态</option><option value="new">首次出现</option>
          <option value="repeat">此前出现</option><option value="pull">强势回踩</option><option value="risk">风险提示</option></select>
        <small data-sw-total role="status"></small>
      </div>
      <small>从 ${esc(model.since||'可用历史起点')} 逐路线记录。交集前十只有本周资料，新增未知。风险包括连续低于十周线、加速后转弱或阶段风险。搜索保留原排名。</small>
      <div data-sw-results class="sw-results"></div>
    </details>
    <details><summary>同业展开 · 趋势信号最多的三个行业</summary><div class="sw-groups">${swingGroups(model)}</div></details>
    <div class="fields sw-tools"><button data-sw-book>持仓复核</button><button data-sw-export>交给金融 Agent</button>
      <small>仅生成公开研究材料，不包含个人决策。</small></div>
    <div data-sw-handoff></div>
    <details><summary>口径和适用范围</summary><small>持续强度按最近 13 个交易周中，滚动 13 周涨幅进入当周股票池前 20% 的周数排序，同分按市值、代码。每个三级行业只取一只，前四周提醒过的股票不再重复，行业未知不合并。八只、三只与三十只各自去重，往期追踪不受去重限制。趋势与放量收复均要求周收高于十周线和三十周线，因此数量可能与「全市场榜单」不同。收复独立按市值排序。回踩和风险只在本周入选者中筛查。距盘中高为周收相对前四周最高盘中价的变化，正值表示已越过。价格均为前复权。研究不读取持仓，实际可用仓位与退出风险需另行核对。</small></details>
    </details>
  </section>`
}
const swingStyle=`<style>
  .wd-swing{font-size:14px;overflow-wrap:anywhere}
  .wd-swing :is([data-sw-evidence],[data-sw-all],[data-wdj-panel],[data-sw-stock],.sw-main){scroll-margin-block:70px 8px}
  .wd-swing button,.wd-swing select,.wd-swing input{font-size:13px;padding:6px 10px}
  .wd-swing .fields{gap:8px}
  .sw-transition,.sw-tools{margin-top:12px;padding:10px 0}
  .sw-market,.sw-main,.sw-follow{background:var(--wash);border:1px solid var(--line);border-radius:12px}
  .sw-market{padding:10px 18px;display:flex;align-items:center;justify-content:space-between;gap:16px}
  .sw-brief{flex:1;min-width:210px}
  .sw-brief h2{font-size:21px}
  .sw-brief summary,.sw-timeline summary,.sw-more summary{font-size:12px;padding:3px 0;color:var(--muted)}
  .sw-brief:has(details[open]){flex-basis:100%}.sw-market:has(details[open]){flex-wrap:wrap}
  .sw-index{display:flex;gap:clamp(14px,3.5cqw,52px);margin-right:1cqw}
  .sw-index b{font-size:18px;font-weight:600}
  .sw-plot{margin:0;text-align:center;width:22%;max-width:255px}
  .sw-plot svg{display:block;width:100%;height:53px;color:var(--brand)}
  .sw-plot svg>circle{opacity:.25}
  .sw-plot g circle{opacity:0}.sw-plot g:hover circle{opacity:1}
  .sw-plot figcaption{font-size:11px;color:var(--muted)}
  .sw-plot figcaption span,.sw-alert,.sw-key .limit{color:var(--caution)}
  .sw-main{display:grid;grid-template-columns:clamp(266px,32%,372px) minmax(0,1fr);margin-top:14px}
  .sw-left{border-right:1px solid var(--line);padding:12px 10px 6px;min-width:0}
  .sw-left>.heading{padding:0 8px 7px}.sw-left h3 small{display:inline;font-weight:400}
  .wd-swing .sw-pick{width:100%;min-height:47px;display:grid;grid-template-columns:16px minmax(0,1fr) 20% 70px;align-items:center;gap:6px;border:0;text-align:left;padding:4px 8px;line-height:1.38}
  .sw-pick strong{white-space:nowrap;justify-self:end}.sw-foot button{padding:6px 4px}
  .sw-visual text.sw-pin{fill:var(--brand);stroke:var(--wash);stroke-width:4;paint-order:stroke;font-weight:600}
  .sw-pick[aria-expanded=true],.sw-prior[aria-expanded=true]{background:var(--tint);box-shadow:inset 3px 0 var(--brand)}
  .sw-pick[aria-expanded=true] .sw-name b{color:var(--brand)}
  .sw-name b{font-size:14px}.sw-name small{font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .sw-rank{color:var(--muted);text-align:center}.sw-pick strong{text-align:right;font-size:14px}
  .sw-spark{width:100%;height:28px;color:var(--muted)}.sw-pick[aria-expanded=true] svg{color:var(--brand)}
  .sw-foot{display:flex;align-items:center;justify-content:space-between;margin-top:6px;border-top:1px solid var(--line)}
  .sw-foot button,.sw-actions .sw-link{border:0;color:var(--brand)}
  .sw-order{position:relative;color:var(--muted);font-size:12px;padding-right:6px}
  .sw-order>div{position:absolute;right:0;bottom:100%;background:var(--wash);padding:4px;border:1px solid var(--line);border-radius:9px;z-index:2;min-width:130px;box-shadow:0 6px 24px #0002}
  .sw-order button{text-align:left;width:100%;color:inherit}
  .sw-alert{padding:3px 7px 0;font-size:12px}
  .sw-chart{min-width:0;padding:16px 20px 12px;container-type:inline-size}
  .sw-idle{display:grid;place-items:center;height:100%;text-align:center;color:var(--muted)}
  [data-sw-evidence]:not([hidden])+.sw-idle{display:none}
  .sw-head{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
  .sw-head h2{font-size:21px}.sw-head strong{font-size:23px}.sw-head small{display:inline;font-weight:400;margin-left:7px}
  .sw-key,.sw-actions{display:flex;align-items:center;flex-wrap:wrap;gap:6px 16px}
  .sw-key{font-size:12px;margin:4px 0 8px}.sw-key span:before{content:'';display:inline-block;width:17px;border-top:2px solid;vertical-align:middle;margin-right:5px}
  .sw-key .ma,.sw-state{color:var(--brand)}.sw-key .limit:before{border-top-style:dashed}
  .sw-visual{position:relative}
  .sw-visual svg{display:block;width:100%;height:auto;max-height:270px}
  .sw-visual text{fill:var(--muted);font-size:12px}
  .sw-visual output{position:absolute;top:0;left:8%;padding:3px 9px;background:var(--subtle);font-size:12px;pointer-events:none;border-radius:5px;border:1px solid var(--line)}
  .sw-cursor path{opacity:0}.sw-cursor:hover path{opacity:1}
  .sw-reading{display:grid;gap:4px;margin:10px 0 4px;padding-top:10px;border-top:1px solid var(--line);font-size:13px}
  .sw-reading p{display:grid;grid-template-columns:78px 1fr}
  .sw-reading p>span:first-child{color:var(--muted)}
  .sw-actions{margin-top:9px;gap:5px}.sw-actions button{padding:6px 12px}
  .sw-more{margin-top:6px}.sw-more p{margin:6px 0}
  .sw-follow{margin:14px 0 0;padding:12px 16px 5px}
  .sw-highlights,.sw-counts,.sw-groups{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
  .sw-highlights{margin-top:7px}.sw-follow summary{font-size:13px;color:var(--muted)}
  .sw-prior{display:grid;grid-template-columns:1fr auto auto;align-items:center;gap:8px;text-align:left;width:100%}
  .sw-prior small{font-size:11px}.sw-prior .sw-state{font-size:12px}
  :is([data-sw-state=lost],[data-sw-state=weak],[data-sw-state=confirmed]) .sw-state{color:var(--caution)}
  .sw-tracks,.sw-results{max-height:350px;overflow:auto;margin:8px 0}
  .sw-tracks button{border:0;border-bottom:1px solid var(--line);border-radius:0;padding:8px 5px}
  .sw-counts{margin:8px 0}.sw-counts b{margin:0 7px}.sw-counts small{display:inline}
  .sw-facts{display:grid;gap:10px;grid-template-columns:repeat(4,minmax(0,1fr));margin:10px 0;border-radius:9px;background:var(--subtle);padding:12px}
  .wd-swing .sw-result{width:100%;display:grid;grid-template-columns:1fr 1.5fr 1fr;gap:8px;text-align:left;align-items:center;border:0;border-bottom:1px solid var(--line);border-radius:0}
  .sw-result:focus-visible{outline-offset:-2px}
  @container(max-width:970px){.sw-highlights{grid-template-columns:1fr}.sw-plot{width:21%}.sw-index{gap:15px}}
  @container(max-width:785px){.sw-index span:first-child{display:none}.sw-plot{width:27%}.sw-chart{padding:12px}}
  @container (495px <= width <= 710px){
    .sw-cards:has(>:nth-child(5)){display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:repeat(4,auto);grid-auto-flow:column;column-gap:10px}
    .wd-swing .sw-pick{grid-template-columns:14px minmax(0,1fr) 18% 68px;gap:4px;padding-inline:4px}
  }
  @container (width < 495px){
    .wd-swing .sw-pick{min-height:36px}
    .sw-name{display:flex;align-items:baseline;gap:6px}
    .sw-name b{flex:none}
    .sw-name small{min-width:0}
  }
  @container(max-width:710px){
    .sw-main{grid-template-columns:1fr}.sw-left{border-right:0;border-bottom:1px solid var(--line)}
    .sw-plot{width:36%}.sw-market{gap:6px;flex-wrap:wrap;padding:10px 12px}
    .sw-index{order:3;width:100%;justify-content:space-between;border-top:1px solid var(--line);padding-top:6px}
    .sw-index span:first-child{display:block}.sw-index b{font-size:15px}.sw-brief{min-width:0}
    .sw-brief h2{font-size:18px}.sw-brief .fields{gap:3px}.sw-plot figcaption{font-size:10px}.sw-plot figcaption span{display:none}
    .sw-counts,.sw-groups{grid-template-columns:1fr}.wd-swing .sw-result{grid-template-columns:1fr}
    .sw-facts{grid-template-columns:repeat(2,minmax(0,1fr))}
  }
  @container(max-width:470px){
    .sw-head small{font-size:11px}.sw-head h2,.sw-head strong{font-size:17px}
    .sw-reading p{grid-template-columns:70px 1fr}.sw-visual text{font-size:14px}
    .sw-alert{font-size:11px}.sw-left{padding:9px 6px 4px}
    .sw-key{gap:4px 8px;font-size:11px}.sw-key span:before{width:10px}
    .sw-follow{padding:10px}.sw-prior{gap:5px}
  }
</style>`
function swingMatches(model,route,filter,term){
  const list=swingList(model,route,filter,term)
  if(!list.length)return {total:0,html:route==='lead'&&model.leadStatus!=='ready'?'交集资料暂不可用。':'没有匹配的当周候选。'}
  const html=list.map(r=>{
    const ranks=r.routes.map(k=>swingRoutes[k]+' #'+r[k+'_rank']).join(' · ')
    return `<button class="sw-result" data-sw-stock="${r.symbol}">
      <span><b>${esc(r.name)}</b>　${esc(r.symbol)}<small>${esc(r.stock.l3_name||'行业未知')} · ${ranks}</small></span>
      <span>${swingHistory(r,'trend')}${swingHistory(r,'reversal')}${r.lead_rank?'<small>交集前十 · 本周入选</small>':''}</span>
      <small>${esc(r.focus_reason||r.reason||'—')}</small></button>`
  }).join('')
  return {total:list.length,html}
}

function mountSwing(el,ctx,tools){
  const find=name=>el.querySelector('[data-sw-'+name+']')
  const journal=typeof createDecisionJournal==='function'?createDecisionJournal():null
  let snapshot,model,release,disposed=false,origin,requestedJournal=false
  function openJournal(){
    const panel=el.querySelector('[data-wdj-panel]')
    requestedJournal=!panel
    if(panel)panel.open=true
    const target=panel||find('journal')
    target?.scrollIntoView({block:'start'})
  }
  function clear(){
    release?.();release=null;origin=null;model=null;snapshot=null
    el.replaceChildren()
  }
  function search(){
    const panel=find('all')
    for(const button of find('counts').querySelectorAll('[data-sw-route]')){
      button.setAttribute('aria-pressed',String(panel.open&&button.dataset.swRoute===find('which').value))
    }
    if(!panel.open)return
    const {total,html}=swingMatches(model,find('which').value,find('filter').value,find('query').value)
    find('total').textContent=find('which').value==='lead'&&model.leadStatus!=='ready'?'交集数量未知':total+' / '+model.rows.length+' 只'
    find('results').innerHTML=html
    find('results').scrollTop=0
  }
  function closeEvidence(focus=false){
    const panel=find('evidence')
    panel.hidden=true
    panel.replaceChildren()
    if(origin){
      origin.setAttribute('aria-expanded','false')
      if(focus)origin.focus()
      origin=null
    }
  }
  function show(symbol,trigger,scroll=false){
    const t=model.tracks.get(symbol)
    const row=model.index.get(symbol)
    if(!row&&!t)return
    if(origin===trigger)return
    closeEvidence()
    origin=trigger
    origin.setAttribute('aria-expanded','true')
    const panel=find('evidence')
    panel.hidden=false
    const name=t?.name||row.name
    const heading=`<div class="sw-head"><h2>${esc(name)}<small>${symbol}</small></h2>
      <div><strong>${money(t?.last.close??row?.stock.close)}</strong><small>${model.day} 周收</small></div></div>`
    const controls=`<div class="sw-actions">
      ${model.focus.includes(symbol)&&journal?'<button class="primary" data-sw-decide>记录判断</button>':''}
      ${ctx.ui?.openStockPreview?'<button data-sw-chart>完整 K 线 ↗</button>':''}
      ${row?.stock.l3_name?'<button class="sw-link" data-sw-peers>同业信号</button>':''}
      ${t&&t.entry.day<model.day&&model.focus.length?'<button data-sw-return>回到新发现</button>':''}
      <small data-sw-msg role="status"></small></div>`
    panel.innerHTML=t?heading+swingPlot(t)+swReading(t)+controls+
      (row?'<details class="sw-more"><summary>详细依据与历史排名</summary>'+swingDetail(model,row)+'</details>':'')
      :swingDetail(model,row)+controls
    if(find('decide')){
      find('decide').disabled=!release
      find('decide').onclick=()=>{
        if(!journal.select(symbol))find('msg').textContent='本周已有另一份原始名单，请在「我的决策」里核对。'
      }
    }
    if(find('chart')){
      const nav=t?[...model.tracks.values()]:model.rows
      const sorted=t?[...model.focus.map(s=>model.tracks.get(s)).filter(Boolean),...nav.filter(r=>!model.focus.includes(r.symbol))]:nav
      find('chart').title='打开宿主当前行情，历史回看请核对日期'
      find('chart').onclick=()=>ctx.ui.openStockPreview({symbol,name,navList:sorted.map(({symbol,name})=>({symbol,name}))})
      if(typeof reviewFriday==='function'&&model.day<reviewFriday(cutoff()))find('msg').textContent='完整 K 线为当前行情'
    }
    if(find('peers'))find('peers').onclick=()=>openList('all',row.stock.l3_name)
    panel.onkeydown=e=>{if(e.key==='Escape')closeEvidence(true)}
    const plot=panel.querySelector('.sw-visual')
    if(plot){
      const out=plot.querySelector('output')
      plot.onpointermove=e=>{
        const bar=t.path[e.target.dataset.swPoint]
        out.hidden=!bar
        if(bar)out.textContent=bar.day+'　周收 '+money(bar.close)+'　十周线 '+money(bar.ma10)+'　'+bar.events.map(k=>swLabels[k]).filter(Boolean).join(' · ')
      }
      plot.onpointerleave=()=>{out.hidden=true}
    }
    if(scroll)panel.scrollIntoView({block:'nearest'})
  }
  function filterTracks(){
    const query=find('track-search').value.trim().toLowerCase(),state=find('track-state').value
    let count=0
    for(const button of el.querySelectorAll('.sw-tracks button')){
      const t=model.tracks.get(button.dataset.swStock)
      button.hidden=!(t.name+' '+t.symbol).toLowerCase().includes(query)||!!state&&!t.last.events.includes(state)
      if(!button.hidden)count++
    }
    find('no-track').hidden=!!count
  }
  function arrows(e){
    if(!['ArrowUp','ArrowDown'].includes(e.key)||!e.target.matches('.sw-pick'))return
    const choices=[...find('cards').querySelectorAll('.sw-pick')]
    const index=choices.indexOf(e.target)
    const next=choices[(index+(e.key==='ArrowUp'?-1:1)+choices.length)%choices.length]
    e.preventDefault()
    next.focus({preventScroll:true})
    next.scrollIntoView({block:'nearest'})
    show(next.dataset.swStock,next)
  }
  function openList(route,term=''){
    closeEvidence()
    find('advanced').open=true
    find('which').value=route
    find('query').value=term
    find('filter').value='all'
    find('all').open=true
    search()
    find('query').focus({preventScroll:true})
    find('all').scrollIntoView({block:'nearest'})
  }
  function exportTask(){
    const task=swingTask(model)
    const text=[`# 本周研究 · ${task.day} · ${swingStates[task.market.state][0]}`,task.definitions,
      ...task.focus_picks.map((code,i)=>{
        const r=task.candidates.find(x=>x.symbol===code)
        return `${i+1}. ${r.name} ${code} · ${r.industry||'行业未知'} · 强度 ${swingStrong(r)} · 13 周 ${pct(r.r13)}`
      }),...task.questions,'完整原名单、两种排序及复核依据见公开 JSON。',`数据版本 ${task.revision||'—'}`].join('\n')
    showHandoff(find('handoff'),task,text,'本周研究','swing')
  }
  function onClick(e){
    const button=e.target.closest('button')
    if(!button||!model)return
    const d=button.dataset
    if('swFollow' in d){
      el.querySelector('.sw-follow')?.scrollIntoView({block:'nearest'})
      el.querySelector('.sw-highlights button')?.focus({preventScroll:true})
    }else if('swReturn' in d){
      find('order="focus"').click()
    }else if(d.swOrder){
      closeEvidence()
      find('cards').innerHTML=swingCards(model,d.swOrder)
      el.querySelector('.sw-order').open=false
      find('title').textContent=({picks:'持续强度前三',cap_picks:'市值对照',focus:'本周新发现'})[d.swOrder]+' · '+model[d.swOrder].length+' 只'
      if(model.expanded)find('cards').querySelector('button')?.click()
      for(const b of el.querySelectorAll('[data-sw-order]'))b.setAttribute('aria-pressed',String(b===button))
    }else if(d.swStock)show(d.swStock,button,!button.classList.contains('sw-pick'))
    else if(d.swRoute)openList(d.swRoute)
    else if('swClose' in d)closeEvidence(true)
    else if('swExport' in d)exportTask()
    else if('swBook' in d)tools.openHoldings?.()
  }
  function load(next){
    if(disposed)return
    clear()
    model=swingModel(next)
    if(!model){
      const b=next?.swing
      const same=swingValidDay(next?.day)&&b?.day===next.day&&b.market?.day===next.day
      el.innerHTML=swingStyle+'<section class="wd-swing">'+
        (same?swingMarket(b.market):'')+'<p class="note">'+esc(b?.reason||'本周研究资料不足。')+
        ' <button data-sw-board>查看全市场榜单 →</button></p><div data-sw-journal></div></section>'
      find('board').onclick=()=>tools.open?.('board')
      if(journal)release=journal(find('journal'),null)
      if(requestedJournal)openJournal()
      return
    }
    snapshot=next
    el.innerHTML=swingStyle+swingView(model,model.expanded?'focus':'picks')
    if(model.expanded)find('cards').querySelector('button')?.click()
    if(find('track-search')){
      find('track-search').oninput=filterTracks
      find('track-state').onchange=filterTracks
    }
    find('book').hidden=!tools.openHoldings
    find('export').disabled=true
    find('which').onchange=search
    find('filter').onchange=search
    find('query').oninput=search
    find('all').ontoggle=()=>{if(model)search()}
  }
  function lead(day,items){
    if(disposed||!model||model.day!==day)return
    model=swingModel(snapshot,items??null)
    find('counts').innerHTML=swingCounts(model)
    find('export').disabled=false
    search()
    if(journal){
      release?.()
      release=journal(find('journal'),swingJournal(model))
      if(requestedJournal)openJournal()
      if(find('decide'))find('decide').disabled=false
    }else find('journal').textContent='本版本暂无人工决策。'
  }
  function dispose(){
    disposed=true
    el.removeEventListener('keydown',arrows)
    el.removeEventListener('click',onClick)
    clear()
    journal?.dispose()
  }
  el.addEventListener('click',onClick)
  el.addEventListener('keydown',arrows)
  return {clear,load,lead,dispose,journal:openJournal}
}
