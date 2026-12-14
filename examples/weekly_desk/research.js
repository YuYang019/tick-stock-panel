// Industry hits and the eight selected trends have different eligibility rules.
// Use the event's original members, even after a stock changes industry.
function deskIndustryRows(model,event){
  if(!event)return []
  const rows=event.stocks.filter(s=>swingCode(s.symbol)).map(s=>{
    const stock=model.stocks.get(s.symbol)||{}
    const observed=event.age?s.latest:s
    const close=s.missing||s.suspended?null:observed?.close
    const h4=event.route==='trend'&&s.phase_v1?.day===event.day?s.phase_v1.h4:null
    return {
      symbol:s.symbol,name:s.name||s.symbol,stock,event,member:s,
      entry:{day:event.day,close:s.close,h4},
      path:[],last:{close,ma10:observed?.m10,events:[]},
      candidate:!event.age?model.index.get(s.symbol):null
    }
  })
  // This ordering is for comparison only, never fed back into selection.
  return rows.sort((a,b)=>(a.candidate?.trend_rank??Infinity)-(b.candidate?.trend_rank??Infinity)||
    (b.member.rps??-1)-(a.member.rps??-1)||a.symbol.localeCompare(b.symbol))
}
function deskMarket(model,report){
  const [state,action]=swingStates[model.market.state]
  const a=report?.previous_market?.above,b=report?.market?.above
  const width=Number.isFinite(a)&&Number.isFinite(b)?
    `<span>站上十周线的股票　<b>${(a*100).toFixed(1)}% → ${(b*100).toFixed(1)}%</b></span>`:''
  const help=deskHelp('market','市场环境','先看中证全指的走势，再看个股。',
    model.market.reason||'根据中证全指的周收盘、均线方向和成交额判断市场状态。',
    width&&'箭头从上周指向本周。比例越高，站上各自十周线的股票越多。',
    '市场状态只提示风险，不影响本周精选的排名。')
  return `<strong>${state}${help}</strong>${width}<span>${action}</span>`
}
function deskIndustries(report,selected,all){
  const events=report.events
  const fresh=events.filter(e=>!e.age)
  const top=focusEvents(fresh.length?fresh:events,false)
  const compact=top.includes(selected)||!selected?top:[selected,...top.slice(0,2)]
  const visible=all?events:compact
  const title=fresh.length?'行业机会':'行业跟踪'
  if(!events.length)return `<div class="section-title"><h2>行业机会${deskIndustryHelp()}</h2></div><p class="empty">本周暂无集中信号或跟踪行业</p>`
  const buttons=visible.map(e=>{
    const count=e.stocks.length,total=e.then.n
    const ratio=(count/total*100).toFixed(1)
    const route=e.route==='trend'?'突破':'收复'
    return `<button data-industry="${events.indexOf(e)}" aria-pressed="${selected===e}">
      <span><b>${esc(e.industry)}</b> <small>${e.age?esc(e.day.slice(5))+' ':''}${route} ${count} / ${total}</small></span>
      <span><i><i style="width:${ratio}%"></i></i>${ratio}%</span></button>`
  }).join('')
  return `<div class="section-title"><h2>${title}${deskIndustryHelp(selected,title)}</h2>
    ${events.length>top.length?`<button class="link" data-go="industries">${all?'返回精选行业':'全部行业 →'}</button>`:''}</div>
    <div class="sectors"><div class="industries ${all?'all':''}">${buttons}</div><div class="peers"></div></div>`
}
function deskExplanation(event,rows,model){
  if(event.age)return `${event.day} 触发的 ${rows.length} 只中，${event.above} 只仍在${event.route==='trend'?'十':'二十四'}周线上，${event.lost} 只失守。`
  if(event.route==='reclaim')return '此前连续 12 周收在二十四周线下，本周放量收回。此路线单独观察。'
  const pick=rows.find(t=>model.focus.includes(t.symbol))
  if(!pick)return '本组未进入本周精选。名次为全市场趋势池排名。'
  const tied=rows.find(t=>t!==pick&&t.candidate?.focus_reason==='同一三级行业已有代表'&&
    t.candidate?.strong_weeks===pick.candidate?.strong_weeks)
  if(tied)return `${pick.name}与${tied.name}同为 ${pick.candidate.strong_weeks} 周，按市值和代码排序后，${pick.name}入选。`
  return `${pick.name}入选本周精选，同一三级行业只保留一只。`
}
const deskPageSize=6
function deskPeers(event,rows,model,page=0){
  const trend=event.route==='trend',past=!!event.age
  const title=past?'原名单 · 入选以来':trend?'近 13 周进入市场前 20% 的周数':'日均量相对前十周'
  const pages=Math.ceil(rows.length/deskPageSize)
  const pager=pages>1?`<span class="pager">
    <button aria-label="上一组同行" data-page="-1" ${page===0?'disabled':''}>‹</button>${page+1}/${pages}
    <button aria-label="下一组同行" data-page="1" ${page===pages-1?'disabled':''}>›</button></span>`:''
  const relative=event.now?.relative,median=event.now?.median
  const group=Number.isFinite(relative)&&Number.isFinite(median)?
    `<small>行业 13 周中位数 ${pct(median)} · ${relative>=0?'领先':'落后'}市场 ${Math.abs(relative*100).toFixed(1)} 个百分点</small>`:''
  const visible=rows.slice(page*deskPageSize,(page+1)*deskPageSize)
  const cards=visible.map(t=>{
    const n=t.candidate?.strong_weeks
    const status=t.member.missing?'数据不足':t.member.lost?'失守':t.member.repaired?'已修复':t.member.above?'仍在线上':'线下'
    const metric=past?status:!trend?'量比 '+swingTimes(t.member.vol):Number.isInteger(n)?
      `<i class="strength" style="--strength:${n/13*100}%"></i>${n} / 13 周`:'相对强度 '+money(t.member.rps)
    const pick=!past&&model.focus.includes(t.symbol)
    const rank=t.candidate?.trend_rank
    const note=pick?'✓ 精选':past?'原价 '+money(t.entry.close):rank?'第 '+rank+' 名':''
    return `<article class="peer" data-source="peers" data-stock="${t.symbol}">
      ${deskName(t)}${deskChange(t,!past)}${deskGraph(t,'card')}
      <div class="metric">${metric}${note?`<small class="${pick?'chosen':''}">${esc(note)}</small>`:''}</div>
    </article>`
  }).join('')
  return `<div class="peer-head"><span><b>${esc(event.industry)} · ${rows.length} 只${trend?'突破':'收复'}${deskPeerHelp(event)}</b>${group}</span><span><small>${title}</small>${pager}</span></div>
    <div class="peer-grid ${visible.length>3?'multi':''}">${cards}</div><p class="reason">${esc(deskExplanation(event,rows,model))}</p>`
}
function deskEvidence(t,model,report){
  const s=t.stock||{},name=s.l3_name||'行业未知'
  const fresh=report?.events.find(e=>!e.age&&e.route==='trend'&&e.stocks.some(x=>x.symbol===t.symbol))
  const gap=swingGap(t.last.close,t.entry?.h4)
  if(s.r13>.5)return ['warning',`13 周涨 ${(s.r13*100).toFixed(1)}% · 过热`]
  if(s.danger||s.twice||model.index.get(t.symbol)?.phase?.risk)return ['warning',name+' · 需复核风险']
  if(fresh)return ['',name+' · '+fresh.stocks.length+' 只突破']
  if(gap!=null&&gap>0&&gap<.02)return ['',name+' · 高于前高 '+swingRate(gap)]
  if(s.vol>=1.5)return ['',name+' · 量比 '+money(s.vol)]
  return ['',name+(Number.isFinite(s.r13)?' · 13 周 '+pct(s.r13):'')]
}
function deskVerdict(t){
  const events=t.last.events
  const level=t.entry?.h4
  if(events.includes('lost')&&events.includes('strong'))return '连续两周反弹，仍未收回 '+money(level)+' 元'
  if(events.includes('confirmed'))return '连续两周收在十周线下方'
  if(events.includes('strong')&&events.includes('breakout'))return '连续两周上涨，再次突破前高'
  if(events.includes('held'))return '周内回踩后收在原突破位上方'
  if(events.includes('lost'))return '周收已回到原突破位或以下'
  if(events.includes('strong'))return '连续两周上涨，收在十周线上方'
  return swLabel(t)
}
function deskResearch(t,model,report){
  const current=t.entry?.day===model.day, candidate=current?model.index.get(t.symbol):null
  const industry=t.event, reclaim=industry?.route==='reclaim'
  const s=t.stock||{}, n=candidate?.strong_weeks
  const selected=current&&model.focus.includes(t.symbol)
  const h4=t.entry?.h4, ma=reclaim?s.m24:t.last.ma10
  const since=t.entry?.day
  const gap=swingGap(t.entry?.close,h4)
  const [state,action]=swingStates[model.market.state]
  let why,context
  if(!current){
    why=reclaim?'放量收复二十四周线':gap!=null?'入选时高于前高 '+swingRate(gap):'趋势突破'
    context=since?since+' 周收 '+money(t.entry.close):'入选资料缺失'
  }else if(reclaim){
    why='放量收复二十四周线'
    context='周日均量为前十周的 '+swingTimes(t.member.vol)
  }else{
    why=Number.isInteger(n)?(n===13?'13 周都':n+' / 13 周')+'在市场前 20%':'周收突破前四周高点'
    const hit=industry||report?.events.find(e=>!e.age&&e.route==='trend'&&e.stocks.some(x=>x.symbol===t.symbol))
    const tie=hit?.stocks.some(member=>member.symbol!==t.symbol&&model.index.get(member.symbol)?.strong_weeks===n&&
      model.index.get(member.symbol)?.focus_reason==='同一三级行业已有代表')
    context=selected?(hit?'同业 '+hit.stocks.length+' 只突破，':'')+(tie?'同分排序领先':'趋势池第 '+(candidate?.trend_rank??'—')+' 名'):
      (candidate?.focus_reason||'未满足精选趋势池条件')
  }
  let caution=current?'大盘'+state:industry?(t.member.lost?'已失守':t.member.above?'仍在跟踪线上':'复核中'):swLabel(t)
  let note=current?action:industry?industry.industry:deskVerdict(t)
  if(!t.last.close){caution='缺少本周行情';note='暂停复核'}
  else if(!reclaim&&current&&s.r13>.5){caution='13 周涨 '+(s.r13*100).toFixed(1)+'%';note='超过 50%，跳过模拟趋势开仓'}
  else if(current&&(s.twice||s.danger||candidate?.phase?.risk)){caution=s.twice?'连续两周低于十周线':s.danger?'加速后转弱':'阶段风险';note=action}
  else if(current&&!selected&&candidate?.trend_rank){note='趋势池第 '+candidate.trend_rank+' 名 · '+action}
  const next=h4?(t.last.close>h4?'能否守住 ':'能否收回 ')+money(h4)+' 元':reclaim?'能否守住二十四周线':'复核十周线'
  const cells=[[selected||!current&&!industry?'为什么入选':'触发依据',why,context],['需要留意',caution,note],
    ['下周看什么',next,(reclaim?'二十四周线 ':'十周线 ')+money(ma)]]
  const hints=[
    industry?['行业信号与精选分开筛选。',reclaim?'这只股票在放量后收回二十四周线。':'这只股票在信号周收盘时突破了此前 4 周的最高价。']:
      ['看入选时的依据。','前高取入选前 4 周的最高价，之后回看一直用这个价位。'],
    ['检查原来的判断是否仍成立。','看个股是否过热、跌破均线或缺少行情，再结合当周大盘状态复核。风险提示不改变名单。'],
    ['等下一周收盘，再看能否守住或收回参考位。','切到新一周查看复核结果，系统不会自动推送。']
  ]
  return cells.map(([title,text,detail],i)=>`<div><small>${title}${deskHelp('research-'+i,title,...hints[i])}</small><b>${esc(text)}</b><span>${esc(detail)}</span></div>`).join('')
}
