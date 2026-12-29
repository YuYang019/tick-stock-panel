// Observation-only views over the existing desk snapshot. No account reads, orders
// or extra scores. The same pullback predicate drives the shortcut and the full list.
function wdPullback(q,r){
  return !!(q?.top && q.intact && q.gap>0 && q.gap<=.03 && !r.trend_rank &&
    Number.isFinite(r.prev_close) && r.close>0 && r.close<r.prev_close)
}

function wdRecapGroups(groups){
  const selected=[]
  const pick=(label,value)=>{
    let best=-1,score=0
    groups.forEach((g,i)=>{
      if(g.valid<5||selected.some(v=>v.i===i))return
      const n=value(g)
      if(n>score){score=n;best=i}
    })
    if(best>=0)selected.push({i:best,label,score})
  }
  pick('四周净增',g=>g.counts.length===5&&g.counts[0]!=null?g.count-g.counts[0]:0)
  pick('入围家数',g=>g.count)
  pick('行业占比',g=>g.count/g.valid)
  return selected
}

function wdDirectionChoices(s,prefs){
  const q=s.quality
  if(!q)return []
  const leaders=new Map()
  for(const k of q.ranked){
    const r=s.stocks[k],v=q.rows[k]
    if(!r||!v?.top||!v.intact||wdOmit(prefs,k,r)||leaders.has(r.l3_name))continue
    leaders.set(r.l3_name,k)
  }
  return q.industries.map((g,index)=>({g,index,k:leaders.get(g.name)})).filter(x=>!prefs||x.k)
}

function wdLoadingRows(){
  return '<div class="wd-loading-rows" aria-hidden="true">'+
    '<div><i></i><i></i><i></i><i></i><i></i></div>'.repeat(6)+'</div>'
}

function wdLoading(view,title,label){
  const lines='<div class="wd-loading-lines" aria-hidden="true"><i></i><i></i><i></i></div>'
  const progress=`<span class="wd-loading-status" role="status">${label}</span>`
  const list=`<section class="panel wm-card"><div class="row wrap recap-top"><h2>${view?esc(title):'本周观察'}</h2>${view?progress:''}</div>${wdLoadingRows()}</section>`
  return `<div class="recap wd-loading" data-load-view="${view}">${view?'':`
    <section class="panel recap-hero"><div>${progress}<div class="wd-loading-lines" aria-hidden="true"><i></i><i></i></div></div>
      <div class="recap-index"><span>中证全指</span>${lines}</div><div class="recap-metrics"><span>近四周</span><i></i><span>成交额比</span><i></i><span>距二十周线</span><i></i></div></section>
    <div class="recap-pair">${['我的持仓','跟踪变化与再突破'].map(t=>`<section class="panel pad"><h2>${t}</h2>${lines}</section>`).join('')}</div>
    <div class="wb-industries"><section class="panel pad"><h2>本周方向</h2><div class="wd-loading-sectors" aria-hidden="true"><i></i><i></i><i></i></div></section></div>`}${list}</div>`
}

