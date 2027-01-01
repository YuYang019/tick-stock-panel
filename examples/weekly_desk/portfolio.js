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
  // Account risk works without a high-water mark. No hypothetical purchases or
  // watchlist positions enter this request, even after amounts are verified.
  const risk=shared('portfolio-risk',account).then(r=>{
    if(r.basis!=='raw'||!Number.isFinite(r.invested)||!Array.isArray(r.items)||!Array.isArray(r.missing))throw Error()
    const priced=new Set(r.items.map(x=>x.symbol))
    const covered=new Set([...priced,...r.missing])
    if(covered.size!==r.items.length+r.missing.length||covered.size!==positions.length||
       positions.some(p=>!covered.has(p.symbol)))throw Error()
    for(const groups of [r.groups?.l3_name,r.groups?.l1_name]){
      if(!Array.isArray(groups)||groups.some(g=>!Array.isArray(g.symbols)||g.symbols.some(k=>!priced.has(k))))throw Error()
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
function wdPortfolioStatus(summary){
  const a=summary.risk
  if(summary.locked||a?.locked)return '回撤已锁定，暂停开仓和加仓'
  if(a?.paused)return '已达到暂停线'
  if(summary.failed)return '组合风险待核对'
  if(summary.partial||a?.partial)return '部分持仓待核对'
  const limits=summary.limits?.filter(x=>x.action==='减仓')
  if(limits?.length)return limits.length+' 只需复核减仓条件'
  const same=a?.groups?.l3_name?.find(g=>g.repeated)
  if(same)return same.name+' · 持有同业 '+same.symbols.length+' 只'
  if(a?.peak)return '未触及暂停线'
  return summary.funds?.peak?'正在核对回撤':''
}

function wdPortfolioHome(ui,s){
  const {summary,tape}=ui
  if(!summary||summary.rules!==ui.rules)return ''
  const r=summary.risk,funds=summary.funds,note=wdPortfolioStatus(summary)
  if(!note&&!funds?.assets)return ''
  const m=wdPortfolioMoney,{btn,pct}=weeklyUI
  const value=r?.invested??summary.value,assets=r?.assets||funds?.assets
  const alert=summary.locked||r?.locked||r?.paused||summary.failed||summary.partial
  return `<section class="pf-home gap" data-portfolio-home>
    <span class="${alert?'amber':''}"><b>组合风险</b>　${esc(note)}</span>
    ${assets?'<span>总仓位 '+pct(value/assets,2,false)+'</span>':''}
    ${r?.peak?'<span>账户回撤 '+pct(r.drawdown,2,false)+' · '+(r.space<0?'已超暂停线':'距暂停线')+' '+m(Math.abs(r.space))+' 元</span>':funds?.peak&&!summary.failed?'<span>高点核对中</span>':''}
    ${r?.stranded?'<span class="amber">空仓期间请核实账户高点</span>':''}
    ${btn('portfolio','核对组合','next','link')}
    <small>估值截至 ${esc(s.day)} · 预警 ${esc(tape?.day||'待补')}${tape?.stale||tape?.error?' 待更新':''}</small>
  </section>`
}

function wdPortfolioDetail(summary,k,tape,s){
  const {num,ret}=weeklyUI
  const h=summary?.held.find(i=>i.symbol===k),r=summary?.decision
  if(!h)return tape?wdDailyText(tape,s,k,true):''
  const v=r?.items.find(i=>i.symbol===k),q=s.stocks[k]||{},x=s.insights?.rows[k]
  const events=x?.signals||[]
  const limit=summary.limits?.find(i=>i.symbol===k)
  const broken=h.weak||v?.broken||limit?.action==='退出'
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
  const trim=!broken&&limit?.action==='减仓'
  const protect=trim||(!h.cycle&&valid&&!broken&&(watch||dailySignal))
  const title=broken?'考虑退出 · 周收失守 '+h.weeks+' 周线':!valid||limit?.action==='待核对'?'资料不足，等待核对':trim?'考虑减仓，核对单股上限':protect?(rebound?'日线走强，留意能否守住支撑':'考虑减仓，保护利润'):early?'守住周线，日线转弱':rebound?'守住周线，日线走强':q.danger?'加速后转弱，留意支撑':pos?.upper?'放量冲高回落，留意支撑':'继续持有，留意支撑'
  const market=s.market?.state
  const pause=summary.locked||summary.risk?.locked?'账户回撤已锁定。':summary.risk?.paused?'回撤已达暂停线。':market==='up'?'开仓仍需核对仓位和资金。':wdMarketPolicy(market,summary.rules).trial?'试仓仅限空仓，已有持仓不能加仓。':'暂不开新仓，不给已有持仓加仓。'
  const note=broken?'日线反弹不能撤销周收破位。':trim?'单股仓位超过上限，先核对登记和资金。':dailySignal?esc(dailySignal.confirmed_on)+' '+(dailySignal.type==='blade'?'日线放量跌穿多条均线。':'放量新高后确认日线顶分型。'):watch?'前周放量触高，本周收低。':q.danger?'周收低于五周线。':''
  const near=x?.daily
  const next=broken?'先核实可卖数量、停牌和限价。退出后收复均线只回到观察。':
    trim?'核对当前权重和单股上限，待卖出的金额与持仓名额不提前释放。':!valid?'先补充当周价格与退出均线。':(r?.next_week?esc(r.next_week.slice(5))+' 所在周':'下个完整周')+'周收重算 '+h.weeks+' 周线，若周收跌破，再按退出规则处理。'+
    (near?.lower&&near.upper?'分歧区间 '+num(near.lower)+'–'+num(near.upper)+' 元。':x?.h4?'关注前四周高点 '+num(x.h4)+' 元。':'')
  const tapeLag=!tape?.day||tape.error||tape.stale
  const alert=v?.alerts?.filter(a=>a.confirmed_on===tape?.day).map(a=>esc(a.observed_on)+' 发生，'+esc(a.confirmed_on)+' 确认 · '+esc(s.insights?.labels?.[a.type]||'量价风险')).join('。')
  const counter=(v?.counter||events.filter(t=>['dowrisk','weak5','cSell','blade','high','lowerhigh'].includes(t))).map(t=>s.insights?.labels?.[t]).filter(Boolean)
  const status=daily?'<b>'+esc(daily.day)+' · '+esc(daily.stale?'上次日收 · 待更新':daily.state)+'</b><p>'+num(daily.close)+' 元　两日 '+ret(daily.two,2)+'。5 / 10 / 20 日线 '+daily.ma.map(a=>num(a)).join(' / ')+'。量为前一日 '+num(daily.ratio)+' 倍、前五日均量 '+num(daily.ratio5)+' 倍。'+
    (valid&&daily.close<line?'仍低于上周参考线。':broken?'已回到上周参考线之上，等待周收确认。':'')+'</p>':'<b>盘后跟踪</b><p>'+esc(v?.issue||'暂无可比日线，等待更新')+' · 最近价格 '+esc(tape?.tracking?.day||'—')+'</p>'
  return `<div data-portfolio-detail>${typeof wmRisk==='function'?wmRisk(tape,k):''}
    <div class="wh-focus ${broken||protect||early||!valid?'warn':''}"><b>${title}</b><p>${note}${pause}</p></div>
    <div class="wh-fact"><b>${esc(s.day)} · 已完成周 · ${label}</b><p>周收 ${num(q.close)} 元，${valid?(broken?'低于':'守住'):'待核对'} ${num(line)} 元，周量比 ${num(q.vol)} 倍。${q.m5&&q.close?'五周线 '+num(q.m5)+' 元。':''}</p></div>
    <div class="wh-fact"><b>下次复核</b><p>${next}</p></div>
    <div class="wh-fact">${status}<small class="${tapeLag?'amber':''}">全市场预警 ${esc(tape?.day||'—')}${tapeLag?' · 待更新':''}${alert?'　'+alert:''}</small></div>
    <details><summary>查看位置与风险依据</summary>
      ${typeof lifeMA==='function'?'<p data-ma20>'+lifeMA(v||x,q.close)+'</p>':''}
      ${pos?.zone?`<p data-position><b>${esc(pos.zone)} · 距十周线 ${ret(pos.gap,1)}</b>　${pos.upper?'放量长上影，留意冲高回落。':''}${pos.pair?'连续两周大涨，留意加速后的分歧。':pos.rush?'四周涨幅达到三成。':''}</p>`:''}
      <p>${broken?'先核对正式退出条件。':h.cycle?'按照周期仓退出线判断。':protect?'核对利润保护条件，盘中走势不能替代周收。':'单一形态不触发交易。'}</p>
      ${counter.length?'<p>同时留意 '+esc(counter.join('、'))+'。</p>':''}
      ${!h.cycle?'<p>'+ (summary.rules.allowAdd?'允许盈利追加，仍需符合市场、突破和风险限制。':'当前未开启盈利追加。')+'</p>':''}
    </details>
    ${summary.reviewFailed?'<small class="amber">最新持仓判断暂不可用，已保留同周行情。请刷新。</small>':''}
  </div>`
}

function wdPortfolioRisk(summary,s){
  const a=summary.risk
  if(!a)return '<p role="status">'+(summary.failed?'组合风险暂时无法核对，请刷新本周行情和持仓。':'正在按同周持仓核算风险…')+'</p>'
  const {pct}=weeklyUI
  const money=n=>Number.isFinite(n)?wdPortfolioMoney(n)+' 元':'—'
  const stock=k=>{
    const x=a.items.find(item=>item.symbol===k)
    const weight=Number.isFinite(x?.weight)?' · 总资产 '+pct(x.weight,1,false):''
    return `<button type="button" class="link" data-pf-stock="${esc(k)}">${esc(s.stocks[k]?.name||k)}${weight}</button>`
  }
  const buckets=a.groups.l3_name.map(g=>`<div class="pf-group">
    <div class="flex wrap"><b>${esc(g.name||'行业未知')}</b>${g.symbols.map(stock).join('')}</div>
    <span>${money(g.value)}　${pct(g.share,1,false)}</span></div>`).join('')
  const limits=summary.rules
  const cap=a.assets&&a.invested>a.assets*limits.totalCap+.001
  const peers=a.assets&&limits.sectorCap?a.groups.l1_name.filter(g=>g.name&&g.weight>limits.sectorCap+1e-12):[]
  const excess=[cap?'总仓位超过上限':'',peers.length?peers.map(g=>g.name).join('、')+'超过行业上限':'',
    summary.count>limits.slots?'持仓数量超过上限':''].filter(Boolean)
  return `<div class="pf-strip">
      ${a.peak?`<span>账户高点 <b>${money(a.peak)}</b></span>
        <span>${a.space<0?'已超暂停线':'距暂停线'} <b>${money(Math.abs(a.space))}</b></span>`:
        '<span>'+ (a.partial?'先核对缺失行情或持仓日期。':a.assets?'高点待补，暂不计算回撤。':'总资产和账户高点可选填。')+'</span>'}
    </div>
    ${a.stranded?'<p class="amber">仅持现金无法自行恢复，请核对出入金和账户高点。</p>':''}
    ${excess.length?'<p class="amber">'+esc(excess.join('，'))+'，请核对登记与交易规则。</p>':''}
    <p>按 ${esc(s.day)} 原价周收估值。账户回撤达到 ${pct(limits.pause,0,false)} 暂停开仓和加仓，达到 ${pct(limits.lock,0,false)} 本次会话锁定。</p>
    ${buckets?'<div class="pf-block"><b>行业集中度</b>　占已估值持仓'+buckets+'</div>':''}`
}

function wdPortfolioDisclosure(board,tools,summary){
  const {session,data:s}=tools
  const fold=board.querySelector('[data-pf-tabs]')
  const status=fold.querySelector('[data-pf-status]')
  const panel=fold.querySelector('[data-portfolio-risk]')
  function paint(){
    const risk=summary.risk
    status.textContent=wdPortfolioStatus(summary)
    status.classList.toggle('amber',!!(risk?.locked||risk?.paused||summary.locked||summary.partial||summary.failed))
    panel.innerHTML=wdPortfolioRisk(summary,s)
  }
  fold.open=session.portfolioTab==='risk'
  fold.ontoggle=()=>{session.portfolioTab=fold.open?'risk':'hold'}
  panel.onclick=e=>{
    const stock=e.target.closest('[data-pf-stock]')
    if(stock){
      const target=board.querySelector('[data-holding="'+stock.dataset.pfStock+'"]')
      fold.open=false
      target?.click()
      target?.focus()
    }
  }
  return {paint,dispose(){fold.ontoggle=panel.onclick=null}}
}
