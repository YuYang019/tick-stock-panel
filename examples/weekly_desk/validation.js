// Account numbers here belong exclusively to the versioned simulation.
const wdValidationGroups={A:'现行基线',B:'周线保护',C:'日周联动'}
const wdVReasons={repeat:'高位反复冲高未稳',reentry:'旧仓再入',reset:'整理再突破',
  overextended:'再突破 · 超过涨幅上限',renewed:'减仓后盈利再突破',lot_size:'不满足拆分手数',trend:'强市趋势突破',cycle:'过渡市放量收复',volume:'放量触高后次周收低',blade:'放量断头铡刀',
  high:'放量新高顶分型',ma10:'失守十周线',ma24:'失守二十四周线',delist:'退市',open:'尚未平仓',
  suspension:'停牌',limit_up:'涨停',limit_down:'跌停',missing:'缺少报价',price_error:'价格异常',
  no_limits:'缺少限价',over_budget:'超过预留价格',no_split:'持仓不足以拆分',formal_exit:'正式退出优先'
}
function wdVCheck(report,n,cut){
  if(report?.version!=='desk510-v1'||!['historical','forward'].includes(report.kind))throw Error()
  if(!report.accounts)return report
  const day=report.head?.day
  if(!swingValidDay(day)||cut&&day>cut||!swingValidDay(report.head.start)||report.head.start>day||
    !/^[0-9a-f]{64}$/.test(report.head.revision)||!Array.isArray(report.accounts)||report.accounts.length!==3||
    !Array.isArray(report.paired?.groups)||report.paired.groups.length!==3)throw Error()
  for(const [i,g] of Object.keys(wdValidationGroups).entries()){
    const a=report.accounts[i]
    if(a.group!==g||a.slots!==n||a.cash<-.01||a.nav<a.cash-.01||report.paired.groups[i]?.group!==g||
       ![a.nav,a.cash,a.dd,a.average_exposure].every(Number.isFinite)||
       !a.curve?.length||a.curve.at(-1)[0]!==day||a.curve.length!==report.accounts[0].curve.length||
       a.curve.some(([d,v,dd],j)=>!swingValidDay(d)||d>day||d!==report.accounts[0].curve[j][0]||
         j&&d<=a.curve[j-1][0]||![v,dd].every(Number.isFinite)))throw Error()
  }
  if(report.parallel?.length&&!sqValid(report,n))throw Error()
  return report
}
function wdVCurves(rows,metric,group){
  const dd=metric==='dd'
  const colors=['blue','violet','amber']
  const series=rows.map(a=>a.curve.map(r=>dd?r[2]*100:r[1]/10000))
  const values=series.flat(),lo=Math.min(...values),hi=Math.max(...values)
  const max=dd?0:Math.ceil((hi+1)/10)*10,min=dd?Math.floor((lo-1)/5)*5:Math.floor((lo-1)/10)*10
  const dates=rows[0].curve.map(r=>r[0]),x=i=>53+i*821/Math.max(1,dates.length-1),y=v=>204-183*(v-min)/(max-min)
  const labels=dates.length<10?[0]:Array.from({length:Math.min(9,Math.ceil(dates.length/120)+1)},(_,i)=>Math.floor(i*(dates.length-1)/Math.min(8,Math.ceil(dates.length/120))))
  const paths=rows.map((a,i)=>{
    const pts=series[i].map((v,j)=>x(j).toFixed(1)+','+y(v).toFixed(2)).join(' ')
    return `<polyline fill="none" stroke="var(--${colors[i]})" opacity="${a.group===group?1:.76}" stroke-width="${a.group===group?2.2:1.6}" points="${pts}"/>`
  })
  paths.push(paths.splice(rows.findIndex(a=>a.group===group),1)[0])
  return `<svg class="wv-curves" viewBox="0 0 924 241" role="img" aria-label="三组历史模拟${dd?'回撤':'净值'}，从 ${dates[0]} 至 ${dates.at(-1)}">
    ${[0,1,2,3,4].map(i=>{const v=min+i*(max-min)/4;return `<path d="M53 ${y(v)}H874" stroke="var(--bd)" stroke-dasharray="3 3"/><text x="43" y="${y(v)+4}" text-anchor="end">${+v.toFixed(2)}</text>`}).join('')}
    ${labels.map((i,j)=>`<text class="${j%2?'wv-tick':''}" x="${x(i)}" y="231" text-anchor="middle">${dates[i].slice(0,dates.length>1200?4:7)}</text>`).join('')}
    ${paths.join('')}</svg>`
}
function wdValidation(node,ctx,state,cut,ready,replay,canReplay,week){
  const {num,btn,tag,table,pct}=weeklyUI
  const labels=wdValidationGroups,groups=Object.keys(labels)
  const money=v=>Number.isFinite(v)?num(v,2):'—'
  const rate=v=>Number.isFinite(v)?pct(v,2,false):'—'
  const reason=k=>esc(wdVReasons[k]||k||'—')
  const dateParam=cut?'&as_of='+cut:''
  const params=()=>`kind=${state.kind}&slots=${state.slots}${dateParam}`
  const api=(path,opts={})=>ctx.api.extensionRequest('research.weekly-desk',path,{quiet:true,timeoutMs:120000,...opts})
  const pick=(id,v,label,on)=>`<button type="button" class="btn ${on?'on':''}" data-v-${id}="${v}" aria-pressed="${on}">${label}</button>`
  const sub=(id,pairs,key)=>`<div class="wv-seg">${pairs.map(([v,label])=>pick(id,v,label,v===key)).join('')}</div>`
  const icon=id=>'<i class="wv-'+({A:'blue',B:'violet',C:'amber'})[id]+'"></i>'
  const choices=()=>sub('kind',[['historical','历史回测'],['forward','前瞻验证']],state.kind)
  let current,ticket=0,serial=0,timer,closed=false,restored=false
  const live=()=>!closed&&node.isConnected
  let trialData=null,trialId=0
  const journal=()=>'<details class="panel pad gap wv-advanced tx-book" data-tx-book '+(state.txOpen?'open':'')+'><summary>试验簿 · 推荐对照与研究记录</summary><div data-tx-content></div></details>'
  async function trialLoad(){
    const area=node.querySelector('[data-tx-content]')
    if(!area||!live())return
    const id=++trialId
    try{
      if(!trialData){
        area.innerHTML='<p role="status">正在核对留存时间与完整观察期…</p>'
        const payload=await api('reading-tests'+(cut&&week?'?as_of='+friday(week.day):''))
        if(!live()||id!==trialId||!area.isConnected)return
        trialData=txChecked(payload,week)
      }
      area.innerHTML=txJournal(trialData,state)
    }catch{
      if(live()&&id===trialId&&area.isConnected)area.innerHTML='<p class="amber">试验记录暂未核对，不影响现有模拟。 <button class="link" data-tx-retry>重试</button></p>'
    }
  }
  function bindJournal(){
    const book=node.querySelector('[data-tx-book]')
    if(!book)return
    book.ontoggle=()=>{
      if(!book.isConnected)return
      state.txOpen=book.open
      if(book.open&&!book.querySelector('[data-tx-content]').childElementCount)trialLoad()
    }
    if(book.open)trialLoad()
  }
  function detail(row,group){
    const c=group==='C',a=group==='A'
    const text=a?'按已完成周的退出线复核，不提前减仓。':c?'周线保护、放量新高顶分型和放量断头铡刀，先确认的条件只减半一次。':'放量触及此前 26 周高点，次周收低，趋势仓模拟减半一次。'
    const base=selected()[0],gain=row.cagr-base.cagr,risk=row.dd-base.dd
    const diff=v=>(v>0?'+':'')+num(v*100,2)+' 个百分点'
    return `<aside class="wv-info"><h2>${icon(group)}${labels[group]} · 规则</h2>
       <p>强市趋势突破，过渡市空仓时可试仓。趋势仓看十周线，周期仓看二十四周线。</p><p>${text}</p>
       <small>正式退出优先 · 下一可成交开盘 · 仅模拟</small>
       <div class="wv-note">对照基线　年化 ${a||row.cagr==null?'—':diff(gain)}<br/>最大回撤${a?'　—':(risk>=0?'收窄 ':'扩大 ')+num(Math.abs(risk)*100,2)+' 个百分点'}</div></aside>`
  }
  const selected=()=>!state.variant||state.variant==='base'?current?.accounts:current?.experiments?.filter(a=>a.variant===state.variant)
  function draw(){
    ++serial
    const {kind,slots,group,metric}=state,forward=kind==='forward'
    if(selected()?.length!==3)state.variant='base'
    const rows=selected(),head=current?.head,busy=current?.busy
    const openRisk=!!node.querySelector('[data-tx-risk]')?.open
    const until=head?.day
    const error=current?.error
    const header=`<div class="row wrap mb"><div class="flex wrap">${choices()}${head?'<small>'+esc(head.start)+' 至 '+esc(until)+'</small>':''}</div>
      <div class="flex wrap">${pick('refresh','1','刷新',false)}${forward?'':pick('rebuild','1','重建历史',false)}</div></div>`
    const info=`${busy?'<div role="status" class="hint mb">后台正在核对'+(busy.kind==='historical'?'历史':'前瞻')+'数据，将自动刷新。'+(rows?'当前仍显示上一份完整记录。':'')+'</div>':''}
      ${error?'<div class="hint amber mb">'+esc(error)+' '+(rows?'保留上次完整结果。':'')+'</div>':''}
      ${current&&!current.scheduled?'<div class="hint amber mb">未启用宿主定时任务，无法自动积累前瞻记录。</div>':''}`
    if(!rows){
      node.innerHTML=header+info+`<section class="panel pad"><h2>${forward?'前瞻验证 · 尚无已发布记录':'三组策略对照 · 暂无已核验回测'}</h2>
        <p class="sm mt">${forward?'启用后从有完整输入的收盘日开始记录，不向过去补填前瞻业绩。':'请核对本地日线、P0、交易日历、涨跌停和停牌记录。可用“重建历史”重新计算。'}</p>
        <p class="sm mt">模拟独立记账，不读取个人持仓，也不发送委托。</p></section>${journal()}`
      bindJournal()
      return
    }
    const a=rows.find(x=>x.group===group),pair=current.paired
    const pending=head.gaps?.length||0
    const lab=current.experiments?.length&&typeof wdLabHeader==='function'
    const variant=lab?wdLabVariants.find(([id])=>id===(state.variant||'base'))?.[1]:''
    const labOpen=node.querySelector('[data-v-lab]')?.open||!!variant&&state.variant!=='base'&&!!state.variant
    const tradesOpen=node.querySelector('[data-v-trades]')?.open
    node.innerHTML=header+info+`<section class="panel pad wv-main">
     <div class="row wrap"><div class="flex wrap"><h2>三组策略对照</h2>${tag(forward?(pending?'含补算':current.weeks>=52?'已达复核周数':'积累中'):'历史回测','blue')}
     <span class="sm">${variant?variant+' · ':''}初始 100 万元 · 首仓 20% · 已完成 ${current.weeks} 周</span></div>
     <div class="flex wrap">${sub('slots',[[2,'两只持仓'],[3,'三只持仓']],slots)}${sub('metric',[['net','净值'],['dd','回撤']],metric)}</div></div>
     ${pending?'<p class="hint amber mt">缺席 '+pending+' 个交易日，含事后补算，仅作连续性核对，不能作为完整前瞻成绩。</p>':''}
     <div class="wv-grid"><div><div class="flex wrap">${groups.map(g=>pick('group',g,icon(g)+labels[g],group===g)).join('')}<small>单位 · ${metric==='dd'?'%':'万元'}</small></div>
     ${wdVCurves(rows,metric,group)}</div>${detail(a,group)}</div>
     <div class="wv-row wv-head">${['方案','期末资产','年化收益','最大回撤','平均仓位','平仓次数','减半次数'].map(t=>'<span>'+t+'</span>').join('')}</div>
     ${rows.map(r=>`<button class="wv-row ${r.group===group?'on':''}" data-v-group="${r.group}"><b>${icon(r.group)}${labels[r.group]}</b>
       <span>${money(r.nav/10000)} 万</span><span>${rate(r.cagr)}</span><span class="amber">${rate(r.dd)}</span><span>${rate(r.average_exposure)}</span><span>${r.closed}</span><span>${r.halves}</span></button>`).join('')}
     <div class="wv-note">${forward||until<'2026-12-11'?'满 52 个新观察周再复核。新规则不会自动写回个人交易设置。':'<b>历史反证 · 2018 至 2026-12-11 审计</b>　相邻五名内重排 100 次，日周联动年化中位数 '+(slots===2?'0.91%，60':'0.13%，50')+' 组盈利。此处曲线按本地数据重建，不能作为未来预期。'}</div>
    </section>
    ${sqLab(current,node.querySelector('[data-sq-lab]')?.open)}
    ${txRisk(a,forward,openRisk)}
    ${journal()}
    ${typeof lifeCompare==='function'?lifeCompare(current):''}
    ${lab?`<details class="panel pad gap wv-advanced" data-v-lab ${labOpen?'open':''}><summary>入场试验与压力测试 · ${variant}</summary>${wdLabHeader(current,state,sub)}</details>`:''}
    <div class="wv-pair gap"><section class="panel pad">
     <div class="row wrap"><h2>同一批买入 · 比较少亏与少赚</h2>${tag(num(pair.mature,0)+' 笔已到期')}</div>
     ${table(['退出方案','亏超 20%','盈利 ≥ 50%','净收益中位'],pair.groups.map(r=>`<tr><td class="left">${labels[r.group]}</td><td>${r.n?r.loss20:'—'}</td><td>${r.n?r.win50:'—'}</td><td>${rate(r.median)}</td></tr>`).join(''))}
     <p class="sm mt">独立趋势事件，26 周统一结算，另有 ${pair.pending} 笔未到期。与上方持仓数量无关。</p>
     ${pair.mature?'<p class="mt">日周联动相较基线，重亏 '+signed(pair.groups[2].loss20-pair.groups[0].loss20)+' 笔，大赢家 '+signed(pair.groups[2].win50-pair.groups[0].win50)+' 笔。</p>':''}
    </section>
    <section class="panel pad"><div class="row wrap"><h2>${labels[group]} · 最近模拟减仓</h2>${tag(a.opened+' 只持仓')}</div>
      ${a.recent.map(r=>`<div class="wv-event"><b>${esc(r.name||r.symbol)}</b><span>${esc(r.signal)} 确认 → ${esc(r.day)}</span><span>${reason(r.trigger)}</span><span>${num(r.qty,0)} 股</span></div>`).join('')||'<p class="sm gap">本组暂无提前减仓成交。</p>'}
      <p class="sm mt">现金 ${money(a.cash)} 元 · 累计费用 ${money(a.fees)} 元 · 待执行 ${a.pending_count} 笔${a.locked?' · 风险锁定':a.paused?' · 暂停开仓':''}</p>
    </section></div>
    <details class="panel pad gap wv-advanced" data-v-trades ${tradesOpen?'open':''}><summary>持有期与模拟流水 · ${labels[group]}</summary><div class="row wrap">
      ${sub('book',[['events','信号与成交'],['renewed','回补复核'],['trades','持有期'],['pending','待执行'],['paired','同笔对照']],state.book||'events')}</div>
      <div data-v-lines class="gap"></div></details>
    ${!forward&&until>='2026-12-11'?`<details class="panel pad gap"><summary>单笔反例 · 提前减仓后，重新走强能否补回？</summary>
    <p class="mt">历史审计 · 长川科技 2026-04-10 信号，04-13 买入，08-03 退出。两只持仓基线回报约 +85.96%，周线保护 +69.71%，日周联动 +58.20%。各账户实际投入不同。</p>
    <p class="mt">日周联动在 04-30 减半，05-15 再突破时 13 周已涨 66.23%。周线方案 06-01 减半，06-18 再突破时涨 113.74%。都超过验证设定的 50% 上限。选“回补复核”查看本地模拟记录，三组均不主动回补。</p></details>`:''}
    <details class="panel pad gap"><summary>规则、数据版本和研究边界</summary>
    <p class="mt">趋势首仓 20%，周期试仓 10%，总仓目标 80%，13 周涨幅上限 50%。按持续强度和市值排队，回撤 30% 暂停开仓、40% 锁定。自然增重，不追加。未成交卖款与名额不能提前使用。</p>
    <p class="mt">断头铡刀要求放量阴线实体至少 3%，从 5 / 10 / 20 日线上方收至三线下方。顶分型要求中心日放量创 20 日新高，右侧收盘确认。周线触高对照前 26 周，紧接周收低。放量为此前五日或十周日均量的 1.5 倍。每个趋势持有期最多减半一次。</p>
    <p class="mt">使用归档行情和复权等价份额，开盘撮合未模拟盘口排队和卖出冲击。历史输入可能修订。相同标的跨组仓位可不同，单笔回报不能直接相加。</p>
    <small>${esc(current.version)} · ${esc(current.engine)} · 行情 ${esc(head.signature.slice(0,16))} · 记录 ${esc(head.revision.slice(0,16))} · 发布 ${esc(head.created)}</small></details>`
    bindJournal()
    sqLedger(node,current,api,params)
    const trades=node.querySelector('[data-v-trades]')
    if(tradesOpen)lines()
    else trades.ontoggle=()=>{
      if(trades.open){
        trades.ontoggle=null
        lines()
      }
    }
  }
  const signed=n=>n===0?'不变，差 0':(n>0?'多 ':'少 ')+Math.abs(n)
  async function lines(){
    const el=node.querySelector('[data-v-lines]')
    if(!el||!current?.accounts)return
    const id=++serial,cursor=state.cursor||0,book=state.book||'events'
    el.textContent='正在核对流水…'
    try{
      const r=await api(`validation/events?${params()}&revision=${current.head.revision}&group=${state.group}&variant=${state.variant||'base'}&book=${book}&cursor=${cursor}`)
      if(!live()||id!==serial)return
      if(r.revision!==current.head.revision||r.cursor!==cursor)throw Error()
      const labels={watch:'仅观察',filled:'成交',deferred:'顺延',pending:'排队',rejected:'未成',superseded:'撤换',writeoff:'注销'}
      const action={review:'回补复核',buy:'买入',half:'减半',exit:'退出'}
      const paired=book==='paired',trades=book==='trades'
      const headings=paired?['股票','信号','买入','结算','现行','周线保护','日周联动','联动相对现行']:
        trades?['股票','买入','减仓','卖出','成本','盈亏','收益率','原因']:['股票','确认日','记录日','动作','状态','原因','股数','成交价','费用','剩余现金']
      const detail=r.items.map(t=>{
        const name=esc(t.name||t.symbol)
        const code=swingCode(t.symbol)?t.symbol:''
        const title=code&&canReplay(code)?`<button class="link" data-v-replay="${code}" data-event-day="${esc(t.signal)}">${name}</button>`:name
        const cols=paired?[esc(t.signal),esc(t.buy),esc(t.end),...groups.map(k=>rate(t.returns[k])),num((t.returns.C-t.returns.A)*100,2)+' 个百分点']:
          trades?[esc(t.buy),esc(t.half_day||'—'),esc(t.exit||'持有中'),money(t.cost),money(t.pnl),rate(t.ret),reason(t.reason)]:
          [esc(t.signal),esc(t.day),esc(action[t.action]||t.action),esc(labels[t.status]||t.status),reason(t.reason)+(t.action==='review'?'<small>13 周 '+rate(t.gain13)+'</small>':''),t.action==='review'?'—':num(t.qty,0),money(t.price),money(t.fee),money(t.cash)]
        return `<tr><td class="left">${title}<small>${esc(code)}</small></td>${cols.map(x=>'<td>'+x+'</td>').join('')}</tr>`
      })
      el.innerHTML=`<div class="row wrap"><small>${paired?'固定入场，各组同一笔信号':wdValidationGroups[state.group]+' · 独立模拟'} · 共 ${r.total} 条 · 可点股票进入逐日回放</small>
        <div class="flex">${cursor?pick('cursor',cursor-20,'上一页',false):''}${r.total>cursor+20?pick('cursor',cursor+20,'下一页',false):''}</div></div>`+
       (detail.length?table(headings,detail.join('')):'<p class="empty">当前条件下暂无记录。</p>')
      if(book==='renewed')el.insertAdjacentHTML('afterbegin','<div class="wv-note mb">仅记录模拟减半成交后的后续完整周。余仓有浮盈、强市再次符合趋势突破、通过回撤检查后，先列出涨幅超限的反例，首次通过涨幅限制时记一次回补复核。三组对照均未买回。个人账户还需开启追加，并核对仓位、现金和可成交条件。清仓后按新机会重新排队。</div>')
      if(book==='paired')el.insertAdjacentHTML('beforeend','<small>同一信号持有满 26 周才纳入。正差表示多赚或少亏，负差表示减仓有代价。未来表现仅用于复盘。</small>')
    }catch{if(live()&&id===serial)el.innerHTML='本次读取未成功，请刷新版本后重试。'}
  }
  async function refresh(rebuild=false){
    const t=++ticket
    ++serial
    clearTimeout(timer)
    if(!current)node.innerHTML='<div class="panel pad" role="status">正在读取策略验证…</div>'
    try{
      if(rebuild){
        node.querySelector('[data-v-rebuild]')?.setAttribute('disabled','')
        await api('validation/rebuild',{method:'POST',body:JSON.stringify({as_of:cut})})
      }
      if(t!==ticket||!live())return
      const r=await api('validation?'+params())
      if(t!==ticket||!live())return
      current=wdVCheck(r,state.slots,cut)
      trialData=null
      ++trialId
      if(current.busy)timer=setTimeout(()=>refresh(),5000)
      draw()
    }catch{
      if(t!==ticket||!live())return
      if(current)draw()
      else {node.innerHTML=choices()+journal();bindJournal()}
      node.insertAdjacentHTML('beforeend','<div class="hint amber mt">无法核对模拟记录，未改变任何真实持仓。'+pick('refresh',1,'重新读取',false)+'</div>')
    }
    if(!restored){ready();restored=true}
  }
  node.onclick=e=>{
    const b=e.target.closest('button')
    if(!b||!live())return
    const d=b.dataset
    if(d.txRetry!==undefined){trialData=null;return trialLoad()}
    if(['monitor','study','runs'].includes(d.txTab)){state.txSection=d.txTab;return trialLoad()}
    if(['A','B','S'].includes(d.txFilter)){state.txFilter=d.txFilter;return trialLoad()}
    if(d.vRefresh)return refresh()
    if(d.vRebuild)return refresh(true)
    if(d.vReplay)return replay(d.vReplay,d.eventDay)
    if(d.vCursor!=null){state.cursor=+d.vCursor;return lines()}
    if(d.vBook){state.book=d.vBook;state.cursor=0;return draw()}
    if(d.vKind||d.vSlots){
      current=null
      if(d.vKind)state.kind=d.vKind
      if(d.vSlots)state.slots=+d.vSlots
      state.cursor=0
      return refresh()
    }
    if(d.vVariant){state.variant=d.vVariant;state.cursor=0;return draw()}
    if(d.vGroup||d.vMetric){
      if(d.vGroup){state.group=d.vGroup;state.cursor=0}
      if(d.vMetric)state.metric=d.vMetric
      draw()
    }
  }
  refresh()
  return ()=>{closed=true;clearTimeout(timer);node.onclick=null}
}
const wdValidationCss=`
.tx-book,.tx-risk{font-size:13px;line-height:1.65}
.tx-book summary,.tx-risk summary{cursor:pointer}
.tx-names{font-size:12px;line-height:1.7;margin-block:8px;gap:4px 12px}
.tx-names .link{font-size:12px}
.tx-read{margin-top:14px}.tx-read>p,.tx-risk p{margin:8px 0}
.tx-run,.tx-order,.tx-stats{display:grid;align-items:baseline;gap:8px 16px;margin-top:8px}
.tx-run,.tx-order{border-top:var(--sep);padding-top:8px}
.tx-stats{grid-template-columns:repeat(4,minmax(0,1fr));padding:12px 14px;border-radius:6px;background:var(--canvas)}
.tx-stats small,.tx-stats b{display:block}
.tx-order{grid-template-columns:1.6fr 1fr 1fr;font-variant-numeric:tabular-nums;text-align:right}
.tx-order>span:first-child{text-align:left}
.tx-run{grid-template-columns:1.2fr 2fr 1.3fr}
.tx-one{border-top:var(--sep);padding:10px 0}
.tx-one summary{display:flex;gap:8px;justify-content:space-between}
.tx-one summary>span:last-child{margin-left:auto;color:var(--mut);white-space:nowrap}
.tx-one summary::before{content:'＋';color:var(--blue)}
.tx-one[open] summary::before{content:'−'}
.tx-one p{margin:7px 0;overflow-wrap:anywhere}
.tx-read small,.tx-read p,.tx-order>*,.tx-run>*{overflow-wrap:anywhere;min-width:0}
@container(max-width:720px){
 .tx-stats{grid-template-columns:repeat(2,minmax(0,1fr))}
 .tx-run{grid-template-columns:minmax(0,1fr);gap:3px}
 .tx-order{grid-template-columns:minmax(0,1.25fr) repeat(2,minmax(0,1fr));gap:4px;font-size:12px}
 .tx-risk,.tx-book{padding:12px}.tx-read .btn{padding-inline:8px}
}
.wv-advanced>summary{color:var(--blue);cursor:pointer;font-weight:550}
.wv-advanced[open]>summary{margin-bottom:14px}
.wv-advanced>.panel{border:0;padding:0}
.wv-main .btn.on,.wv-seg .btn.on,.wv-row.on{background:var(--tint);color:var(--blue)}
.wv-seg{display:inline-flex;padding:3px;gap:3px;border-radius:7px;border:1px solid var(--bd);background:var(--canvas);flex-wrap:wrap}
.wv-seg .btn{border:0;padding:5px 10px;background:transparent}
.wv-grid,.wv-pair,.wv-row,.wv-event{display:grid;align-items:center;gap:14px}
.wv-grid{grid-template-columns:minmax(0,2.8fr) minmax(264px,1fr);margin:18px 0}
.wv-pair{grid-template-columns:1fr 1.1fr;align-items:stretch}
.wv-pair>section,.wv-grid>*{min-width:0}
.wv-curves{display:block;width:100%;height:auto;margin-top:12px;font:12px var(--mono);fill:var(--mut)}
.wv-grid .btn{border:0;background:none}
.wv-blue,.wv-violet,.wv-amber{display:inline-block;height:4px;width:11px;border-radius:3px;margin:0 7px 2px 0}
.wv-blue{background:var(--blue)}.wv-violet{background:var(--violet)}.wv-amber{background:var(--amber)}
.wv-info,.wv-note{padding:12px 14px;border-radius:7px;font-size:12px;color:var(--mut);line-height:1.75}
.wv-info{border:1px solid var(--bd);background:var(--canvas)}
.wv-info p{margin:9px 0}.wv-note{background:var(--tint);margin-top:12px}.wv-note b{color:var(--blue)}
.wv-row{width:100%;grid-template-columns:1.35fr 1.2fr repeat(5,1fr);text-align:right;padding:12px;border-top:1px solid var(--bd);font:12px var(--mono)}
.wv-row b,.wv-row span:first-child{text-align:left;font-family:inherit}.wv-row:hover{background:var(--tint)}
.wv-head{background:var(--canvas);color:var(--mut);font-family:inherit}
.wv-event{grid-template-columns:1fr 2fr 1.35fr .9fr;margin-top:12px;padding:10px 0;border-top:1px solid var(--bd);color:var(--mut);font-size:12px}.wv-event b{color:var(--ink)}
.wv-event span:last-child{text-align:right}
[data-v-lines] small{display:block}
@media(max-width:1050px){.wv-grid,.wv-pair{grid-template-columns:minmax(0,1fr)}}
@media(max-width:720px){
.wv-main.panel,.wv-pair .panel{padding:12px}.wv-grid .flex{gap:2px;flex-wrap:wrap}
.wv-grid .btn,.wv-seg .btn{padding:5px 6px;font-size:11px}
.wv-row{grid-template-columns:1.2fr 1fr 1fr .68fr;gap:4px;font-size:11px;padding:10px 2px}
.wv-row span:nth-child(2),.wv-row span:nth-child(5),.wv-row span:nth-child(6),.wv-tick{display:none}
.wv-event{grid-template-columns:1fr 1.5fr;gap:6px}
.wv-curves{font-size:24px}.wv-row i{display:none}}
`