function wdMainlines(s,ui){
  const {btn,pct}=weeklyUI
  const level=s.lines||s.linesLoading||s.linesError?
    '<div class="row wrap mb">'+btn('lineBoard','申万二级 · 提前观察与持续领先','back','link')+'<small>申万三级 · 细分行业</small></div>':''
  const all=s.quality?.directions||[]
  if(!all.length)return level+'<div class="hint">当周没有覆盖充分的行业数据。</div>'
  const query=(ui.mainQuery||'').toUpperCase()
  const rows=all.map((g,i)=>({g,i})).filter(({g})=>!query||g.name.toUpperCase().includes(query)||[...g.leaders,...(g.comparison||[])].some(k=>k.includes(query)||s.stocks[k]?.name?.toUpperCase().includes(query)))
  const enhanced=typeof mlBoard==='function'&&all[0].week_rank!=null
  const order=ui.mainOrder||(enhanced?'changes':'strength')
  const changes=enhanced&&!['strength','breadth','resilience'].includes(order)
  const modes=[['strength','谁涨得多','按行业内个股近 13 周涨跌幅的中位数排序。'],['breadth','谁在普涨','去掉近 13 周涨幅第一的股票，按其余同行近 4 周上涨比例排序。'],['resilience','谁更抗跌','近 13 周中证全指下跌时，按行业跑赢指数的周数占比排序。少跌也算跑赢。']]
  if(enhanced)modes.unshift(['changes','变化线索','保留完整涨幅，启动后固定样本观察三个完整周。'],['weekly','周涨幅全榜','按本周完整涨幅排序。'])
  const metric=g=>order==='breadth'?g.advancing/g.peers:order==='resilience'?(g.down?g.resilient/g.down:-1):g.gain13
  rows.sort((a,b)=>metric(b.g)-metric(a.g)||a.g.rank-b.g.rank)
  const bar=(a,b)=>`<i class="ml-bar" aria-hidden="true"><i style="width:${b?100*a/b:0}%"></i></i>`
  return level+`<div class="ml-panel"><div class="row wrap ml-toolbar"><div class="ml-sort" role="group" aria-label="行业排序">${modes.map(([k,t])=>`<button data-a="mainOrder:${k}" aria-pressed="${k===order||changes&&k==='changes'&&order!=='weekly'}">${t}</button>`).join('')}</div>
    <form data-main-search class="flex"><input aria-label="查行业或代表股" type="search" class="field" placeholder="行业或代表股" value="${esc(ui.mainQuery||'')}"><button class="btn">查找</button></form></div>
    <p class="sm mt">${modes.find(([k])=>k===order)?.[2]||modes[0][2]}</p>
    <div class="row wrap ml-meta"><small>${esc(s.day)} · ${all.length} 个可比行业${query?' · 搜索 '+rows.length+' 个':''}</small>${enhanced?btn('mainDownload','下载全部行业 JSON','download','link'):''}<details><summary>统计口径</summary><p>按当周申万三级行业成分，至少 5 家有连续 14 个周收盘，覆盖率至少 80%。13 周、4 周均用个股涨跌幅中位数。普涨看剔除领涨股后的同行；抗跌比较每个下跌周的行业中位数和中证全指。价格同步不代表订单或利润同步。周涨幅前 10% 取整，须上涨且跑赢中证全指，前四周均未满足才算新进。没有同期指数不确认。启动后按固定样本累计涨幅中位数判断，始终非负为连续守住，转负后恢复为重新收复，仍为负时再按启动前一周区分回吐部分与跌破起点。持续转强要求本期上涨、相对指数从不领先转为领先、至少三周跑赢且其余同行至少 60% 上涨。前排回落要求四周前强度前 20%，近期下跌且跑输，其他同行上涨不足半数。</p></details></div>
    ${changes?mlBoard(s,ui,order==='changes'?'follow':order,query):`<div class="ml-list">${rows.slice(0,ui.mainAll?rows.length:10).map(({g,i},rank)=>{
      const broad=g.advancing/g.peers
      const status=g.gain4<=0?'近期回落':broad>=.6?'多数同行走强':'涨幅较集中'
      const reason=order==='resilience'?(g.down?`指数下跌的 ${g.down} 周中，行业有 ${g.resilient} 周跑赢指数。`:'近 13 周没有可比较的指数下跌周。'):
        `除${esc(s.stocks[g.leaders[0]]?.name||'领涨股')}外，${g.peers} 家同行近 4 周${g.advancing===g.peers?'全部上涨':g.advancing?'有 '+g.advancing+' 家上涨':'均未上涨'}。`
      return `<section class="ml-industry"><div class="row wrap"><div class="flex wrap"><small>${rank+1}.</small><b>${esc(g.name)}</b>${weeklyUI.tag(status,g.gain4>0&&broad>=.6?'teal':'amber')}<small>覆盖 ${g.valid}/${g.total} 家</small></div>${btn('mainStudy:'+i,'对比 3 家公司','agent','link')}</div>
      <p class="ml-reason">${reason}</p>
      <div class="ml-facts"><span>近 13 周涨跌<b>${pct(g.gain13,1)}</b></span><span>近 4 周涨跌<b>${pct(g.gain4,1)}</b></span><span>其余同行上涨<b>${g.advancing}/${g.peers} 家</b>${bar(g.advancing,g.peers)}</span><span>下跌周跑赢<b>${g.down?g.resilient+'/'+g.down+' 周':'暂无样本'}</b>${bar(g.resilient,g.down)}</span></div>
      <div class="flex wrap"><small>13 周涨幅前三</small>${g.leaders.map(k=>btn('mainStock:'+i+':'+k,esc(s.stocks[k]?.name||k),'','link')).join('')}</div></section>`
    }).join('')||'<div class="empty">没有匹配的行业或代表股</div>'}</div>
    ${rows.length>10?btn('mainAll',ui.mainAll?'收起':'查看全部 '+rows.length+' 个行业','','link'):''}`}</div>`
}

function wdRecapRows(s,tab,held,prefs){
  const st=k=>s.stocks[k],q=k=>s.quality.rows[k]
  const quality=(s.quality?.ranked||[]).filter(k=>q(k).top&&q(k).intact)
  const near=quality.filter(k=>wdPullback(q(k),st(k))).sort((a,b)=>q(a).gap-q(b).gap)
  const ranked=key=>s.pool.filter(k=>st(k)[key]).sort((a,b)=>st(a)[key]-st(b)[key])
  const lists={quality,near,trend:ranked('trend_rank'),cycle:ranked('reversal_rank')}
  if(tab==='start'){
    lists.alert=Object.keys(s.stocks).filter(k=>weeklyAlert(s,st(k))).sort((a,b)=>
      st(b).alert_rps-st(a).alert_rps||a.localeCompare(b))
  }
  const slots=tab==='start'?['trend','trend','trend','alert','alert']:
    tab==='focus'?['quality','trend','quality','near','cycle']:Array(5).fill(tab)
  const used=new Set(held)
  const rows=[]
  for(const source of slots){
    const key=lists[source].find(k=>!used.has(k)&&!wdOmit(prefs,k,st(k)))
    if(!key)continue
    used.add(key)
    rows.push({key,source})
  }
  return rows
}

