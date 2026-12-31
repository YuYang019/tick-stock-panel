
// Only the selected reading surface changes. Never feed these rows into the
// priority ledger, personal preferences or any order calculation.
function ltBoardTitle(s,ui={}){
  const a=s.lines?.pulse&&pdFeed(ui,s)[0]
  if(a?.front)return a.name+' · '+a.g.stage
  const g=ltBest(s,ui)
  if(!g)return s.linesLoading?'正在核对行业…':s.linesError?'行业资料待补':
    s.lines?.industries.some(v=>v.early_known||v.lasting_known)?'本周无新增方向':'行业资料不足'
  const v=s.lines?.cycles?.[g.name]
  return g.name+(v?.weak?'近期走弱':g.early?'提速':'半年领先')
}
function ltBoardHint(s,ui={}){
  const a=s.lines?.pulse&&pdFeed(ui,s)[0]
  if(a?.front)return s.lines.pulse.follow?pdCounts(a.g):"周收观察 · "+a.g.stats.total+" 只样本"
  const v=s.lines?.industries||[],early=v.filter(r=>r.early)
  return early.length?'提前观察 '+early.length+' 个行业':v.some(r=>r.lasting)?'半年领先 '+v.filter(r=>r.lasting).length+' 个行业':'查看行业与细分周榜'
}
function ltHomeNav(ui,s){
  const {btn}=weeklyUI
  const n=ui.lineView?ltList(ui,s).total:0
  return `<div class="lt-nav flex wrap" data-lt-nav>
    ${ui.lineView?btn('lineLeave','返回原名单','back','link'):''}
    <button data-a="lineOpen" aria-pressed="${!!ui.lineView}" class="ch">主线跟踪${n?' · '+n+' 只':''}</button>
    ${ui.lineView?btn('lineBoard','全部方向','grid','link'):''}</div>`
}
function ltKindText(f){
  if(f?.leader==null)return '价格领先资料待补'
  if(!f.leader&&f.power==null)return '价格未持续领先'
  if(!f.leader)return f.power<8?'近 13 周中有 '+f.power+' 周位于市场前两成，尚未满 8 周':'近 13 周涨幅未进入一级行业前 10%'
  return f.spread==='broad'?'价格领先，细分同行多数上涨':f.spread==='solo'?'个股领先，细分同行未过半上涨':'价格领先，同行样本不足'
}
function ltSource(o){
  return o?.source==='observed'?'当周留存':o?.source==='revised'?'当周留存 · 数据有修订':'历史重建'
}
function ltReason(ui,s,k){
  const f=s.lines.facts[k],state=ltState(ui,s,k),p=weeklyUI.pct
  if(!f||state.kind==='missing')return '本周资料待补，原记录保留'
  if(state.kind==='risk')return '周收已跌破十周线，先复核趋势'
  if(s.lines.queue_ready===false)return '当周排序资料不足，突破情况待核对'
  if(!f.rank)return (f.leader?'仍是价格领先股，':'')+'本周未进突破名单，继续跟踪'
  if(f.over)return '近 13 周涨幅 '+p(f.gain13,2)+'，超过默认 50% 上限，仅作观察'
  return s.market?.state==='up'?'本周突破，未超默认上限。另看个人规则和仓位':'出现突破，当前大盘未开放趋势新增'
}
function ltStrip(ui,s,k){
  const trace=ltTrail(ui,s,k)
  if(!trace.length){
    if(!s.lines||!ui.lineNow||!ltGroup(ui,s)?.candidates.includes(k))return ''
    return '<div class="lt-strip sm">'+(ltGroup(ui,s)?.early||ltGroup(ui,s)?.lasting?
      '本周出现的候选，请切换到本周批次查看跟踪记录。':'行业尚未触发主线提示，这只股票仅供查看。')+'</div>'
  }
  const lead=trace.find(v=>v.fact?.leader||!v.known&&v.initial?.leader)
  const status=ltState(ui,s,k)
  const review=typeof lcReview==='function'?lcReview(ui,s,k):null
  const msg=status.kind==='risk'||status.kind==='missing'?status.text:
    lead&&s.lines.facts[k]?.leader?(lead.day===ui.lineDay?'纳入时已领先':lead.day.slice(5)+' 进入领先'):status.text
  return `<div class="row wrap lt-strip">
    <span>${weeklyUI.ic('history')} <b>${ui.lineDay.slice(5)} 纳入</b> ${weeklyUI.ic('next',13)} ${esc(msg)}</span>
    ${review?'<small class="lc-review" data-lc-review>'+esc(lcReviewText(review))+'</small>':''}
    ${weeklyUI.btn('lineTrail:'+k,'查看轨迹','history','link')}</div>`
}
function ltDetails(ui,s,k){
  const {num,ret,btn,tag,ratio}=weeklyUI,r=s.stocks[k],status=ltState(ui,s,k)
  const alert=['risk','missing','lost'].includes(status.kind)
  const next=alert?'先复核风险':s.lines.facts[k]?.leader?'能否守住十周线并保持领先':'能否守住十周线并继续走强'
  const caption=`<div class="fc-head lt-head">
    <div class="row wrap"><div class="flex wrap"><h2>${esc(r.name||k)}</h2><small>${k.slice(0,6)} · ${esc(ui.lineGroup)}</small>${tag(status.text,status.tone)}</div>
      <div class="flex"><b class="fc-price">${num(r.close)}</b>${ret(ratio(r.close,r.prev_close),2)}<small>周收</small></div></div>
    <div class="row wrap lt-note"><span class="${alert||s.lines.facts[k]?.over?'amber':''}">${esc(ltReason(ui,s,k))}</span>
      <div class="flex">${ui.dg?dgQuick(k,!!(ui.canFollow&&ui.heldKeys?.includes(k))):''}${[26,52].map(n=>`<button class="ch${ui.fcBars===n?' on':''}" data-a="fcBars:${n}" aria-pressed="${ui.fcBars===n}">${n} 根</button>`).join('')}</div>
    </div></div>`
  const detail=`${ltStrip(ui,s,k)}<div class="row wrap lt-strip">
    <span><b>下周看</b>　${next}</span>${btn('lineWhy:'+k,'看依据','help','link')}</div>
    <div class="fc-actions row wrap"><div class="flex wrap">
    ${ui.canFollow?btn('shortFollow:'+k,ui.observed?.has(k)?'已长期观察':'长期观察','book','btn'):''}
    ${btn('watch:'+k,ui.watches.has(k)?'已星标':'星标试算','star',ui.watches.has(k)?'btn on':'btn')}
    ${btn('fcScore:'+k,'综合分','help','link')}</div>${btn('stk:'+k,'完整诊断','stock','btn primary')}</div>`
  return {caption,detail}
}
function ltRow(ui,s,k){
  const {btn,ratio,ret,num}=weeklyUI,r=s.stocks[k],status=ltState(ui,s,k)
  if(!r||!s.insights?.rows[k]){
    const prior=s.lines.history.find(o=>o.day===ui.lineDay)?.origin_facts?.[k]
    return `<div class="lt-absent row wrap"><b>${esc(prior?.name||k)}</b><small>${k.slice(0,6)} · 当周资料待补</small>${btn('lineTrail:'+k,'查看轨迹','history','link')}</div>`
  }
  return `<article class="recap-row fc-row lt-row" data-source="line" data-fc-stock="${k}" data-a="stk:${k}" tabindex="0" role="button">
    <div class="fc-name"><b>${esc(r.name||k)}</b><small>${k.slice(0,6)}</small></div>
    <div class="fc-mini"><span class="plot mini" data-plot="${k}" data-mode="mini" data-bars="26"></span></div>
    <div class="end fc-quote">${ret(ratio(r.close,r.prev_close),2)}<small>${num(r.close)}</small></div>
    <div class="end lt-condition ${status.tone}">${status.text}</div>
    <div class="fc-buttons">${btn('watch:'+k,'','star',ui.watches.has(k)?'star on':'star','星标'+esc(r.name||k))}${rdToggle(ui,k,r)}</div>
    <div class="fc-mobile-info">${esc(ltReason(ui,s,k))}</div></article>`
}
function ltTable(ui,s){
  const {btn}=weeklyUI
  if(!s.lines)return `<section data-line-wait class="pad sm" role="status">${s.linesLoading?'正在核对本周主线…':esc(s.linesError||'主线资料待补')} ${btn('lineLeave','返回原名单','back','link')}</section>`
  const v=ltList(ui,s),g=v.group,origin=v.anchor
  const temp=ltOrigins(s,ui.lineGroup)
  const cycle=g&&s.lines.cycles?.[g.name]
  const summary=cycle?lcJudgment(g,cycle,s.cycle?.thin):g?.lasting?'近半年持续领先':g?.early?'近一季涨幅前十，半年榜仍在十名外':
    !g?.early_known&&!g?.lasting_known?'资料不全，保留原批次':'已离开当周提示，保留跟踪'
  const opts=temp.slice().reverse().map(o=>`<option value="${o.day}" ${o.day===ui.lineDay?'selected':''}>${o.day} · ${o.group.candidates.length} 只</option>`).join('')
  const order=[['','原顺序'],['move','变化优先'],['strength','领先优先'],['week','周涨幅'],['score','综合分']]
  const pager=v.pages>1?`${v.page?btn('linePage:'+(v.page-1),'上一页','','link'):''}
    <small>${v.page+1} / ${v.pages}</small>${v.page+1<v.pages?btn('linePage:'+(v.page+1),'下一页','','link'):''}`:''
  const source=origin&&!ui.lineNow?ltSource(origin):'当周候选'
  const unknown=s.lines.queue_ready===false
  const empty=unknown?'当周排序资料不足。':ui.lineCap?'没有符合筛选的股票。':ui.lineGroup?'这个行业本周没有突破候选。':'本周没有可跟踪的主线候选。'
  return `<section data-line-panel>
    <div class="row wrap lt-banner"><div class="flex wrap">${btn('lineArchiveList',esc(ui.lineGroup||'选择方向'),'grid','link')}
    <span data-lc-summary class="${cycle?.caution?'amber':''}">${ui.lineGroup?summary:'按行业查看跟踪记录'}</span></div>
    <div class="flex wrap">${origin?`<select class="select" aria-label="跟踪起始周" data-line-day>${opts}</select>`:''}${ui.dg&&origin?btn('dg:original','等回调','history','link'):''}${cycle?btn('lineCycle','周期依据','cycle','link'):''}${btn('lineBasis','行业依据','help','link')}</div></div>
    ${ui.lineNotice?'<div class="pad sm amber">'+esc(ui.lineNotice)+'</div>':''}
    ${unknown?'<div class="pad sm amber">本周排序资料不足，未确认新的突破名单。</div>':''}
    <div class="fc-split" data-fc-split data-line-list>
     <div class="fc-list">
      <div class="lt-tools row wrap">
       <div class="flex wrap">${origin?`<button class="ch ${ui.lineNow?'':'on'}" data-a="lineScope:base" aria-pressed="${!ui.lineNow}">${ui.lineDay.slice(5)} 这批</button>`:''}
        <button class="ch ${!origin||ui.lineNow?'on':''}" data-a="lineScope:current" aria-pressed="${!origin||!!ui.lineNow}">本周突破 ${unknown?'待补':(g?.candidates.length||0)}</button></div>
       <div class="flex wrap"><select class="select" data-line-sort aria-label="主线排序">${order.map(([k,l])=>`<option value="${k}" ${ui.lineSort===k?'selected':''}>${l}</option>`).join('')}</select>
        <button data-a="lineCap" class="ch${ui.lineCap?' on':''}" aria-pressed="${!!ui.lineCap}" title="仅显示近 13 周涨幅不超过默认 50% 的股票">${ui.lineCap?'恢复全部':'仅看未超限'}</button></div></div>
       ${v.visible.length?`<div class="fc-label"><span>股票</span><span>近 26 周</span><span class="end">周涨跌</span><span class="end">本周状态</span><span class="end">星标 对比</span></div>
        ${v.visible.map(k=>ltRow(ui,s,k)).join('')}`:`<div class="empty">${empty}${btn(ui.lineCap?'lineCap':'lineBoard',ui.lineCap?'恢复全部':'查看其他方向','','link')}</div>`}
        <div class="row wrap lt-end"><small>${source} · ${v.keys.length} 只</small><div class="flex">${ui.rdCodes?.length?btn('rdCompare','对比 '+ui.rdCodes.length+' 只','','link'):''}${pager}</div></div>
     </div>${v.visible.some(k=>s.stocks[k]&&s.insights?.rows[k])?fcChartSlot():''}
    </div>
    ${s.lines.invalid?'<div class="sm amber pad">部分周收留存损坏，未将重建结果视为原记录。</div>':''}
    ${!s.lines.scheduled?'<div class="sm pad">自动留存未启用，现有资料可按周核对。</div>':''}
  </section>`
}

