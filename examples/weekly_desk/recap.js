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

function wdRecapRows(s,tab,held){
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
    const key=lists[source].find(k=>!used.has(k))
    if(!key)continue
    used.add(key)
    rows.push({key,source})
  }
  return rows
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
    c?.rejection?'长上影后能否收复前高':c?.heavy?'放量后复核周收位置':'跟踪十周线支撑']
}

// This projection is ephemeral. Keep it out of the public model and research exports.
function wdRecapAccount(plan){
  const order=['退出','减仓','待核对','加仓','持有']
  const held=plan.items.filter(i=>i.qty>0).map(({symbol,action,cycle,reason,value,weeks,line})=>
    ({symbol,action,cycle,reason,weight:value/plan.assets,weeks,line}))
  held.sort((a,b)=>order.indexOf(a.action)-order.indexOf(b.action))
  return {held,exposure:plan.exposure,assets:plan.assets,cash:plan.cash,weight:plan.invested/plan.assets,blocked:plan.blocked,lock:plan.budget.lock}
}

function wdRecap(ui,s,{spark,star,mini},account,latest){
  const {num,pct,ret,ratio,ic,btn,link,tag,marketNames}=weeklyUI
  const m=s.market,rules=ui.rules,tab=ui.recap||'focus'
  const held=account?.held||[],first=held[0],full=held.length>=rules.slots
  const reduce=first&&['退出','减仓','待核对'].includes(first.action)
  const st=k=>s.stocks[k],name=k=>esc(st(k).name||k)
  const active=m.state==='up', trial=m.state==='transition'||(m.state==='dry'&&!rules.blockDry)
  const paused=!active&&!trial
  const marketAction=active?'能否开仓还看账户与交易规则':trial?'仅空仓时复核放量收复':'暂停新增和追加'
  const headline=reduce?'先复核'+name(first.symbol)+'的'+(first.action==='退出'?'退出条件':first.action==='减仓'?'减仓条件':'持仓资料'):
    account?.lock?'账户回撤触及锁定线':m.state==='missing'?'先核对市场行情':paused?'本周先观察，暂停开仓':
    !latest?'回看当周方向和标的':!account?'先核对账户，再看仓位':full?'持仓已满，先复核已有标的':
    account.blocked?'暂缓新增，复核账户约束':trial?'空仓时复核放量收复':'跟踪优质趋势和本周突破'
  const desc=account?.blocked?esc(account.blocked):paused?esc(m.reason||'等待行情确认'):
    !latest?'仅按所选周的行情复盘，不代入当前账户。':
    !account?'持仓与可用资金待确认，公开研究名单可先看。':
    full?'已持有 '+held.length+' / '+rules.slots+' 只，卖出前不释放名额。':'按已核对的账户和交易规则复核仓位。'
  const target=reduce?'peek:'+first.symbol:paused||!latest?'market':'v:2'
  const hero=`<section class="panel recap-hero ${paused?'cold':''}">
    <div><div class="flex sm"><b class="${paused?'amber':'teal'}">●　${marketNames[m.state][0]}</b><span class="quiet">·　${marketAction}</span></div>
      ${btn(target,headline+ic('next',18),'','recap-title')}<div class="sm secondary">${desc}</div></div>
    <button class="recap-index" data-a="market"><span>中证全指<b>${num(m.close)} ${ic('next',14)}</b></span>
      ${spark((m.weekly||[]).map(w=>w[1]),paused?'var(--amber)':'var(--teal)',166,54)}
      <span class="recap-mobile">近四周<b>${ret(m.return4)}</b></span></button>
    <div class="recap-metrics"><span>近四周</span><b>${ret(m.return4)}</b><span>成交额比</span><b>${m.volume_ratio>0?num(m.volume_ratio)+'×':'—'}</b>
      <span>距二十周线</span><b>${pct(ratio(m.close,m.ma20))}</b></div></section>`

  const path=(k,color,limit=26)=>{
    const points=s.quality?.rows[k]?.path
    return points?.length?spark(points.slice(-limit),'var(--'+color+')',136,40):mini(k,limit)
  }
  function positions(){
    const state=!latest?'历史回看':account?'本页已核对':'待核对'
    const empty=!latest?'历史周不引用当前账户。':account?'当前空仓':'尚未核对持仓和净值'
    const bottom=account?`<div class="recap-caption">总仓位 <b>${pct(account.weight,1,false)}</b> / ${pct(rules.totalCap,0,false)}　·　单股上限 ${pct(rules.stockCap,0,false)}　·　已持有 ${held.length} / ${rules.slots} 只</div>`:''
    return `<section class="panel pad"><div class="row"><div class="flex"><h2>我的持仓</h2>${tag(state)}</div>${latest?link('v:2','持仓与决策'):link('latest','回到最新周')}</div>
      ${!held.length?`<div class="recap-empty">${ic('wallet',24)}<b>${empty}</b>
        ${latest&&!account?btn('v:2','核对账户','shield'):latest?'实际开仓仍需通过交易规则。':'可按当周证据回看标的，当前持仓只在最新周显示。'}</div>`:
        held.slice(0,3).map(i=>{
          const risk=['退出','减仓','待核对'].includes(i.action),k=i.symbol
          return `<button class="recap-position" data-a="peek:${k}">
            <span><b>${name(k)}</b><small>${i.cycle?'周期':'趋势'}仓 · ${pct(i.weight,1,false)}</small>${s.insights?'<small>'+esc(s.insights.rows[k]?.daily.stage)+' · 周收 '+num(st(k).close)+' · '+i.weeks+' 周线 '+num(i.line)+'</small>':''}</span>
            <span>${tag(i.action==='持有'?'继续持有':i.action+'复核',risk?'amber':'teal')}<small>${esc(i.reason)}</small></span>
            <span>${path(k,risk?'amber':'teal',13)}</span>${ic('next',14)}</button>`
        }).join('')}
      ${bottom}${held.length>3?link('v:2','查看全部持仓'):''}</section>`
  }
  function industries(){
    const q=s.quality,groups=q?.industries||[]
    const rows=wdRecapGroups(groups).map(({i,label,score},j)=>{
      const g=groups[i],k=q.ranked.find(k=>q.rows[k].top&&q.rows[k].intact&&st(k).l3_name===g.name)
      const scale=Math.max(...g.counts,1)
      return `<button class="recap-direction" data-a="industryPeek:${i}">
        <span class="clip"><b>${esc(g.name)}</b><small>${label} · ${label==='行业占比'?pct(score,1,false):score+' 家'}</small></span>
        <span class="recap-bars ${['teal','blue','purple'][j]}">${g.counts.map(n=>n==null?'—':'<i style="height:'+Math.max(5,n/scale*100)+'%"></i>').join('')}</span>
        <b>${g.count} <span class="quiet">/ ${g.valid}</span></b><span class="sm quiet clip">${k?name(k):'—'}</span>${ic('next',14)}</button>`
    }).join('')
    return `<section class="panel pad"><div class="row"><h2>本周方向</h2>${link(q?'qsHome':'rt:4','全部行业')}</div>
      ${rows||'<div class="recap-empty">'+(q?'暂无符合条件的行业。':'缺少当周质量分布，可查看信号共振。')+'</div>'}
      ${rows?'<div class="recap-caption">近 '+q.days.length+' 周变化　·　结构完好的质量前 10% 家数 / 行业有效家数</div>':''}</section>`
  }
  function observation({key:k,source}){
    const r=st(k),[title,color,rank,signal,tip]=wdRecapNote(s,k,source,rules)
    return `<div class="recap-row" tabindex="0" role="button" data-source="${source}" data-a="peek:${k}">
      <span class="clip"><b>${name(k)}</b><small class="clip">${k.slice(0,6)} · ${esc(r.l3_name||'—')}</small></span>
      <span>${path(k,color==='purple'?'violet':color)}</span>
      <span class="end"><b>${num(r.close)}</b><small>${ret(ratio(r.close,r.prev_close),2)}</small></span>
      <span>${tag(title,color)}<small>${rank}</small>${s.insights?'<small class="blue">'+esc(s.insights.rows[k]?.daily.stage)+'</small>':''}</span>
      <span>${signal}${s.insights?'<small>强度 '+num(r.rps,1)+'</small>':''}<small class="clip">${esc(r.concepts?.[0]||'—')}</small></span>
      <span>${tip}<small>日均量比 ${r.vol>0?num(r.vol)+'×':'—'}</small></span>${star(k)}</div>`
  }
  const list=wdRecapRows(s,tab,held.map(i=>i.symbol))
  const tabs=[['focus','本周重点'],['start','刚刚启动'],['quality','优质趋势'],['near','回踩观察'],['cycle','周期反转']]
  const more={focus:link('recapHelp','名单来源'),start:link('rt:1','趋势突破')+link('rt:5','启动预警'),
    quality:link('quality:top','质量前 10%'),near:link('quality:near','全部回踩'),cycle:link('rt:2','放量收复')}
  const info=tab==='near'?'试用筛选 · 回落至上行十周线上方 3% 以内。越近不代表越值得买。':
    paused?'市场暂停新增，继续跟踪原始信号。':'按来源展示，保留原榜名次。顺序不代表买入优先级。'
  return `<div class="recap">${hero}${s.insights?wdExposure(account,ui.rules):''}<div class="recap-pair">${positions()}${industries()}</div>
    ${s.insights?wdEvidenceStrip(ui,s,account):''}
    <section class="panel"><div class="row recap-top"><div class="flex"><h2>本周观察</h2>${btn('recapHelp','','help','quiet','筛选说明')}</div>
      <div class="recap-tabs">${tabs.map(([key,text])=>btn('recap:'+key,text,'',tab===key?'on':'')).join('')}</div>
      ${link('boards','全部榜单')}</div>
      <div class="recap-row recap-label"><span>标的 / 行业</span><span>近 26 周</span><span class="end">周收 / 涨跌</span><span>入选原因</span><span>关键信号 / 概念</span><span>下周看什么</span></div>
      ${list.map(observation).join('')||'<div class="empty">'+(!s.quality&&['near','quality'].includes(tab)?'质量资料暂不可用。':'暂无其他符合条件的标的。')+'</div>'}
      <div class="row recap-foot"><span>${info}</span><div class="flex">${more[tab]}</div></div>
    </section>
    <div class="flex wrap recap-tools">${btn('lookup','查标的','search')}${btn('booktab:1','星标 '+ui.watches.size,'star')}${link('market','市场依据')}${link('mov','往期变化')}</div></div>`
}