function wdPickTag(source,title){
  const icon={quality:'gem',trend:'trend',near:'pullback',cycle:'cycle',alert:'alert',leaders:'star'}[source]
  return icon?'<span class="pick-tag pick-'+source+'">'+weeklyUI.ic(icon,13)+esc(title)+'</span>':weeklyUI.tag(esc(title))
}

function wdRecapNote(s,k,source,rules){
  const {pct,num}=weeklyUI
  const r=s.stocks[k],q=s.quality?.rows[k],c=q?.candle
  if(source==='near')return ['回踩观察','amber','距十周线 '+pct(q.gap,2),
    (r.vol>0&&r.vol<1?'缩量回落':'周收回落')+'，接近上行十周线','等下一周确认支撑']
  if(source==='alert')return ['启动预警','blue',s.settings.alert_weeks+' 周 RPS '+num(r.alert_rps,1),
    r.alert_fresh?'四周内首次放量预警':'短期放量转强','预警仅供观察，等待确认']
  if(source==='cycle')return ['周期反转','purple','收复第 '+r.reversal_rank+' 名',
    '放量收回 24 周线','观察能否继续站稳']
  if(source==='trend')return ['趋势突破','blue','突破第 '+r.trend_rank+' 名',
    '13 周涨幅 '+pct(r.r13),r.r13>rules.maxGain+1e-12?'涨幅已超新增上限':'观察能否守住突破位']
  return ['优质趋势','teal','质量第 '+q.rank+' 名','守住上行十周线 '+q.hold+' / 26 周',
    c?.rejection?'长上影后能否收复前高':c?.heavy?'放量后看周收位置':'跟踪十周线支撑']
}

// This projection is ephemeral. Keep it out of the public model and research exports.
function wdRecapAccount(plan){
  const order=['退出','减仓','待核对','加仓','持有']
  const held=plan.items.filter(i=>i.qty>0).map(({symbol,action,cycle,reason,value,weeks,line})=>
    ({symbol,action,cycle,reason,weight:value/plan.assets,weeks,line}))
  held.sort((a,b)=>order.indexOf(a.action)-order.indexOf(b.action))
  const checks=new Map(plan.items.filter(r=>!r.qty).map(({symbol,action,reason,cap})=>[symbol,{action,reason,cap}]))
  return {held,checks,exposure:plan.exposure,assets:plan.assets,cash:plan.cash,weight:plan.invested/plan.assets,blocked:plan.blocked,lock:plan.budget.lock}
}

function wdMidSignals(ui,s){
  const tape=ui.tape,tracking=tape?.tracking
  if(!tracking||tracking.day<=s.day||tracking.stale)return []
  const events=new Map()
  if(!tape.stale&&tape.day===tracking.day){
    for(const x of tape.events||[]){
      if(x.confirmed_on===tracking.day&&['break','advance','recover_line','surge','rebound'].includes(x.type))
        events.set(x.symbol,s.insights?.labels?.[x.type]||'日线走强')
    }
  }
  const rows=[]
  for(const k of Object.keys(tracking.rows||{})){
    const r=s.stocks[k]
    if(!r||(!ui.original&&wdOmit(ui.preferences,k,r)))continue
    const q=wdTracking(tape,s,k)
    if(!q||q.close<=r.close)continue
    const high=s.insights?.rows[k]?.h4
    const reason=events.get(k)||(high>0&&r.close<=high&&q.close>high?'越过前四周高点':
      r.m10>0&&r.close<r.m10&&q.close>=r.m10?'站回上周十周线':'')
    if(reason)rows.push({k,reason,change:q.close/r.close-1})
  }
  return rows.sort((a,b)=>b.change-a.change||a.k.localeCompare(b.k))
}
function wdMidweek(ui,s,latest){
  const {btn}=weeklyUI
  if(!latest)return '<small class="wm-asof">历史回看 · 周收 '+esc(s.day)+'</small>'
  const t=ui.tape?.tracking
  const active=t?.day>s.day&&t.days?.at(-1)===t.day
  const compact=!active||t.day.slice(0,4)===s.day.slice(0,4)
  const stamp=day=>compact?`<time datetime="${esc(day)}"><span class="wm-year">${esc(day.slice(0,5))}</span>${esc(day.slice(5))}</time>`:esc(day)
  const label=active?(t.stale?'上次日收 ':'日收 ')+stamp(t.day)+(t.stale?' · 待更新':''):t?.day===s.day&&!t.stale?'日线与周收同日':'日线待更新'
  return `<small class="wm-asof" title="周收 ${esc(s.day)} · 周中涨跌从上周收盘算起">周线 ${stamp(s.day)}　·　${label}</small>
    <div class="flex wrap wm-alerts">${t?.stale||!t?.day?btn('midRefresh','核对日收','history','link'):''}${btn('wpTape','盘后预警','next','link')}</div>`
}

