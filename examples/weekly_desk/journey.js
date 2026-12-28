// Only the selected stock loads this research projection. Every replay step
// owns its own round and uses the last week completed on or before that step.
const journeyLabels={start:'首次转强',dip:'首次回撤',recover:'收复前高',double:'低点翻倍',deep:'深度回撤',back:'再度收复',below:'跌回线下',lost:'再次失守'}
function journeyMarkers(row){
  return row.events.map(e=>({date:e.day,label:journeyLabels[e.kind],above:['dip','deep','below','lost'].includes(e.kind)}))
}
// Keep the original weekly and fill markers. All daily nodes stay on the strip
// even when the chart does not have room for another label.
function journeyOverlay(weekly,daily,width){
  const markers=weekly.slice()
  const spacing=width<540?42:12
  for(const point of daily.slice().reverse()){
    if(markers.some(m=>Math.abs(Date.parse(m.date)-Date.parse(point.date))<spacing*86400000))continue
    markers.push({...point,label:point.label.slice(-2)})
  }
  return markers
}
function journeyCheck(x,s,k,day,price){
  if(x?.symbol!==k||x.meta?.day!==s.day||x.meta?.source_id!==s.insights.source_id||
    !Array.isArray(x.days)||!x.days.length||x.days.at(-1).day!==day||
    (price!=null&&(x.days.at(-1).close==null||Math.abs(x.days.at(-1).close-price)>.005))||
    x.days.some((r,i)=>!swingValidDay(r.day)||i&&r.day<=x.days[i-1].day||
      r.rounds?.some(q=>['high_day','dip','deep','back','below','lost'].some(key=>q[key]&&(!swingValidDay(q[key])||q[key]>r.day)))||
      r.events.some(e=>!Object.hasOwn(journeyLabels,e.kind)||!swingValidDay(e.day)||e.day>r.day))||
    Object.keys(x.weeks).some(w=>!swingValidDay(w)||w>s.day))throw Error('走势与当前行情不一致')
  return x
}
function journeyEventLabel(e){
  return e.kind==='dip'&&e.number>1?'第'+e.number+'次回撤':journeyLabels[e.kind]
}
function journeyStrip(x,r){
  const visible=r.events.filter(e=>e.day>=x.days[0].day)
  const node=e=>'<button data-jump="'+e.day+'" aria-pressed="'+(e.day===r.day)+'"><i></i>'+journeyEventLabel(e)+'<small>'+e.day.slice(5)+'</small></button>'
  const log=visible.map(e=>'<button class="row link" data-jump="'+e.day+'"><span>'+e.day+'</span><span>'+journeyEventLabel(e)+'</span><span>'+weeklyUI.num(e.price)+' 元</span></button>').join('')
  return '<div class="jr-nodes">'+visible.slice(-6).map(node).join('')+'</div>'+
    (visible.length?'<details class="jr-log"><summary>全部节点 · '+visible.length+'</summary>'+log+'</details>':'')
}
function journeyEvidence(){
  return '<p>同样从高点回撤两成，比较此前已经翻倍与尚未翻倍的行情。</p>'+
    '<h3 class="mt">随后 60 个交易日内，再跌两成的比例</h3>'+
    [['翻倍前',13.98],['翻倍后',26.88]].map(([label,p],i)=>
      '<div class="jr-bar"><span>'+label+'</span><i style="width:'+p*3+'%;background:var(--'+(i?'amber':'action')+')"></i><b>'+p+'%</b></div>').join('')+
    '<div class="hint amber mt">翻倍后高出 12.90 个百分点。提醒复核，不触发卖出。</div>'+
    '<p class="sm mt">事后研究 · 截至 2026-12-18。按 120 日低点反弹三成时的固定低点判断翻倍。186 对同周、申万三级同行，匹配波动率、距 60 日线的偏离与回撤深度，以触及回撤两成当日的收盘为基准。两组收复前高的比例差异不明确。</p>'+
    '<p class="sm mt">样本有限，不能据此判断单只股票的概率。此统计不参与当日节点、排名或买卖判断。</p>'
}
function journeyPath(x,r,q){
  const prices=x.days.filter(a=>a.day>=q.high_day&&a.day<=(q.back||r.day)).map(a=>a.close)
  if(prices.length<2||prices.some(v=>!(v>0)))return '—'
  const lo=Math.min(...prices),spread=Math.max(...prices)-lo
  if(!spread)return '—'
  const points=prices.map((v,i)=>(2+i*90/(prices.length-1)).toFixed(1)+','+(23-19*(v-lo)/spread).toFixed(1))
  return '<svg aria-hidden="true" viewBox="0 0 94 26"><polyline fill="none" stroke="var(--'+(q.back?'action':'amber')+')" stroke-width="1.8" points="'+points.join(' ')+'"/></svg>'
}
function journeyRounds(x,r){
  if(!r.rounds?.length)return ''
  const jump=(day,text)=>!day?'—':day<x.days[0].day?text:'<button class="link" data-jump="'+day+'">'+text+'</button>'
  const items=r.rounds.map(q=>{
    const status=!q.back?(q.deep?'深度回撤':'未收复'):q.lost?'再次失守':q.below?'曾跌回线下':q.gap?'有缺价':q.held?'守稳 20 日':q.back===r.day?'当日收复':'跟踪中'
    const date=q.lost||q.below||q.deep||q.back||q.dip
    return '<div class="jr-round"><span>'+jump(q.dip,q.number+' · '+q.dip.slice(5))+'</span><span>'+journeyPath(x,r,q)+'</span>'+
      '<span>'+weeklyUI.ret(q.worst,2)+'</span><span>'+jump(q.back,q.back?.slice(5))+'</span><span>'+(q.back?'':'已过 ')+q.duration+' 日</span>'+
      '<span class="'+(!q.back||q.below?'amber':'quiet')+'">'+jump(date,status)+'</span></div>'
  })
  return '<div class="jr-rounds"><div class="row"><b>历次回撤与修复</b><small>最近 '+items.length+' 次 · 从首次跌一成计时</small></div>'+
    '<div class="jr-round quiet"><span>首次跌一成</span><span>走势</span><span>最大回撤</span><span>收复日期</span><span>修复用时</span><span>后续表现</span></div>'+items.join('')+'</div>'
}
// Merge the optional observation only after checking the chart and weekly source.
// Replay rows carry the facts visible at their own close, never a later failure.
function journeyRepairs(reply,x){
  if(!reply?.meta||reply.symbol!==x.symbol||reply.meta.source_id!==x.meta.source_id||
    reply.meta.day!==x.meta.day||reply.through!==x.days.at(-1).day)return
  const index=new Map(x.days.map((r,i)=>[r.day,i]))
  for(const r of x.days){
    const f=reply.repairs?.[r.day]
    if(!f||![f.day,f.week,f.origin].every(swingValidDay)||f.origin>=f.day||f.week>=f.day||
      !index.has(f.day)||r.day<f.day||index.get(r.day)-index.get(f.day)>3||
      ![f.level,f.low,f.close,f.market,f.buffer].every(Number.isFinite)||f.market<.01||
      f.low<=0||f.buffer<=0||f.low>=f.level-f.buffer||f.close<=f.level||
      Math.abs(x.days[index.get(f.day)].close-f.close)>.005||
      f.lost&&(!swingValidDay(f.lost)||f.lost<=f.day||f.lost>r.day||!index.has(f.lost)||x.days[index.get(f.lost)].close>=f.level))continue
    r.repair=f
  }
}
function journeyRepairNote(r,detail){
  const f=r.repair
  if(!f)return ''
  const {num,ret}=weeklyUI
  const title=f.lost?'收回后曾再度失守':'跌破后收回 40 日前低'
  const text=f.lost?f.lost.slice(5)+' 收盘又跌破 '+num(f.level)+' 元。':
    '盘中跌至 '+num(f.low)+' 元，收盘站回 '+num(f.level)+' 元上方。'
  const header='<span class="row"><b>'+title+'</b><small>'+f.day.slice(5)+'</small></span>'
  if(detail)return '<button class="jr-repair'+(f.lost?' jr-lost':'')+'" data-repair="'+(f.lost||f.day)+'">'+
    header+text+'<span class="row"><span>当日市场普涨</span><strong>在日 K 上看 →</strong></span></button>'
  return '<div class="jr-repair'+(f.lost?' jr-lost':'')+'">'+header+
    '<span>'+f.origin.slice(5)+' 前低 '+num(f.level)+' 元</span><span>'+f.day.slice(5)+' 最低 '+num(f.low)+' 元，收盘 '+num(f.close)+' 元</span>'+
    '<span>市场普涨 · 涨跌中位数 '+ret(f.market,2)+'</span>'+
    (f.lost?text:'<b>关注收盘能否守住 '+num(f.level)+' 元</b>')+
    '<details><summary>为什么标在这里？</summary>'+f.week+' 入榜后十个交易日内，跌破此前 40 日最低价超过 '+num(f.buffer)+' 元后收回。缓冲取此前 20 日 ATR14 中位数的四分之一，市场涨跌中位数至少 +1%。仅作观察，价格为前复权。</details></div>'
}
function journeyRepairChart(f){
  const markers=[{date:f.origin,label:'前低',above:false},{date:f.day,label:'跌破收回',above:true}]
  if(f.lost)markers.push({date:f.lost,label:'失守',above:false})
  return {visibleBars:44,support:{date:f.day,value:f.level},markers}
}
function journeyReview(r,w,detail){
  const {num,ret,pct,ratio}=weeklyUI,q=r.rounds?.at(-1),ma=w?.ma10,p=r.close
  const gap=ratio(p,ma),ref=q?.high||ma
  const status=r.priority?(r.draw<=-.2?'翻倍后回撤达到两成':'深度回撤后尚未收复'):
    r.reclaimed?'已收复，继续看能否守住':r.state
  const price=q?.high??r.peak
  const next=!p?'当日缺少有效收盘，暂不判断。':
    r.priority&&ma?'周收能否'+(p<ma?'收回':'守住')+'十周线 '+num(ma)+' 元。':
    r.reclaimed?'下一次收盘看能否守住 '+num(r.reclaimed)+' 元。':
    price&&p<price?'收盘能否重新站上 '+num(price)+' 元。':
    ma?'下次周收核对十周线 '+num(ma)+' 元。':'等待完整周线。'
  const link=r.priority?'<button class="link" data-a="jrEvidence">为什么优先复核？</button>':''
  return '<div class="jr-brief'+(r.priority?' jr-urgent':'')+'">'+
    '<div class="row"><h3>'+esc(status)+'</h3><small>'+r.day+' · 日收 '+num(p)+'</small></div>'+
    (r.priority?'<p>优先复核 · 第 '+q.number+' 次回撤，'+q.deep.slice(5)+' 触及两成，前高 '+num(q.high)+' 元。</p>':'')+
    (r.reclaimed?'<p>从回撤一成算起用 '+q.duration+' 个交易日收复 '+num(r.reclaimed)+' 元。'+(q.deep?'距触及两成 '+r.elapsed+' 日。':'')+'</p>':'')+
    '<div class="jr-next"><b>走势复核</b>　'+next+
      (gap>=.30?' 高出十周线 '+pct(gap,1,false)+'，追高风险较大。':gap<0?' 低于十周线，留意周收风险。':'')+'</div>'+journeyRepairNote(r,detail)+link+'</div>'+
    (r.episode?journeyPhase(r.episode,r.day,p,false,true):r.incomplete?'<small>本轮有缺价，仅按可见收盘统计。</small>':'')+
    (r.gain!=null?'<div class="jr-two"><div><small>首次转强以来</small><b>'+ret(r.gain,2)+'</b><small>'+r.events[0].day.slice(5)+' · '+num(r.events[0].price)+' 元</small></div>'+
      '<div><small>'+(q?(ref>p?'回到前高还需涨':'回到原前高'):'回到十周线')+'</small><b>'+pct(ratio(ref,p),2)+'</b><small>'+num(p)+' → '+num(ref)+' 元</small></div></div>'+
      '<div class="row"><span>距本轮最高收盘</span>'+ret(r.draw,2)+'</div>'+
      (q?'<div class="row"><span>若回到十周线</span>'+ret(ratio(ma,p),2)+'</div>':'')+
      '<small>按当前价格测算，不代表持仓收益。</small>':'<small>近 240 个交易日暂无可确认的本轮起点。</small>')
}
function journeyPeers(w,week,k,s){
  const {ret}=weeklyUI
  const name=(symbol,dated)=>esc(dated||s?.stocks[symbol]?.name||symbol)
  const peer=p=>{
    const label=name(p.symbol,p.name)
    return p.symbol!==k&&s?.stocks[p.symbol]?
      '<button class="link" data-a="jrPeer:'+esc(p.symbol)+'">'+label+'</button>':label
  }
  const old=w?.old?'<small>四周前领涨 · '+name(w.old,w.old_name)+(w.old===w.leaders[0].symbol?'，仍居首位':'')+'</small>':''
  return '<div class="row jr-head"><b>同行对比</b><small>'+(week||'—')+' · 13 周涨幅</small></div>'+
    (w?.rank?'<div class="row"><span>'+esc(w.sector)+'</span><b>第 '+w.rank+' / '+w.count+' 名</b></div>'+
      w.leaders.map((p,i)=>'<div class="row '+(p.symbol===k?'blue':'')+'"><span>'+(i+1)+'　'+peer(p)+'</span>'+ret(p.gain,2)+'</div>').join('')+old+
      (w.count<5?'<small>同行样本较少</small>':''):'<small>缺少同期行业或可比收盘。</small>')
}
function journeyFacts(x,r,k,s){
  const {pct}=weeklyUI
  const week=Object.keys(x.weeks).filter(w=>w<=r.day).sort().at(-1)
  const w=x.weeks[week]
  const change=(label,key)=>'<div class="row"><span>'+label+'</span><b>'+[r.before,r.now].map(a=>pct(a?.[key],2,false)).join('　→　')+'</b></div>'
  const traits=change('最大回撤','draw')+change('三日修复率','repair')+
    '<details><summary>怎么算的？</summary>收盘较 120 日最低收盘首次反弹三成，记为转强。每轮跟踪 240 个交易日，按本轮最高收盘每次回撤一成时固定前高，收回后重新计次。翻倍后回撤两成且未收复时提示优先复核。收复后跟踪 20 日，收盘跌回前高下方单列，低于前高九成标记再次失守。最大回撤按收盘计算。下跌后三日收回跌前价格算修复，只统计已走满三日的下跌。'+
    (r.now?'近段修复 '+r.now.repaired+' / '+r.now.drops+' 次。':'')+'资料不足显示 —。仅供研究，不改变原有交易规则。</details>'
  const review=journeyReview(r,w,!!s)
  if(s){
    const n=r.rounds?.at(-1)?.number
    return vwHistory(x,r)+vwFold('本轮回撤与修复',n?'本轮共 '+n+' 次':'查看依据',
      '<div class="jr-facts">'+review+'</div>','data-vw-rounds')+
      vwFold('回撤与修复速度','前 20 日 → 近 20 日',traits)
  }
  return '<section class="jr-facts">'+review+
    '<div class="row jr-head"><b>股性变化</b><small>前 20 日　→　近 20 日</small></div>'+
    traits+journeyPeers(w,week,k,s)+'</section>'
}
function journeyAttach(root,ctx,s,k,ui,update,open){
  const slot=root.querySelector('[data-journey]'),facts=root.querySelector('[data-journey-facts]')
  let weekly=[],daily=[],closed=false
  let width=slot.clientWidth
  const paint=()=>update(journeyOverlay(weekly,ui.hideLifeMarkers?[]:daily,width))
  const Resize=slot.ownerDocument.defaultView.ResizeObserver
  const resize=Resize&&new Resize(()=>{
    const next=slot.clientWidth
    if(!closed&&(next<540)!==(width<540)){width=next;paint()}
  })
  resize?.observe(slot)
  const stop=lifeMount(root.querySelector('[data-life]'),ctx,s,k,markers=>{weekly=markers;paint()},ui)
  const live=ui.live&&wdTracking(ui.tape,s,k)
  const day=live?.day||s.day,asOf=day>s.day?day:friday(s.day)
  ptMount(root.querySelector('[data-pt-detail]'),ctx,s,day,k,(_,anchor)=>open(anchor),'详情')
  async function read(){
    slot.innerHTML='<small>正在核对转强、回撤与修复…</small>'
    vwJourney(root,ui,s,k,null,'正在核对…')
    try{
      const request=path=>ctx.api.extensionRequest('research.weekly-desk',path+'?as_of='+asOf+'&through='+day+'&symbol='+k,{timeoutMs:120000,quiet:true})
      const repair=request('daily-repair').catch(()=>null)
      const reply=await request('journey')
      if(closed||!slot.isConnected)return
      if(reply.unavailable){
        vwJourney(root,ui,s,k,null,reply.reason==='archive_pending'?'日线归档待同步':'当日走势资料不足')
        slot.innerHTML=reply.reason==='archive_pending'
          ?'<small>当日研究数据尚未同步，切回周收可查看已完成周的走势。</small>'
          :'<small>截止日行情尚未齐备，请回看周收或更新后重试。</small>'
        return
      }
      const x=journeyCheck(reply,s,k,day,live?.close??s.stocks[k].close),r=x.days.at(-1)
      facts.innerHTML=journeyFacts(x,r,k,s)
      vwJourney(root,ui,s,k,x)
      slot.innerHTML=journeyRounds(x,r)+'<div class="row"><b>走势回放</b><small>点节点看当日</small><button class="link" data-jump="'+day+'">逐日查看</button></div>'+journeyStrip(x,r)
      facts.onclick=slot.onclick=e=>{
        const at=e.target.closest('[data-jump]')?.dataset.jump
        if(at)open({journey:x,at})
      }
      repair.then(data=>{
        if(closed||!slot.isConnected)return
        journeyRepairs(data,x)
        if(r.repair){
          const target=root.querySelector('[data-vw-repair]')
          target.innerHTML=journeyRepairNote(r,true)
          target.onclick=e=>{
            const at=e.target.closest('[data-repair]')?.dataset.repair
            if(at)open({journey:x,at})
          }
        }
        const past=x.days.filter(d=>d.repair?.day===d.day&&d.day!==r.repair?.day)
        if(past.length)slot.insertAdjacentHTML('beforeend','<details class="jr-log"><summary>前低收回记录 · '+past.length+'</summary>'+
          past.reverse().map(d=>'<button class="row link" data-jump="'+d.day+'">'+d.day+' · 收回 40 日前低　查看日 K</button>').join('')+'</details>')
      })
      daily=journeyMarkers(r)
      paint()
    }catch{
      if(closed||!slot.isConnected)return
      vwJourney(root,ui,s,k,null,'走势待核对')
      facts.insertAdjacentHTML('beforeend',' <button class="link">重试</button>')
      facts.querySelector('button').onclick=read
      slot.innerHTML='<small>走势暂未核对，原图仍可用。</small> <button class="link">重试</button>'
      slot.querySelector('button').onclick=read
    }
  }
  read()
  return ()=>{closed=true;resize?.disconnect();stop()}
}
function journeyReplay(body,target,ctx,k,anchor,hideMarkers){
  const {at}=anchor
  let x=anchor.journey,days=x.days
  const previousHeight=target.style.height
  const host=target.ownerDocument.createElement('div')
  host.style.height='100%'
  target.replaceChildren(host)
  body.innerHTML='<section class="jr-replay"><div class="row wrap vw-top">'+weeklyUI.btn('endReplay',anchor.fromList?'返回本周观察':'返回'+(anchor.origin||'详情'),'back')+
    '<h2 data-jr-title></h2><div class="flex wrap"><small>仅显示当日可见信息</small>'+
    '<button type="button" class="btn" data-overlay-toggle hidden></button></div></div>'+
    '<div class="vw-shell vw-wide"><div class="panel vw-center"><div class="chartwrap"><slot name="native-chart"></slot></div>'+
    '<div class="jr-track"><div data-steps></div><div class="jr-slider"><button class="btn" data-step="-1">前一天</button>'+
    '<input type="range" aria-label="走势回放日期" min="0" max="'+(days.length-1)+'"><button class="btn" data-step="1">后一天</button>'+
    '<button class="link" data-step="last">回到最新</button></div></div></div>'+
    '<aside class="panel vw-right"><div class="vw-pane" data-journey-facts></div></aside></div></section>'
  const box=body.querySelector('.jr-replay'),slider=box.querySelector('input')
  const footer=body.parentElement.querySelector('.foot')
  if(footer)footer.hidden=true
  let chart,options,overlayHidden
  const toggle=box.querySelector('[data-overlay-toggle]')
  function updateChart(){
    if(!options)return
    const opts=overlayHidden&&!toggle.hidden?
      {...options,markers:[],pattern:undefined,support:undefined}:options
    if(chart)chart.update(opts)
    else chart=ctx.ui?.mountStockChart?.(host,opts)
    if(!chart)host.textContent='请更新主程序以启用内嵌行情图'
  }
  ptVisibility(toggle,'overlay','标注',hidden=>{
    overlayHidden=hidden
    updateChart()
  })
  function paint(i){
    const r=days[i]
    if(!r)return
    slider.value=i
    const w=Object.keys(x.weeks).filter(d=>d<=r.day).sort().at(-1)
    box.querySelector('[data-jr-title]').textContent=(x.weeks[w]?.name||anchor.name||k)+' · 走势回放'
    box.querySelector('[data-steps]').innerHTML=journeyRounds(x,r)+'<b>'+r.day+' · 前复权</b>'+journeyStrip(x,r)
    box.querySelector('[data-journey-facts]').innerHTML=x.preview?
      '<section class="jr-facts">'+journeyRepairNote(r,false)+'<small data-jr-loading>正在核对完整走势和同行…</small></section>':journeyFacts(x,r,k)
    for(const b of box.querySelectorAll('[data-step]'))b.disabled=b.dataset.step==='-1'?i===0:i===days.length-1
    const opts={mode:'detail',symbol:k,period:'daily',asOf:r.day,visibleBars:110,
      expectedClose:r.close??undefined,level:r.rounds?.at(-1)?.high,markers:hideMarkers?[]:journeyMarkers(r)}
    const pattern=anchor.pattern&&r.day>=anchor.pattern.day?anchor.pattern:null
    const focused=!!(pattern||r.repair)
    box.classList.toggle('jr-focus',focused)
    target.style.height=focused?'100%':previousHeight
    if(focused){
      delete opts.level
      const rounds=box.querySelector('.jr-rounds')
      if(rounds)rounds.outerHTML='<details class="jr-log"><summary>历次回撤与修复</summary>'+rounds.outerHTML+'</details>'
      let caption
      if(pattern){
        const chart=ptChart(pattern,days,i)
        Object.assign(opts,chart.options)
        box.querySelector('[data-journey-facts]').insertAdjacentHTML('afterbegin',ptProof(pattern,chart))
        caption='<b>'+chart.source+' · '+chart.title+'</b>　'+pattern.day+' 确认　'+chart.label+' '+weeklyUI.num(pattern.level)+
          (chart.lost?'　'+chart.lost.day.slice(5)+' 失守':'')
      }else{
        Object.assign(opts,journeyRepairChart(r.repair))
        caption='<b>40 日前低 '+weeklyUI.num(r.repair.level)+'</b>　'+r.repair.day.slice(5)+' 跌破后收回'+(r.repair.lost?'　'+r.repair.lost.slice(5)+' 再次失守':'')
      }
      box.querySelector('[data-steps]').insertAdjacentHTML('afterbegin','<div class="jr-key">'+caption+'</div>')
    }
    toggle.hidden=!focused
    options=opts
    updateChart()
  }
  slider.oninput=()=>paint(+slider.value)
  box.onclick=e=>{
    const a=e.target.closest('button')?.dataset
    if(a?.jump)paint(days.findIndex(r=>r.day===a.jump))
    if(a?.step)paint(a.step==='last'?days.length-1:+slider.value+Number(a.step))
  }
  paint(days.findIndex(r=>r.day===at))
  if(box.classList.contains('jr-focus')){
    box.ownerDocument.defaultView.requestAnimationFrame(()=>{
      if(box.isConnected)box.scrollIntoView({block:'start',behavior:'instant'})
    })
  }
  if(x.preview)anchor.load().then(full=>{
    if(!box.isConnected)return
    const current=days[+slider.value].day
    const index=full.days.findIndex(row=>row.day===current)
    if(index<0)throw Error('日期已变动')
    anchor.journey=x=full
    days=x.days
    slider.max=days.length-1
    paint(index)
  }).catch(()=>{
    const label=box.querySelector('[data-jr-loading]')
    if(label)label.textContent='完整走势暂未核对，保留本次日线复核。'
  })
  return ()=>{target.style.height=previousHeight;if(footer)footer.hidden=false;chart?.unmount()}
}

