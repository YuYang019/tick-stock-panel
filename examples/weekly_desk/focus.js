// Reading order, alert state and chart selection are private to this mounted desk.
// Never feed any of them back into the signal, account or export data.
function fcMarketExplanation(ui,s){
  const {kv,num,pct,btn}=weeklyUI,m=s.market,r=ui.rules
  const {trial,paused}=wdMarketPolicy(m.state,r)
  const threshold=pct(r.trial,0,false)
  const why=m.state==='missing'?'本周指数资料不足，暂不判断市场方向。':m.reason
  if(m.state==='missing')return '<div class="hint amber">'+why+'请先同步中证全指近 24 个交易周的数据。仍可查看已有推荐和持仓风险，不据此开仓或加仓。</div>'
  const opening=trial?`仅空仓时可核对一只放量收复股，试仓最多占总资产 ${threshold}。已有持仓时不新开仓，也不加仓。`:
    paused?'暂不开新仓，也不给已有持仓加仓。':'可核对趋势开仓条件，仍须通过个股、资金和风险限制。'
  const next=m.state==='up'?'中证全指已站上二十周线，且该线高于四周前。':
    '每个完整交易周重新判断。中证全指收在二十周线上方，且二十周线高于四周前，才按强市复核趋势开仓。'
  return `<div class="fc-explain">
    <div class="hint ${paused||trial?'amber':''}"><b>${opening}</b><p>自动推荐、观察和风险提醒继续。持仓按各自退出条件判断，不自动下单。</p></div>
    <h3>${esc(s.day||m.day)} 周收依据</h3>
    <p>${esc(why||'等待完整周收。')}</p>
    ${kv('二十周线 · 四周前 → 本周',num(m.ma20_prev)+' → '+num(m.ma20))+
      kv('十周线',num(m.ma10))+
      '<small>成交额比用近四周与此前二十周比较，先算每个交易周的日均成交额。</small>'}
    <h3>${m.state==='up'?'开仓与加仓条件':'什么时候重新考虑开仓'}</h3><p>${next}</p>
    ${!trial?'<p>过渡期'+(r.blockDry===false?'和缩量下跌期':'')+'仅空仓可试一只放量收复股，上限 '+threshold+'。</p>':''}
    <p>加仓开关${r.allowAdd?'已开启。只在强市、趋势仓已核实盈利并再次满足突破条件时复核。':'已关闭。即使市场转强，也不会给出加仓额度。'}</p>
    <small>还要看当前回撤、仓位、现金和成交条件。</small>
    <details><summary>查看市场广度</summary>${kv('站上十周线',pct(s.summary?.above,1,false))}${kv('26 周新高 / 新低',num(s.summary?.highs,0)+' / '+num(s.summary?.lows,0))}</details>
    ${btn('rules','查看交易规则','filter','link')}</div>`
}
function fcReadKey(day,group,symbol,reason){
  return [day,group,symbol,reason].join('|')
}
function fcDirection(s,ui){
  const rows=(s.quality?.directions||[]).filter(g=>Number.isFinite(g.gain1)&&g.week_rank&&
    (ui.original||g.leaders?.some(k=>s.stocks[k]&&!wdOmit(ui.preferences,k,s.stocks[k]))))
  return rows.sort((a,b)=>a.week_rank-b.week_rank)[0]
}