function wdWeekTools(ui,s,controls){
  const {btn}=weeklyUI
  const tabs=[['focus','分类精选'],['start','刚刚启动'],['quality','优质趋势'],['near','回踩观察'],['cycle','周期反转']]
  const ten=ui.rounds&&s.priority&&(!ui.recap||ui.recap==='ten')
  const tab=ui.recap||'focus'
  const choices=tabs.map(([key,text])=>btn('recap:'+key,text,'',!ten&&tab===key?'on':'')).join('')
  return `<div class="wm-week-tools"><div class="recap-tabs wm-week-tabs">${ui.rounds&&s.priority?btn('homeTen','优先十只','',ten?'on':''):''}${choices}</div>${controls}</div>`
}
function wdObservationQuote(ui,s,k){
  const {ret,num,ratio}=weeklyUI
  const r=s.stocks[k],q=ui.tape&&wdTracking(ui.tape,s,k)
  const weekly=num(r.close)+' '+ret(ratio(r.close,r.prev_close),2)
  return q?`<b>${num(q.close)} ${ret(q.change,2)}</b><small>周中 ${ret(q.close/r.close-1,2)}</small><small>周收 ${weekly}</small>`:
    `<b>${num(r.close)}</b><small>周涨跌 ${ret(ratio(r.close,r.prev_close),2)}</small>${ui.tape?.tracking?.day>s.day?'<small>日收待核</small>':''}`
}
function wdRecap(ui,s,{spark,star,mini},account,latest){
  const {num,pct,ret,ratio,ic,btn,link,tag,marketNames}=weeklyUI
  const m=s.market,rules=ui.rules,tab=ui.recap==='ten'?'focus':ui.recap||'focus'
  const interactive=ui.rounds&&s.priority&&typeof wmShowing==='function'&&latest
  const mid=interactive&&wmShowing(ui,s)
  const ten=ui.rounds&&s.priority&&(!ui.recap||ui.recap==='ten')
  const priority=i=>['退出','减仓','待核对'].includes(i.action)||i.weak?2:
    latest&&ui.tape&&!ui.tape.tracking?.stale&&wdTracking(ui.tape,s,i.symbol)?.state==='日线转弱'?1:0
  const held=[...(account?.held||ui.summary?.held||[])].sort((a,b)=>priority(b)-priority(a))
  const first=held[0],full=held.length>=rules.slots
  const reduce=first&&['退出','减仓','待核对'].includes(first.action)
  const st=k=>s.stocks[k],name=k=>esc(st(k).name||k)
  const active=m.state==='up', trial=m.state==='transition'||(m.state==='dry'&&!rules.blockDry)
  const paused=!active&&!trial
  const marketAction=wdMarketPolicy(m.state,rules).label
  const weak=held.find(i=>i.weak)
  const headline=weak?'先看'+name(weak.symbol)+'，周收盘低于'+(weak.weeks&&weak.weeks!==10?weak.weeks+' 周线':'十周线'):reduce?'先检查'+name(first.symbol)+'的'+(first.action==='退出'?'退出条件':first.action==='减仓'?'减仓条件':'持仓资料'):
    account?.lock?'账户回撤触及锁定线':m.state==='missing'?'先核对市场行情':paused?'本周先观察，暂停开仓':
    !latest?'回看当周方向和标的':!account?'先看持仓趋势，再挑选机会':full?'持仓已满，先看持仓风险':
    account.blocked?'暂缓新增，查看资金和仓位限制':trial?'空仓时观察放量收复':'跟踪优质趋势和本周突破'
  const desc=account?.blocked?esc(account.blocked):paused?esc(m.reason||'等待行情确认'):
    !latest?'仅按所选周的行情复盘，不代入当前账户。':
    !account?'登记后即可看盈亏和风险。需要估算仓位时再填写资金。':
    full?'已持有 '+held.length+' / '+rules.slots+' 只，卖出前不释放名额。':'按已填写的资金和交易规则估算仓位。'
  const target=weak?'stk:'+weak.symbol:reduce?'stk:'+first.symbol:paused||!latest?'market':'v:2'
  const hero=`<section class="panel recap-hero ${paused?'cold':''}">
    <div><div class="flex sm"><b class="${paused?'amber':'teal'}">●　${marketNames[m.state][0]}</b><span class="quiet">·　${marketAction}</span></div>
      ${btn(target,headline+ic('next',18),'','recap-title')}<div class="sm secondary">${desc}</div></div>
    <button class="recap-index" data-a="market"><span>中证全指<b>${num(m.close)} ${ic('next',14)}</b></span>
      ${spark((m.weekly||[]).map(w=>w[1]),'var(--blue)',166,54)}
      <span class="recap-mobile">近四周<b>${ret(m.return4)}</b></span></button>
    <div class="recap-metrics"><span>近四周</span><b>${ret(m.return4)}</b><span>成交额比</span><b>${m.volume_ratio>0?num(m.volume_ratio)+'×':'—'}</b>
      <span>距二十周线</span><b>${pct(ratio(m.close,m.ma20))}</b></div></section>`

  const path=(k,color,limit=26)=>{
    if(s.insights&&mini)return mini(k,limit)
    const points=s.quality?.rows[k]?.path
    return points?.length?spark(points.slice(-limit),'var(--'+color+')',136,40):mini(k,limit)
  }
  function positions(){
    const state=!latest?'历史回看':account?'已算仓位':ui.summary?held.length+' 只':'手动登记'
    const empty=!latest?'历史周不引用当前账户。':account?'当前空仓':ui.summary?'当前没有计入的持仓':'查看已登记持仓或添加新持仓'
    const bottom=account?`<div class="recap-caption">总仓位 <b>${pct(account.weight,1,false)}</b> / ${pct(rules.totalCap,0,false)}　·　单股上限 ${pct(rules.stockCap,0,false)}　·　已持有 ${held.length} / ${rules.slots} 只</div>`:''
    return `<section class="panel pad"><div class="row"><div class="flex"><h2>我的持仓</h2>${tag(state)}</div>${latest?link('v:2','管理持仓'):link('latest','回到最新周')}</div>
      ${!held.length?`<div class="recap-empty">${ic('wallet',24)}<b>${empty}</b>
        ${latest&&!account?btn('v:2','查看或添加持仓','wallet'):latest?'实际开仓仍需通过交易规则。':'可按当周证据回看标的，当前持仓只在最新周显示。'}</div>`:
        held.slice(0,3).map(i=>{
          const risk=['退出','减仓','待核对'].includes(i.action),k=i.symbol
          return `<button class="recap-position" data-a="stk:${k}">
            <span><b>${name(k)}</b><small>${account?(i.cycle?'周期':'趋势')+'仓 · '+pct(i.weight,1,false):i.qty.toLocaleString('zh-CN')+' 股 · 成本 '+num(i.cost)}</small>${s.insights?'<small>'+esc(s.insights.rows[k]?.daily.stage)+' · 周收 '+num(st(k).close)+' · '+(i.weeks||10)+' 周线 '+num(i.line)+'</small>':''}</span>
            <span>${tag(i.label||(i.action==='持有'?'继续持有':i.action+'提醒'),risk||i.weak?'amber':'blue')}<small>${esc(i.reason)}</small>${typeof wmRisk==='function'&&!wdTracking(ui.tape,s,k)?wmRisk(ui.tape,k):''}${wdDailyText(ui.tape,s,k)}</span>
            <span>${path(k,risk?'amber':'teal',13)}</span>${ic('next',14)}</button>`
        }).join('')}
      ${ui.summary&&held.length?'<div class="recap-caption">'+(ui.summary.partial?'可估值部分 · ':'')+'市值 '+ui.summary.value.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2})+' 元　浮动盈亏 <b class="'+(ui.summary.gain>0?'red':ui.summary.gain<0?'green':'')+'">'+num(ui.summary.gain)+' 元</b></div>':''}
      ${bottom}${held.length>3?link('v:2','查看全部持仓'):''}</section>`
  }
  function industries(){
    const q=s.quality
    const choices=wdDirectionChoices(s,ui.original?null:ui.preferences)
    const groups=choices.map(a=>a.g)
    const featured=wdRecapGroups(groups)
    if(ui.allIndustries)groups.forEach((g,i)=>{
      if(!featured.some(v=>v.i===i))featured.push({i,label:'入围家数',score:g.count})
    })
    const rows=featured.map(({i,label,score},j)=>{
      const g=groups[i],{index,k}=choices[i]
      const scale=Math.max(...g.counts,1)
      return `<button class="recap-direction" data-a="industryPeek:${index}">
        <span class="clip"><b>${esc(g.name)}</b><small>${label} · ${label==='行业占比'?pct(score,1,false):score+' 家'}</small></span>
        <span class="recap-bars ${['teal','blue','purple'][j%3]}">${g.counts.map(n=>n==null?'—':'<i style="height:'+Math.max(5,n/scale*100)+'%"></i>').join('')}</span>
        <b>${g.count} <span class="quiet">/ ${g.valid}</span></b><span class="sm quiet clip">${k?name(k):'—'}</span>${ic('next',14)}</button>`
    }).join('')
    return `<section class="panel pad"><div class="row wrap"><h2>本周方向</h2><div class="flex wrap">${q?.directions?.length?link('mainlines','产业主线'):''}${link(q?'allIndustries':'rt:4',ui.allIndustries?'收起行业':'全部行业')}</div></div>
      <div class="wp-industries">${rows||'<div class="recap-empty">'+(q?'暂无符合条件的行业。':'缺少当周质量分布，可查看信号共振。')+'</div>'}</div>
      ${rows?'<div class="recap-caption">近 '+q.days.length+' 周变化　·　结构完好的质量前 10% 家数 / 行业有效家数</div>':''}</section>`
  }
  function observation({key:k,source}){
    const r=st(k),[title,,rank,signal,tip]=wdRecapNote(s,k,source,rules)
    return `<div class="recap-row" tabindex="0" role="button" data-source="${source}" data-a="stk:${k}">
      <span class="clip"><b>${name(k)}</b><small class="clip">${k.slice(0,6)} · ${esc(r.l3_name||'—')}</small></span>
      <span>${path(k,'blue')}</span>
      <span class="end wm-quote">${wdObservationQuote(ui,s,k)}</span>
      <span class="pick-cell">${wdPickTag(source,title)}<small>${rank}</small>${s.insights?'<small>'+esc(wdTracking(ui.tape,s,k)?.state||s.insights.rows[k]?.daily.stage)+'</small>':''}</span>
      <span>${signal}${s.insights?'<small>强度 '+num(r.rps,1)+'</small>':''}<small class="clip">${esc(r.concepts?.[0]||'—')}</small></span>
      <span>${tip}<small>日均量比 ${r.vol>0?num(r.vol)+'×':'—'}</small></span><div class="wp-miniactions">${star(k)}${ui.original?'':btn('omit:'+k,'−','','link','少看'+name(k))}</div></div>`
  }
  const ids=ui.heldKeys||held.map(i=>i.symbol)
  const original=wdRecapRows(s,tab,ids)
  const list=ui.original?original:wdRecapRows(s,tab,ids,ui.preferences)
  const skipped=original.filter(x=>!list.some(t=>t.key===x.key)).map(x=>name(x.key))
  const comparison=`<div class="row wrap wp-compare"><small>${ui.original?'原始名单':skipped.length?'按偏好让出 '+skipped.length+' 个位置 · '+skipped.join('、'):'已应用研究偏好'}${list.length<5?' · 符合条件 '+list.length+' 只':''}</small>${link('original',ui.original?'应用研究偏好':'对照原始名单')}</div>`
  const more={focus:link('recapHelp','名单来源'),start:link('rt:1','趋势突破')+link('rt:5','启动预警'),
    quality:link('quality:top','质量前 10%'),near:link('quality:near','全部回踩'),cycle:link('rt:2','放量收复')}
  const info=tab==='near'?'试用筛选 · 回落至上行十周线上方 3% 以内。越近不代表越值得买。':
    paused?'暂不开新仓、不加仓，继续跟踪推荐。':'按来源展示，保留原榜名次。顺序不代表买入优先级。'
  const compact=ui.rounds&&s.priority&&typeof fcOverview==='function'
  const overview=compact?fcOverview(ui,s,held,account,latest,spark,positions,industries):
    hero+(latest&&ui.summary&&typeof wdPortfolioHome==='function'?wdPortfolioHome(ui,s):s.insights?wdExposure(account,ui.rules):'')+
      '<div class="recap-pair">'+positions()+industries()+'</div>'
  return `<div class="recap${compact?' fc-home':''}">${overview}
    ${!ui.rounds&&s.priority&&typeof wdShortHome==='function'?wdShortHome(ui,s):''}
    <section class="panel wm-card"><div class="row recap-top"><div class="flex"><h2>本周观察</h2>${btn('recapHelp','','help','quiet','筛选说明')}</div>
      ${compact&&typeof ltHomeNav==='function'?ltHomeNav(ui,s):''}
      ${interactive&&!ui.lineView?wmControls(ui,s):''}
      ${interactive&&!mid&&typeof wmTrackLink==='function'?wmTrackLink(ui,s):''}
      ${ui.lineView?'':wdMidweek(ui,s,latest)}
      <small class="jr-check" data-repair-status role="status"></small>
      <div class="flex wrap wm-actions">${compact&&ui.cw?'<span data-cw-count>'+cwCount(ui,s)+'</span>':''}${ten&&!mid?link('short:ranked','综合全榜'):btn('prefs','研究偏好','filter','btn')+link('boards','全部榜单')}</div></div>
      <div class="jr-board" data-repair-board aria-live="polite"></div>
      <div class="jr-review row wrap" data-jr-review hidden></div>
      ${ui.lineView&&compact?ltTable(ui,s):mid?wmSection(ui,s,spark):`
      ${ten?wdHomeTable(ui,s):`${wdWeekTools(ui,s,comparison)}
      <div class="recap-row recap-label"><span>标的 / 行业</span><span>近 26 周</span><span class="end">${ui.tape?.tracking?.day>s.day?'日收 / 日涨跌':'周收 / 涨跌'}</span><span>入选原因</span><span>关键信号 / 概念</span><span>下周看什么</span></div>
      ${list.map(observation).join('')||'<div class="empty">'+(!s.quality&&['near','quality'].includes(tab)?'质量资料暂不可用。':'暂无其他符合条件的标的。')+'</div>'}
      `}
      <div class="row recap-foot"><span>${ten?ui.pcMode?'采用默认模拟条件和原趋势顺序，不改变公开十只与个人试算。':'优先研究只影响阅读顺序。':info}</span><div class="flex">${ten?link('short:picks','查看全部重点机会'):s.priority?link('board:'+({focus:'first',start:'trend'}[tab]||tab),'去机会发现看同类榜单'):more[tab]}</div></div>`}
      <div class="pt-board" data-pt-board></div>
    </section>
    ${s.insights?wdEvidenceStrip(ui,s,account):''}
    <div class="flex wrap recap-tools">${compact&&typeof ltBoardTile==='function'?btn('mainlines','细分行业周榜','grid','link'):''}${compact?btn('lifeChanges','全市场变化','','link')+(ui.canFollow?btn('rounds','自动观察设置','history','link'):'')+btn('fcPanel:industries','行业入围家数','','link'):''}${btn('lookup','查标的','search')}${btn('fcStars','星标 '+ui.watches.size,'star')}${link('market','市场依据')}${link('mov','往期变化')}</div></div>`
}

