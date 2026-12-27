// Evidence belongs to this session, never the reusable public stock snapshot.
function wdPortfolioMark(summary,s,rules,cycles){
  summary.rules=rules
  for(const h of summary.held){
    const q=s.stocks[h.symbol]||{}
    const cycle=cycles.has(h.symbol),weeks=cycle?rules.cycleWeeks:rules.exitWeeks
    const line=s.planReady?(cycle?q.plan_cycle:q.plan_ma):weeks===10?q.m10:weeks===24?q.m24:null
    const weak=q.close>0&&line>0&&q.close<line*(1-1e-12)
    const label=weeks===10?'十周线':weeks===24?'二十四周线':weeks+' 周线'
    Object.assign(h,{weak,cycle,weeks,line,
      label:line>0&&q.close>0?(weak?'低于':'守住')+label:'周线待核对',
      reason:line>0&&q.close>0?(cycle?'周期仓':'趋势仓')+' · 周收 '+weeklyUI.num(q.close)+' 元，'+label+' '+weeklyUI.num(line)+' 元':'等待完整行情'})
  }
  summary.held.sort((a,b)=>Number(b.weak)-Number(a.weak))
}

async function wdPortfolioRefresh(api,session,s,rules,tape,opts={}){
  const item=session.summary
  const source=opts.source||s.source_id||s.insights?.source_id
  if(!item||!source||!api.extensionRequest)return false
  const task=item.task=(item.task||0)+1
  const current=()=>session.summary===item&&item.task===task&&(!opts.current||opts.current())
  const configured=opts.cycles||new Set()
  const {advanced,...policy}=rules
  const positions=item.positions.map(p=>({...p,cycle:configured.has(p.symbol)}))
  const base={account_day:s.day,source_id:source,rules:policy}
  const shared=(path,args)=>api.extensionRequest('research.weekly-desk',path+'?as_of='+friday(s.day),{
    method:'POST',timeoutMs:120000,quiet:true,body:JSON.stringify({...base,...args})
  }).then(value=>{
    if(value?.meta?.day!==s.day||value.meta.source_id!==source)throw Error('报价已更新')
    return value
  })
  if(!item.rules)wdPortfolioMark(item,s,rules,configured)
  const partial=item.partial||opts.unmatched||positions.length!==item.count
  const account={positions,partial:!!partial,locked:!!opts.locked}
  if(!partial&&opts.assets>0){
    account.assets=opts.assets
    if(opts.peak>=opts.assets)account.peak=opts.peak
  }
  const plan=opts.plan
  if(plan&&account.peak){
    account.verified=true
    account.cash=plan.cash
    account.watch=opts.watch
    account.pressure=plan.pressure
    account.positions=positions.map(p=>({...p,...opts.costs.get(p.symbol)}))
  }
  const risk=shared('portfolio-risk',account).then(r=>{
    if(!Array.isArray(r.scenarios)||r.scenarios.map(v=>v.level).join()!=='5,10,15'||
       r.basis!=='raw'||r.items.some(x=>!positions.some(p=>p.symbol===x.symbol)))throw Error()
    if(plan){
      const gross=plan.items.reduce((n,p)=>n+(p.delta>0?p.price*p.delta:0),0)
      if(!r.proposed||Math.abs(r.proposed.gross-gross)>.01)throw Error()
    }
    return r
  })
  const review=positions.length?shared('decision-review',{positions:positions.map(({symbol,cycle})=>({symbol,cycle}))}).then(r=>{
    if(!Array.isArray(r.items)||r.items.length!==positions.length||r.items.some((v,i)=>
      v.symbol!==positions[i].symbol||v.cycle!==positions[i].cycle||v.close!==(s.stocks[v.symbol]?.close??null)))throw Error()
    return r
  }):Promise.resolve(null)
  const [a,b]=await Promise.allSettled([risk,review])
  if(!current())return false
  item.risk=a.value
  item.decision=b.value
  item.failed=a.status==='rejected'
  item.reviewFailed=b.status==='rejected'
  opts.repaint?.()
  return true
}
function wdPortfolioMoney(n){
  return Number.isFinite(n)?n.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}):'—'
}
function wdPortfolioHome(ui,s){
  const {summary,tape}=ui
  if(!summary)return ''
  const r=summary.rules===ui.rules?summary.risk:null
  const funds=summary.rules===ui.rules?summary.funds:null
  const scenario=r?.scenarios.find(x=>x.level===(summary.level||10))
  const m=wdPortfolioMoney,{btn,pct,tag}=weeklyUI
  const note=r?.locked?'风险已锁定':r?.paused?'已达到暂停线':scenario?.paused?'同跌 '+scenario.level+'% 将触及暂停线':
    r?.peak?'未触及暂停线':summary.failed?'风险核对失败，保留账户估值':funds?.peak?'正在核对压力情景':r?.partial||summary.partial?'部分持仓待核对':'资金资料可选'
  const value=r?.invested??summary.value
  const optional=note==='资金资料可选'
  const stress=value>0?'<span>同跌 '+(scenario?.level||10)+'% <b class="amber">约损失 '+m(scenario?.loss??value*.1)+' 元</b></span>':''
  return `<section class="panel pad gap pf-audit${optional?' fc-no-funds':''}" data-portfolio-home>
    <div class="row wrap"><div class="flex wrap"><h2>组合风险</h2><span class="fc-account-state">${tag(note,r?.paused||r?.locked||scenario?.paused||summary.failed?'amber':'blue')}</span>${stress}</div>
    ${btn('portfolio','查看组合风险','next','link')}</div>
    <details class="fc-exposure"><summary>估值与行情日期</summary><div class="pf-strip"><span>${summary.partial?'已估值部分':'持仓市值'} <b>${m(value)} 元</b></span><span>总仓位 <b>${(r?.assets||funds?.assets)?pct(value/(r?.assets||funds.assets),2,false):'待补总资产'}</b></span>
    <span>${r?.space<0?'已超暂停线':'距暂停线'} <b>${r?.peak?m(Math.abs(r.space))+' 元':funds?.peak?(summary.failed?'核对失败':'核对中'):'待补账户高点'}</b></span>
    <span>全市场预警 <b>${esc(tape?.day||'—')}${!tape?.day||tape.stale||tape.error?' · 待更新':''}</b>　个股日收 ${esc(tape?.tracking?.day||'—')}${tape?.tracking?.stale?' · 待更新':''}</span></div></details>
    ${r?.stranded?'<p class="amber">仅持现金无法自行恢复，请检查账户。</p>':''}</section>`
}

