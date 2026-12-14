// Page Pack v1. Only uses the stock host's read APIs. No network fallback.
const cases = [
  ['603236.SH','移远通信'],['002466.SZ','天齐锂业'],['002460.SZ','赣锋锂业'],
  ['688498.SH','源杰科技'],['300308.SZ','中际旭创'],['300502.SZ','新易盛'],
  ['002384.SZ','东山精密'],['603256.SH','宏和科技'],['601398.SH','工商银行'],
  ['600900.SH','长江电力'],['601088.SH','中国神华']
].map(([symbol,name])=>({symbol,name}))
const esc = x => String(x ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const money = x => Number.isFinite(x) ? x.toFixed(2) : '—'
const changeTone = x => !Number.isFinite(x)||x===0?'':x>0?'gain':'loss'
const pct = x => Number.isFinite(x) ? (x>0?'+':'')+(100*x).toFixed(1)+'%' : '—'
// Hold the last complete week's line fixed. This is a move from the close,
// not the quote's premium over the average or a forecast of the next average.
function weeklyLineMove(close,level) {
  if (![close,level].every(x=>Number.isFinite(x)&&x>0)) return '—'
  const change=level/close-1
  if (Math.abs(change)<=1e-12) return '周收在线上'
  const magnitude=Math.abs(change)*100
  return (change<0?'下跌':'上涨')+(magnitude<.01?'不足 0.01':magnitude.toFixed(2))+'% 到线'
}
function weeklyPublicPhase(raw,day,close) {
  if (!raw || !day || typeof phasePublic!=='function' || !Number.isFinite(close) || close<=0) return null
  const p=phasePublic(raw,day)
  // Historical prices can come from a different adjustment vintage.
  return Number.isFinite(p?.close) && Math.abs(p.close-close)<=.005 ? p : null
}
const DAY=86400000
function cutoff() {
  const now=Date.now()+8*3600000
  return new Date(now-(new Date(now).getUTCHours()<16?DAY:0)).toISOString().slice(0,10)
}
const friday = d => {
  const time = Date.parse(d+'T00:00:00Z')
  return new Date(time+(5-new Date(time).getUTCDay())*DAY).toISOString().slice(0,10)
}
// Ordered display rules never discard independent risk flags.
const states=[
  ['反转观察',v=>v.reclaim],
  ['跌破三十周线',v=>v.c<v.m30],
  ['加速后转弱',v=>v.danger],
  ['跌破十周线',v=>v.c<v.m10],
  ['加速预警',v=>v.alert],
  ['收复四周收盘高点',v=>v.restart],
  ['回踩十周线',v=>v.trend&&v.c<=v.m10*1.05],
  ['趋势延续',v=>v.trend],
]
function weeks(rows, date) {
  const grouped=new Map()
  const dedup=new Map(rows.map(r=>[r.date,r]))
  for(const d of [...dedup.keys()].sort()){
    const r=dedup.get(d)
    if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||d>date||!(r.close>0)||r.volume===0) continue
    const end=friday(d)
    if(end>date) continue
    const b=grouped.get(end)||{sum:0,count:0}
    Object.assign(b,{date:d,c:+r.close,end,sum:b.sum+(r.volume==null?NaN:+r.volume),count:b.count+1})
    grouped.set(end,b)
  }
  const a=[...grouped.values()]
  for(let i=0;i<a.length;i++){
    const v=a[i]
    v.volume=v.sum/v.count
    const window=(n,shift=0)=>a.slice(i+1-shift-n,i+1-shift)
    const ma=n=>i>=n-1?window(n).reduce((s,b)=>s+b.c,0)/n:NaN
    for(const n of [5,10,20,24,30]) v['m'+n]=ma(n)
    if(i<35) continue
    const past=n=>a[i-n].c
    v.r4=v.c/past(4)-1
    v.r13=v.c/past(13)-1
    v.r26=v.c/past(26)-1
    v.vol=v.volume/(window(10,1).reduce((s,b)=>s+b.volume,0)/10)
    v.alert=v.r26>=.30&&v.r4>=.25&&(1+v.r4)**2>past(4)/past(12)&&v.c>Math.max(...window(26,1).map(x=>x.c))
    v.reclaim=v.c>v.m24&&window(12,1).every(x=>x.c<x.m24)&&Number.isFinite(v.vol)&&v.vol>=1.5
    v.rising=v.m30>a[i-4].m30
    v.restart=v.c>v.m10&&v.rising&&v.c>Math.max(...window(4,1).map(x=>x.c))&&window(13,1).some(x=>x.c<x.m10)
    v.recent=window(4).some(x=>x.alert)
    v.danger=v.recent&&v.c<v.m5
    v.trend=v.c>=v.m10&&v.m10>v.m20&&v.m20>a[i-4].m20
    v.state=states.find(([,matches])=>matches(v))?.[0]||'等待确认'
    v.previous=a[i-1].state
    v.changed=!!v.previous && v.state!==v.previous
    v.risk=v.c<v.m30||v.danger||v.c<v.m10
    v.tone=v.risk?'risk':v.alert?'hot':v.trend||v.reclaim||v.restart?'up':'soft'
  }
  return a
}
function chart(a) {
  const bars=a.slice(-82),values=bars.flatMap(b=>[b.c,b.m10,b.m30]).filter(Number.isFinite)
  const lo=Math.min(...values),hi=Math.max(...values)
  const x=i=>9+i*569/(bars.length-1),y=v=>164-150*(v-lo)/(hi-lo||1)
  const line=(key,color,w)=>'<polyline fill="none" stroke="'+color+'" stroke-width="'+w+'" stroke-linejoin="round" points="'+bars.map((b,i)=>Number.isFinite(b[key])?x(i)+','+y(b[key]):'').join(' ')+'"/>'
  return '<svg viewBox="0 0 650 195" style="display:block;width:100%" role="img" aria-label="周收盘、十周均线和三十周均线">'+
    [0,.5,1].map(f=>'<path d="M9 '+y(lo+f*(hi-lo))+'h569" stroke="currentColor" opacity=".12"/><text x="589" y="'+(y(lo+f*(hi-lo))+5)+'" fill="currentColor" font-size="12">'+money(lo+f*(hi-lo))+'</text>').join('')+
    line('m30','#c28a2e',1.8)+line('m10','#11a68d',2)+line('c','currentColor',2.2)+
    bars.map((b,i)=>b.alert?'<circle cx="'+x(i)+'" cy="'+y(b.c)+'" r="3.7" fill="#ee7448"><title>'+b.date+' 加速</title></circle>':'').join('')+
    '<g fill="currentColor" font-size="12"><text x="9" y="189">'+bars[0].date+'</text><text x="509" y="189">'+bars.at(-1).date+'</text></g></svg>'
}
const css=`
:host{
  display:block;min-width:0;color:inherit;font:14px/1.6 system-ui,"PingFang SC","Microsoft Yahei",sans-serif;
  font-variant-numeric:tabular-nums;
  --line:light-dark(#dce3ea,#2b3036);--wash:light-dark(#ffffff,#181b1f);
  --subtle:light-dark(#f2f6fa,#20252b);--muted:light-dark(#556677,#a1adba);
  --brand:light-dark(#1262b6,#62b0ff);--tint:light-dark(#eaf4ff,#1c3043);
  --action:light-dark(#1369bc,#58a6ff);--on-action:light-dark(white,#091a2b);
  --caution:light-dark(#895106,#e9ae50);--warm:light-dark(#fff5df,#35291f);
  --gain:light-dark(#b72732,#ff8082);--loss:light-dark(#007451,#43c998);
  color:light-dark(#192532,#f1f3f5)
}
*{box-sizing:border-box}
button,input,select{font:inherit;background:transparent;color:inherit;border:1px solid var(--line);padding:6px 11px;border-radius:8px;min-width:0;accent-color:var(--brand)}
button,summary,select{cursor:pointer}
button{transition:background-color .14s,border-color .14s,color .14s}
button:enabled:hover,button.on{background:var(--tint);border-color:var(--brand);color:var(--brand)}
button:disabled{opacity:.52;cursor:default}
:focus-visible{outline:2px solid var(--brand);outline-offset:2px}
summary{padding:7px 0;font-weight:500}summary:hover,summary::marker{color:var(--brand)}
details>p{color:var(--muted);font-size:13px;line-height:1.85;margin:6px 0}
[hidden]{display:none!important}select{max-width:180px}option{background:Canvas;color:CanvasText}
.wrap{max-width:1400px;margin:auto;padding:18px 26px 36px;container-type:inline-size}
.head,.bar,.row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.head{justify-content:space-between;margin-bottom:16px}
.kicker{letter-spacing:2px;font-size:11px;color:var(--brand);font-weight:700}h1,h2,h3,p{margin:0}h1{font-size:22px;font-weight:650}h2{font-size:19px}h3{font-size:15px}
.muted,small{font-size:12.5px;color:var(--muted)}small{display:block}
.gain{color:var(--gain)}.loss{color:var(--loss)}
.wrap .primary,.wrap button.primary:hover{color:var(--on-action);background:var(--action);border-color:transparent;font-weight:600}
.wrap button.primary:hover{filter:brightness(1.08)}
.grid{display:grid;grid-template-columns:minmax(270px,32%) minmax(0,1fr);gap:18px;margin-top:12px}.card,.item{border:1px solid var(--line);border-radius:11px;background:var(--wash)}.card{padding:16px}.item{display:grid;grid-template-columns:1fr auto;gap:2px 7px;width:100%;align-items:center;text-align:left;margin-top:6px;padding:9px 12px}.item span{text-align:right}#list{max-height:690px;overflow:auto}.tag{border-radius:6px;font-size:12px;padding:3px 8px;font-weight:600}.risk,.hot{background:var(--warm);color:var(--caution)}.up{background:var(--tint);color:var(--brand)}.soft{background:#8795a219}
.metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;border-block:1px solid var(--line);margin:12px 0;padding:12px 0}.metrics b{font-size:18px;font-variant-numeric:tabular-nums}.row{justify-content:space-between;padding:9px 0;border-bottom:1px solid var(--line)}.leg{display:flex;gap:14px;flex-wrap:wrap;font-size:12px}.note{padding:11px 13px;background:var(--subtle);border-left:3px solid var(--brand);margin:12px 0;font-size:13px}
#info{margin:12px 0 4px}#find{width:150px}input[type=range]{width:100%;padding:0;accent-color:var(--brand)}.compact{padding:4px;overflow:auto;max-height:100%}.compact .card{border:0;padding:6px}
@container(max-width:760px){.grid{grid-template-columns:1fr}#list{max-height:194px}.metrics{grid-template-columns:repeat(2,1fr)}.card{padding:10px}.tag{font-size:11px}}
@media(max-width:650px){.wrap{padding:12px 14px 24px}}
`
function detail(row,compact=false) {
  if(!row)return '<div class="card">请选择左侧股票查看周线。</div>'
  const {a,symbol,name,error}=row
  const title='<div class="head"><h2>'+esc(name||symbol)+' <small>'+esc(symbol)+'</small></h2>'
  if(error||a.length<36)return title+'</div><p>'+esc(error||'已完成交易周不足 36 周')+'</p>'
  const b=a.at(-1)
  const warn=b.reclaim?'刚收复二十四周线，继续核对三十周线和同行表现。':b.c<b.m30?'周收低于三十周线，复查持有逻辑。':b.danger?'最近四周曾加速，本周收在五周线下方。':b.c<b.m10?'波段转弱，三十周线暂未失守。关注后续周收能否回到十周线上。':b.alert?'涨速上升，留意回落。加速本身无法确认顶部。':b.restart?'近期曾跌破十周线，本周收复四周收盘高点。还需核对前四周盘中最高价。':'观察十周线是否守住，以及三十周线方向。'
  const metric=(k,v)=>'<div><small>'+k+'</small><b>'+v+'</b></div>'
  const line=(k,v)=>'<div class="row"><span>'+k+'</span><b>'+v+'</b></div>'
  const history=a.slice(-13).filter(v=>v.alert||v.reclaim||v.danger||v.restart).slice(-3).reverse()
  return title+'<span class="tag '+b.tone+'">'+b.state+'</span></div><small>观察截至 '+b.date+' · 已完成周线</small>'+
   '<div class="metrics">'+metric('周收盘',money(b.c))+metric('近 4 周',pct(b.r4))+metric('近 13 周',pct(b.r13))+metric('近 26 周',pct(b.r26))+'</div>'+
   '<div class="leg"><span>周收盘</span><span style="color:#11a68d">十周线</span><span style="color:#c28a2e">三十周线</span><span style="color:#e96a46">● 加速</span></div>'+chart(a)+
   '<div class="note">'+(b.changed?'<b>'+b.previous+' → '+b.state+'</b><br>':'')+warn+'</div>'+
   (!compact?'<div id="watch-phase"></div>':'')+
   line('五周线 '+money(b.m5),b.c<b.m5?'周收在下方':b.c>b.m5?'周收在上方':'周收持平')+
   line('趋势 · 十周线 '+money(b.m10),weeklyLineMove(b.c,b.m10))+
   line('周期反转 · 二十四周线 '+money(b.m24),weeklyLineMove(b.c,b.m24))+
   line('长期 · 三十周线 '+money(b.m30),b.rising?'较四周前上升':'持平或下降')+
   line('放量收复二十四周线',b.reclaim?'满足':!Number.isFinite(b.vol)?'量能不足以判断':'未满足')+
   line('最近四周内加速后跌破五周线',b.danger?'满足':'未满足')+
   line('收复四周收盘高点',b.restart?'满足':'未满足')+
   (history.length?'<h3 style="margin-top:14px">近十三周事件</h3>'+history.map(v=>line(v.date,[v.alert?'加速':'',v.danger?'加速后转弱':'',v.restart?'收复四周收盘高点':'',v.reclaim?'放量收复二十四周线':''].filter(Boolean).join(' · '))).join(''):'')+
   (!compact?'<button id="preview" style="margin-top:12px">打开个股详情 ↗</button>':'')
}
function container(el){
  const box=document.createElement('div')
  el.append(box)
  const root=box.attachShadow({mode:'open'})
  root.innerHTML='<style>'+css+(typeof phaseStyles==='function'?phaseStyles():'')+'</style><section class="wrap"></section>'
  return {root,box,wrap:root.querySelector('section')}
}
async function fetchRow(ctx,item,date,signal) {
  try{
    const start=new Date(Date.parse(date+'T00:00:00Z')-960*DAY).toISOString().slice(0,10)
    const res=await ctx.api.klineDaily(item.symbol,650,{start,end:date},undefined,signal,true)
    const a=weeks(res.rows,date)
    return {...item,name:item.name||res.name||item.symbol,a}
  }catch(e){return {...item,a:[],error:'日线读取失败，请检查行情后刷新。'}}
}
// The host caps daily-batch at 60 sessions. Step back by the most recent
// first date among full responses. A suspended name must not skip other bars.
async function reviewRows(ctx,items,date,signal){
  if(!ctx.api.klineDailyBatch){
    const result=[]
    for(let i=0;i<items.length&&!signal.aborted;i+=4){
      result.push(...await Promise.all(items.slice(i,i+4).map(x=>fetchRow(ctx,x,date,signal))))
    }
    return result
  }
  const symbols=items.map(i=>i.symbol)
  const series=new Map(symbols.map(k=>[k,[]]))
  let end=date
  for(let n=0;n<10&&!signal.aborted;n++){
    const {data}=await ctx.api.klineDailyBatch(symbols,60,false,{asOf:end})
    const starts=[]
    for(const k of symbols){
      const rows=data[k]||[]
      series.get(k).push(...rows)
      if(rows.length===60) starts.push(rows.map(r=>r.date).sort()[0])
    }
    if(!starts.length)break
    const next=new Date(Date.parse(starts.sort().at(-1)+'T00:00:00Z')-DAY).toISOString().slice(0,10)
    if(next>=end)break
    end=next
  }
  return items.map(item=>({...item,a:weeks(series.get(item.symbol),date)}))
}
// The extension can add public evidence after the local watchlist is ready.
// Ask for a market date only. Never send the watchlist to the extension.
async function watchPhases(getSnapshot,date,rows) {
  const phases=new Map()
  if (!getSnapshot || typeof phasePublic!=='function' || !rows.some(r=>r.a.length>=36)) return phases
  const snapshot=await getSnapshot(date)
  if (!snapshot?.day || snapshot.day>date) return phases
  const market=new Map(snapshot.stocks.map(q=>[q.symbol,q]))
  for (const row of rows) {
    const b=row.a.at(-1)
    if (b?.date!==snapshot.day) continue
    const p=weeklyPublicPhase(market.get(row.symbol)?.phase_v1,b.date,b.c)
    if (p) phases.set(row.symbol,p)
  }
  return phases
}
function mount(el,ctx,tools){
  const {root,box,wrap}=container(el)
  wrap.innerHTML=`<div class="head"><div>${tools?'<h2>逐只看周线</h2>':'<h1>周线观察台</h1>'}</div>
    <div class="bar"><button id="sample">研究样本</button><button id="mine">我的自选</button><select id="groups" aria-label="自选分组" hidden><option value="">所有分组</option></select><button id="refresh">刷新</button></div></div>
    <div class="bar"><label>回看至 <input type="date" id="date"></label><input id="find" placeholder="本页名称或代码" aria-label="搜索股票"><button id="all" class="on">全部</button><button id="change">本周变化</button><button id="risk">转弱</button><button id="alarm">近期加速</button><button id="again">反转 / 收复四周收盘高点</button></div>
    <div id="info" class="muted"></div><div class="grid"><div><div id="list"></div><div class="bar" id="pages"></div></div><article id="panel" class="card"></article></div>
    <details style="margin-top:14px"><summary>查看计算方式与限制</summary><p>仅作复盘，未连接交易。按交易日聚合，周五北京时间 16 点后确认本周，节假日周同样等待至周五。到线幅度按周收为起点，均线固定为本周数值。加速要求半年涨幅 ≥ 30%，创 26 周收盘新高，四周涨幅 ≥ 25% 且复合周涨速超过此前八周。反转要求此前十二周收于各自二十四周线下，本周放量收复，日均量为前十个交易周均值的 1.5 倍以上。收复四周收盘高点要求此前十三周曾失守十周线，本周收盘高于十周线和前四周最高周收，三十周线高于四周前。前四周盘中最高价需另行核对。缺失交易周会跳过。筛选仅作用于当页。</p></details>`
  const $=id=>root.getElementById(id)
  $('date').max=$('date').value=cutoff()
  let mode=ctx.api.watchlistList?'mine':'sample',filter='all',selected=cases[0].symbol,batch=[],source=[],page=0,controller=null,epoch=0
  let phases=new Map()
  const filters={all:()=>true,change:b=>b?.changed,risk:b=>b?.risk,alarm:b=>b?.recent,again:b=>b?.reclaim||b?.restart}
  function drawPhase(){
    const slot=$('watch-phase'),p=phases.get(selected)
    if (slot && p) slot.innerHTML=phaseSummary(p)+phaseDetail(p)
  }
  function draw(){
    const term=$('find').value.toLowerCase()
    const visible=batch.filter(r=>(r.symbol+(r.name||'')).toLowerCase().includes(term)&&filters[filter](r.a.at(-1)))
    const row=visible.find(x=>x.symbol===selected)||visible[0]
    if(row)selected=row.symbol
    $('list').innerHTML=visible.map(r=>{
      const b=r.a.at(-1)
      return '<button class="item '+(r===row?'on':'')+'" data-code="'+esc(r.symbol)+'"><b>'+esc(r.name||r.symbol)+'</b><span class="tag '+(b?.tone||'soft')+'">'+(b?.state||'数据不足')+'</span><small>'+esc(r.symbol)+(b?.changed?' · 有变化':'')+'</small><span class="muted">'+(b?.date||'—')+'</span></button>'
    }).join('')||'暂无匹配数据'
    $('panel').innerHTML=row?detail(row):'没有符合条件的股票。可重置筛选或切换到研究样本。'
    drawPhase()
    if($('preview')){
      if(!ctx.ui?.openStockPreview)$('preview').hidden=true
      else $('preview').onclick=()=>ctx.ui.openStockPreview({symbol:row.symbol,name:row.name,navList:visible.map(({symbol,name})=>({symbol,name}))})
    }
  }
  async function load(){
    controller?.abort()
    const token=++epoch
    controller=new AbortController()
    const {signal}=controller
    for(const id of ['sample','mine'])$(id).classList.toggle('on',mode===id)
    $('groups').hidden=mode!=='mine'||$('groups').options.length<=1
    batch=[]
    phases.clear()
    $('info').textContent='正在读取已完成周线…'
    $('pages').replaceChildren()
    draw()
    $('panel').textContent='正在读取周线…'
    const date=[$('date').value||cutoff(),cutoff()].sort()[0]
    try{
      const list=mode==='sample'?cases:(await ctx.api.watchlistList()).symbols
      if(token!==epoch)return
      const group=mode==='mine'?$('groups').value:''
      source=group?list.filter(item=>item.group_ids?.includes(group)):list
      if(!source.length){
        draw()
        $('info').textContent='当前自选为空，可切换到「研究样本」查看 11 只案例股。'
        return
      }
      page=Math.min(page,Math.floor((source.length-1)/24))
      const items=source.slice(page*24,page*24+24)
      const ready=await reviewRows(ctx,items,date,signal)
      if(token!==epoch)return
      batch=ready
      $('info').textContent='共 '+source.length+' 只　·　本页 '+batch.length+' 只　·　十周线下 '+batch.filter(r=>r.a.at(-1)?.c<r.a.at(-1)?.m10).length+' 只　·　最近四周加速 '+batch.filter(r=>r.a.at(-1)?.recent).length+' 只　·　数据不足 '+batch.filter(r=>r.a.length<36).length+' 只　·　筛选仅限本页，请核对行情日期'
      if(source.length>24){
        for(const [delta,title] of [[-1,'上一页'],[1,'下一页']]){
          const button=document.createElement('button')
          button.textContent=title
          button.disabled=page+delta<0||(page+delta)*24>=source.length
          button.onclick=()=>{page+=delta;load()}
          $('pages').append(button)
        }
      }
      draw()
      watchPhases(tools?.getSnapshot,date,ready).then(result=>{
        if(token!==epoch || signal.aborted)return
        phases=result
        drawPhase()
      }).catch(()=>{}) // Optional market data must not block the standalone review.
    }catch{if(token===epoch){draw();$('info').textContent='自选或行情读取失败，请检查宿主与本地日线。'}}
  }
  function switchPool(id){
    mode=id
    page=0
    $('find').value=''
    $(filter).classList.remove('on')
    filter='all'
    $('all').classList.add('on')
    load()
  }
  for(const id of ['sample','mine'])$(id).onclick=()=>switchPool(id)
  $('groups').onchange=()=>switchPool('mine')
  if(ctx.api.watchlistGroups)ctx.api.watchlistGroups().then(({groups})=>{
    if(!box.isConnected)return
    for(const g of groups)$('groups').add(new Option(g.name,g.id))
    $('groups').hidden=mode!=='mine'||!groups.length
  }).catch(()=>{})
  for(const id of Object.keys(filters))$(id).onclick=()=>{$(filter).classList.remove('on');filter=id;$(id).classList.add('on');draw()}
  $('list').onclick=e=>{const b=e.target.closest('[data-code]');if(b){selected=b.dataset.code;draw()}}
  if(ctx.demo)$('mine').hidden=true
  $('find').oninput=draw
  $('date').onchange=$('refresh').onclick=load
  load()
  return ()=>{epoch++;controller?.abort();box.remove()}
}
function side(el,ctx,props){
  const {box,wrap}=container(el)
  wrap.classList.add('compact')
  let last='',abort
  function update(p){
    const date=[p.selectedDate||p.strategyDate||cutoff(),cutoff()].sort()[0]
    const key=p.symbol+date
    if(key===last)return
    last=key
    abort?.abort()
    abort=new AbortController()
    wrap.textContent='正在读取周线…'
    fetchRow(ctx,{symbol:p.symbol,name:p.name},date,abort.signal).then(row=>{
      if(last===key)wrap.innerHTML=detail(row,true)
    }).catch(()=>{if(last===key)wrap.textContent='日线读取失败，请核对行情后刷新。'})
  }
  update(props)
  return {update,unmount(){last='';abort?.abort();box.remove()}}
}
const weeklyDeskPack={
  id:'research.weekly-desk',apiVersion:1,
  routes:[{id:'weekly-desk',path:'/weekly-desk',mount}],
  navigation:[{id:'weekly-desk',routeId:'weekly-desk',label:'周线观察台',icon:'LineChart'}],
  slots:[{id:'weekly-date',name:'stock-preview.side-panels',label:'周线复盘',mount:side}]
}
export default weeklyDeskPack