function fcTasks(ui,s){
  const {num}=weeklyUI
  const result=[]
  const add=(group,k,label,what,reason,next,action,day=s.day)=>{
    const id=fcReadKey(day,group,k,reason+(group==='held'?'|'+next:''))
    result.push({group,k,label,what,reason,next,action,id,read:ui.fcRead?.has(id)})
  }
  const holdings=ui.canFollow?(ui.recapHeld||ui.summary?.held||[]):[]
  const held=new Set([...(ui.canFollow&&ui.heldKeys||[]),...holdings.map(h=>h.symbol)])
  for(const h of holdings){
    const k=h.symbol,r=s.stocks[k]
    if(!r)continue
    const daily=wdTracking(ui.tape,s,k)
    const warn=h.weak||['退出','减仓','待核对'].includes(h.action)
    if(!warn&&(daily?.stale||daily?.state!=='日线转弱'))continue
    const level=h.line>0?num(h.line)+' 元':'待核对'
    const reason=warn?h.label||h.action||'复核持仓':daily.day.slice(5)+' 日线转弱'
    add('held',k,'持仓风险',r.name||k,reason,
      warn?h.reason||`周收 ${num(r.close)} 元 · ${h.weeks||ui.rules.exitWeeks} 周线 ${level}`:'日线变化不撤销周收判断',
      'stk:'+k,warn?s.day:daily.day)
  }
  const personal=Array.from(ui.canFollow&&ui.activeRounds?.values()||[]).filter(a=>!a.delayed&&(a.alert||[1,4].includes(a.age)))
  const extra=wdPublicPicks(ui,s)
  const changes=ui.canFollow?wdFollowKeys(ui,s).filter(k=>lifeChanges(s,k).length):[]
  const leaders=wdLeaderChanges(ui,s,new Set([...held,...changes,...extra,...(s.shortlist?.selected||[])]))
  const codes=new Set([...personal.map(a=>a.symbol),...changes,...extra.slice(0,1),...leaders,...extra])
  const own=new Set([...changes,...personal.map(a=>a.symbol)])
  for(const k of codes){
    if(!s.stocks[k]||held.has(k))continue
    const r=s.stocks[k],w=wdWaveContext(ui,s,k)
    const label=w.old?'旧仓 · 第 '+w.old.age+' 周':own.has(k)?'我的关注':leaders.includes(k)?'强势跟踪':'市场首报'
    add(own.has(k)?'watch':'market',k,label,r.name||k,
      lifeChanges(s,k).join('、')||w.old?.state||'重新突破',wdNextLevel(s,k),'stk:'+k)
  }
  // A held risk always wins. Coalesce personal, public and retest reasons
  // for one symbol without discarding the independent level or weekly exit.
  if(ui.cw){
    const tracks=cwCollect(ui,s)
    for(const group of cwGroup(tracks.filter(x=>x.event&&!x.muted))){
      const r=group[0],k=r.k,stock=s.stocks[k]
      if(!stock)continue
      const item=result.find(x=>x.k===k)
      const category=held.has(k)||group.some(x=>x.mine)||item?.group==='watch'?'watch':'auto'
      const status=scEvent(r,s.day)
      const note=status+' · '+cwLine(r)
      if(item){
        if(item.group==='held')item.next+=' · '+note
        else{
          item.group=category
          item.label=category==='watch'?'我的关注':'跨周跟踪'
          item.reason=status+' · '+item.reason
          item.next=cwLine(r)
        }
      }else add(category,k,category==='auto'?'跨周跟踪':'我的关注',stock.name||k,status,cwLine(r),'stk:'+k)
      const row=item||result.at(-1)
      row.cross=group.length
      if(row.group!=='held')row.action='cwInspect:'+k+':'+cwChartKey(r)
      row.id+='|'+group.map(z=>[z.day,z.level,z.status,z.daily?.changed||z.changed].join('/')).join(',')
      row.read=ui.fcRead?.has(row.id)
    }
    scNotice(ui,s,result,held,add,tracks)
  }
  if(s.lines&&typeof ltAddEvents==='function')ltAddEvents(ui,s,result,held,add)
  if(s.lines?.pulse&&typeof pdAdd==='function')pdAdd(ui,s,result,held,add)
  if(typeof sqChanges==='function')sqChanges(ui,s,result,held,add)
  const g=fcDirection(s,ui)
  if(g){
    const event=g.event
    const signal=event?.age===0?'本周新进':event?.age>0?'启动后第 '+event.age+' 周':g.rising?'持续转强':g.falling?'前排回落':'周涨幅第 '+g.week_rank
    add('industry',g.name,'行业方向',g.name,signal,`${g.weekly_up}/${g.valid} 家上涨 · ${g.ma??'—'}/${g.valid} 站上十周线`,'fcSector:'+s.quality.directions.indexOf(g))
  }
  // A late archive or a new event must never inherit a previous read action.
  const items=['held','watch','industry','auto','market'].flatMap(group=>result.filter(x=>x.group===group&&
    (!['auto','market'].includes(group)||!ui.preferences||!s.stocks[x.k]||!wdOmit(ui.preferences,x.k,s.stocks[x.k]))))
  return {items,industry:g}
}

function fcBuckets(items,showMarket,onlyUnread){
  const mine=items.filter(x=>x.group==='held'||x.group==='watch')
  const market=items.filter(x=>x.group==='market')
  const featured=items.filter(x=>x.group!=='market')
  const primary=featured.length?featured:market
  const visible=onlyUnread?items.filter(x=>!x.read):items
  const core=visible.filter(x=>x.group!=='market')
  let auto=0
  const shown=showMarket||!core.length?visible:core.filter(x=>x.group!=='auto'||++auto<=2)
  return {mine,market,featured,primary,shown,view:shown,extra:visible.length-shown.length}
}

