// Page Pack v1 has no user-scoped store. Each hub owns one list and the
// only way to carry it to another page is an explicit local JSON transfer.
const researchStates=['待研究','继续跟踪','暂缓']
const researchDay=d=>typeof d==='string' && /^\d{4}-\d{2}-\d{2}$/.test(d)
  && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d

function researchEvent(input,state) {
  function check(ok) {
    if (!ok) throw Error('请核对事件、日期、状态和股票证据。')
  }
  const text=s=>typeof s==='string' && s.trim().length>0 && !/[\x00-\x1f]/.test(s)
  const metric=(n,rank=false)=>{
    if (n==null) return null
    check(Number.isFinite(n) && (rank?n>=0 && n<=100:n>0))
    return n
  }
  const {id,day,industry,route,stocks}=input||{}
  check(text(id) && text(industry) && researchDay(day) && ['trend','reclaim'].includes(route))
  check(researchStates.includes(state) && Array.isArray(stocks) && stocks.length)
  const rows=new Map()
  for(const item of stocks){
    const {symbol,name,close,m10,m24,rps}=item||{}
    check(text(symbol) && /^\d{6}\.(SH|SZ|BJ)$/i.test(symbol) && (name==null||typeof name==='string'))
    const key=symbol.toUpperCase()
    if(!rows.has(key)) rows.set(key,Object.freeze({
      symbol:key,name:name?.trim()||key,close:metric(close),m10:metric(m10),m24:metric(m24),rps:metric(rps,true)
    }))
  }
  // Never copy account, position or other fields from host objects to the file.
  return Object.freeze({id,day,industry,route,state,stocks:Object.freeze([...rows.values()])})
}

function createResearch(ctx,getSnapshot) {
  const events=new Map(), listeners=new Set()
  let disposeView, refreshView, closed=false
  const notify=id=>{for(const fn of listeners) fn(id)}
  const api={
    has:id=>events.has(id),
    list:()=>[...events.values()],
    subscribe(fn){
      listeners.add(fn)
      return ()=>listeners.delete(fn)
    },
    add(input){
      if(closed || events.has(input?.id)) return false
      const event=researchEvent(input,researchStates[0])
      events.set(event.id,event)
      notify(event.id)
      return true
    },
    setState(id,state){
      const old=events.get(id)
      if(!old || !researchStates.includes(state) || old.state===state) return false
      events.set(id,Object.freeze({...old,state}))
      notify()
      return true
    },
    remove(id){
      if(!events.delete(id)) return false
      notify()
      return true
    },
    exportText(){
      return JSON.stringify({format:'weekly-desk.research',version:1,events:api.list()})
    },
    importText(text){
      const file=JSON.parse(text)
      if(closed || file?.format!=='weekly-desk.research' || file.version!==1 || !Array.isArray(file.events))
        throw Error('需要周线观察台的研究清单 JSON 文件。')
      // Validate the complete file before changing this page.
      const rows=file.events.map(e=>researchEvent(e,e?.state))
      const before=events.size
      for(const e of rows) if(!events.has(e.id)) events.set(e.id,e)
      const added=events.size-before
      if(added) notify()
      return {added,skipped:rows.length-added}
    },
    mount(el){
      disposeView?.()
      const view=mountResearchList(el,ctx,getSnapshot,api)
      refreshView=view.refresh
      disposeView=()=>{view.dispose();refreshView=disposeView=null}
      return disposeView
    },
    refresh:()=>refreshView?.(),
    dispose(){
      closed=true
      disposeView?.()
      listeners.clear()
      events.clear()
    }
  }
  return api
}

