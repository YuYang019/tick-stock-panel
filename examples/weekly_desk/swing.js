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
  const groups=(b.groups||[]).slice(0,3).map(g=>({...g,symbols:list(g.symbols)}))
  return {day,version:b.version,revision:b.revision,since:b.since,market,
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
  return {candidates,picks:model.picks.map(symbol=>byCode.get(symbol)),market:swingStates[model.market.state][0],
    day:model.day,version:model.version}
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
    lead_status:model.leadStatus,picks:[...model.picks],cap_picks:[...model.cap_picks],
    shortlist:[...model.shortlist],reversal:[...model.reversal],
    groups:model.groups.map(g=>({code:swingString(g.code),name:swingString(g.name),count:swingNumber(g.count),
      total:swingNumber(g.total),symbols:[...g.symbols]})),
    candidates:model.rows.map(r=>{
      const s=r.stock,p=r.phase
      return {symbol:r.symbol,name:swingString(r.name),industry:swingString(s.l3_name),routes:[...r.routes],
        strong_weeks:swingNumber(r.strong_weeks),trend_rank:swingRank(r.trend_rank),cap_rank:swingRank(r.cap_rank),
        reversal_rank:swingRank(r.reversal_rank),lead_rank:swingRank(r.lead_rank),reason:swingString(r.reason),
        first_trend:r.first_trend??null,last_trend:r.last_trend??null,
        first_reversal:r.first_reversal??null,last_reversal:r.last_reversal??null,
        first_trend_close:swingNumber(r.first_trend_close),first_reversal_close:swingNumber(r.first_reversal_close),
        initial_close:swingNumber(r.initial_close),adv20:swingNumber(r.adv20),
        close:swingNumber(s.close),m10:swingNumber(s.m10),m24:swingNumber(s.m24),vol:swingNumber(s.vol),
        r13:swingNumber(s.r13),rps:swingNumber(s.rps),c4:swingNumber(p?.c4),h4:swingNumber(p?.h4)}
    }),
    definitions:'picks 是持续强度三只，cap_picks 是趋势池市值前三。strong_weeks 统计近 13 周的滚动 13 周涨幅进入同期前 20% 的周数。价格前复权，成交额为元，收益为小数。背离轮动仅有本周前十，无历史首次信息。',
    questions:['仅用截至观察日已公开的资料，列出来源与发布日期。','比较同业扩散、共同风险和市场反弹的解释，提供最强反证。','下个完整交易周用什么条件复核？仅供研究，不下单。']
  }
}
function swingMarket(m){
  const [state,note]=swingStates[m.state]||swingStates.missing
  const badge=m.state==='up'?'up':m.state==='transition'?'hot':'risk'
  return `<div class="sw-market"><span class="tag ${badge}">${state}</span><b>${note}</b>
    <span>中证全指 ${money(m.close)}</span><span>4 周 ${pct(m.return4)}</span><span>成交额比 ${swingRate(m.volume_ratio)}</span>
    <details><summary>均线与判断</summary><small>十周线 ${money(m.ma10)}，二十周线 ${money(m.ma20)}，四周前二十周线 ${money(m.ma20_prev)}。成交额比为近四周周内日均成交额均值与此前二十周同口径之比。${esc(m.reason||'')}</small></details>
  </div>`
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
    <p>${esc(model.day)}　${ranks}</p><p>持续强度三只 · ${esc(row.reason||'未提供原因')}</p>
    <p>模拟复核 · ${swingReview(model,row)}${row.adv20>0?' 成交额约束为近 20 日日均额的 1%，上限 '+money(row.adv20/1e6)+' 万元。':''}</p>
    ${swingHistory(row,'trend')}${swingHistory(row,'reversal')}
    ${row.lead_rank?'<small>本周背离与轮动交集前十，首次入选周未知。</small>':''}
    ${s.twice||s.danger?'<b class="tag risk">已有转弱信号，请复核</b>':''}
    ${phase&&typeof phaseDetail==='function'?phaseDetail(phase):''}`
}
function swingCards(model,order){
  const codes=model[order], cap=order==='cap_picks'
  const industries=new Map()
  const cards=codes.map((code,i)=>{
    const r=model.index.get(code),s=r.stock, group=s.l1_name
    if(group)industries.set(group,(industries.get(group)||0)+1)
    const p=r.phase
    return `<button class="sw-pick" data-sw-stock="${code}">
      <span><b>${i+1}　${esc(r.name)}</b><small>${esc(s.l3_name||'行业未知')}</small></span>
      <span class="sw-score">${swingStrong(r)}</span>
      <small>13 周 ${pct(s.r13)} · 量比 ${swingTimes(s.vol)}</small>
      <small>距盘中高 ${pct(swingGap(s.close,p?.h4))} · 距十周线 ${pct(swingGap(s.close,s.m10))}</small>
      ${r.risk?'<small class="sw-alert">需复核风险</small>':''}
    </button>`
  })
  const overlap=[...industries].find(([,n])=>n>=2)
  return `<div class="sw-cards">${cards.join('')||'<small>本周没有符合条件的研究重点。</small>'}</div>
    <small>${cap?'趋势池按市值取前三，不去重。':'近 13 周进入强度前 20% 的周数优先，同行业一席，提醒后四周不重复。'}
    ${overlap?`<strong class="sw-alert">${overlap[1]} 只同属${esc(overlap[0])}，注意共同风险。</strong>`:''}</small>`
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
    return `<button data-sw-route="${key}">${label}　<b>${count}</b> · 新增 ${fresh??'—'}</button>`
  }).join('')
}
function swingView(model,order){
  const transition=model.market.state==='transition'
  return `<section class="wd-swing">
    <div class="heading"><div class="fields"><h2>本周研究</h2><small>${esc(model.day)} · 完成周</small></div>
      <div class="fields"><button data-sw-book>持仓复核</button><button data-sw-export>交给金融 Agent</button></div></div>
    ${swingMarket(model.market)}
    ${transition?`<div class="fields sw-transition"><b>过渡期 · 放量收复 ${model.reversal.length} 只</b>
      <button data-sw-route="reversal">查看收复名单</button><small>已在十周线和三十周线上，不自动开仓。</small></div>`:''}
    <div class="heading"><b>趋势研究重点</b><div class="fields">
      <button data-sw-order="picks" aria-pressed="${order==='picks'}">持续强度</button>
      <button data-sw-order="cap_picks" aria-pressed="${order==='cap_picks'}">市值对照</button>
    </div></div>
    <div data-sw-cards>${swingCards(model,order)}</div>
    <div data-sw-evidence class="note" hidden></div>
    <div data-sw-handoff></div>
    <div class="fields sw-counts" data-sw-counts>${swingCounts(model)}</div>
    <details><summary>同业展开 · 趋势信号最多的三个行业</summary><div class="sw-groups">${swingGroups(model)}</div></details>
    <details data-sw-all><summary>查看完整候选与未展示原因</summary>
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
    <div data-sw-journal><small>正在核对人工决策的当周候选…</small></div>
    <details><summary>口径和适用范围</summary><small>持续强度按最近 13 个交易周中，滚动 13 周涨幅进入当周股票池前 20% 的周数排序，同分按市值、代码。三级行业只取一个，行业未知不合并。三只与三十只各自去重。趋势与放量收复均要求周收高于十周线和三十周线，故与下方原榜单数目可能不同。收复独立按市值排序。回踩和风险只在本周入选者中筛查。距盘中高为周收相对前四周最高盘中价的变化，正值表示已越过。价格均为前复权。研究不读取持仓，实际可用仓位与退出风险需另行核对。</small></details>
  </section>`
}
const swingStyle=`<style>
  #swing,.wd-swing [data-sw-evidence],.wd-swing [data-sw-all],.wd-swing [data-wdj-panel]{scroll-margin-top:64px}
  .wd-swing{font-size:13px;border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin-bottom:16px;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
  .wd-swing button,.wd-swing select,.wd-swing input{font-size:13px;padding:5px 9px}
  .wd-swing .fields{gap:6px}.wd-swing summary{cursor:pointer;padding:5px 0}
  .wd-swing details+details{border-top:1px solid var(--line)}
  .wd-swing [aria-pressed=true]{border-color:var(--brand);color:var(--brand);background:#10b09410}
  .sw-market,.sw-transition{display:flex;gap:5px 14px;align-items:center;flex-wrap:wrap;background:var(--wash);padding:7px 9px;border-radius:8px;margin:8px 0}
  .sw-market details[open]{flex-basis:100%}.sw-market details:not([open]){margin-left:auto}
  .sw-cards,.sw-groups{display:grid;gap:9px;grid-template-columns:repeat(3,minmax(0,1fr));margin:7px 0}
  .wd-swing .sw-pick{display:grid;grid-template-columns:1fr auto;gap:2px 7px;align-items:center;text-align:left;padding:9px 11px}
  .sw-pick b{font-size:15px}.sw-pick>small{grid-column:1/-1}.sw-score{color:var(--brand);font-weight:650}
  .sw-alert{color:light-dark(#9d451a,#f9ac78)}.sw-counts{margin-top:8px}
  .sw-facts{display:grid;gap:6px;grid-template-columns:repeat(4,minmax(0,1fr));margin:9px 0}
  .wd-swing .sw-results{max-height:330px;overflow:auto;margin-bottom:8px}
  .wd-swing .sw-result{width:100%;display:grid;grid-template-columns:1fr 1.5fr 1fr;gap:8px;text-align:left;align-items:center;border:0;border-bottom:1px solid var(--line);border-radius:0}
  .wd-swing .sw-groups details{border:0}
  .wd-swing [data-sw-handoff] textarea{width:100%;height:150px;color:inherit;background:transparent}
  @container(max-width:850px){
    .sw-cards,.sw-groups{grid-template-columns:1fr;gap:5px}
    .wd-swing .sw-pick{padding:6px 9px}.sw-pick span small{display:inline;margin-left:7px}
    .wd-swing .sw-result{grid-template-columns:1fr 1fr}.sw-result>small{grid-column:1/-1}
    .sw-facts{grid-template-columns:repeat(2,minmax(0,1fr))}
    .sw-market details:not([open]){margin-left:0}
  }
  @container(max-width:490px){
    .wd-swing{padding:9px}
    .wd-swing .sw-counts button{flex:1 1 100%;text-align:left}
    .wd-swing .sw-result{grid-template-columns:1fr;gap:2px}
    .wd-swing .fields input[type=search]{width:100%;max-width:none}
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
      <small>${esc(r.reason||'—')}</small></button>`
  }).join('')
  return {total:list.length,html}
}

function mountSwing(el,ctx,tools){
  const find=name=>el.querySelector('[data-sw-'+name+']')
  const journal=typeof createDecisionJournal==='function'?createDecisionJournal():null
  let snapshot,model,release,disposed=false,origin
  function clear(){
    release?.();release=null;origin=null;model=null;snapshot=null
    el.replaceChildren()
  }
  function search(){
    const panel=find('all')
    if(!panel.open)return
    const {total,html}=swingMatches(model,find('which').value,find('filter').value,find('query').value)
    find('total').textContent=find('which').value==='lead'&&model.leadStatus!=='ready'?'交集数量未知':total+' / '+model.rows.length+' 只'
    find('results').innerHTML=html
  }
  function show(symbol,trigger){
    const row=model.index.get(symbol)
    if(!row)return
    origin=trigger
    const panel=find('evidence')
    panel.hidden=false
    panel.innerHTML=swingDetail(model,row)+`<div class="fields">
      ${row.stock.l3_name?'<button data-sw-peers>查看同业信号</button>':''}
      ${ctx.ui?.openStockPreview?'<button data-sw-chart>个股详情与自选 ↗</button><small>详情为宿主当前行情，请核对日期。</small>':''}</div>`
    if(find('chart'))find('chart').onclick=()=>ctx.ui.openStockPreview({
      symbol,name:row.name,navList:model.rows.map(({symbol,name})=>({symbol,name}))
    })
    if(find('peers'))find('peers').onclick=()=>openList('all',row.stock.l3_name)
    find('close').focus({preventScroll:true})
    panel.scrollIntoView({block:'nearest'})
  }
  function openList(route,term=''){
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
      ...task.picks.map((code,i)=>{
        const r=task.candidates.find(x=>x.symbol===code)
        return `${i+1}. ${r.name} ${code} · ${r.industry||'行业未知'} · 强度 ${swingStrong(r)} · 13 周 ${pct(r.r13)}`
      }),...task.questions,'完整原名单、两种排序及复核依据见公开 JSON。',`数据版本 ${task.revision||'—'}`].join('\n')
    showHandoff(find('handoff'),task,text,'本周研究','swing')
  }
  function onClick(e){
    const button=e.target.closest('button')
    if(!button||!model)return
    const d=button.dataset
    if(d.swOrder){
      find('cards').innerHTML=swingCards(model,d.swOrder)
      for(const b of el.querySelectorAll('[data-sw-order]'))b.setAttribute('aria-pressed',String(b===button))
    }else if(d.swStock)show(d.swStock,button)
    else if(d.swRoute)openList(d.swRoute)
    else if('swClose' in d){
      find('evidence').hidden=true;origin?.focus()
    }else if('swExport' in d)exportTask()
    else if('swBook' in d)tools.openHoldings?.()
  }
  function load(next){
    if(disposed)return
    clear()
    model=swingModel(next)
    if(!model){
      const b=next?.swing
      if(b){
        const same=swingValidDay(next.day)&&b.day===next.day&&b.market?.day===next.day
        el.innerHTML=swingStyle+'<section class="wd-swing">'+
          (same?swingMarket(b.market):'')+'<small>'+esc(b.reason||'研究名单数据不足，请使用下方原榜单。')+
          '</small><div data-sw-journal></div></section>'
        if(journal)release=journal(find('journal'),null)
      }
      return
    }
    snapshot=next
    el.innerHTML=swingStyle+swingView(model,'picks')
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
    }else find('journal').textContent='本版本暂无人工决策。'
  }
  function dispose(){
    disposed=true
    el.removeEventListener('click',onClick)
    clear()
    journal?.dispose()
  }
  el.addEventListener('click',onClick)
  return {clear,load,lead,dispose}
}
