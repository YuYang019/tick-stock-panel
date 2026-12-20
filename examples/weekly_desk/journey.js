// Only the selected stock loads this research projection. Every replay step
// owns its own round and uses the last week completed on or before that step.
const journeyLabels={start:'首次转强',dip:'首次回撤',recover:'收复前高',double:'低点翻倍',deep:'深度回撤',back:'再度收复'}
function journeyMarkers(row){
  return row.events.map(e=>({date:e.day,label:journeyLabels[e.kind],above:['dip','deep'].includes(e.kind)}))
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
      r.events.some(e=>!Object.hasOwn(journeyLabels,e.kind)||!swingValidDay(e.day)||e.day>r.day))||
    Object.keys(x.weeks).some(w=>!swingValidDay(w)||w>s.day))throw Error('走势与当前行情不一致')
  return x
}
function journeyStrip(x,r){
  const visible=r.events.filter(e=>e.day>=x.days[0].day)
  return '<div class="jr-nodes">'+visible.map(e=>
    '<button data-jump="'+e.day+'" aria-pressed="'+(e.day===r.day)+'"><i></i>'+journeyLabels[e.kind]+'<small>'+e.day.slice(5)+'</small></button>'
  ).join('')+'</div>'
}
function journeyFacts(x,r,k,s){
  const {num,pct,ret,ratio}=weeklyUI
  const week=Object.keys(x.weeks).filter(w=>w<=r.day).sort().at(-1)
  const w=x.weeks[week],gap=ratio(r.close,w?.ma10)
  const name=(symbol,dated)=>esc(dated||s?.stocks[symbol]?.name||symbol)
  const change=(label,key)=>'<div class="row"><span>'+label+'</span><b>'+[r.before,r.now].map(a=>pct(a?.[key],2,false)).join('　→　')+'</b></div>'
  const level=r.level??(r.draw<0?r.peak:null)
  const peer=p=>{
    const label=name(p.symbol,p.name)
    return p.symbol!==k&&s?.stocks[p.symbol]?
      '<button class="link" data-a="jrPeer:'+esc(p.symbol)+'">'+label+'</button>':label
  }
  const next=!r.close?'当日缺少有效收盘，暂不判断。':
    level?'前高为 '+num(level)+' 元，观察收盘能否收回。':
    r.reclaimed?'下一次收盘看能否守住 '+num(r.reclaimed)+' 元。':
    w?.ma10?'下次周收核对十周线 '+num(w.ma10)+' 元。':'等待完整周线。'
  const old=w?.old?'<small>四周前领涨 · '+name(w.old,w.old_name)+(w.old===w.leaders[0].symbol?'，仍居首位':'')+'</small>':''
  return '<section class="jr-facts"><div class="row"><h3>'+esc(r.state)+'</h3><small>'+r.day+' · 日收 '+num(r.close)+'</small></div>'+
    (r.reclaimed?'<p>用 '+r.elapsed+' 个交易日收复 '+num(r.reclaimed)+' 元。</p>':'')+
    '<div class="jr-next"><b>走势复核</b>　'+next+
      (gap>=.30?' 高出十周线 '+pct(gap,1,false)+'，追高风险较大。':gap<0?' 低于十周线，留意周收风险。':'')+'</div>'+
    (r.incomplete?'<small>本轮有缺价，仅按可见收盘统计。</small>':'')+
    (r.gain!=null?'<div class="row"><span>从 '+r.events[0].day.slice(5)+' 转强至今</span>'+ret(r.gain,2)+'</div><div class="row"><span>距本轮最高收盘</span>'+ret(r.draw,2)+'</div>':'<small>近 240 个交易日暂无可确认的本轮起点。</small>')+
    '<div class="row jr-head"><b>股性变化</b><small>前 20 日　→　近 20 日</small></div>'+change('最大回撤','draw')+change('三日修复率','repair')+
    '<details><summary>怎么算的？</summary>收盘较 120 日最低收盘首次反弹三成，记为转强。每轮跟踪 240 个交易日，按本轮最高收盘记录首次回撤一成、翻倍后回撤两成及收复。最大回撤按收盘计算。下跌后三日收回跌前价格算修复，只统计已走满三日的下跌。'+
    (r.now?'近段修复 '+r.now.repaired+' / '+r.now.drops+' 次。':'')+'资料不足显示 —。仅供研究，不改变原有交易规则。</details>'+
    '<div class="row jr-head"><b>同行对比</b><small>'+(week||'—')+' · 13 周涨幅</small></div>'+
    (w?.rank?'<div class="row"><span>'+esc(w.sector)+'</span><b>第 '+w.rank+' / '+w.count+' 名</b></div>'+
      w.leaders.map((p,i)=>'<div class="row '+(p.symbol===k?'blue':'')+'"><span>'+(i+1)+'　'+peer(p)+'</span>'+ret(p.gain,2)+'</div>').join('')+old+
      (w.count<5?'<small>同行样本较少</small>':''):'<small>缺少同期行业或可比收盘。</small>')+'</section>'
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
  async function read(){
    slot.innerHTML='<small>正在核对转强、回撤与修复…</small>'
    try{
      const reply=await ctx.api.extensionRequest('research.weekly-desk','journey?as_of='+asOf+'&through='+day+'&symbol='+k,{timeoutMs:120000,quiet:true})
      if(closed||!slot.isConnected)return
      if(reply.unavailable){
        slot.innerHTML='<small>截止日行情尚未齐备，请回看周收或更新后重试。</small>'
        return
      }
      const x=journeyCheck(reply,s,k,day,live?.close??s.stocks[k].close),r=x.days.at(-1)
      facts.innerHTML=journeyFacts(x,r,k,s)
      slot.innerHTML='<div class="row"><b>走势回放</b><small>点节点看当日</small><button class="link" data-jump="'+day+'">逐日查看</button></div>'+journeyStrip(x,r)
      slot.onclick=e=>{
        const at=e.target.closest('[data-jump]')?.dataset.jump
        if(at)open({journey:x,at})
      }
      daily=journeyMarkers(r)
      paint()
    }catch{
      if(closed||!slot.isConnected)return
      slot.innerHTML='<small>走势暂未核对，原图仍可用。</small> <button class="link">重试</button>'
      slot.querySelector('button').onclick=read
    }
  }
  read()
  return ()=>{closed=true;resize?.disconnect();stop()}
}
function journeyReplay(body,target,ctx,k,anchor,hideMarkers){
  const {journey:x,at}=anchor,days=x.days
  const host=target.ownerDocument.createElement('div')
  host.style.height='100%'
  target.replaceChildren(host)
  body.innerHTML='<section class="jr-replay"><div class="row wrap vw-top">'+weeklyUI.btn('endReplay','返回详情','back')+
    '<h2 data-jr-title></h2><small>仅显示当日可见信息</small></div>'+
    '<div class="vw-shell vw-wide"><div class="panel vw-center"><div class="chartwrap"><slot name="native-chart"></slot></div>'+
    '<div class="jr-track"><div data-steps></div><div class="jr-slider"><button class="btn" data-step="-1">前一天</button>'+
    '<input type="range" aria-label="走势回放日期" min="0" max="'+(days.length-1)+'"><button class="btn" data-step="1">后一天</button>'+
    '<button class="link" data-step="last">回到最新</button></div></div></div>'+
    '<aside class="panel vw-right"><div class="vw-pane" data-journey-facts></div></aside></div></section>'
  const box=body.querySelector('.jr-replay'),slider=box.querySelector('input')
  const footer=body.parentElement.querySelector('.foot')
  if(footer)footer.hidden=true
  let chart
  function paint(i){
    const r=days[i]
    if(!r)return
    slider.value=i
    const w=Object.keys(x.weeks).filter(d=>d<=r.day).sort().at(-1)
    box.querySelector('[data-jr-title]').textContent=(x.weeks[w]?.name||k)+' · 走势回放'
    box.querySelector('[data-steps]').innerHTML='<b>'+r.day+' · 前复权</b>'+journeyStrip(x,r)
    box.querySelector('[data-journey-facts]').innerHTML=journeyFacts(x,r,k)
    for(const b of box.querySelectorAll('[data-step]'))b.disabled=b.dataset.step==='-1'?i===0:i===days.length-1
    const opts={mode:'detail',symbol:k,period:'daily',asOf:r.day,visibleBars:110,
      expectedClose:r.close??undefined,markers:hideMarkers?[]:journeyMarkers(r)}
    if(chart)chart.update(opts)
    else chart=ctx.ui?.mountStockChart?.(host,opts)
    if(!chart)host.textContent='请更新主程序以启用内嵌行情图'
  }
  slider.oninput=()=>paint(+slider.value)
  box.onclick=e=>{
    const a=e.target.closest('button')?.dataset
    if(a?.jump)paint(days.findIndex(r=>r.day===a.jump))
    if(a?.step)paint(a.step==='last'?days.length-1:+slider.value+Number(a.step))
  }
  paint(days.findIndex(r=>r.day===at))
  return ()=>{if(footer)footer.hidden=false;chart?.unmount()}
}