function wdRecapHelp(){
  return `<div class="hint teal">首页最多五只，沿用来源榜单的名次。先看持仓，再选值得深入研究的标的。</div>
    <p class="mt">默认看两只质量前 10% 且结构完好的股票、一只趋势突破、一只回踩和一只放量收复。按各榜顺序取样，已核对持仓单列，同股不重复，允许留空。它们没有共同的买入排名。</p>
    <h3 class="gap">四类观察</h3>
    <p class="mt">刚刚启动并列展示趋势突破与启动预警，预警本身不能开仓。优质趋势要求守住上行十周线。周期反转展示放量收复，行业周期仍需另行验证。</p>
    <p class="mt">回踩观察为试用筛选。在结构完好的质量前 10% 中，取周收回落、未触发正式趋势突破、距上行十周线不超过 3% 的标的。按距离由近到远展示，接近均线不代表支撑已经确认，不触发买入或追加。</p>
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

function wdRecapPeek(s,k,position,rules,watched,group,origin){
  const {btn,tag,num,pct,ratio,ret,link,kv}=weeklyUI
  const r=s.stocks[k],q=s.quality?.rows[k]
  const source=origin||(r.trend_rank?'trend':r.reversal_rank?'cycle':weeklyAlert(s,r)?'alert':
    wdPullback(q,r)?'near':q?.intact&&q.top?'quality':null)
  const note=source&&wdRecapNote(s,k,source,rules)
  const risk=position?['退出','减仓','待核对'].includes(position.action):q?.broken
  const status=position?position.action+'复核 · '+(position.cycle?'周期仓':'趋势仓'):
    risk?'周收已低于十周线':note?note[0]+' · '+note[2]:'当周未触发正式信号'
  const detail=position?esc(position.reason)+'。本周收 '+num(r.close)+'，'+position.weeks+' 周线 '+num(position.line)+'。':
    note?note[3]+'。'+note[4]+'。':'核对实际周线和趋势结构。'
  return `<div class="row"><b class="big">${num(r.close)}　${ret(ratio(r.close,r.prev_close),2)}</b><small>周收　${s.day}</small></div>
    <p class="sm">${[r.l3_name,...(r.concepts||[]).slice(0,3)].filter(Boolean).map(esc).join(' · ')}</p>
    <div class="hint mt ${risk?'amber':'teal'}"><b>${status}</b><div class="md mt6">${detail}</div></div>
    <div class="recap-plot" role="status">正在读取周线…</div>
    <div class="recap-facts">${[['距十周线',pct(ratio(r.close,r.m10),2)],['13 周涨幅',pct(r.r13)],['相对强度 RPS13',num(r.rps,1)]].map(([key,v])=>'<div><small>'+key+'</small><b>'+v+'</b></div>').join('')}</div>
    ${kv('趋势质量',q?.rank?num(q.score,1)+' 分 · 第 '+q.rank+' / '+q.total:'暂不评分')}
    ${wdQualityNote(q,r)}
    <div class="row wrap mt">${tag(weeklyUI.marketNames[s.market.state][0])}
    <span class="sm secondary">${position?'已核对仓位 '+pct(position.weight,1,false):s.market.state==='dry'&&rules.blockDry?'市场暂停新增和追加。':'仅供研究，交易条件另行核对。'}</span></div>
    <div class="flex wrap mt">${group!=null?link('industryPeek:'+group,'返回行业'):''}
      ${btn('peekWatch:'+k,watched?'已星标':'加星标','star',watched?'btn teal':'btn')}
      ${btn('researchOne:'+k,'交给金融 Agent','agent')}
      ${btn('stk:'+k,'完整周线','stock')}
      ${btn('position:'+k,'持仓与决策','wallet','btn primary')}</div>`
}