function fcInbox(ui,s,model){
  const {btn,ret,ratio,num}=weeklyUI
  const {items}=model
  const {mine,market,primary,view,extra}=fcBuckets(items,ui.fcPublic,ui.fcUnread)
  const status=s.waveError?'跟踪资料未取得，可重新扫描。':!s.waves?'正在核对历史行情…':
    !s.waves.available?'限价或停牌数据不足，市场首报暂不可用。':''
  const urgent=mine.filter(x=>x.group==='held').length
  const count=mine.length-urgent
  const personal=mine.filter(x=>x.read).length
  const counters=[['个人',mine],['跨周',items.filter(x=>x.group==='auto')],['行业',items.filter(x=>x.group==='industry')],['市场个股',market]]
    .filter(([,list])=>list.length).map(([name,list])=>'<span>'+name+' '+list.filter(x=>!x.read).length+' / '+list.length+'</span>').join('')
  const todo=mine.length-personal
  const heading=mine.length?(todo?`个人提醒 ${todo} 条待看`:'个人提醒已看完'):
    primary.length?`市场变化 ${items.length} 条`:status?'跟踪待核对':'暂无新变化'
  const cross=items.filter(x=>x.group==='auto').length
  const summary=mine.length?`持仓风险 ${urgent} 条 · 关注变化 ${count} 只`:cross?'跨周 '+cross+' · 行业 '+(model.industry?1:0)+' · 市场个股 '+market.length:
    status||(ui.canFollow?'暂无个人提醒，查看市场线索':'查看当周行业与股票变化')
  const overview=`<button class="fc-tile" data-a="fcPanel:changes" aria-expanded="${ui.fcPanel==='changes'}">
    <span class="fc-kicker">${weeklyUI.ic('alert')}本周变化${ui.canFollow?'':' · 历史回看'}</span>
    <b>${heading} ${weeklyUI.ic('next',13)}</b>
    <small class="clip">${esc(summary)}</small></button>`
  const more=extra||ui.fcPublic?
    `<button class="link" data-a="fcPublic" aria-expanded="${!!ui.fcPublic}">${ui.fcPublic?'收起更多':'展开其余 '+extra+' 条'}</button>`:''
  const panel=ui.fcPanel==='changes'?`<div class="fc-inbox">
    <div class="row wrap fc-head"><div class="flex wrap"><h2>本周变化</h2><small class="cw-counters" data-cw-counts>待看 / 全部　${counters}</small></div>
      <div class="flex wrap">${typeof dgBrief==='function'?dgBrief(ui,s):''}${btn('fcUnread',ui.fcUnread?'显示已看':'只看未读','','link')}${btn('fcPanel:changes','回到推荐','down','link')}</div></div>
    <div class="fc-queue">${view.map(x=>{
      const r=x.group==='industry'?null:s.stocks[x.k]
      const gain=r?ratio(r.close,r.prev_close):model.industry.gain1
      return `<div class="fc-event ${x.group==='held'?'is-risk':''} ${x.read?'is-read':''}">
        <button class="fc-entry" data-a="${x.action}">
        <span class="fc-event-type">${esc(x.label)}</span>
        <span><b>${esc(x.what)}</b>　${ret(gain,1)}${r?'<small>'+esc(x.k.slice(0,6))+' · 周收 '+num(r.close)+'</small>':''}</span>
        <span>${esc(x.reason)}<small>${esc(x.next)}</small></span>${weeklyUI.ic('next',14)}</button>
        ${x.cross?'<button class="link cw-event-link" data-a="cwOpen:'+x.k+'">看原位'+(x.cross>1?' ×'+x.cross:'')+'</button>':''}
        <button class="link" data-a="fcRead:${encodeURIComponent(x.id)}" aria-pressed="${!!x.read}">${x.read?'撤销已看':'标为已看'}</button></div>`
    }).join('')||'<div class="fc-quiet">'+(items.length?'当前列表已看完，跟踪仍会继续。':'暂无可核对的变化。')+'</div>'}</div>
    <div class="fc-head row wrap">${more}${ui.cw?cwCount(ui,s,mine.filter(x=>x.cross).length):''}
    <div class="flex wrap">${s.lines?btn('lineChanges','各行业主线变化','history','link'):''}${btn('lifeChanges','查看全市场变化','next','link')}${ui.canFollow?btn('rounds','自动观察设置','history','link'):''}</div></div></div>`:''
  return {overview,panel,status:ui.cw?.failed?'本机记录不可用，仍可查看公开跟踪。'+status:status}
}

