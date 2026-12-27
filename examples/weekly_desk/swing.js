// The research queue never reads a user's account or re-ranks the archived picks.
const swingStates={
  dry:['缩量下跌','暂不开新仓，不加仓'],
  up:['强市','复核趋势，另看持仓约束'],
  transition:['过渡','优先观察放量收复'],
  down:['下跌','暂不开新仓，不加仓'],
  side:['震荡','暂不开新仓，不加仓'],
  missing:['数据不足','仅观察，待补齐指数数据']
}
// Mirrors the market gate in advice.calculate. Never grants account permission.
function wdMarketPolicy(state,rules={}){
  const trial=state==='transition'||state==='dry'&&rules.blockDry===false
  const paused=!trial&&state!=='up'
  const label=paused?'暂不开新仓，不加仓':trial?'仅空仓可试一只放量收复股':'可复核趋势开仓条件'
  return {trial,paused,label}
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
    definitions:'focus_picks 是独立八只（单独计算四周去重），picks 是持续强度三只重点，cap_picks 是趋势池市值前三。strong_weeks 统计近 13 周的滚动 13 周涨幅进入同期前 20% 的周数。价格前复权，成交额为元，收益为小数。背离轮动仅有本周前十，无历史首次信息。',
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
function swingMarket(m,rules){
  const [state,standard]=swingStates[m.state]||swingStates.missing
  const note=rules?wdMarketPolicy(m.state,rules).label:standard
  const chart=swingChart(m)
  return `<section class="sw-market ${chart?'has-plot':''}" aria-label="市场环境">
    <div class="sw-brief">
      <div class="fields"><h2>${state}</h2><span class="tag ${m.state==='up'?'up':'hot'}">${note}</span></div>
      ${rules?'':`<details><summary>为什么这样判断</summary><p>${esc(m.reason||'暂无完整指数数据。')} 十周线 ${money(m.ma10)}，二十周线 ${money(m.ma20)}，四周前二十周线 ${money(m.ma20_prev)}。成交额比比较最近四周与此前二十周的日均成交额。</p></details>`}
    </div>
    <div class="sw-index">
      <span><small>中证全指</small><b>${money(m.close)}</b></span>
      <span><small>近 4 周涨跌</small><b class="${changeTone(m.return4)}">${pct(m.return4)}</b></span>
      <span><small>成交额比</small><b>${Number.isFinite(m.volume_ratio)?m.volume_ratio.toFixed(2)+'×':'—'}</b></span>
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
  if(state!=='up')return '暂不开新仓，不加仓。'
  if(!row.trend_rank)return '未触发本周趋势条件，保留观察。'
  if(!Number.isFinite(row.stock.r13)||!(row.adv20>0))return '涨幅或成交额资料不足，暂不开新仓。'
  if(row.stock.r13>.50)return '13 周涨幅已超过 50%，保留研究，跳过本次趋势开仓。'
  return '趋势条件符合，实际能否买入还看持仓名额、现金和回撤。'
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
    </div>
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
