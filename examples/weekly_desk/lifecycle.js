// The timeline is a public projection. Local reading and fill notes are merged only in the UI.
const lifeNames={
  shift:'股性转强',shift_held:'三周守稳',shift_lost:'跌回平台下',shift_shaken:'承接有波动',
  sustained:'持续强势',lifting:'强度提速',pair:'连续大阳',rush:'四周急涨',upper_volume:'放量长上影',
  excess:'涨幅超限',alert:'启动预警',trend:'趋势突破',eligible:'个股达标',top100:'综合前百',short:'优先十只',
  lost10:'失守十周',lost20:'失守二十周',recover:'收复十周',breakout:'过四周高',reset:'整理再突破'
}
function lifeEvents(rows){
  const key=(type,which='first')=>{
    const matches=rows.filter(x=>x.events.includes(type))
    const at=which==='first'?matches[0]:matches.at(-1)
    return at&&{day:at.day,type,label:lifeNames[type],rank:at.rank}
  }
  const start=key('eligible'),recent=key('eligible','last')
  return [key('alert'),key('trend'),start, start?.day!==recent?.day&&recent,key('top100'),key('short'),
    key('lost10','last'),key('lost20','last'),key('recover','last'),key('breakout','last'),key('reset','last'),
    key('sustained'),key('lifting'),key('pair','last'),key('rush','last'),key('upper_volume','last'),
    ...rows.flatMap(r=>r.events.filter(t=>['shift','shift_held','shift_lost','shift_shaken'].includes(t))
      .map(type=>({day:r.day,type,label:lifeNames[type],rank:r.rank})))]
    .filter(Boolean).sort((a,b)=>a.day.localeCompare(b.day))
}
function lifeMarkers(rows,through){
  const labels={shift:'转强',shift_held:'守稳',shift_lost:'跌回',shift_shaken:'波动',sustained:'强势',lifting:'提速',pair:'连阳',rush:'急涨',upper_volume:'上影',lost10:'破十',lost20:'破二十',top100:'前百',eligible:'达标',recover:'收复',short:'十只',reset:'再破',alert:'预警'}
  const list=lifeEvents(rows.filter(r=>r.day<=through)).filter(r=>labels[r.type])
  const markers=[]
  for(const x of list){
    const last=markers.at(-1)
    const distance=last?(Date.parse(x.day)-Date.parse(last.date))/86400000:Infinity
    const above=x.type.startsWith('lost')||x.type==='alert'
    if(distance===0){
      if(x.type==='lost20'&&last.label==='破十')last.label='破双线'
      if(x.type.startsWith('shift')&&!last.label.startsWith('破'))last.label=labels[x.type]
      if(x.type==='upper_volume'&&!last.label.startsWith('破'))last.label='上影'
      continue
    }
    markers.push({date:x.day,label:labels[x.type],above:distance<=14?!last.above:above})
  }
  return markers
}
function lifeMA(q,price){
  const {num,ret,ratio}=weeklyUI
  if(!(q?.ma20>0&&price>0))return '<span class="sm">二十周线资料不足</span>'
  const dir=!(q.ma20_prior>0)?'方向待补':q.ma20>q.ma20_prior?'上行':q.ma20<q.ma20_prior?'下行':'走平'
  return `<span class="life-ma">二十周线 <b>${num(q.ma20)}</b> · ${dir}　偏离 ${ret(ratio(price,q.ma20))}</span>`
}
function lifePressure(summary,k){
  const p=summary?.risk?.items?.find(x=>x.symbol===k)?.ma20_stress
  if(!p)return ''
  const {pct,num}=weeklyUI
  return p.below?'周收已低于二十周线，请查看持仓的退出条件。':
    '按现有股数回落到该线，估算少 '+num(p.loss)+' 元'+(p.weight==null?'':'，约占总资产 '+pct(p.weight,2,false))+'。折合原价 '+num(p.raw_line)+' 元，跳空可能扩大损失。'
}
function lifeRisk(ui,s,k){
  const stock=s.stocks[k],q=s.insights?.rows[k]
  const pressure=lifePressure(ui.summary,k)
  const intact=stock.close>0&&q?.ma20>0&&stock.close>=q.ma20
  const split=intact&&stock.close<stock.m10
  return `<div class="life-band"><span>十周线 <b>${weeklyUI.num(stock.m10)}</b></span>${lifeMA(q,stock.close)}
    <span>${split?'十周失守，中期仍守线。按持仓设置判断是否退出。':!intact&&q?.ma20&&stock.close?'二十周线失守，留意中期风险。':'按完整交易周确认'}</span>
    ${pressure?'<small>'+pressure+'</small>':''}</div>`
}
function validLife(s,k,x){
  if(!x||x.version!=='life-1'||x.symbol!==k||x.source_id!==s.source_id||x.day!==s.day||
    !Array.isArray(x.weeks)||!x.weeks.length||x.weeks.length>52||x.weeks.at(-1).day!==s.day||
    x.weeks.some((r,i)=>!swingValidDay(r.day)||r.day>s.day||i>0&&r.day<=x.weeks[i-1].day||
      !Array.isArray(r.events)||r.events.some(key=>!Object.hasOwn(lifeNames,key))||
      r.rank!=null&&(!Number.isSafeInteger(r.rank)||r.rank<1)))throw Error('周收或版本不一致')
  return x
}
function lifeRead(s,k,ctx){
  s.lifeRequests ||= new Map()
  if(!s.lifeRequests.has(k)){
    const task=ctx.api.extensionRequest('research.weekly-desk','lifecycle?as_of='+friday(s.day)+'&symbol='+k,
      {timeoutMs:180000,quiet:true}).then(r=>validLife(s,k,r.lifecycle))
    s.lifeRequests.set(k,task)
    task.catch(()=>s.lifeRequests.delete(k))
  }
  return s.lifeRequests.get(k)
}
function lifeSummary(info){
  const {btn,num}=weeklyUI
  const groups=new Map()
  for(const e of lifeEvents(info.weeks)){
    if(groups.has(e.day))groups.get(e.day).label+=' · '+e.label
    else groups.set(e.day,e)
  }
  const events=[...groups.values()]
  const legacy=info.weeks.filter(r=>['priority-1','priority-2'].includes(r.rank_version)).length
  const missing=info.weeks.length-info.archive_weeks
  const status=events.some(r=>r.type==='short')?'曾入优先十只':missing?'已归档周未入选，缺 '+missing+' 周':'未入优先十只'
  const history=info.milestones
  const dates=history?['trend','top100','short','breakout'].filter(key=>history[key]).map(key=>{
    const m=history[key]
    return '<p>'+lifeNames[key]+'　'+esc(m.first)+(m.latest!==m.first?' → '+esc(m.latest):'')+' · '+m.weeks+' 周</p>'
  }).join(''):''
  const visits=info.weeks.filter(r=>r.events.includes('trend')).length
  return `<div class="row wrap"><h3>关键节点　<small>近 ${info.weeks.length} 周 · 周收 / 名次</small></h3>${btn('lifeAt:'+info.day,'逐周复核','history','link')}</div>
    <div class="row wrap sm mt"><span>${visits} 次趋势突破　·　${status}</span><label><input type="checkbox" data-life-markers> 显示行情标记</label></div>
    ${dates?`<details class="mt" data-strength-history><summary>首次与最近出现 · ${history.best_rank?'最高 #'+history.best_rank:'暂无名次'}</summary>${dates}<small>只统计窗口内可核对的周，缺档不代表没上榜。</small></details>`:''}
    <div class="life-events">${events.reverse().map(x=>`<button data-a="lifeAt:${x.day}" class="${x.type.startsWith('lost')?'life-warn':''}"><span>${x.day}</span><b>${x.label}</b><small>${num(info.weeks.find(w=>w.day===x.day)?.close)}　${x.rank?'#'+x.rank:'—'}</small></button>`).join('')||'<small>暂无满足条件的节点</small>'}</div>
    <small>行情重建 · 名次有归档 ${info.archive_weeks}/${info.weeks.length} 周。${legacy?legacy+' 周为旧版排名，行业分算法不同。':''}达标只核对市场与价格，未计名额和现金。点日期查看当时信息。</small>`
}
function lifeMount(node,ctx,s,k,update,ui){
  let closed=false
  const run=()=>{
    node.innerHTML='<div role="status" class="sm">正在核对历次信号与归档…</div>'
    lifeRead(s,k,ctx).then(x=>{
      if(closed||!node.isConnected)return
      const fills=ui.canFollow?(ui.fills||[]).filter(r=>r.symbol===k&&r.day<=x.day&&r.day>=x.weeks[0].day):[]
      const trades=fills.slice(-6).map(r=>({date:r.day,label:r.side,above:r.side==='卖出'}))
      node.innerHTML=lifeSummary(x)+(fills.length?'<p class="sm mt">本次导入的个人成交 · '+trades.map(r=>esc(r.date+' '+r.label)).join('，')+'</p>':'')+lifeReasons()
      const pending=node.querySelector('[data-life-trace]')
      drMarketReview(pending,x)
      if(ui.inspectGap){ui.inspectGap=false;pending.open=true}
      const toggle=node.querySelector('[data-life-markers]')
      toggle.checked=!ui.hideLifeMarkers
      toggle.onchange=()=>{
        ui.hideLifeMarkers=!toggle.checked
        update([...(toggle.checked?lifeMarkers(x.weeks,x.day):[]),...trades])
      }
      toggle.onchange()
    }).catch(()=>{
      if(closed||!node.isConnected)return
      node.innerHTML='<small>信号资料不完整，原图仍可用。</small> <button class="link">重新读取</button>'
      node.querySelector('button').onclick=run
    })
  }
  run()
  return ()=>{closed=true}
}