function researchComparison(event,latest,canPreview) {
  const trend=event.route==='trend'
  const avg=trend?'m10':'m24'
  const basis=trend?'十周线':'二十四周线'
  const valid=n=>Number.isFinite(n) && n>0
  const values=s=>'周收 '+money(s.close)+' · 十周 '+money(s.m10)+' · 二十四周 '+money(s.m24)+' · RPS '+money(s.rps)
  const older=latest && latest.day<event.day
  let above=0, missing=0
  const rows=event.stocks.map((s,i)=>{
    const q=older?null:latest?.quotes.get(s.symbol)
    const available=valid(q?.close) && !q.suspended
    const ready=available && valid(q[avg])
    const equal=ready && Math.abs(q.close-q[avg])<=q[avg]*1e-12
    if(!ready) missing++
    else if(!equal && q.close>q[avg]) above++
    const label=!latest?'待复核':older?'暂无可比截面':q?.suspended?'停牌':!available?'无有效报价':!ready?'均线缺失':
      equal?'收在'+basis:q.close>q[avg]?'高于'+basis:trend && q.twice?'连续两周低于十周线':'低于'+basis
    const tone=!ready || equal?'soft':q.close<q[avg]?'risk':'up'
    return `<div class="wr-stock">
      <button data-research-stock="${i}" ${canPreview?'':'disabled'}><b>${esc(s.name)} ${canPreview?'↗':''}</b><small>${esc(s.symbol)}</small></button>
      <div><div>当时　${values(s)}</div><div>最新　${available?values(q):'—'}</div></div>
      <span class="tag ${tone}">${label}</span>
    </div>`
  })
  const note=!latest?'':older?'最新可用截面早于首次触发日，暂不比较。':
    latest.day===event.day?'最新截面与首次触发日相同。':'最新截面 '+latest.day+'。'
  const summary=!latest || older?'':`原名单 ${rows.length} 只中，${above} 只高于${basis}，${missing} 只缺数据。`
  return `<div class="wr-detail"><small>${esc(note)}${summary}周收和均线为各自截面的前复权值，RPS 为 13 周相对强度。缺失记为 —。</small>
    ${rows.join('')}</div>`
}

