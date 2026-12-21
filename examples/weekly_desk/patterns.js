// Labels describe technical evidence only. All levels and pivots are frozen by the server.
const ptTypes={
  c1:['底部反转','缠论一买','背驰低点'],
  spring:['底部反转','威科夫 Spring','箱体下沿'],
  c2:['回踩确认','缠论二买','前次低点'],
  test:['回踩确认','威科夫 Test','探底低点'],
  c3:['突破回踩','缠论三买','中枢上沿'],
  lps:['突破回踩','威科夫 LPS','突破位'],
  vcp:['收缩突破','VCP','枢轴'],
  sos:['放量突破','威科夫 SOS','箱体上沿']
}
function ptCheck(e,through){
  const positive=v=>Number.isFinite(v)&&v>0
  const dated=d=>swingValidDay(d)&&d<=e.day
  const z=e.zone
  return Object.hasOwn(ptTypes,e.kind)&&swingValidDay(e.day)&&e.day<=through&&positive(e.level)&&
    Array.isArray(e.points)&&e.points.length>=2&&e.points.length<=64&&
    e.points.every(([day,p],i)=>dated(day)&&positive(p)&&(!i||day>e.points[i-1][0]))&&
    (!z||dated(z[0])&&dated(z[1])&&z[1]>=z[0]&&positive(z[2])&&positive(z[3])&&z[3]>z[2])&&
    (!e.prior||dated(e.prior))&&(!e.anchor||dated(e.anchor))&&
    (!e.kind.startsWith('c')||dated(e.anchor)&&positive(e.low)&&Number.isInteger(e.delay))&&
    (e.kind!=='vcp'||Array.isArray(e.depths)&&[2,3].includes(e.depths.length)&&
      e.depths.every(positive)&&e.points.length===2*e.depths.length+1&&positive(e.dry)&&positive(e.volume))
}
function ptPercent(value){
  return Number.isFinite(value)?(value*100).toFixed(1)+'%':'—'
}
function ptChart(e,days,i){
  const [title,source,label]=ptTypes[e.kind]
  const c=e.kind.startsWith('c'),z=e.zone
  const points=e.points.map(([date,value])=>({date,value}))
  const pattern={day:e.day,level:e.level,label,points}
  if(z)pattern.zone={from:z[0],to:z[1],low:z[2],high:z[3],label:c?'中枢':'整理区'}
  const markers=[]
  const mark=(date,label,above=false)=>markers.push({date,label,above})
  if(c){
    if(e.kind==='c2'&&e.prior)mark(e.prior,'前低')
    mark(e.anchor,e.kind==='c1'?'背驰低点':'回踩低点')
    mark(e.day,source.slice(2)+'确认',true)
  }else if(e.kind==='vcp'){
    e.depths.forEach((d,n)=>mark(points[n*2+1].date,ptPercent(d)))
    mark(e.day,'放量突破',true)
  }else{
    if(e.prior)mark(e.prior,e.kind==='test'?'探底收回':'放量突破',e.kind==='lps')
    mark(e.day,{spring:'跌破收回',test:'二次测试',sos:'放量突破',lps:'回踩守住'}[e.kind],e.kind!=='test')
  }
  const since=days.slice(0,i+1).filter(r=>r.day>=e.day)
  const lost=since.find(r=>r.close!=null&&r.close<e.level)
  if(lost)mark(lost.day,'失守')
  const start=points[0].date
  const bars=days.slice(0,i+1).filter(r=>r.day>=start).length
  const visibleBars=Math.min(500,Math.max(44,bars+7,Math.ceil((Date.parse(days[i].day)-Date.parse(start))/86400000*.72)+7))
  return {title,source,label,lost,options:{pattern,markers,visibleBars}}
}
function ptProof(e,chart){
  const {num}=weeklyUI,{title,source,label,lost}=chart
  const row=(key,v)=>'<div class="row"><span>'+key+'</span><b>'+v+'</b></div>'
  const k=e.kind
  let body=''
  if(k.startsWith('c')){
    body=row('低点 · '+e.anchor,num(e.low)+' 元')+row('确认间隔',e.delay+' 个交易日')
    if(k==='c1')body+=row('离开 / 进入中枢的 MACD 峰值',ptPercent(e.strength))+'<p>下探新低，离开中枢的下跌力度未超过进入时。</p>'
    if(k==='c2')body+=row('前次低点 · '+e.prior,num(e.level)+' 元')+row('回踩低点抬高',ptPercent(e.lift))
    if(k==='c3')body+='<p>离开中枢后，回踩低点仍在中枢上沿之上。</p>'
    body+='<small>蓝线连接日线笔端点。低点需后续行情确认，只在确认日显示。</small>'
  }else if(k==='vcp'){
    body=e.depths.map((depth,n)=>'<div class="pt-leg"><span>第 '+(n+1)+' 次回调</span><i style="width:'+Math.round(100*depth/e.depths[0])+'%"></i><b>'+ptPercent(depth)+'</b></div>').join('')+
      row('突破前 5 日均量 / 20 日均量',ptPercent(e.dry))+row('突破量 / 前 20 日均量',num(e.volume)+' 倍')+
      '<small>回调逐次变浅、低点抬高，缩量后收盘放量越过最后一段回调前高。</small>'
  }else{
    if(e.prior)body+=row(k==='test'?'首次探底收回':'首次放量越过箱顶',e.prior)
    const text={spring:'盘中跌破整理区下沿，收盘重新站回区间下沿上方。',test:'首次探底后再次靠近原低点，振幅收窄，收在当日区间上半部。',sos:'放量收过整理区上沿，后续观察回踩能否守住。',lps:'突破后首次符合条件的回踩，量能温和，收阳守住突破位。'}
    body+='<p>'+text[k]+'</p>'
    if(e.volume!=null)body+=row('当日量 / 前 20 日均量',num(e.volume)+' 倍')
    if(k==='spring')body+=row('盘中最低',num(e.low)+' 元')
  }
  if(e.zone)body+=row(k.startsWith('c')?'中枢区间':'整理区间',num(e.zone[2])+' – '+num(e.zone[3]))
  return '<section class="jr-facts pt-proof"><div class="row"><h3>'+title+'</h3><b class="blue">'+source+'</b></div>'+
    '<small>'+e.day+' 确认 · 日线前复权</small>'+body+
    '<div class="jr-next">'+(lost?lost.day+' 收盘跌破':'观察收盘能否守住')+label+' '+num(e.level)+' 元</div><small>仅供形态复核，不改变买卖条件。</small></section>'
}

