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
    ...(ctx.demo?[]:[['events','找行业机会']]),['board','筛选更多股票'],
    ['watch','检查我的自选'],['book','检查我的持仓'],['journal','我的复盘记录']
  ]
  wrap.innerHTML=`<style>
    .wrap{padding-top:0}
    .topbar,.title,.tools{display:flex;align-items:center;gap:10px}
    .topbar{position:sticky;top:0;z-index:4;padding:12px 0;background:light-dark(#fafafa,#101214);justify-content:space-between;border-bottom:1px solid var(--line)}
    .title{font-size:20px;line-height:32px}
    .title svg{color:var(--brand)}
    .tools{position:relative}
    .tools button{font-size:13px}
    .back{color:var(--brand);border:none}
    nav{position:absolute;right:0;top:calc(100% + 6px);padding:6px;background:var(--wash);border:1px solid var(--line);border-radius:10px;box-shadow:0 10px 32px #0002;width:185px}
    nav button{width:100%;border:0;text-align:left;padding:9px 12px}
    @media(max-width:767px){.title{padding-left:calc(40px + env(safe-area-inset-left, 0px));font-size:16px}.tools,.topbar{gap:2px}.title svg{display:none}.tools button{padding:6px}}
  </style>
  <header class="topbar">
    <h1 class="title"><svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none">
      <path d="M2 17l6-7 5 4 8-10m-6 0h6v6"/></svg>周线观察台</h1>
    <div class="tools">
      <button class="back" data-view="focus" hidden>← 返回本周</button>
      <button id="toolsToggle" aria-controls="toolMenu" aria-expanded="false">更多工具 ⌄</button>
      <nav aria-label="周线功能" id="toolMenu" hidden>${views.map(([id,title])=>'<button data-view="'+id+'">'+title+'</button>').join('')}</nav>
    </div>
  </header>
  <div id="surface"><div id="discovery"></div></div>`
  const surface=root.getElementById('surface')
  const menu=root.getElementById('toolMenu'),toggle=root.getElementById('toolsToggle')
  const back=root.querySelector('.back')
  function showTools(show){
    menu.hidden=!show
    toggle.setAttribute('aria-expanded',String(show))
  }
  toggle.onclick=()=>showTools(menu.hidden)
  const outside=e=>{if(!e.composedPath().includes(toggle.parentNode))showTools(false)}
  el.ownerDocument.addEventListener('pointerdown',outside)
  toggle.parentNode.onfocusout=e=>{if(!toggle.parentNode.contains(e.relatedTarget))showTools(false)}
  toggle.parentNode.onkeydown=e=>{if(e.key==='Escape'){showTools(false);toggle.focus()}}
  const discovery=root.getElementById('discovery')
  const main=mountDiscovery(discovery,ctx,{...tools,open})
  // Keep dates, private drafts and filters across views. Release account data on exit.
  let watch,book
  function open(id,initial=false){
    const journal=id==='journal'
    if(journal)id='focus'
    back.hidden=id==='focus'
    const personal=id==='watch'||id==='book'
    discovery.hidden=personal
    if(!personal)main.show(id)
    if(book&&id!=='book'){
      book.dispose()
      book.panel.remove()
      book=null
    }
    if(watch)watch.panel.hidden=id!=='watch'
    function start(mountView){
      const panel=document.createElement('div')
      surface.append(panel)
      return {panel,dispose:mountView(panel,ctx,tools)}
    }
    if(id==='watch'){
      if(watch)research.refresh()
      else watch=start(mountWatch)
    }
    if(id==='book'&&!book)book=start(mountHoldings)
    showTools(false)
    if(!initial) (id==='focus'?toggle:back).focus({preventScroll:true})
    if(journal)main.journal()
    else if(!initial)wrap.scrollIntoView({block:'start'})
    for(const b of root.querySelectorAll('[data-view]')){
      b.classList.toggle('on',b.dataset.view===id)
      b.setAttribute('aria-pressed',String(b.dataset.view===id))
    }
  }
  for(const b of root.querySelectorAll('[data-view]'))b.onclick=()=>open(b.dataset.view)
  open('focus',true)
  return ()=>{
    el.ownerDocument.removeEventListener('pointerdown',outside)
    book?.dispose()
    watch?.dispose()
    main.dispose()
    research.dispose()
    box.remove()
  }
}