function fcSyncHome(body,ui,s){
  const tile=body.querySelector('[data-fc-watch]')
  if(!tile||!s?.insights)return
  scSync(body,s)
  const model=fcTasks(ui,s),update=fcInbox(ui,s,model)
  if(ui.cw)for(const node of body.querySelectorAll('[data-cw-count]'))node.innerHTML=cwCount(ui,s)
  const scroll=body.querySelector('.fc-queue')?.scrollTop
  const active=body.getRootNode().activeElement?.dataset?.a
  for(const [target,html] of [[tile,update.overview],[body.querySelector('[data-fc-inbox]'),update.panel],[body.querySelector('[data-fc-status]'),update.status]]){
    if(target&&target.innerHTML!==html)target.innerHTML=html
  }
  const queue=body.querySelector('.fc-queue')
  if(!queue)return
  if(scroll)queue.scrollTop=scroll
  if(active?.startsWith('fc')){
    const controls=body.querySelectorAll('[data-fc-inbox] button,[data-fc-watch] button')
    const button=Array.from(controls).find(b=>b.dataset.a===active)
    if(button)button.focus({preventScroll:true})
    else if(active.startsWith('fcRead:'))body.querySelector('[data-a=fcUnread]')?.focus({preventScroll:true})
  }
}
function fcOverview(ui,s,held,account,latest,spark,positions,industries){
  const {num,ret,ic,marketNames}=weeklyUI,m=s.market
  const gate=wdMarketPolicy(m.state,ui.rules)
  const model=fcTasks(ui,s),{overview,panel,status}=fcInbox(ui,s,model),g=model.industry
  const h=held[0],holdAlert=model.items.find(x=>x.group==='held')
  const label=holdAlert?holdAlert.what+' · '+holdAlert.reason:
    !latest?'不读取当前持仓':ui.accountLocked?'账户回撤已锁定':h?'查看持仓情况':account?'当前空仓':ui.summary?'暂无计入的持仓':'查看或登记持仓'
  const info=!latest?'切回最新周查看账户':holdAlert?.next||ui.accountBlock||
    (h?(s.stocks[h.symbol]?.name||h.symbol)+' · '+(h.label||h.action||'看持仓'):'登记后可查看盈亏和退出条件')
  const idx=(m.weekly||[]).map(w=>w[1])
  const holdingAction=!latest?'latest':held.length?'fcPanel:hold':'fcHold'
  const holdingsView=ui.fcPanel==='hold'&&latest&&held.length?positions():''
  const active=ui.fcPanel==='industries'
  const lines=typeof ltBoardTile==='function'
  return `<section class="panel fc-overview">
   <div class="fc-strip">
    <button class="fc-tile" data-a="market" title="大盘周期与开仓条件">
     <span class="fc-kicker">${ic('trend')}中证全指${m.close>0?' '+num(m.close,0):''} · ${marketNames[m.state]?.[0]||'资料待核对'}</span>
     <b class="${gate.paused||gate.trial?'amber':''}">${gate.label} ${ic('help',13)}</b>
     ${lines?'<span data-lt-cycle>'+ltCycleCaption(s)+'</span>':''}
     <small>近四周 ${ret(m.return4,1)}　成交额比 ${m.volume_ratio>0?num(m.volume_ratio)+'×':'待补'}</small>
     ${idx.length?'<span class="fc-index">'+spark(idx,'var(--mut)',92,37)+'</span>':''}
    </button>
    ${lines?'<button class="fc-tile" data-lt-board data-a="lineBoard">'+ltBoardTile(s,ui)+'</button>':`<button class="fc-tile" ${g?'data-fc-industry="'+(g.week_rank-1)+'"':''} data-a="${s.quality?.directions?.length?'mainlines':'fcPanel:industries'}">
     <span class="fc-kicker">${ic('grid')}行业方向${g?' · 周涨幅第 '+g.week_rank:''}</span>
     ${g?'<b>'+esc(g.name)+' '+ret(g.gain1,1)+'</b><small>'+g.weekly_up+'/'+g.valid+' 上涨 · '+(typeof mlHeadline==='function'?mlHeadline(g):'看产业主线')+'</small>':
      '<b>查看行业共振</b><small>周涨幅比较资料不足</small>'}
    </button>`}
    <button class="fc-tile" data-a="${holdingAction}" ${held.length?'aria-expanded="'+(ui.fcPanel==='hold')+'"':''}>
     <span class="fc-kicker">${ic('shield')}持仓风险${!latest?' · 历史回看':h?' · '+held.length+' 只':''}</span>
     <b class="${holdAlert||ui.accountBlock?'amber':''}">${esc(label)}</b><small class="clip">${esc(info)}</small></button>
    <div class="wb-changed" data-fc-watch>${overview}</div>
   </div>
   <small class="fc-status" data-fc-status>${status}</small>
   <div data-fc-inbox>${panel}</div>
   ${holdingsView?'<div class="fc-hold">'+holdingsView+'</div>':''}${active?industries():''}
   ${ui.canFollow&&ui.library?'<div data-dr-notices>'+drNotices(ui.library,s)+'</div>':''}
   </section>${latest&&ui.summary?wdPortfolioHome(ui,s):''}`
}
function fcSource(row){
  if(!row)return '综合榜外'
  if(row.focus)return row.focus.role+(row.focus.flex?' · 机动':'')
  if(row.reason==='alert')return '独立启动'
  if(row.reason==='fill')return '综合递补'
  if(row.rank<=5)return '综合前五'
  const via=['trend','quality','near','cycle','leaders','alert'].find(id=>row.ranks?.[id])
  return via?wdLabels[via]:row.stage||'综合候选'
}