const ptRequests=new WeakMap()
function ptRead(ctx,s,day,k){
  let cache=ptRequests.get(s.insights)
  if(!cache){cache=new Map();ptRequests.set(s.insights,cache)}
  const query='?as_of='+(day>s.day?day:friday(s.day))+'&through='+day
  const url='daily-patterns'+query+(k?'&symbol='+k:'')
  if(!cache.has(url)){
    if(cache.size>=16)cache.delete(cache.keys().next().value)
    const task=ctx.api.extensionRequest('research.weekly-desk',url,{quiet:true,timeoutMs:180000}).then(x=>{
      if(x.unavailable||x.meta?.day!==s.day||x.meta.source_id!==s.insights.source_id||
        x.through!==day||x.symbol!==k||!x.items||!k&&s.shortlist&&x.revision!==s.shortlist.revision)throw Error('日期或名单不符')
      const rows=[]
      for(const [symbol,item] of Object.entries(x.items)){
        if(!swingCode(symbol)||!s.stocks[symbol]||k&&symbol!==k||!Number.isFinite(item.close)||
          day===s.day&&Math.abs(s.stocks[symbol].close-item.close)>.005||
          !Array.isArray(item.recent)||item.recent.at(-1)?.[0]!==day||!Array.isArray(item.events))throw Error('行情不符')
        for(const e of item.events){
          if(!ptCheck(e,day)||!item.recent.some(([d])=>d===e.day))throw Error('形态不符')
          rows.push({symbol,e,item})
        }
      }
      rows.sort((a,b)=>b.e.day.localeCompare(a.e.day)||a.symbol.localeCompare(b.symbol))
      return {meta:x.meta,rows,incomplete:x.incomplete,query}
    })
    cache.set(url,task)
    task.catch(()=>cache.delete(url))
  }
  return cache.get(url)
}
// Display preferences only. A disabled browser store must not block a toggle.
const ptHidden=new Map()
function ptVisibility(button,part,label,apply){
  const key='weekly-desk.visibility.'+part
  if(!ptHidden.has(key)){
    try{ptHidden.set(key,localStorage.getItem(key)==='hidden')}catch{ptHidden.set(key,false)}
  }
  function sync(){
    const hidden=ptHidden.get(key)
    button.textContent=(hidden?'显示':'隐藏')+label
    button.setAttribute('aria-expanded',String(!hidden))
    apply(hidden)
  }
  button.onclick=()=>{
    ptHidden.set(key,!ptHidden.get(key))
    try{localStorage.setItem(key,ptHidden.get(key)?'hidden':'shown')}catch{}
    sync()
  }
  sync()
}