function lifeReplay(node,target,ctx,s,k,start){
  const {num,ret,ratio,btn,tag}=weeklyUI
  const portal=target.ownerDocument.createElement('div')
  portal.style.height='100%'
  target.append(portal)
  let closed=false,chart,index,show
  Promise.all([lifeRead(s,k,ctx),ctx.api.extensionRequest('research.weekly-desk','timeline?as_of='+friday(s.day)+'&symbol='+k,{quiet:true,timeoutMs:120000})]).then(([info,tape])=>{
    if(closed||!node.isConnected)return
    if(tape.symbol!==k||tape.meta?.source_id!==s.source_id||tape.meta.day!==s.day)throw Error()
    const lookup=new Map(tape.weekly.map(w=>[w.as_of,w]))
    const rows=info.weeks.map(r=>({...r,w:lookup.get(r.day)}))
    if(rows.some(r=>!r.w||r.close!=null&&(!(r.w.bar?.[3]>0)||Math.abs(r.close-r.w.bar[3])>.005)))throw Error()
    node.innerHTML=`<div class="row wrap"><h2>${esc(s.stocks[k].name)} · 逐周复核</h2>${btn('endReplay','返回详情','back')}</div>
      <div class="life-slider"><button class="btn" data-step="-1">上一周</button><input aria-label="周线截止日期" type="range" min="0" max="${rows.length-1}"><button data-step="1" class="btn">下一周</button><button class="btn" data-step="4">后四周</button></div><div data-life-facts></div>`
    const input=node.querySelector('input')
    show=i=>{
      if(closed||!node.isConnected)return
      index=Math.max(0,Math.min(i,rows.length-1))
      const r=rows[index],w=r.w,p=w.bar?.[3],line=w.ma10
      input.value=index

      const m=weeklyUI.marketNames[r.market]?.[0]||'市场资料待补'
      const notes=r.events.map(t=>lifeNames[t])
      const verdict=!(p>0&&line>0)?'本周缺少价格或均线':p<line?'十周失守，查看趋势仓退出条件':r.events.includes('eligible')?'个股达标，仍需名额和现金':r.events.includes('reset')?'仅整理再突破试验':'观察'
      const foot=node.closest('main')?.querySelector('footer.foot')
      if(foot)foot.innerHTML='<span>'+r.day+' · 回放截止周 · 前复权</span>'
      node.querySelector('[data-life-facts]').innerHTML=`<div class="life-band"><b>${r.day} 周收　${num(p)}</b><span>十周线 ${num(line)}　${ret(ratio(p,line))}</span>${lifeMA(w,p)}${tag(esc(m))}<b>${verdict}</b></div><div class="sm mt">${r.archived?(r.rank?(['priority-1','priority-2'].includes(r.rank_version)?'旧版综合 #':'综合 #')+r.rank:'当周榜外')+' · '+(r.events.includes('short')?'入选':'未入')+'优先十只':'该周缺榜单归档'}　${notes.join(' · ')||'本周无新信号'}　13 周 ${ret(r.gain13)}　相对强度 ${num(r.rps,1)}　量比 ${num(r.volume_ratio)} ×</div>`
      for(const b of node.querySelectorAll('[data-step]'))b.disabled=+b.dataset.step>0?index===rows.length-1:index===0
      const options={mode:'detail',period:'weekly',symbol:k,asOf:r.day,expectedClose:p,visibleBars:52,markers:lifeMarkers(rows,r.day)}
      if(chart)chart.update(options)
      else chart=ctx.ui?.mountStockChart?.(portal,options)
      if(!chart)portal.textContent='请更新宿主图表'
    }
    input.oninput=()=>show(+input.value)
    for(const b of node.querySelectorAll('[data-step]'))b.onclick=()=>show(index+Number(b.dataset.step))
    show(rows.findIndex(r=>r.day===start))
  }).catch(()=>{if(node.isConnected&&!closed)node.innerHTML='回放数据不完整，请重新核对。'+btn('endReplay','返回详情','back')})
  return ()=>{closed=true;chart?.unmount()}
}