// The batch is limited to the visible page. The original selection, ranks,
// pagination and scoring data are never mutated by this view-only filter.
const journeyBatches=new WeakMap()
function journeySummary(ctx,s,day,keys){
  let cache=journeyBatches.get(s)
  if(!cache){cache=new Map();journeyBatches.set(s,cache)}
  const query=new URLSearchParams({as_of:day>s.day?day:friday(s.day),through:day})
  for(const k of [...keys].sort())query.append('symbols',k)
  const url='journey-summary?'+query
  if(!cache.has(url)){
    if(cache.size>=16)cache.delete(cache.keys().next().value)
    const pending=ctx.api.extensionRequest('research.weekly-desk',url,{timeoutMs:120000,quiet:true}).then(x=>{
      if(x.unavailable&&x.reason==='archive_pending')return null
      if(x.unavailable||x.meta?.day!==s.day||x.meta.source_id!==s.insights.source_id||
        x.through!==day||!x.flags||keys.some(k=>!Object.hasOwn(x.flags,k)))throw Error('复核日期不一致')
      if(x.episodes){
        return Object.fromEntries(keys.map(k=>[k,{...x.flags[k],episode:x.episodes[k]}]))
      }
      return x.flags
    })
    cache.set(url,pending)
    const forget=()=>{if(cache.get(url)===pending)cache.delete(url)}
    pending.then(flags=>{if(!flags)forget()},forget)
  }
  return cache.get(url)
}
function journeyQuotes(s,ui,keys,rail){
  // Follow the quotes actually shown. A tape from another week may be present
  // on the device even though no item has a matching daily close.
  const quotes=keys.map(k=>(!rail||ui.live)&&wdTracking(ui.tape,s,k))
  const day=quotes.find(q=>q?.day)?.day||s.day
  const prices=keys.map((k,i)=>day===s.day?s.stocks[k]?.close:
    quotes[i]?.day===day?quotes[i].close:null)
  return {day,prices}
}
// At most one expensive batch is active per weekly model. Once it
// settles, skip any queued pages the reader has already left.
const journeyQueues=new WeakMap()
function journeyVisible(s,alive,read){
  const prior=journeyQueues.get(s)||Promise.resolve()
  const pending=prior.then(()=>alive()?read():null)
  const settle=pending.then(()=>{},()=>{})
  journeyQueues.set(s,settle)
  settle.then(()=>{if(journeyQueues.get(s)===settle)journeyQueues.delete(s)})
  return pending
}
function journeyList(root,ctx,ui,s,rail=false){
  const panel=root.querySelector(rail?'.vw-codes':'.wm-card')
  if(!panel||!s?.insights)return
  const rows=Array.from(panel.querySelectorAll(rail?'button[data-a^="vwPick:"]':'.recap-row[data-source],.wm-row[data-a^="midStock:"]'))
  const keys=rows.map(row=>row.dataset.a.split(':')[1])
  const slot=panel.querySelector('[data-jr-review]')
  if(!rail&&!slot)return
  const {day,prices}=journeyQuotes(s,ui,keys,rail)
  const signature=[day,ui.recap,rows[0]?.dataset.a,keys.join(',')].join('/')
  if(slot){slot.replaceChildren();slot.hidden=true;slot.onclick=null}
  if(!keys.length||keys.length>10)return
  const alive=()=>panel.isConnected&&rows.every(row=>row.isConnected)
  journeyVisible(s,alive,()=>journeySummary(ctx,s,day,keys)).then(flags=>{
    if(!alive())return
    if(!flags){
      rows.forEach(row=>{row.classList.remove('jr-away','jr-priority');row.querySelector('.jr-pin')?.remove()})
      if(slot){
        slot.hidden=false
        slot.innerHTML='<small>当日研究数据尚未同步，暂不标记回撤风险。</small><button class="link">重试</button>'
        slot.onclick=()=>journeyList(root,ctx,ui,s)
      }
      return
    }
    let missing=0
    const matches=keys.map((k,i)=>{
      const item=flags[k]
      if(!Number.isFinite(prices[i])||!Number.isFinite(item.close)||
          Math.abs(prices[i]-item.close)>.005||typeof item.priority!=='boolean'){
        missing++;return false
      }
      if(!rail&&item.episode&&journeyEpisodeValid(item.episode,day)){
        let map=journeyEpisodes.get(s)
        if(!map){map=new Map();journeyEpisodes.set(s,map)}
        map.set(k,{day,close:item.close,episode:item.episode})
        const place=panel.querySelector('[data-pc-phase="'+k+'"]')
        if(place)place.innerHTML=journeyPhase(item.episode,day,item.close,s.stocks[k]?.accelerated)
      }
      return item.priority
    })
    const count=matches.filter(Boolean).length
    for(const [i,row] of rows.entries()){
      row.classList.toggle('jr-priority',matches[i])
      row.querySelector('.jr-pin')?.remove()
      if(matches[i])row.querySelector('b')?.insertAdjacentHTML('afterend',
        '<span class="jr-pin amber" title="翻倍后触及两成回撤，尚未收复前高" aria-label="优先复核">●</span>')
    }
    if(!slot)return
    function paint(filtered){
      rows.forEach((row,i)=>row.classList.toggle('jr-away',filtered&&!matches[i]))
      slot.hidden=!count&&!missing
      slot.innerHTML='<div class="flex wrap"><b class="amber">优先复核 · '+count+' 只</b>'+
        '<span>翻倍后回撤触及两成，尚未收复前高</span><small>'+day+' · 本页 '+keys.length+' 只'+
        (missing?' · '+missing+' 只资料不足':'')+'</small></div>'+
        (count?'<button class="btn" aria-pressed="'+filtered+'">'+(filtered?'恢复原榜':'只看待复核')+'</button>':'')
      slot.onclick=e=>{
        if(!e.target.closest('button'))return
        ui.jrFilter=filtered?'':signature
        paint(!filtered)
        if(ui.cw)cwCaptureVisible(root,ui,s)
      }
    }
    paint(!!count&&ui.jrFilter===signature)
  }).catch(()=>{
    if(!alive()||!slot)return
    rows.forEach(row=>row.classList.remove('jr-away'))
    slot.hidden=false
    slot.innerHTML='<small>本页回撤数据待核对，保留原名单。</small><button class="link">重试</button>'
    slot.onclick=()=>journeyList(root,ctx,ui,s)
  })
}