function ptMount(slot,ctx,s,day,k,open,origin){
  if(!slot||slot.dataset.through===day)return
  slot.dataset.through=day
  slot.onclick=null
  const alive=()=>slot.isConnected&&slot.dataset.through===day
  slot.innerHTML=k?'<small>正在核对日线形态…</small>':''
  const failed=()=>{
    if(!alive())return
    slot.innerHTML='<small>日线形态暂未核对</small> <button class="link">重试</button>'
    slot.onclick=()=>{
      ptRequests.delete(s.insights)
      delete slot.dataset.through
      ptMount(slot,ctx,s,day,k,open,origin)
    }
  }
  ptRead(ctx,s,day,k).then(({meta,rows,incomplete,query})=>{
    if(!alive())return
    const seen=new Set(),active=[],older=[]
    rows.forEach(({symbol,e,item},index)=>{
      const [group,source]=ptTypes[e.kind]
      const lost=item.recent.some(([d,p])=>d>=e.day&&p!=null&&p<e.level)
      const key=symbol+group
      const button='<button type="button" class="pt-hit'+(lost?' pt-lost':'')+'" data-pt="'+index+'" data-kind="'+e.kind+'" title="'+esc(symbol+' · '+source+' · '+e.day+' 确认')+'"><b>'+
        (k?group:esc(s.stocks[symbol].name||symbol))+'</b><span>'+(k?source:group)+'</span><small>'+e.day.slice(5)+(lost?' · 曾失守':'')+'</small> ↗</button>'
      if(seen.has(key)||k&&active.length>=2||!k&&active.length>=6)older.push(button)
      else active.push(button)
      seen.add(key)
    })
    if(!rows.length&&!k&&!incomplete){slot.replaceChildren();return}
    const toggle=rows.length?'<button type="button" class="link pt-toggle" data-pt-toggle></button>':''
    slot.innerHTML='<div class="pt-heading"><b>日线形态</b><small>'+(k?'近 240 日':'近期入榜 · 近 5 日')+'</small>'+toggle+'</div>'+
      '<div class="pt-records">'+(rows.length?active.join(''):'<small>'+(incomplete?'资料未齐':'暂无确认记录')+'</small>')+
      (older.length?'<details><summary>更多记录 · '+older.length+'</summary>'+older.join('')+'</details>':'')+'</div>'+
      (incomplete&&rows.length?'<small>部分资料未齐</small>':'')
    if(toggle)ptVisibility(slot.querySelector('[data-pt-toggle]'),k?'detail':'board','形态',hidden=>{
      slot.querySelector('.pt-records').hidden=hidden
    })
    slot.onclick=event=>{
      const btn=event.target.closest('[data-pt]')
      if(!btn)return
      const {symbol,e,item}=rows[+btn.dataset.pt]
      try{
        const check=data=>{
          const x=journeyCheck(data,s,symbol,day,item.close)
          const row=x.days.find(r=>r.day===e.day)
          if(!row?.close||Math.abs(row.close-item.recent.find(([d])=>d===e.day)[1])>.005)throw Error('形态行情有修订')
          return x
        }
        const days=item.recent.map(([day,close])=>({day,close,events:[]}))
        open(symbol,{journey:check({symbol,meta,days,weeks:{},preview:true}),pattern:e,
          at:e.day,name:s.stocks[symbol].name,origin,load:()=>ctx.api.extensionRequest('research.weekly-desk',
            'journey'+query+'&symbol='+symbol,{quiet:true,timeoutMs:180000}).then(check)})
      }catch{failed()}
    }
  }).catch(failed)
}
