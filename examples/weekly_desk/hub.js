// Preserve the public 2.3 stock table. Optional evidence is a separate
// columnar table tied to that exact observation, symbol and row order.
function decodeSnapshot(raw,key){
  const {columns,rows,phase_v1:phase,...meta}=raw
  if(key && meta.day>key)throw Error('截面晚于所选日期。')
  const unpack=(names,row)=>Object.fromEntries(names.map((name,i)=>[name,row[i]]))
  const linked=Array.isArray(phase?.columns)&&phase.rows?.length===rows.length
  const stocks=rows.map((row,i)=>{
    const stock=unpack(columns,row)
    if(linked && Array.isArray(phase.rows[i]) && phase.rows[i].length===phase.columns.length){
      const {symbol,...facts}=unpack(phase.columns,phase.rows[i])
      if(symbol===stock.symbol && facts.day===meta.day)stock.phase_v1=facts
    }
    return stock
  })
  return {...meta,stocks}
}
// Keep host data access here. Views share in-flight reads, never a stale date.
function mountHub(el,ctx){
  const {box,root,wrap}=container(el)
  const inflight=new Map()
  async function getSnapshot(asOf){
    const key=asOf||''
    if(inflight.has(key))return inflight.get(key)
    const promise=ctx.api.extensionRequest('research.weekly-desk',
      'discover'+(key?'?as_of='+encodeURIComponent(key):''),{timeoutMs:60000}).then(raw=>decodeSnapshot(raw,key))
    inflight.set(key,promise)
    try{return await promise}finally{inflight.delete(key)}
  }
  const research=createResearch(ctx,getSnapshot)
  const tools={getSnapshot,demo:ctx.demo,research,holdingLocks:new Set(),openHoldings:()=>open('book')}
  function mountWatch(el,ctx,tools){
    const events=document.createElement('div')
    const watchlist=document.createElement('div')
    el.append(events,watchlist)
    const closeEvents=research.mount(events)
    const closeWatch=mount(watchlist,ctx,tools)
    return ()=>{closeEvents();closeWatch?.()}
  }
  const views=[
    ['discover','行业与标的',mountDiscovery],
    ['watch','自选复盘',mountWatch],
    ['book','持仓复盘',mountHoldings]
  ]
  wrap.innerHTML=`<style>
    nav{display:flex;gap:4px;flex-wrap:wrap}nav button{font-size:15px;font-weight:600;border-color:transparent}
    .topbar{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;border-bottom:1px solid var(--line);padding-bottom:12px}
    .portal{flex-wrap:wrap;display:flex;gap:12px;align-items:center}a{color:inherit;text-decoration:none;font-size:13px;opacity:.85}a:hover{color:var(--brand)}
    /* The stock drawer floats over the upper-left corner on small screens. */
    @media(max-width:767px){nav{padding-inline-start:calc(52px + env(safe-area-inset-left, 0px))}}
    @container(max-width:500px){nav button{font-size:13px;padding:6px}}
  </style><div class="topbar">
    <nav aria-label="周线功能">${views.map(([id,title])=>'<button data-view="'+id+'">'+title+'</button>').join('')}</nav>
    ${ctx.demo?'<small>离线回看 · 三个历史截面</small>':'<div class="portal"><a href="/industry-analysis">行业板块</a><a href="/factors">因子库</a><a href="/signals">信号库</a><a href="/screener">策略选股</a><a href="/backtest">回测</a></div>'}
  </div><div id="surface"></div>`
  const surface=root.getElementById('surface')
  // Keep a user's historical filters while inspecting another tab. Account
  // data lives only in the active holdings tab, never in browser storage.
  const mounted=new Map()
  function open(id){
    for(const [key,tab] of mounted){
      tab.panel.hidden=key!==id
      if(key==='book'&&key!==id){
        tab.dispose?.()
        tab.panel.remove()
        mounted.delete(key)
      }
    }
    for(const b of root.querySelectorAll('[data-view]')){
      b.classList.toggle('on',b.dataset.view===id)
      b.setAttribute('aria-pressed',String(b.dataset.view===id))
    }
    if(mounted.has(id)){
      if(id==='watch')research.refresh()
      return
    }
    const view=views.find(v=>v[0]===id)
    const panel=document.createElement('div')
    surface.append(panel)
    const dispose=view[2](panel,ctx,tools)
    mounted.set(id,{panel,dispose})
  }
  for(const b of root.querySelectorAll('[data-view]'))b.onclick=()=>open(b.dataset.view)
  open('discover')
  return ()=>{
    for(const tab of mounted.values())tab.dispose?.()
    mounted.clear()
    research.dispose()
    box.remove()
  }
}