function mountResearchList(el,ctx,getSnapshot,research) {
  el.innerHTML=`<style>
    .wr-list{margin:14px 0;container-type:inline-size;overflow-wrap:anywhere}
    .wr-list .head{margin-bottom:6px}
    .wr-list button,.wr-list select{font-size:13px}
    .wr-list .bar{gap:6px}
    .wr-entry{border-top:1px solid var(--line);margin-top:9px;padding-top:9px}
    .wr-entry>div:first-child{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}
    .wr-entry [data-research-event],.wr-stock button{text-align:left;border:0;padding:4px 0}
    .wr-stock button:disabled{cursor:default;opacity:1}
    .wr-entry [aria-expanded=true]{color:var(--brand)}
    .wr-detail{margin:8px 0;max-height:400px;overflow:auto;padding-right:5px}
    .wr-stock{display:grid;grid-template-columns:minmax(100px,1fr) 4fr auto;align-items:center;gap:10px;
      border-top:1px solid var(--line);margin-top:6px;padding-top:6px;font-size:13px;font-variant-numeric:tabular-nums}
    .wr-stock>div>div:first-child{opacity:.7}
    @container(max-width:720px){
      .wr-stock{grid-template-columns:1fr auto;gap:5px}
      .wr-stock>div{grid-row:2;grid-column:1/-1;font-size:12px}
    }
  </style>
  <section class="card wr-list">
    <div class="head"><h3>事件研究清单 <span data-research-count></span></h3>
      <div class="bar">
        <button data-research-refresh>按最新周线复核</button>
        <button data-research-export>导出 JSON</button>
        <button data-research-import>导入 JSON</button>
        <input type="file" hidden data-research-file accept=".json,application/json">
      </div>
    </div>
    <small>仅本页保留。刷新浏览器或离开观察台前请导出，下次导入可继续。不会改动宿主自选。</small>
    <small role="status" data-research-io></small>
    <small role="status" data-research-asof></small>
    <div data-research-list></div>
  </section>`
  const $=key=>el.querySelector('[data-research-'+key+']')
  const list=$('list'), io=$('io'), asof=$('asof'), file=$('file')
  let active, removing, latest, closed=false, generation=0
  function render(added) {
    if(closed) return
    const entries=research.list().reverse()
    if(added) active=added
    if(active===undefined || (active!==null && !research.has(active))) active=entries[0]?.id
    $('count').textContent=entries.length?'· '+entries.length+' 件':''
    $('export').disabled=!entries.length
    $('refresh').disabled=!entries.length
    if(!entries.length){
      generation++
      active=undefined
      latest=null
      asof.textContent=''
      list.innerHTML='<small>在「行业与标的」收录事件，即可对照首次触发和最新周线。</small>'
      return
    }
    list.innerHTML=entries.map(e=>{
      const id=esc(e.id)
      const title=esc(e.industry)+' · '+(e.route==='trend'?'趋势突破':'反转观察')
      const expanded=active===e.id
      return `<div class="wr-entry">
        <div><button data-research-event="${id}" aria-expanded="${expanded}">
          <b>${expanded?'▾':'▸'} ${title}</b><small>首次触发 ${e.day} · 原名单 ${e.stocks.length} 只</small>
        </button>
        <div class="bar">
          <select data-research-state="${id}" aria-label="${title} 研究状态">
            ${researchStates.map(state=>`<option ${state===e.state?'selected':''}>${state}</option>`).join('')}
          </select>
          ${removing===e.id?`<button data-research-confirm="${id}">确认移除</button><button data-research-cancel>取消</button>`:
            `<button data-research-remove="${id}">移除</button>`}
        </div></div>
        ${expanded?researchComparison(e,latest,!!ctx.ui?.openStockPreview):''}
      </div>`
    }).join('')
  }
  async function refresh() {
    if(closed || !research.list().length) return
    const ticket=++generation
    latest=null
    asof.textContent='正在读取最新完整周…'
    render()
    try {
      const {day,stocks}=await getSnapshot()
      if(closed || generation!==ticket) return
      if(!researchDay(day) || !Array.isArray(stocks)) throw Error()
      latest={day,quotes:new Map(stocks.map(s=>[s.symbol,s]))}
      asof.textContent='最近可用周线截至 '+day
    } catch {
      if(closed || generation!==ticket) return
      asof.textContent='读取周线失败，已保留原始证据。请核对行情后重试。'
    }
    render()
  }
  list.onclick=e=>{
    const b=e.target.closest('button')
    if(!b) return
    const d=b.dataset
    if(d.researchStock!==undefined){
      const event=research.list().find(row=>row.id===active)
      const navList=event.stocks.map(({symbol,name})=>({symbol,name}))
      ctx.ui?.openStockPreview?.({...navList[Number(d.researchStock)],navList})
      return
    }
    removing=d.researchRemove
    if(d.researchEvent) active=active===d.researchEvent?null:d.researchEvent
    if(d.researchConfirm) research.remove(d.researchConfirm)
    else render()
  }
  list.onchange=e=>{
    removing=undefined
    research.setState(e.target.dataset.researchState,e.target.value)
  }
  $('refresh').onclick=refresh
  $('export').onclick=()=>{
    const url=URL.createObjectURL(new Blob([research.exportText()],{type:'application/json'}))
    const a=document.createElement('a')
    a.href=url
    a.download='weekly-research-'+cutoff()+'.json'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  $('import').onclick=()=>file.click()
  file.onchange=async()=>{
    const selected=file.files[0]
    file.value=''
    if(!selected) return
    try {
      const text=await selected.text()
      if(closed) return
      const {added,skipped}=research.importText(text)
      io.textContent=`已导入 ${added} 件，跳过重复事件 ${skipped} 件。已有名单和状态保留。`
      if(added) refresh()
    } catch {
      if(!closed) io.textContent='导入失败，清单未变。请使用观察台导出的有效 JSON 文件。'
    }
  }
  const unsubscribe=research.subscribe(render)
  render()
  refresh()
  return {refresh,dispose(){
    closed=true
    unsubscribe()
    generation++
    latest=null
    el.replaceChildren()
  }}
}