function fcScoreCard(ui,s,k){
  const row=s.shortlist?.rows.get(k),x=s.insights.rows[k]
  const score=x.scores.general,weights=s.insights.weights.general
  const {btn}=weeklyUI
  const fields=wdFactors().map((name,i)=>({name,points:score.parts[i],weight:weights[i]}))
    .filter(a=>a.points!=null&&a.weight>0).sort((a,b)=>b.points/b.weight-a.points/a.weight)
  const summary=fields.length>1&&fields[0].points/fields[0].weight-fields.at(-1).points/fields.at(-1).weight>.05?
    fields[0].name+'相对较强，'+fields.at(-1).name+'相对较弱。':'各项贡献见下方。'
  return `<div class="fc-score-card">
    <div class="row wrap"><b>${esc(s.stocks[k].name)} · ${esc(s.day)} 周收</b>
      <small>${row?'综合榜 #'+row.rank+' / '+s.shortlist.full:'未进本周综合榜'}</small></div>
    <p class="mt">${score.total==null?'有效权重不足，暂不评分。':summary}${row?.reason==='alert'?'本周因独立启动进入优先十只。':''}</p>
    ${wdRankDetails(s,k)}
    <p class="sm">评分只确定先研究谁。公开名次按默认权重计算，不随个人权重变化。</p>
    <div class="flex wrap mt">${btn((ui.view===0&&ui.fcMid?.has(k)&&wmShowing(ui,s)?'midStock:':'stk:')+k,'完整诊断','stock','btn primary')}${btn('market','查看市场条件','help','link')}</div></div>`
}

function fcRow(ui,s,row){
  const {num,ret,pct,ratio,btn}=weeklyUI
  const k=row.symbol,r=s.stocks[k],q=s.quality?.rows[k],b=q?.burst,x=q?.reading
  const order=row.pcRank?'':rdOrder(ui),d=wdTracking(ui.tape,s,k)
  const metric={
    path:(x?.rank?'路径 #'+x.rank+' · ':'')+'上涨效率'+rdEfficiency(x),
    position:order==='position'?scDistance(s,k):'',one:'此前三周 '+pct(rdPrior(b)),
    four:'近四周 '+pct(r.r4),rps:'13 周强度 '+num(r.rps,1),
    r13:'13 周 '+pct(r.r13),vol:'周量比 '+num(r.vol)+'×'
  }[order]
  const source=fcSource(row)
  const gain=ratio(r.close,r.prev_close)
  const caution=rdLimit(ui,r)?'13 周涨幅超限':r.close!=null&&r.m10>0&&r.close<r.m10?'跌破十周线':''
  const reason=row.pcRank?'趋势 '+row.pcRank+' · '+(row.pcSeat==null?'十只待核对':row.pcSeat?'十只内':'十只外'):metric||(row.focus?source:caution||source)
  const rank=row.rank?'#'+row.rank:s.shortlist?'榜外':'待核对'
  return `<article class="recap-row fc-row" role="button" ${row.focus?'data-wf-role="'+row.focus.role+'"':''} data-source="${row.pcRank?'trend-check':'priority'}" tabindex="0" data-a="stk:${k}" data-fc-stock="${k}">
    <div class="fc-name"><b>${esc(r.name||k)}</b><small ${order==='position'?'data-sc-position="'+k+'"':''} class="${!metric&&caution?'amber':source==='独立启动'?'violet':''}">${esc(reason)}</small>${row.focus&&caution&&!metric?'<small class="amber">'+esc(caution)+'</small>':''}${row.pcRank?'<small class="sc-transition" data-sc-change="'+k+'">'+esc(scChange(s,k))+'</small>':''}</div>
    <div class="fc-mini"><span class="plot mini" data-plot="${k}" data-mode="mini" data-bars="26"></span></div>
    <div class="end fc-quote">${ret(gain,2)}<small>${num(r.close)}</small>${d?'<small>'+(d.stale?'旧日收 ':'日收 ')+num(d.close)+'</small>':''}</div>
    <button class="fc-score" data-a="fcScore:${k}" aria-label="${esc(r.name||k)}评分明细">
      <b>${num(wdListScore(s,row).total,1)}</b><small>${rank}</small></button>
    <div class="fc-buttons">${btn('watch:'+k,'','star',ui.watches.has(k)?'star on':'star','星标'+esc(r.name||k))}${rdToggle(ui,k,r)}</div>
    <div class="fc-mobile-info"><span>${esc(row.focus?wfLevel(s,row):wdNextLevel(s,k))}</span><span>量比 ${num(r.vol)}×</span><span class="clip">${esc(r.l3_name||r.l1_name||k)}</span></div>
  </article>`
}

