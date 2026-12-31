// The 24-week CSI window is independent of the interactive host chart's range
// and period. Align by actual last session, never by array position or Friday.
function weeklyRelative(bars,{day,symbol,stock,market,lead}){
  const calendar=market?.weekly
  const positive=n=>Number.isFinite(n)&&n>0
  if(market?.day!==day||!Array.isArray(calendar)||calendar.length<2||
    calendar.at(-1)?.[0]!==day||calendar.some((v,i)=>!Array.isArray(v)||
      !swingValidDay(v[0])||!positive(v[1])||i>0&&calendar[i-1][0]>=v[0]))
    throw Error('指数周收不完整')
  const prices=new Map()
  for(const b of bars){
    if(!swingValidDay(b.date)||b.date>day||b.bar_end_date>day||b.symbol&&b.symbol!==symbol||
      !positive(b.close)||b.volume===0)continue
    prices.set(b.date,b.close)
  }
  if(!prices.has(day))throw Error('本周无有效周收')
  if((stock?.symbol&&stock.symbol!==symbol)||!positive(stock?.close)||Math.abs(prices.get(day)-stock.close)>.005)
    throw Error('个股行情版本不一致')
  let base
  const points=calendar.map(([stamp,index])=>{
    const close=prices.get(stamp)
    if(!close)return {day:stamp,rs:null,low:0}
    const ratio=close/index
    base??=ratio
    return {day:stamp,close,rs:100*ratio/base,low:0}
  })
  if(points.filter(p=>p.rs!=null).length<2)throw Error('可对照的周收不足')
  if(lead){
    const a=points.find(p=>p.day===lead.low1_day),b=points.find(p=>p.day===lead.low2_day)
    // The two points are the signal's price lows, not local minima of RS.
    if(lead.symbol!==symbol||!a?.close||!b?.close||a.day>=b.day||b.day>=day||
      b.close>a.close||b.rs<=a.rs||
      !Number.isFinite(lead.price_change)||!Number.isFinite(lead.rs_change)||
      Math.abs(b.close/a.close-1-lead.price_change)>1e-5||Math.abs(b.rs/a.rs-1-lead.rs_change)>1e-5)
      throw Error('背离低点与当前行情不一致')
    a.low=1
    b.low=2
  }
  return points
}

function weeklyRelativePlot(points){
  const valid=points.filter(p=>p.rs!=null)
  const last=valid.at(-1),missing=points.length-valid.length
  const levels=valid.map(p=>p.rs)
  const lo=Math.min(...levels),hi=Math.max(...levels)
  const x=i=>2+596*i/(points.length-1)
  const y=r=>hi>lo?8+54*(hi-r)/(hi-lo):35
  const path=points.map((p,i)=>p.rs==null?'':(points[i-1]?.rs==null?'M':'L')+x(i)+' '+y(p.rs)).join(' ')
  const tips=points.map((p,i)=>{
    const cx=x(i),cy=y(p.rs)
    const dot=p.rs!=null&&(p.low||p===last||points[i-1]?.rs==null||points[i+1]?.rs==null)
    const title=p.day+(p.rs==null?' 缺价':'　周收 '+money(p.close)+'　RS '+money(p.rs))
    return `<g>${p.low?`<line data-low="${p.low}" x1="${cx}" x2="${cx}" y1="0" y2="70"
      stroke="currentColor" stroke-dasharray="4 3"/>`:''}
      ${dot?`<circle cx="${cx}" cy="${cy}" r="${p.low?5:2.5}" fill="${p.low?'var(--amber,#e0a141)':'currentColor'}"/>`:''}
      <rect x="${cx-298/(points.length-1)}" y="0" width="${596/(points.length-1)}" height="70" fill="transparent"><title>${title}</title></rect></g>`
  }).join('')
  const dates=points.filter(p=>p.low).map(p=>
    `<span>低点 ${p.low}　${p.day.slice(5)}　¥${money(p.close)}　RS ${money(p.rs)}</span>`).join('')
  return `<div style="display:flex;justify-content:space-between;gap:0 6px;flex-wrap:wrap">
      <span>周线相对强度 · 个股 / 中证全指 · 首个有效周 100</span><b>RS ${money(last.rs)}</b></div>
    <svg viewBox="0 0 600 70" preserveAspectRatio="none" role="img" aria-label="周收相对中证全指，最新 ${money(last.rs)}"
      style="display:block;width:100%;height:60px;color:var(--violet,light-dark(#6750b6,#a6afff));margin:4px 0">
      <line x2="600" y1="${y(100)}" y2="${y(100)}" stroke="currentColor" stroke-opacity=".27" stroke-dasharray="3 3"/>
      <path d="${path}" fill="none" stroke="currentColor" stroke-width="1.8" vector-effect="non-scaling-stroke"/>${tips}
    </svg>
    <div style="display:flex;justify-content:space-between;color:var(--dim,currentColor)">
      <span>${points[0].day}</span><span>${missing?'缺 '+missing+' 周 · ':''}${valid.length} 周有效</span><span>${last.day}</span>
    </div>
    ${dates?`<div style="display:flex;justify-content:space-between;gap:2px 12px;flex-wrap:wrap;margin-top:4px">${dates}</div>`:''}`
}