function lifeChanges(s,k){
  const ev=s.waves?.rows[k]?.events||{},now=(s.waves?.ends.length||0)-1
  const result=[]
  for(const key of ['lost10','lost20','shift_lost','shift_held','shift_shaken','shift','upper_volume','recover','eligible','alert','reset','sustained','lifting','pair','rush']){
    if(ev[key]?.includes(now)&&(key.startsWith('shift')||['lost10','lost20','recover'].includes(key)||!ev[key].some(t=>t>=now-4&&t<now)))result.push(lifeNames[key])
  }
  if(s.shortlist?.entered100?.includes(k))result.push('新进前百')
  return result
}
function lifeReading(ui,s){
  return ui.fresh&&s.shortlist.rotation_ready?s.shortlist.rotation.selected:s.shortlist.selected
}
function lifeRotationNote(s){
  const name=k=>esc(s.stocks[k]?.name||k)
  return (s.shortlist.rotation.changes.map(x=>name(x.removed)+' → '+name(x.added)).join('，')||'本周没有可替换位置')+
    ' · 仅让出前五内近四周重复席位，不改变关注和正式优先级。'
}
function lifeRotation(ui,s,compact=false){
  const v=s.shortlist
  if(!v)return ''
  const label=v.rotation_ready?'少看重复':'少看重复 · 待补历史'
  const active=!!ui.fresh&&!!v.rotation_ready
  const state=compact?`role="switch" aria-checked="${active}" title="减少前五中近四周重复出现的标的"`:`aria-pressed="${active}"`
  return `<div class="life-toggle"><button class="btn" data-a="freshList" ${state} ${v.rotation_ready?'':'disabled'}>${label}</button>
    ${active&&!compact?'<small>'+lifeRotationNote(s)+'</small>':''}</div>`
}
function lifeCompare(report){
  const {num,pct}=weeklyUI
  if(!report.paths?.length)return '<div class="sm">重建历史后可比较双均线和再入路径。</div>'
  const names={base:'首破十周',twenty:'全程守二十周',half20:'破十减半、破二十退出',recover13:'退出后 13 周收复优先',sold:'退出后 52 周突破优先'}
  return `<details class="panel pad mb life-paths"><summary>十周、二十周与卖后再入 · 同一入口的五条资金路径</summary>
    <p class="sm mt">固定原双路线，不提前保护。当前名额与历史或前瞻范围沿用上方选择，以下独立于其他入口。金额为相对首破十周的净差，单位万元。</p>
    ${weeklyUI.table(['方案','年化','最大回撤','亏超20%','赢≥50%','满仓天数','共同交易差','仅本组','仅原组','净差'],report.paths.map(r=>`<tr><td class="left">${names[r.variant]}</td><td>${pct(r.cagr,2)}</td><td>${pct(r.dd,2)}</td><td>${r.losses}</td><td>${r.winners}</td><td>${r.days_full}</td><td>${num(r.common/1e4)}</td><td>${num(r.extra/1e4)}</td><td>${num(r.dropped/1e4)}</td><td>${num(r.net/1e4)}</td></tr>`).join(''))}
    <small>净差＝同股同信号交易差＋仅本组盈亏−仅原组盈亏。期末未卖出按市值计。模拟用途，未修改正式卖出线。</small></details>`
}