function wdRecapHelp(){
  return `<div class="hint teal">本周重点先按完整周选股，周中只允许确认替换一个机动位。点「入选与让位」查看依据。交易规则不变。</div>
    <p class="mt">先排除少看项和持仓。主线最多两席，综合领先五席，独立启动两席，末席先给启动。主线与综合可连续出现。缺少合格方向时沿用个人周选。「对照原始名单」查看原公开十只。「少看重复」单独采用原榜轮换逻辑。</p>
    <p class="mt">分类精选默认看两只质量前 10% 且结构完好的股票、一只趋势突破、一只回踩和一只放量收复。按各榜顺序取样，已登记持仓单列，同股不重复，允许留空。研究偏好只改变首页展示，完整名单可随时对照。它们没有共同的买入排名。</p>
    <h3 class="gap">四类观察</h3>
    <p class="mt">刚刚启动并列展示趋势突破与启动预警，预警本身不能开仓。优质趋势要求守住上行十周线。周期反转展示放量收复，行业周期仍需另行验证。</p>
    <p class="mt">回踩观察为试用筛选。在结构完好的质量前 10% 中，取周收回落、未触发正式趋势突破、距上行十周线不超过 3% 的标的。按距离由近到远展示，接近均线不代表支撑已经确认，不触发买入或追加。</p>
    <h3 class="gap">周中异动</h3><p>仅在日线更新到位后展示。选取相对周收上涨且触发日线突破、推进、修复、放量新高、反弹，或越过周线前高、站回上周十周线的公司。优先十只保留综合、修复与异动机会，持续走强时最多替换一只近期重复股。</p>
    <h3 class="gap">本周方向</h3>
    <p class="mt">依次查看近四周入围家数净增、当周入围家数、行业入围占比，每项取尚未展示的领先行业。至少五家有完整资料，缺乏可比数据不计算净增。同业走强不能证明资金流向。</p>`
}