function wdPortfolioDetail(summary,k,tape,s){
  const {num,ret}=weeklyUI
  const h=summary?.held.find(i=>i.symbol===k),r=summary?.decision
  if(!h)return tape?wdDailyText(tape,s,k,true):''
  const v=r?.items.find(i=>i.symbol===k),q=s.stocks[k]||{},x=s.insights?.rows[k]
  const events=x?.signals||[]
  const broken=v?.broken??h.weak
  const watch=h.cycle?false:(v?.protect??(x?events.includes('wk'):null))
  const day=wdTracking(tape,s,k)
  const daily=day||(!tape?.tracking?v?.daily:null)
  const rebound=daily&&!daily.stale&&['日线修复','连续走强'].includes(daily.state)
  const early=daily&&!daily.stale&&daily.state==='日线转弱'
  const label=(h.cycle?'周期':'趋势')+'仓 · '+h.weeks+' 周线'
  const line=h.line,valid=q.close>0&&line>0
  const pos=x?.position
  const warning=v?.daily_warning
  const dailySignal=!h.cycle&&warning&&(
    warning.confirmed_on===s.day&&!(tape?.tracking?.day>s.day||tape?.day>s.day)||
    daily&&!daily.stale&&!tape?.stale&&!tape?.error&&daily.day===tape?.day&&warning.confirmed_on===daily.day
  )?warning:null
  const protect=!h.cycle&&valid&&!broken&&(watch||dailySignal)
  const title=broken?'考虑退出 · 周收失守 '+h.weeks+' 周线':!valid?'资料不足，等待核对':protect?(rebound?'日线走强，留意能否守住支撑':'考虑减仓，保护利润'):early?'守住周线，日线转弱':rebound?'守住周线，日线走强':q.danger?'加速后转弱，留意支撑':pos?.upper?'放量冲高回落，留意支撑':'继续持有，留意支撑'
  const market=s.market?.state
  const pause=market==='up'?'开仓仍需核对仓位和资金。':wdMarketPolicy(market,summary.rules).trial?'试仓仅限空仓，已有持仓不能加仓。':'暂不开新仓，不给已有持仓加仓。'
  const note=broken?'日线反弹不能撤销周收破位。':dailySignal?esc(dailySignal.confirmed_on)+' '+(dailySignal.type==='blade'?'日线放量跌穿多条均线。':'放量新高后确认日线顶分型。'):watch?'前周放量触高，本周收低。':q.danger?'周收低于五周线。':''
  const near=x?.daily
  const next=broken?'先核实可卖数量、停牌和限价。退出后收复均线只回到观察。':
    !valid?'先补充当周价格与退出均线。':(r?.next_week?esc(r.next_week.slice(5))+' 所在周':'下个完整周')+'周收重算 '+h.weeks+' 周线，若周收跌破，再按退出规则处理。'+
    (near?.lower&&near.upper?'分歧区间 '+num(near.lower)+'–'+num(near.upper)+' 元。':x?.h4?'关注前四周高点 '+num(x.h4)+' 元。':'')
  const tapeLag=!tape?.day||tape.error||tape.stale
  const alert=v?.alerts?.filter(a=>a.confirmed_on===tape?.day).map(a=>esc(a.observed_on)+' 发生，'+esc(a.confirmed_on)+' 确认 · '+esc(s.insights?.labels?.[a.type]||'量价风险')).join('。')
  const counter=(v?.counter||events.filter(t=>['dowrisk','weak5','cSell','blade','high','lowerhigh'].includes(t))).map(t=>s.insights?.labels?.[t]).filter(Boolean)
  const status=daily?'<b>'+esc(daily.day)+' · '+esc(daily.stale?'上次日收 · 待更新':daily.state)+'</b><p>'+num(daily.close)+' 元　两日 '+ret(daily.two,2)+'。5 / 10 / 20 日线 '+daily.ma.map(a=>num(a)).join(' / ')+'。量为前一日 '+num(daily.ratio)+' 倍、前五日均量 '+num(daily.ratio5)+' 倍。'+
    (valid&&daily.close<line?'仍低于上周参考线。':broken?'已回到上周参考线之上，等待周收确认。':'')+'</p>':'<b>盘后跟踪</b><p>'+esc(v?.issue||'暂无可比日线，等待更新')+' · 最近价格 '+esc(tape?.tracking?.day||'—')+'</p>'
  return `<div data-portfolio-detail>${typeof wmRisk==='function'?wmRisk(tape,k):''}
    <div class="wh-focus ${broken||protect||early||!valid?'warn':''}"><b>${title}</b><p>${note}${pause}</p></div>
    <div class="wh-fact"><b>${esc(s.day)} · 已完成周 · ${label}</b><p>周收 ${num(q.close)} 元，${valid?(broken?'低于':'守住'):'待核对'} ${num(line)} 元，周量比 ${num(q.vol)} 倍。${q.m5&&q.close?'五周线 '+num(q.m5)+' 元。':''}</p></div>
    ${typeof lifeMA==='function'?'<div class="wh-fact" data-ma20>'+lifeMA(v||x,q.close)+'<p>'+lifePressure(summary,k)+'</p></div>':''}
    <div class="wh-fact">${status}<small class="${tapeLag?'amber':''}">全市场预警 ${esc(tape?.day||'—')}${tapeLag?' · 待更新':''}${alert?'　'+alert:''}</small></div>
    ${pos?.zone?`<div class="wh-fact" data-position><b>${esc(pos.zone)} · 距十周线 ${ret(pos.gap,1)}</b><p>${pos.upper?'放量长上影，注意冲高回落。':''}${pos.pair?'连续两周阳线实体至少 7%，留意加速后的分歧。':pos.rush?'四周涨幅达到三成，留意加速后的分歧。':''}${pos.gap>=.3?'谨慎追加，等待整理。':'位置提示不改变退出线。'}</p></div>`:''}
    <div class="wh-fact"><b>下一步</b><p>${next}</p></div>
    <details ${protect||broken?'open':''}><summary>利润保护 · ${broken?'退出优先':h.cycle?'按周期仓退出线判断':protect?'留意减仓机会':watch===null?'周线证据待核对':'未见周线触高转弱'}</summary>
    <p>${broken?'正式退出优先，不再叠加减半。':protect?'日周联动模拟在满足持有期等条件后只减半一次。若重新站稳前高，先观察趋势能否延续。':'等待收盘确认，单一形态不触发交易。'}</p>${counter.length?'<p>同时留意 '+esc(counter.join('、'))+'，不重复计为退出信号。</p>':''}</details>
    ${!h.cycle?'<details><summary>减仓后重新走强怎么办？</summary><p>有余仓时按加仓条件判断。'+(summary.rules.allowAdd?'已开启盈利追加。':'当前未开启盈利追加。')+'强市、余仓有浮盈、再次趋势突破并通过涨幅、风险和资金约束，才可能追加。清仓后按新机会重新排队。</p><p>手动登记不能证明曾减仓。投资复盘 → 策略验证 → 回补复核可看模拟减仓后的再突破与限制。</p></details>':''}
    ${summary.reviewFailed?'<small class="amber">最新持仓判断暂不可用，已保留同周行情。请刷新。</small>':''}
  </div>`
}