function lifeReasons(){
  return `<details class="life-trace mt" data-life-trace><summary>查看逐周模拟路径</summary>
    <div class="row wrap mt"><small>核对模拟组合当周为何选入或错过</small><select aria-label="复核模拟名额" class="select"><option value="2">两只持仓</option><option value="3">三只持仓</option></select></div>
    <div data-reasons></div></details>`
}

function lifeBarrier(row,sim){
  const has=tag=>row.events.includes(tag)
  const status={owned:'组合已持有',pause:'回撤触发暂停开仓',full:'名额已满',cash:'可用现金不足',
    queue:'未入本次委托，顺位或额度待核对',pending_buy:'已排队，等待成交',pending_exit:'已触发退出',
    filled_buy:'买入成交',filled_exit:'卖出成交',rejected_buy:'委托未成交',deferred_exit:'卖出受限'}
  if(has('lost10'))return '十周线破位'
  if(has('recover')&&!has('trend'))return '收复，尚未确认趋势突破'
  if(!has('trend'))return has('alert')?'启动预警，待趋势确认':'未触发趋势突破'
  if(row.market!=='up')return '市场暂停趋势新增'
  if(has('excess'))return '13 周涨幅超过 50%'
  if(!has('eligible'))return '个股风险或资料待核对'
  return status[sim?.reason]||'个股达标，模拟账户待核对'
}