function fcWeek(ui,s,rows,original,trend){
  const {btn}=weeklyUI
  const brief=trend?'':scBanner(ui,s)
  return brief+`<div class="fc-split" data-fc-split ${trend?'data-pc-list':''}>
   <div class="fc-list">
    ${trend?pcTools(ui,s,trend):rdTools(ui,s,original,rows,!!brief)}
    ${rows.length?`<div class="fc-label"><span>股票 / 依据</span><span>近 26 周</span><span class="end">周涨跌</span><span class="end">综合分</span><span class="end" title="星标用于重点关注，方框用于对比">星标 对比</span></div>
    ${rows.map(row=>fcRow(ui,s,row)).join('')}
    <div class="fc-list-end"><small class="fc-desktop">↑ ↓ 换股　·　回车看诊断</small><small>点分数看依据</small></div>`:
    '<div class="empty">当前范围没有股票。'+(ui.rdCap?btn('rdClearFilters','清除筛选','','link'):btn('short:market','看全市场','','link'))+'</div>'}
   </div>
   ${rows.length?fcChartSlot():''}
  </div>`
}

function fcDetail(ui,s,k,item){
  if(ui.lineView&&s.lines&&!item)return ltDetails(ui,s,k)
  const {num,btn,pct,ret,tag,ratio}=weeklyUI,r=s.stocks[k],q=s.quality?.rows[k],x=q?.reading
  const chosen=!item&&!ui.pcMode&&typeof wfPlan==='function'?wfPlan(ui,s)?.rows.find(r=>r.symbol===k):null
  const row=chosen||s.shortlist?.rows.get(k),recent=wdTracking(ui.tape,s,k)
  const [action,why,color]=wdConclusion(ui,s,k)
  const over=rdLimit(ui,r),state=s.insights.rows[k]
  const previous=row?.previous?'上周 #'+row.previous:s.shortlist?.previous_day?'上周未入榜':'上周待核对'
  const metric=(title,value)=>`<span><small>${title}</small><b>${value}</b></span>`
  const insight=why
  const risk=pcCounter(why,over,ui.rules,state.counter)
  const daily=item?.d
  const signal=item?(item.leader?'持续走强':item.reason||item.kind):ui.pcMode?'趋势候选 #'+(s.trendCheck.eligible.indexOf(k)+1):fcSource(row)
  const pos=row?.rank?'综合榜 #'+row.rank+' · '+previous:s.shortlist?'本周综合榜外':'综合榜待核对'
  const level=item?.level?(item.steady?'连续两日守住 ':'站上 ')+num(item.level)+' 元':row?.focus?wfLevel(s,row):wdNextLevel(s,k)
  const extra=item?'<small>日涨跌 '+ret(daily.change,2)+' · 五日量比 '+num(daily.ratio5)+'×</small>':recent?`<small>${esc(recent.day)} ${recent.stale?'上次日收':'日收'} ${num(recent.close)} · 周中 ${ret(recent.close/r.close-1)}</small>`:''
  const follow=ui.observed?.has(k)
  const caption=`<div class="fc-head">
    <div class="row wrap"><div class="flex wrap"><h2>${esc(r.name||k)}</h2><small>${k.slice(0,6)} · ${esc(r.l3_name||r.l1_name||'行业待补')}</small></div>
    <div class="flex"><b class="fc-price">${num(daily?.close??r.close)}</b>${ret(item?.change??ratio(r.close,r.prev_close),2)}<small>${item?esc(daily.day.slice(5))+' 周中':'周收'}</small></div></div>
    <div class="row wrap fc-sub"><div class="flex wrap">${tag(esc(signal),row?.reason==='alert'?'violet':'blue')}
       ${row?.focus?.name?btn('pdOpen:'+pdLink(s.lines.pulse,row.focus.index,row.focus.part,k),esc(row.focus.name),'next','link'):''}
       <small>${pos}</small>${extra}</div>${tag(esc(action),color)}</div>
    <div class="row wrap fc-level"><b>${item||row?.focus?.name?'周收复核':'下周关注'}　${esc(level)}</b>
      <div class="flex">${ui.dg?dgQuick(k,!!(ui.canFollow&&ui.heldKeys?.includes(k))):''}${[26,52].map(n=>`<button class="ch${ui.fcBars===n?' on':''}" data-a="fcBars:${n}" aria-pressed="${ui.fcBars===n}">${n} 根</button>`).join('')}</div>
    </div>
    <div class="fc-caution">${[...new Set([insight,ui.accountBlock,risk].filter(Boolean))].map(esc).join(' · ')}</div>
  </div>`
  const detail=`${ui.cw?cwHint(ui,s,k):''}${journeyPhaseSlot(s,k,recent?.day||s.day,recent?.close??r.close)}<div class="fc-facts">
     ${metric('上涨效率',rdEfficiency(x))}${metric('半年走势',rdPath(q))}
     ${metric('13 周涨幅',ret(r.r13))}${metric('同业上涨',x?.peers?x.up+' / '+x.peers+' 家':'资料不足')}
   </div>
   <div class="fc-figures">距十周线 ${ret(rdGap(r))}　距年高 ${ret(ratio(r.close,x?.high52))}　周量比 ${num(r.vol)}×
   <small>${esc(wdStrengthStage(s,k))} · ${esc(s.day)} 周线 · 前复权</small></div>
   ${typeof lcStock==='function'?'<div data-lc-stock="'+k+'">'+lcStock(s,k)+'</div>':''}
   <div class="fc-actions row wrap"><div class="flex wrap">
     ${ui.canFollow?`<button data-a="shortFollow:${k}" class="btn" data-short-follow="${k}" aria-pressed="${!!follow}">${weeklyUI.ic('book')}${follow?'已长期观察':'长期观察'}</button>`:''}
     ${btn('watch:'+k,ui.watches.has(k)?'已星标':'重点关注','star',ui.watches.has(k)?'btn on':'btn')}
     ${!ui.original&&!ui.pcMode?btn('omit:'+k,'少看该股','','link'):''}</div>
     ${btn((item?'midStock:':'stk:')+k,'完整诊断','stock','btn primary')}</div>`
  const reference=chosen?.focus?.name?s.lines.pulse.stocks[k]:null
  // The chart uses the same 13-week reference as the highlighted direction.
  const levelPrice=reference?.level>0?reference.level:s.insights.rows[k].h4
  return {caption,detail,levelPrice}
}