// One scan covers all still-active weekly picks, even if a newer list has
// displaced them. Keep the two outcomes separate from the drawdown filter.
const repairRequests=new WeakMap()
function repairGroups(reply,s,day){
  if(reply?.unavailable||reply?.meta?.day!==s.day||reply.meta.source_id!==s.insights.source_id||
    reply.through!==day||!reply.revision||s.shortlist&&reply.revision!==s.shortlist.revision||
    !reply.items||Array.isArray(reply.items)||typeof reply.items!=='object')throw Error('前低复核来源不一致')
  const groups=[[],[]]
  for(const [symbol,item] of Object.entries(reply.items)){
    const f=item?.repairs?.[day],stock=s.stocks[symbol]
    if(!swingCode(symbol)||!stock||!Number.isFinite(item.close)||
      day===s.day&&Math.abs(item.close-stock.close)>.005||
      !f||!swingValidDay(f.day)||f.day>day||!swingValidDay(f.week)||f.week>=f.day||
      f.lost&&(!swingValidDay(f.lost)||f.lost<=f.day||f.lost>day))throw Error('前低复核日期不一致')
    groups[f.lost?1:0].push({symbol,name:stock.name||symbol,at:f.lost||f.day,week:f.week})
  }
  for(const group of groups)group.sort((a,b)=>b.at.localeCompare(a.at)||a.symbol.localeCompare(b.symbol))
  return groups
}
function repairBoard(root,ctx,ui,s,open){
  const slot=root.querySelector('[data-repair-board]')
  const status=root.querySelector('[data-repair-status]')
  if(!slot||!status||!s.insights||!s.priority)return
  const day=wmFresh(ui,s)?ui.tape.tracking.day:s.day
  if(slot.dataset.through===day)return
  slot.dataset.through=day
  const query='?as_of='+(day>s.day?day:friday(s.day))+'&through='+day
  const request=path=>ctx.api.extensionRequest('research.weekly-desk',path,{quiet:true,timeoutMs:180000})
  const alive=()=>slot.isConnected&&slot.dataset.through===day
  const retry=()=>{
    if(!alive())return
    repairRequests.delete(s.insights)
    status.textContent=''
    slot.innerHTML='<small>前低收回暂未核对</small><button class="link">重试</button>'
    slot.onclick=()=>{delete slot.dataset.through;repairBoard(root,ctx,ui,s,open)}
  }
  slot.onclick=null
  slot.replaceChildren()
  status.textContent='核对前低中…'
  let cached=repairRequests.get(s.insights)
  if(cached?.day!==day){
    cached={day,promise:request('daily-repair-list'+query)}
    repairRequests.set(s.insights,cached)
  }
  cached.promise.then(reply=>{
    if(!alive())return
    const groups=repairGroups(reply,s,day)
    const pending=reply.missing||reply.unavailable_count
    const groupHtml=(items,i)=>!items.length?'':'<div class="jr-signals'+(i?' jr-failed':'')+'"><b>'+
      (i?'再度失守':'收回前低')+' · '+items.length+' 只</b>'+items.map(({symbol,name,at,week})=>
        '<button type="button" data-repair-stock="'+symbol+'" title="'+esc(symbol+' · '+week+' 入榜 · '+at+' 查看日 K')+'">'+
        esc(name)+' <small>'+at.slice(5)+'</small> ↗</button>').join('')+'</div>'
    const any=groups.some(g=>g.length)
    status.textContent=''
    if(!any&&!pending){
      status.textContent='收回前低 · 0 只'
      status.title=day+' 近期入榜股暂无跟踪中的信号'
      return
    }
    slot.innerHTML=(any?groups.map(groupHtml).join(''):'<small>收回前低</small>')+
      '<small>'+day+(any?' · 点股票看日 K':'')+(pending?' · 部分名单或行情未齐':'')+'</small>'+
      (pending?'<button class="link" data-repair-retry>重试</button>':'')
    if(ui.returnRepair){
      const source=Array.from(slot.querySelectorAll('[data-repair-stock]')).find(b=>b.dataset.repairStock===ui.returnRepair)
      ui.returnRepair=null
      source?.focus({preventScroll:true})
      source?.scrollIntoView({block:'nearest'})
    }
    slot.onclick=e=>{
      if(e.target.closest('[data-repair-retry]')){
        repairRequests.delete(s.insights)
        delete slot.dataset.through
        return repairBoard(root,ctx,ui,s,open)
      }
      const btn=e.target.closest('[data-repair-stock]')
      if(!btn)return
      const k=btn.dataset.repairStock,item=reply.items[k]
      const fact=item.repairs[day],at=fact.lost||fact.day
      const check=result=>{
        const x=journeyCheck(result,s,k,day,item.close)
        journeyRepairs({...item,symbol:k,meta:reply.meta,through:day},x)
        if(!x.days.at(-1).repair||!x.days.some(d=>d.day===at&&d.repair))throw Error('行情已变动')
        return x
      }
      try{
        const days=item.recent.map(([day,close])=>({day,close,events:[]}))
        const x=check({symbol:k,meta:reply.meta,days,weeks:{},preview:true})
        open(k,{journey:x,at,name:s.stocks[k].name,fromList:true,load:()=>request('journey'+query+'&symbol='+k).then(check)})
      }catch{
        retry()
      }
    }
  }).catch(retry)
}