function lifeTrace(node,ctx,s,k,info){
  const select=node.querySelector('select'),out=node.querySelector('[data-reasons]')
  node.dataset.ready='1'
  let ticket=0
  async function refresh(){
    const id=++ticket
    const slots=Number(select.value)
    out.textContent='正在核对同日账本…'
    let rows=[]
    try{
      const r=await ctx.api.extensionRequest('research.weekly-desk','review-path?as_of='+friday(s.day)+'&symbol='+k+'&slots='+slots,{quiet:true,timeoutMs:120000})
      if(r.meta?.source_id===s.source_id&&r.symbol===k&&r.slots===slots&&Array.isArray(r.rows))rows=r.rows
    }catch{/* Missing historical account paths never imply a personal decision. */}
    if(id!==ticket||!node.isConnected)return
    const lookup=new Map(rows.map(r=>[r.day,r]))
    const choices=info.weeks.filter(r=>lookup.get(r.day)?.orders?.length||r.events.some(t=>['alert','trend','lost10','recover','short','top100'].includes(t))).reverse()
    out.innerHTML='<div class="life-reasons">'+(choices.map(r=>{
      const sim=lookup.get(r.day)
      const title=r.archived?(r.rank?'综合 #'+r.rank:'综合榜外')+' · '+(r.events.includes('short')?'入选优先十只':'未进十只'):'榜单归档缺失'
      const orders=(sim?.orders||[]).map(e=>{
        const action={buy:'买入',exit:'退出',half:'减半',review:'复核'}[e.action]||'委托'
        const status={pending:'待执行',filled:'成交',rejected:'未成交',deferred:'受限',watch:'观察'}[e.status]||'待核对'
        return esc(e.day)+' '+action+status
      })
      const reason=r.events.includes('eligible')&&!sim?'个股达标，暂无模拟记录':lifeBarrier(r,sim)
      return `<div class="life-record"><b>${r.day}　${reason}</b><small>${title}　${sim?sim.count+' / '+slots+' 只':'无同日账本'}</small>${orders.length?'<small>本周流水　'+orders.join(' · ')+'</small>':''}</div>`
    }).join('')||'<small>本窗口无匹配记录。</small>')+'</div><small>历史重建，个人当时是否看到、拒绝或成交均不能从模拟推断。</small>'
  }
  select.onchange=refresh
  refresh()
}