function wdPortfolioRisk(summary,s,plan){
  const a=summary.risk
  if(!a)return '<div class="panel pad mt" role="status">'+(summary.failed?'组合风险暂时无法核对，请刷新本周行情和持仓。':'正在按同周持仓核算风险…')+'</div>'
  const {pct,btn,tag,ic,marketNames}=weeklyUI,m=wdPortfolioMoney
  const level=summary.level||10,r=a.scenarios.find(v=>v.level===level),policy=summary.rules
  const p=a.proposed,after=p?.scenarios.find(v=>v.level===level)
  const pause=pct(policy.pause,0,false),lock=pct(policy.lock,0,false)
  const money=n=>Number.isFinite(n)?m(n)+' 元':'—'
  const stat=(title,n,hint,tone='')=>'<div><small>'+title+'</small><strong class="'+tone+'">'+m(n)+'</strong><small>'+hint+'</small></div>'
  const name=k=>esc(s.stocks[k]?.name||k)
  const counts=groups=>groups.map(g=>'<div class="pf-group"><span><b>'+esc(g.name||'行业未知')+'</b>　'+g.symbols.map(name).join('、')+'</span><span>'+money(g.value)+' · '+pct(g.share,2,false)+'</span></div>').join('')
  const notice=a.locked?'已达到风险锁定线，本次暂停开仓和加仓':a.paused?'已达到回撤暂停线':a.partial?'仅汇总可估值部分，请先核对持仓':
    !a.peak?'可以看持仓损失，暂停线还缺'+(a.assets?'账户高点':'总资产和账户高点'):
    r.paused?'距离暂停线还有 '+money(a.space)+'，同跌 '+level+'% 会触及暂停线':'同跌 '+level+'% 后仍在暂停线以内'
  const repeated=groups=>groups.filter(g=>g.repeated).map(g=>esc(g.name)+' '+g.symbols.length+' 只').join('、')
  const repeatedNow=repeated(a.groups.l3_name)
  const repeatedAfter=p&&repeated(p.groups.l3_name)
  const market=marketNames[s.market?.state]?.[0]||'市场待核对'
  const block=p?.blocked||plan?.blocked||''
  const msg=block||(!p?'未完成参考股数计算。':p.gross?'按已核对的参考股数估算。':'本周队列没有获准的买入或追加。')
  const example=a.illustration,hyp=example?.scenarios.find(v=>v.level===level)
  const entries=p&&p.gross>0?`<div class="pf-group"><b>按建议新增后</b><b>${money(p.invested)}</b></div>
    <p>预留费用 ${money(p.fees)}，共需 ${money(p.required)}。${p.shortfall>0?'考虑成本后仍差 '+money(p.shortfall)+'，执行前需重算股数。':'预计剩余现金 '+money(p.cash)+'。'}</p>
    <p>同跌 ${level}% 损失 ${money(after.loss)}，压力回撤 ${pct(after.drawdown,2,false)}${after.locked?'，情景触及锁定线':after.paused?'，情景触及暂停线':''}。</p>
    <p class="${repeatedAfter?'amber':''}">${repeatedAfter?'新增后集中于 '+repeatedAfter:'新增后未见已知细分行业重复。'}</p>
    <details><summary>拟新增后的行业暴露</summary>${counts(p.groups.l3_name)}${counts(p.groups.l1_name)}</details>`:''
  const meter=n=>Math.min(100,n*100/Math.max(.5,policy.lock,r.drawdown||0))+'%'
  return `<section class="panel pad pf-upper">
    <div class="row wrap"><div class="flex wrap"><h2>组合风险</h2>${tag(esc(market)+(block?' · 暂停开仓和加仓':''),block?'amber':'blue')}<small>按 ${esc(s.day)} 原价周收 · 元</small></div>
    ${summary.clearable?'<button class="link" data-pf-clear>清除资金</button>':''}</div>
    <div class="pf-note ${r.paused||a.locked||a.partial?'warn':''}">${ic('caution',18)}<div><b>${notice}</b>
    <p>${a.peak?'当前回撤 '+pct(a.drawdown,2,false)+'　→　压力情景 '+pct(r.drawdown,2,false)+'。'+(r.locked?'压力情景达到锁定线。':r.paused?'达到暂停线，'+(r.space<-.005?'超出余量 '+money(-r.space)+'。':''):''):'资金资料可选，不影响看图和判断趋势。'}压力试算不会改变正式交易许可。</p>
    ${a.stranded?'<b>仅持现金无法自行恢复，请检查账户资金变动和账户高点，不自动解锁。</b>':''}
    ${a.missing.length?'<p>缺少原价　'+a.missing.map(name).join('、')+'</p>':''}</div></div>
    <div class="pf-metrics">
      ${stat(a.partial?'可估值部分':'持仓总市值',a.invested,a.assets?'占净值 '+pct(a.invested/a.assets,2,false):'总资产待核对')}
      ${stat('可用现金',a.cash,a.assets?'总资产 '+money(a.assets):'总资产待补')}
      ${stat((a.space<0?'已超出 ':'距 ')+pause+' 暂停线',a.peak?Math.abs(a.space):null,a.peak?'账户高点 '+money(a.peak):'高点待补','amber')}
      ${stat('同跌 '+level+'% 预计损失',r.loss,a.assets?'占净值 '+pct(r.weight,2,false):'仅持仓损失','amber')}
    </div></section>
    <div class="pf-split mt">
      <section class="panel pad"><div class="row wrap"><h2>损失来自哪里</h2>
      <div class="pf-switch">${a.scenarios.map(v=>'<button data-stress="'+v.level+'" aria-pressed="'+(level===v.level)+'">同跌 '+v.level+'%</button>').join('')}</div></div>
      <div class="pf-line"><span>股票 / 细分行业</span><span>占净值</span><span>占持仓</span><span>损失估算</span></div>
      ${a.items.map(i=>`<button class="pf-line" data-pf-stock="${esc(i.symbol)}"><span><b>${name(i.symbol)}</b><small>${esc(s.stocks[i.symbol]?.l3_name||'行业未知')}</small></span>
        <span>${pct(i.weight,2,false)}</span><span><i><u style="width:${100*i.share}%"></u></i>${pct(i.share,1,false)}</span><span class="amber">${money(i.value*level/100)}</span></button>`).join('')||'<p>暂无已估值的持仓。</p>'}
      <div class="pf-block"><b>细分行业集中度</b><p class="${repeatedNow?'amber':''}">${repeatedNow?'重复暴露 · '+repeatedNow+'，请检查是否过于集中。':'未见已知细分行业重复。'}</p>
        ${counts(a.groups.l3_name)}${a.items.length?'<details><summary>查看一级行业分布</summary>'+counts(a.groups.l1_name)+'</details>':''}</div>
      <small>行业比例按可估值持仓市值计算。未计隔夜跳空、卖出滑点或无法成交，实际损失可能更大。</small></section>
      <section class="panel pad"><div class="row wrap"><h2>回撤与开仓、加仓条件</h2>${btn('rules','交易规则','filter','link')}</div>
      ${a.peak?`<div class="pf-meter"><div style="width:${meter(r.drawdown)}"></div><b style="width:${meter(a.drawdown)}"></b><i style="left:${meter(policy.pause)}"></i><i style="left:${meter(policy.lock)}"></i></div>
      <div class="flex wrap"><b class="blue">当前 ${pct(a.drawdown,2,false)}</b><b class="amber">压力 ${pct(r.drawdown,2,false)}</b></div>`:'<p>高点未知，暂不判断回撤许可。</p>'}
      <p>${pause} 暂停开仓和加仓　·　${lock} 风险锁定</p>
      <div class="pf-block"><b>当前新增额度　${p?money(p.gross):'待核对'}</b><p>${esc(msg)} 不预支卖出款项和名额。额度按持仓与星标队列计算。</p>
      ${entries}${plan?.items?.length?'<details><summary>逐股约束与依据</summary>'+plan.items.map(i=>'<p>'+name(i.symbol)+'　'+esc(i.reason)+(i.delta>0?' · '+i.delta+' 股':'')+'</p>').join('')+'</details>':''}</div>
      ${example?`<details class="pf-block"><summary>假设直接投入首仓目标 · 非可买额度</summary>
      <p>按总资产的 ${pct(policy.entry,0,false)} 增加 ${money(example.gross)}，预留费用 ${money(example.fees)}。同跌 ${level}% 时合计损失 ${money(hyp.loss)}${a.peak?'，压力回撤 '+pct(hyp.drawdown,2,false):''}。</p>
      <p>${example.shortfall>0?'现金不足，差 '+money(example.shortfall)+'。':''}该假设忽略市场许可、名额、交易单位和仓位上限，不改变参考股数。</p></details>`:''}
      <small>同跌只作对照，正式买入和追加仍按交易规则核算。</small></section>
    </div>
    <section class="panel pad mt"><div class="row wrap"><h2>一次同时买入三只的历史教训</h2>${tag('独立模拟案例 · 与当前账户分开')}</div>
    <div class="pf-metrics pf-example"><div><small>2024-05-31</small><b>回撤 29.897%</b><p>距暂停仅 0.103 个百分点</p></div>
    <div><small>06-03　同日买入</small><b>三只均为动力煤</b><p>合计占净值 59.53%</p></div><div><small>07-15　清仓</small><b>回撤 33.41%</b><p>空仓且暂停</p></div>
    <div><small>此后至样本结束</small><b>57 周仍有候选</b><p>未能重新开仓</p></div></div>
    <details><summary>查看原因</summary><p>电投能源、晋控煤业、新集能源承担了同一行业的风险。无利息的纯现金模拟账户无法自行收复回撤。需要检查资金记录，不能自动取消暂停。</p></details></section>`
}