// The same dated episode feeds the split view, diagnostic and replay.
// Keep price evidence out of the ranking and private presentation record.
const journeyEpisodes=new WeakMap()
function journeyEpisodeValid(x,day){
  const r=x?.first_deep
  const known=d=>swingValidDay(d)&&d<=day
  if(!x||x.day!==day||!known(x.low_day)||!known(x.start)||x.low_day>x.start||
    !known(x.peak_day)||x.peak_day<x.start||!Number.isFinite(x.low)||x.low<=0||
    !Number.isFinite(x.entry)||x.entry<x.low||!Number.isFinite(x.peak)||x.peak<x.entry||
    x.double&&(!known(x.double)||x.double<x.start))return false
  if(!r)return true
  return !!(x.double&&Number.isFinite(r.high)&&r.high>0&&known(r.high_day)&&known(r.deep)&&
    r.high_day>=x.start&&r.high_day<r.deep&&x.double<=r.deep&&
    (!r.back||known(r.back)&&r.back>r.deep)&&(!r.lost||r.back&&known(r.lost)&&r.lost>r.back))
}
function journeyPhase(x,day,close,accelerated=false,detail=false){
  if(!journeyEpisodeValid(x,day)||!(close>0))return ''
  const {num,pct}=weeklyUI
  const deep=x.first_deep
  const summary=x.incomplete?'本轮有缺价':x.state==='首次转强'?'刚启动':
    accelerated&&['继续走强','整理中'].includes(x.state)?'周线加速':x.state
  const events=[
    [x.low_day,'启动时的 120 日低点 '+num(x.low)+' 元'],
    [x.start,'首次反弹三成，收盘 '+num(x.entry)+' 元'],
    [x.peak_day,'本轮最高收盘 '+num(x.peak)+' 元']
  ]
  if(x.double)events.push([x.double,'首次较固定低点翻倍'])
  if(deep){
    if(deep.high_day!==x.peak_day)events.push([deep.high_day,'首次深回撤前高 '+num(deep.high)+' 元'])
    events.push([deep.deep,'翻倍后首次回撤两成'])
    if(deep.back)events.push([deep.back,'已收复前高 '+num(deep.high)+' 元'])
    else events.push([day,x.incomplete?'收复情况待核对':'尚未收复前高 '+num(deep.high)+' 元'])
    if(deep.lost)events.push([deep.lost,'收复后再次失守'])
  }
  const lines=events.sort(([a],[b])=>a.localeCompare(b)).map(([d,t])=>
    '<div class="row wrap"><small>'+esc(d)+'</small><span>'+esc(t)+'</span></div>').join('')
  const heading=detail?(deep?'本轮起点与首次深回撤':'查看本轮启动低点与高点'):
    esc(summary)+'　启动以来 '+pct(close/x.entry-1,1)+'　·　距最高收盘 '+pct(close/x.peak-1,1)
  return '<details class="pc-trail"><summary>'+heading+'</summary>'+lines+
    '<small>按截至 '+esc(day)+' 的前复权日收跟踪，最多 240 个交易日。'+
    (x.incomplete?'缺价期间的节点无法判断。':'')+'仅提示位置，不改变持仓退出线。</small></details>'
}
function journeyPhaseSlot(s,k,day,price){
  const row=journeyEpisodes.get(s)?.get(k)
  const v=row?.day===day&&Number.isFinite(price)&&Math.abs(price-row.close)<=.005?row:null
  return '<div data-pc-phase="'+esc(k)+'">'+(v?journeyPhase(v.episode,day,price,s.stocks[k]?.accelerated):'')+'</div>'
}