const wdLifeCss=`
.life-band{display:flex;align-items:center;gap:8px 20px;flex-wrap:wrap;border:1px solid var(--bd);border-radius:7px;background:var(--bg);margin:0 0 9px;padding:10px 15px;font-size:12px}
.life-band b{color:var(--blue);font-family:var(--mono)}
.life-ma b{color:var(--amber)}
.life-box{background:var(--bg);padding:15px 16px;border-bottom:1px solid var(--bd);min-width:0}
.life-box h3{font-size:14px}
.life-box small{font-weight:400}
.life-events{display:grid;gap:3px;margin:8px 0}
.life-events button,.life-reasons button,.life-record{background:var(--canvas);border-radius:4px;padding:6px 9px;text-align:left;display:grid;align-items:center;gap:5px;font-size:12px}
.life-events button{grid-template-columns:auto 1fr auto}
.life-events span{font-family:var(--mono);color:var(--mut);font-size:11px;margin-right:8px}
.life-events b,.life-reasons b,.life-trace summary,.life-paths summary{color:var(--blue);font-weight:500}
.life-events .life-warn b{color:var(--amber)}
.life-events button:hover,.life-reasons button:hover,.life-toggle button[aria-pressed=true]{background:var(--tint);color:var(--blue)}
.life-slider,.life-toggle{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.life-slider{margin:12px 0}
.life-slider input{flex:1;min-width:65px;accent-color:var(--blue)}
.life-reasons{display:grid;gap:4px;max-height:290px;overflow-y:auto;margin:9px 0}
.life-toggle small{flex:1 1 140px}
.life-trace summary,.life-paths summary{cursor:pointer}
.life-toggle .btn{padding:4px 8px;font-size:12px}
.wb-list .wb-row .clip{min-width:0}
@container(max-width:850px){.life-box{border:1px solid var(--bd);border-radius:8px}.life-events{grid-template-columns:repeat(auto-fit,minmax(215px,1fr))}.life-band{gap:6px 12px;padding:9px 11px}}
`

// Keep the ledger's execution dates separate from public eligibility estimates.
function lifeTradeReview(result,s){
  const rows=result.cycles||[]
  if(!rows.length)return ''
  const out=rows.slice(-30).reverse().map(c=>{
    const events=s.waves?.rows[c.symbol]?.events,dates=s.waves?.ends
    let next='观察期数据不足'
    if(events&&dates&&c.exit>=dates[0]){
      const again=events.recover.find(i=>dates[i]>c.exit)
      const confirm=events.eligible.find(i=>dates[i]>c.exit)
      next=(again!=null?dates[again]+' 收复十周线':'未见再次收复')+' · '+(confirm!=null?dates[confirm]+' 重新达标':'未见重新达标')
    }
    const state=c.next_entry?(c.next_exit?'再次离场 '+c.next_exit:'新持有期未结束'):'本文件未再买入'
    return `<tr><td class="left">${esc(s.stocks[c.symbol]?.name||c.symbol)}</td><td>${c.exit}</td><td>${next}</td><td>${c.next_entry||'—'}</td><td>${state}</td></tr>`
  })
  return '<details class="gap"><summary>卖早与再入复核 · 最近 '+out.length+' 笔已平仓</summary>'+
    weeklyUI.table(['标的','清仓日','清仓后公开条件','下次买入','后续成交'],out.join(''))+
    '<small>仅核对本次提供的流水，未导入不等于未交易。达标按默认市场及价格条件，不推断当时现金、阅读或主观决定。</small></details>'
}