// Account for wrapped chart controls and indicators after the host has laid
// them out. Both the split and the full viewer keep volume above their notes.
function fcFitChart(box,host){
  const win=box.ownerDocument.defaultView
  let frame,stopped=false
  function measure(){
    if(frame||stopped)return
    frame=win.requestAnimationFrame(()=>{
      frame=null
      if(stopped||!box.isConnected||!host.clientHeight)return
      const gap=Math.max(0,host.scrollHeight-host.clientHeight)+'px'
      if(box.style.getPropertyValue('--fc-extra')!==gap)box.style.setProperty('--fc-extra',gap)
    })
  }
  const changes=win.MutationObserver&&new win.MutationObserver(measure)
  changes?.observe(host,{subtree:true,childList:true,attributes:true,attributeFilter:['height','style']})
  const resize=win.ResizeObserver&&new win.ResizeObserver(measure)
  resize?.observe(host)
  measure()
  return ()=>{
    stopped=true
    if(frame)win.cancelAnimationFrame(frame)
    changes?.disconnect()
    resize?.disconnect()
    box.style.removeProperty('--fc-extra')
  }
}

// Mount exactly one host detail chart. Changing the highlighted row updates that portal.
// A hidden narrow layout must not load charts or leave an old symbol visible.
function fcMount(root,ctx,ui,s,target,pending=false){
  const split=root.querySelector('[data-fc-split]'),slot=split?.querySelector('[data-fc-chart]')
  if(!slot)return null
  const doc=root.ownerDocument,win=doc.defaultView,reader=slot.closest('.fc-reader')
  const moves=split.hasAttribute('data-fc-mid')?ui.fcMid:null
  let chart,host,releaseSpace,closed=false,stamp='',current=''
  const rows=()=>Array.from(split.querySelectorAll('[data-fc-stock]:not(.jr-away)'))
  function detach(){
    releaseSpace?.()
    releaseSpace=null
    if(chart)chart.unmount()
    chart=null
    if(host){
      host.remove()
      host=null
      target.style.height='640px'
    }
    slot.replaceChildren()
    stamp=''
  }
  function sync(k){
    if(closed||!split.isConnected)return
    const all=rows(),row=all.find(n=>n.dataset.fcStock===(k||ui.fcSymbol))||all[0]
    const symbol=row?.dataset.fcStock
    reader.hidden=!symbol
    if(!symbol){detach();return}
    ui.fcSymbol=symbol
    if(ui.lineView)ui.lineStock=symbol
    for(const el of all){
      el.classList.toggle('fc-selected',row===el)
      el.setAttribute('aria-current',String(row===el))
    }
    if(!reader.offsetWidth){detach();return}
    const r=s.stocks[symbol],item=moves?.get(symbol)
    const detail=fcDetail(ui,s,symbol,item)
    const id=symbol+':'+ui.fcBars+':'+(detail.levelPrice??'')
    reader.querySelector('[data-fc-caption]').innerHTML=detail.caption
    reader.querySelector('[data-fc-detail]').innerHTML=detail.detail
    current=symbol
    if(pending||stamp===id)return
    if(!ctx.ui?.mountStockChart){
      slot.textContent='当前主程序未提供内嵌行情，可打开完整诊断。'
      return
    }
    if(!host){
      slot.innerHTML='<slot name="native-chart"></slot>'
      host=doc.createElement('div')
      host.style.height='100%'
      target.style.height='clamp(400px,36vh,500px)'
      target.append(host)
      releaseSpace=fcFitChart(slot,host)
    }
    const level=item?item.level:detail.levelPrice??s.insights.rows[symbol].h4
    const options={mode:'detail',symbol,asOf:item?item.d.day:s.day,expectedClose:item?item.d.close:r.close,
      period:item?'daily':'weekly',visibleBars:ui.fcBars||26,
      ...(level>0?{level}:{})}
    if(chart)chart.update(options)
    else chart=ctx.ui.mountStockChart(host,options)
    stamp=id
  }
  const resize=win.ResizeObserver&&new win.ResizeObserver(()=>{if(!!reader.offsetWidth!==!!host)sync()})
  resize?.observe(split)
  const filter=win.MutationObserver&&new win.MutationObserver(records=>{
    if(records.some(r=>r.target.classList.contains('jr-away')!==r.oldValue?.split(' ').includes('jr-away')))sync()
  })
  for(const el of split.querySelectorAll('[data-fc-stock]'))filter?.observe(el,{attributes:true,attributeOldValue:true,attributeFilter:['class']})
  sync()
  return {
    sync,
    activate(){pending=false;sync()},
    select(k){
      if(closed||!reader.offsetWidth||!rows().some(r=>r.dataset.fcStock===k))return false
      sync(k)
      return true
    },
    move(delta){
      if(closed||!reader.offsetWidth)return false
      const visible=rows(),i=visible.findIndex(n=>n.dataset.fcStock===current)
      const next=visible[i+delta]
      if(!next)return false
      sync(next.dataset.fcStock)
      next.focus({preventScroll:true})
      next.scrollIntoView({block:'nearest'})
      return true
    },
    destroy(){closed=true;filter?.disconnect();resize?.disconnect();detach()}
  }
}
// The midweek order remains the same as the full signal table. The right pane
// uses the confirmed daily quote, while weekly scores keep their Friday cutoff.
function fcMidList(ui,s,rows,board,spark,sort){
  const {btn,num,ret}=weeklyUI
  ui.fcMid=new Map(rows.map(r=>[r.k,r]))
  const body=rows.map(item=>{
    const {k,d,kind,change,slot}=item,r=s.stocks[k],path=d.recent20||d.recent
    const source=item.leader?'持续走强':item.kind==='日线'?item.reason:kind
    return `<article class="fc-row wm-row ${item===board.add?'wm-promoted':''} ${ui.lastRead===k?'wp-read':''}"
      role="button" tabindex="0" data-fc-stock="${k}" data-a="midStock:${k}">
      <div class="fc-name"><b>${esc(r.name||k)}</b><small>${esc(source)}${slot==='修复'?' · 修复':''}</small></div>
      <div class="fc-mini">${spark(path,path.at(-1)>=path[0]?'var(--red)':'var(--green)',115,35)}</div>
      <div class="end fc-quote">${ret(change,2)}<small>${num(d.close)}</small></div>
      <button class="fc-score" data-a="fcScore:${k}" aria-label="${esc(r.name||k)}评分明细"><b>${num(s.insights.rows[k].scores.general.total,1)}</b>
       <small>${item.rank?'#'+item.rank:'跟踪'}</small></button>
      <div class="fc-buttons">${btn('watch:'+k,'','star',ui.watches.has(k)?'star on':'star','星标'+esc(r.name||k))}
       <button class="ws-mark" data-a="shortFollow:${k}" data-short-follow="${k}" aria-label="长期观察${esc(r.name||k)}">${weeklyUI.ic('book')}</button></div>
      <div class="fc-mobile-info">日涨跌 ${ret(d.change,2)}　五日量比 ${num(d.ratio5)}×</div>
    </article>`
  }).join('')
  return `<div class="fc-split" data-fc-split data-fc-mid>
    <div class="fc-list"><div class="fc-label"><span>股票 / 信号</span><span>近 20 日</span>
        <span class="end">${sort('change','周中')}</span><span class="end">${sort('score','周分')}</span><span class="end">操作</span></div>
      ${body}
      <div class="fc-list-end"><small>周中涨幅从 ${s.day} 周收起算</small>${btn('wmScope:all','全部异动','next','link')}</div>
    </div>${fcChartSlot()}</div>`
}
function fcChartSlot(){
  return `<aside class="fc-reader" aria-label="选中股票的行情和观察依据"><div data-fc-caption></div><div class="fc-chart" data-fc-chart></div><div data-fc-detail></div></aside>`
}