function ltAddEvents(ui,s,items,held,add){
  let added=0
  for(const [k,e]of ltEvents(s)){
    if(held.has(k)||e.kind==='new'||ui.preferences&&!pdVisible(ui,s,k))continue
    const existing=items.find(a=>a.k===k)
    const text=ltWords[e.kind]+(e.review&&Object.hasOwn(ltWords,e.review.kind)?' · '+ltWords[e.review.kind]:'')
    if(existing){
      if(!existing.reason.includes(text))existing.reason+=' · '+text
      existing.id+='|line:'+e.origin+':'+e.kind+(e.review?'|'+e.review.origin+':'+e.review.kind:'')
      existing.read=ui.fcRead?.has(existing.id)
      continue
    }
    // Limit the inbox preview; the industry drawer still contains every change.
    if(added++>=2)continue
    add('auto',k,'主线跟踪',s.stocks[k].name||k,text,
      e.industry+' · '+e.origin+' 纳入','lineEvent:'+k)
  }
}
function ltCycleCaption(s){
  if(!s.cycle||s.cycle.state==='missing')return s.cycleLoading?'大盘周期 · 核对中':'大盘周期 · 资料待补'
  const a=wdCycleSummary(s.cycle)
  return `<span class="${a.thin?'amber':''}">大盘周期 · ${esc(a.title)}</span>`
}
function ltBoardTile(s,ui={}){
  return `<span class="fc-kicker">${weeklyUI.ic('grid')}产业主线</span>
    <b>${esc(ltBoardTitle(s,ui))} ${weeklyUI.ic('next',13)}</b>
    <small>${esc(ltBoardHint(s,ui))}</small>`
}
function ltMarket(s){
  if(s.cycleLoading)return '<p class="sm mt">正在核对三指与板块宽度…</p>'
  if(s.cycleError)return `<p class="sm amber mt">${esc(s.cycleError)}，原开仓条件单独判断。</p>`
  return wdCycleEvidence(s.cycle)
}
function ltPartial(root,ui,s,field){
  if(field==='lines'){
    const tile=root.querySelector('[data-lt-board]')
    if(tile)tile.innerHTML=ltBoardTile(s,ui)
    const nav=root.querySelector('[data-lt-nav]')
    if(nav)nav.outerHTML=ltHomeNav(ui,s)
    const sheet=root.querySelector('[data-line-board]')?.closest('#sheet-content')
    if(sheet?.querySelector('[data-pulse]'))pdRedraw(sheet,s,ui)
    else if(sheet&&!sheet.querySelector('[data-lb-search]')){
      sheet.innerHTML=wdLineBoard(s,ui)
      wdBindLineBoard(sheet,s,ui)
    }
  }else{
    const summary=root.querySelector('[data-lt-cycle]')
    if(summary)summary.innerHTML=ltCycleCaption(s)
    const market=root.querySelector('[data-lt-market]')
    if(market)market.innerHTML=ltMarket(s)
  }
}

function ltChanges(s,ui={}){
  const entries=ltEvents(s).filter(([k,v])=>v.kind!=='new'&&(!ui.preferences||pdVisible(ui,s,k)))
  return `<p class="sm">按行业首次纳入的跟踪记录定位，跌破十周线和资料不足优先。新加入的候选在产业主线查看。</p>
    ${entries.map(([k,e])=>`<button class="lt-group row" data-a="lineEvent:${k}"><span>
      <b>${esc(s.stocks[k].name||k)}</b>　${esc(e.industry)}</span>
      <small>${ltWords[e.kind]}${e.review&&Object.hasOwn(ltWords,e.review.kind)?' · '+ltWords[e.review.kind]:''}</small>${weeklyUI.ic('next',14)}</button>`).join('')||'<p class="empty">本周暂无可核实变化</p>'}`
}