function mountWeeklyChart(el,ctx,options){
  const {day,symbol,stock,lead,entry,period,market,revision}=options
  const session=options.session
  const target=session?.host||el.ownerDocument.createElement('div')
  const panel=el.ownerDocument.createElement('div')
  target.style.cssText=session?'width:100%;height:100%':'width:100%;height:510px'
  // Host indicator notices and toolbar rows can grow independently of the
  // chart height. Keep the RS plot below the actual content of the portal.
  const previousHeight=el.style.height
  el.style.height=session?'100%':'auto'
  const win=el.ownerDocument.defaultView
  const align=()=>{panel.style.marginTop=Math.max(0,target.scrollHeight-target.clientHeight)+'px'}
  const resize=session?null:win.ResizeObserver&&new win.ResizeObserver(align)
  const changes=session?null:win.MutationObserver&&new win.MutationObserver(align)
  resize?.observe(target)
  changes?.observe(target,{childList:true,subtree:true})
  panel.style.cssText='padding:8px 10px;border-top:1px solid var(--bd,#818da533);font-size:12px;line-height:1.5'
  panel.setAttribute('role','status')
  if(session){
    el.replaceChildren(target)
    options.relativeHost.replaceChildren(panel)
  }else el.replaceChildren(target,panel)
  const marked=swingValidDay(entry?.day)&&entry.day<=day
  const marker=marked?{date:entry.day,label:['触发','预警'].includes(entry.label)?entry.label:'入选'}:undefined
  const native={
    mode:'detail',symbol,asOf:options.latest?.day||day,period:options.latest?'daily':'weekly',visibleBars:period===26?26:52,
    expectedClose:options.latest?.close??stock?.close,level:marked?entry.h4:undefined,marker
  }
  // Reuse the host portal when the list selection changes. React keeps its
  // period, full-history and log controls, while symbol-bound data is replaced.
  if(session){
    if(session.period&&session.live===options.live)native.period=session.period
    session.period=native.period
    session.live=options.live
    if(options.breakoutLevel>0&&options.latest)native.level=options.breakoutLevel
    if(options.watchLevel>0)native.level=options.watchLevel
  }
  const chart=session?.chart||ctx.ui?.mountStockChart?.(target,native)
  if(session){
    if(session.chart)chart.update(native)
    session.host=target
    session.chart=chart
  }
  if(!chart){
    target.style.cssText='padding:20px 14px'
    target.textContent='请更新主程序以启用内嵌行情图'
  }
  let events=[],edges=[]
  const stopRange=options.annotate?.(z=>{
    edges=[{date:z.day,above:true,label:'分歧 '+z.high.toFixed(2)}]
    if(!native.level)native.support={date:z.day,value:z.low}
    if(z.status==='broken'||z.status==='relief')edges.push({date:day,above:z.status==='relief',label:z.status==='broken'?'破下沿':'收上沿'})
    native.markers=[...edges,...events]
    chart?.update?.({...native})
  })
  const stopLife=options.attachEvents?.(markers=>{
    events=markers
    native.markers=[...edges,...markers]
    if(markers.some(x=>x.date===native.marker?.date))native.marker=undefined
    chart?.update?.({...native})
  })
  let release,disposed=false
  function load(){
    if(disposed)return
    release?.()
    if((!market?.weekly?.length||market.day!==day)){
      panel.textContent='指数数据不足，暂不显示周线相对强度'
      return
    }
    panel.textContent='正在核对周线相对强度…'
    const series=options.series||deskSeries(ctx.api)
    release=series.read({day,revision},{symbol},bars=>{
      if(disposed)return
      if(!bars){
        panel.innerHTML='周线相对强度读取失败　<button type="button">重试</button>'
        panel.querySelector('button').onclick=load
        return
      }
      try{
        const points=weeklyRelative(bars,options)
        panel.innerHTML=weeklyRelativePlot(points)
        if(!marker&&lead)chart?.update?.({...native,marker:{date:lead.low2_day,label:'低点 2'}})
      }catch(err){
        panel.textContent=err.message+'，暂不显示周线相对强度'
      }
    })
  }
  load()
  return ()=>{
    if(disposed)return
    disposed=true
    release?.()
    stopLife?.()
    stopRange?.()
    changes?.disconnect()
    resize?.disconnect()
    el.style.height=previousHeight
    if(!session)chart?.unmount()
    target.remove()
    panel.remove()
  }
}