function wdRecapBoards(s){
  const {btn,ic}=weeklyUI
  return [
    ['rt:1','趋势突破','哪些股票突破了？'],
    ['picks','精选三只与扩展','复核行业去重和四周提醒间隔'],
    ['rt:5','启动预警','哪些刚开始放量转强？'],
    ['quality:top','趋势质量','哪些股票稳步上涨且结构完好？'],
    ['quality:new','新进前 10%','本周有哪些新面孔？'],
    ['quality:near','回踩观察 · 试用','哪些强势股回到十周线附近？'],
    ['rt:2','放量收复','哪些股票重新站上 24 周线？'],
    ['rt:3','背离与轮动','相对强度是否提前转强？'],
    [s.quality?'qsHome':'rt:4','行业共振','比较行业与成员'],
    ['rt:0','全部候选','查合并名单、概念与日线策略'],
    ['mov','往期追踪','复核入选后的走势与风险']
  ].map(([a,h,t])=>btn(a,'<span><b>'+h+'</b><small>'+t+'</small></span>'+ic('next'),'','recap-route')).join('')
}

const wdPreferenceKey='weekly-desk.preferences.v2'
function wdReadPreferences(){
  try{
    const v=JSON.parse(localStorage.getItem(wdPreferenceKey)??localStorage.getItem('weekly-desk.research.v1'))
    if(typeof v?.bank==='boolean'&&typeof v.insurance==='boolean'&&Array.isArray(v.exclude)&&v.exclude.every(k=>swingCode(k)))return v
  }catch{}
  return {bank:true,insurance:true,port:true,exclude:['600900.SH']}
}
function wdOmit(p,k,r){
  if(!p)return false
  const sectors=[r.l1_name,r.l2_name,r.l3_name].filter(Boolean)
  return p.exclude?.includes(k)||(p.port!==false&&r.l3_name==='港口')||
    (Array.isArray(p.sectors)&&[1,2,3].some(i=>r['l'+i+'_name']&&p.sectors.includes(i+'|'+r['l'+i+'_name'])))||p.bank&&sectors.some(n=>/银行|城商行|农商行/.test(n)&&!n.includes('非银'))||
    p.insurance&&sectors.some(n=>/保险/.test(n))
}
function wdPreferences(el,prefs,stocks,save,picks=[]){
  const selected=new Set(prefs.exclude)
  const sectors=new Set(Array.isArray(prefs.sectors)?prefs.sectors.filter(x=>typeof x==='string'&&/^[123]\|.+/.test(x)):[])
  const names=new Set()
  for(const r of Object.values(stocks))for(const i of [1,2,3]){
    const name=r['l'+i+'_name']
    if(name&&!(i===3&&name==='港口')&&!(i===1&&name==='银行')&&!(i===2&&/保险/.test(name)))names.add(i+'|'+name)
  }
  const options=[...names].sort((a,b)=>a.localeCompare(b,'zh'))
  const label=v=>'一二三'[Number(v[0])-1]+'级 · '+v.slice(2)
  el.innerHTML='<form class="wp-prefs"><p class="hint">同步调整首页方向和观察名单。行业统计按全行业计算，持仓和原榜保留。</p>'+
    '<h3 class="mt">不优先展示</h3><div class="flex wrap mt">'+
    [['bank','银行 · 一级行业'],['insurance','保险 · 二级行业'],['port','港口 · 三级行业']].map(([k,n])=>'<label><input type="checkbox" name="'+k+'" '+((k==='port'?prefs.port!==false:prefs[k])?'checked':'')+'>'+n+'</label>').join('')+'</div>'+
    '<h3 class="gap">少看这些行业</h3><div class="flex wrap mt"><select class="select" data-sector-choice aria-label="选择行业"><option value="">选择一、二、三级行业</option>'+
    options.map((v,i)=>'<option value="'+i+'">'+esc(label(v))+'</option>').join('')+'</select><button type="button" class="btn" data-sector-add>加入行业</button></div><div data-sector-list></div>'+
    '<h3 class="gap">少看这些股票</h3><div class="flex wrap mt"><input class="select" placeholder="股票名或六位代码" aria-label="少看股票"><button type="button" class="btn" data-add>加入</button></div><small role="status"></small><div class="mt" data-excluded></div>'+
    '<div data-pref-preview class="sm mt"></div><p class="sm mt">同类顺位递补，合适标的不足则留空。偏好保存在当前浏览器。</p><footer><button class="btn primary" type="submit">保存研究偏好</button></footer></form>'
  const form=el.querySelector('form'),field=form.querySelector('.select'),rows=form.querySelector('[data-excluded]')
  const choice=form.querySelector('[data-sector-choice]'),list=form.querySelector('[data-sector-list]')
  form.querySelector('[data-sector-add]').onclick=()=>{
    if(choice.value&&options[choice.value]){sectors.add(options[choice.value]);choice.value='';render()}
  }
  list.onclick=e=>{
    const id=e.target.dataset.restoreSector
    if(id!=null){sectors.delete([...sectors][id]);render()}
  }
  const draft=()=>({bank:form.elements.bank.checked,insurance:form.elements.insurance.checked,
    port:form.elements.port.checked,sectors:[...sectors],exclude:[...selected]})
  const preview=()=>{
    const p=draft()
    const hidden=picks.map(r=>r.symbol).filter(k=>stocks[k]&&wdOmit(p,k,stocks[k]))
    form.querySelector('[data-pref-preview]').textContent=picks.length?
      (hidden.length?'公开名单中 '+hidden.length+' 只让位 · '+hidden.map(k=>stocks[k].name||k).join('、'):'本周公开名单没有被排除的股票'):''
  }
  form.onchange=preview
  const render=()=>{
    preview()
    list.innerHTML=[...sectors].map((v,i)=>'<div class="row cut pad">'+esc(label(v))+'<button type="button" class="link" data-restore-sector="'+i+'">恢复推荐</button></div>').join('')
    rows.innerHTML=[...selected].map(k=>'<div class="row cut pad">'+esc((stocks[k]?.name||'')+' '+k)+'<button type="button" class="link" data-restore="'+esc(k)+'">恢复推荐</button></div>').join('')||'未单独排除股票'
  }
  rows.onclick=e=>{if(e.target.dataset.restore){selected.delete(e.target.dataset.restore);render()}}
  form.querySelector('[data-add]').onclick=()=>{
    const q=field.value.trim(),matches=Object.keys(stocks).filter(k=>q&&(k===q.toUpperCase()||k.slice(0,6)===q||stocks[k].name===q))
    form.querySelector('[role=status]').textContent=matches.length===1?'':'未准确匹配，请输入完整股票名或代码'
    if(matches.length===1){selected.add(matches[0]);field.value='';render()}
  }
  field.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();form.querySelector('[data-add]').click()}}
  form.onsubmit=e=>{
    e.preventDefault()
    save(draft())
  }
  render()
}