function wdPortfolioTabs(board,tools,summary,focus){
  const {session,data:s}=tools
  const book=board.closest('.wd-book')
  const nav=board.querySelector('[data-pf-tabs]')
  const panel=board.querySelector('[data-portfolio-risk]')
  const {btn}=weeklyUI
  nav.innerHTML='<div class="pf-switch">'+[['hold','持仓与决策'],['risk','组合风险'],['lots','登记明细']].map(([id,title])=>
    '<button data-pf-tab="'+id+'">'+title+'</button>').join('')+'</div>'+
    btn('wpValidation','查看策略模拟','next','link')
  function paint(){
    const active=session.portfolioTab||'hold'
    book.dataset.pfActive=active
    for(const button of nav.querySelectorAll('[data-pf-tab]'))button.setAttribute('aria-pressed',String(button.dataset.pfTab===active))
    panel.hidden=active!=='risk'
    if(!panel.hidden)panel.innerHTML=wdPortfolioRisk(summary,s,summary.plan)
  }
  function tab(name){
    session.portfolioTab=name
    paint()
    if(name==='lots'){
      for(const button of board.querySelectorAll('[data-batches]')){
        if(button.getAttribute('aria-expanded')==='false')button.click()
      }
    }
    if(name==='hold')focus()
  }
  nav.onclick=e=>{
    const b=e.target.closest('[data-pf-tab]')
    if(b)tab(b.dataset.pfTab)
  }
  panel.onclick=e=>{
    const level=e.target.closest('[data-stress]'),stock=e.target.closest('[data-pf-stock]')
    if(level){
      summary.level=session.portfolioLevel=Number(level.dataset.stress)
      paint()
      panel.querySelector('[data-stress="'+summary.level+'"]')?.focus({preventScroll:true})
    }
    if(e.target.closest('[data-pf-clear]'))board.querySelector('[data-clear-money]')?.click()
    if(stock){
      session.selected=stock.dataset.pfStock
      tab('hold')
      board.querySelector('[data-holding="'+session.selected+'"]')?.focus()
    }
  }
  paint()
  return {paint,dispose(){delete book.dataset.pfActive}}
}
