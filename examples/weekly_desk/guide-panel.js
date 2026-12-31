// A local drill-down stack keeps search, tab, chart and scroll position intact.
function dgPanel(node,options){
  const {ctx,s,ui,initial,open,changed}=options
  const service=ui.dg, sheet=node.closest('.sheet')
  sheet.classList.add('dg-sheet')
  let page=initial,dead=false,stamp=0
  const stack=[]
  const exists=k=>k&&s.stocks[k]&&s.insights?.rows?.[k]
  const el=q=>node.querySelector(q)
  function enter(next){
    stack.push({...page,scroll:sheet.scrollTop})
    page=next
    show()
  }
  function change(tab){
    if(tab===page.tab)return
    if(!Object.hasOwn(dgMenu,tab)&&!Object.hasOwn(dgTabs,tab))return
    if(page.k&&Object.hasOwn(dgMenu,tab))return enter({tab})
    page.tab=tab
    show()
  }
  function frame(){
    const {ic}=weeklyUI
    const k=page.k,stock=s.stocks[k]
    const map=k?dgTabs:dgMenu
    const prior=stack.at(-1)
    const back=prior?dgLink('data-dg-back','返回'+(dgTabs[prior.tab]||dgMenu[prior.tab])):
      node.pdParent?dgLink('data-a="pdReturn"','返回主线变化'):''
    const label=k?'个股复核':'本周研判'
    sheet.setAttribute('aria-label',label)
    const heading=sheet.querySelector(':scope > .row > h2')
    if(heading)heading.textContent=label
    const head=k?`<div class="dg-ident"><h2>${esc(stock?.name||k)}</h2><small>${esc(k)} · ${esc(stock?.l3_name||'行业待补')}</small></div>`:
      '<small>仅看当时已完成的周线</small>'
    node.innerHTML=`<div class="dg-page">
      <div class="dg-flex dg-spaced dg-meta"><div class="dg-flex">${back}${head}</div>
        <div class="dg-flex"><small>周收 · ${esc(s.day)}</small>
          ${exists(k)&&ui.stock!==k?dgLink('data-dg-chart','看主图',ic('next',13)):''}</div></div>
      <div class="dg-tabs" role="group" aria-label="复核内容">
        ${Object.entries(map).filter(([id])=>id!=='queue'||ui.canFollow).map(([id,label])=>
          `<button type="button" data-dg-tab="${id}" aria-pressed="${id===page.tab}" ${k&&!exists(k)&&id!=='thesis'?'disabled':''}>${label}</button>`
        ).join('')}
      </div>
      <section data-dg-body aria-live="polite"></section></div>`
    sheet.scrollTop=0
    el('.dg-tabs [aria-pressed=true]')?.focus({preventScroll:true})
  }
  async function show(refresh=false,restore=false){
    const n=++stamp
    const {tab,k}=page
    const topic=['entry','hold'].includes(tab)?'paths':tab
    const alive=()=>!dead&&stamp===n&&node.isConnected&&service.active()
    const opts={ui,s,ctx,k,service,changed,alive}
    ui.dgRefreshPanel=null
    frame()
    const dest=el('[data-dg-body]')
    try{
      if(tab==='thesis'||tab==='queue'){
        if(tab==='queue')dgQueue(dest,opts)
        else dgThesis(dest,opts)
        if(ui.canFollow){
          dgSaved(el('[data-dg-saved]'),opts)
          // Calendar and sector checks may finish after the user opens the drawer.
          // Preserve the archive request, keyboard position and any in-progress draft.
          const update=()=>{
            if(!alive())return
            if(tab==='thesis')return el('[data-dg-personal]')?.dgRecheck?.()
            const saved=el('[data-dg-saved]')
            const before=el('[data-dg-note]:focus,[data-dg-open]:focus')
            const scroll=sheet.scrollTop
            const expanded=!!el('[data-dg-rest][open]')
            dgQueue(dest,opts)
            if(saved)el('[data-dg-saved]')?.replaceWith(saved)
            if(expanded)el('[data-dg-rest]')?.setAttribute('open','')
            if(before){
              const field=before.dataset.dgNote?'dg-note':'dg-open'
              el('[data-'+field+'="'+before.getAttribute('data-'+field)+'"]')?.focus({preventScroll:true})
            }
            sheet.scrollTop=scroll
          }
          ui.dgRefreshPanel=update
        }
      }else{
        const q=k?{symbol:k}:{}
        if(tab==='batch'){
          if(page.batch?.origin)q.origin=page.batch.origin
          if(page.batch?.industry)q.industry=page.batch.industry
        }
        dest.innerHTML=dgBlank(dgLoading[topic])
        dest.setAttribute('aria-busy','true')
        const d=await service.read(topic,q,refresh)
        if(!alive())return
        dest.removeAttribute('aria-busy')
        changed()
        if(tab==='rotation')dgRotation(dest,d,page.rotation??={},s,ui)
        if(tab==='feedback')dest.innerHTML=dgFeedback(d,s,ui)
        if(tab==='watch')sqWatch(dest,d,page.watch??={},s,ui,opts,refresh)
        if(tab==='entry')dest.innerHTML=dgEntry(d,s,ui)
        if(tab==='hold'){
          dest.innerHTML=dgHold(d,s,ui)
          const risk=el('[data-dg-stress]'),industry=el('[data-dg-industry-now]')
          if(risk)dgRiskWidget(risk,s,ui,k)
          if(industry){
            const group=s.stocks[k]?.l2_name
            industry.innerHTML='<p>正在核对二级行业…</p>'
            service.read('rotation').then(r=>{
              if(alive())industry.innerHTML=dgIndustryLine(r,group)
            }).catch(()=>{if(alive())industry.innerHTML=dgIndustryLine(null,group)})
          }
        }
        if(tab==='entry'||tab==='hold'){
          const box=node.ownerDocument.createElement('div')
          box.dataset.sqResponse=k
          const above=el('.dg-hero')||el('.dg-rule')
          if(above)above.after(box)
          else dest.append(box)
          box.innerHTML='<small>正在比较近四周的量价变化…</small>'
          service.read('response',{symbol:k},refresh).then(r=>{
            if(alive())box.innerHTML=sqResponse(r,ui,tab)
          }).catch(e=>{if(alive())box.innerHTML=dgBlank(dgError(e))+dgLink('data-dg-retry','重试')})
        }
        if(tab==='similar')dgSimilar(dest,d)
        if(tab==='batch')dgBatch(dest,d,page.batch??={},(origin,industry)=>{
          if(!alive())return
          page.batch={origin,industry,method:page.batch.method,depth:page.batch.depth}
          show()
        })
      }
      if(alive()&&ui.canFollow&&s.day>='2026-12-25')dest.insertAdjacentHTML('beforeend',dgEvidence(tab))
      if(restore&&page.scroll!=null)sheet.scrollTop=page.scroll
    }catch(err){
      if(!alive())return
      dest.removeAttribute('aria-busy')
      dest.innerHTML=dgBlank(dgError(err))+`<div class="dg-foot"><button type="button" class="btn" data-dg-retry>重新核对</button>
        ${tab==='batch'?dgLink('data-dg-reset','回到默认批次'):''}</div>`
    }
  }
  node.onclick=e=>{
    const b=e.target.closest('button')
    if(!b||b.disabled||!node.contains(b))return
    const d=b.dataset
    if(d.dgTab)return change(d.dgTab)
    if(d.dgOpen&&exists(d.dgOpen)){
      const held=ui.canFollow&&[...(ui.recapHeld||[]),...(ui.summary?.held||[])].some(h=>h.symbol===d.dgOpen)
      return enter({tab:held?'hold':'entry',k:d.dgOpen})
    }
    if(d.dgNote&&swingCode(d.dgNote))return enter({tab:'thesis',k:d.dgNote})
    if(d.dgIndustry)return enter({tab:'rotation',rotation:{name:d.dgIndustry}})
    if(d.dgChart!=null&&exists(page.k))return open(page.k)
    if(d.dgBack!=null&&stack.length){page=stack.pop();return show(false,true)}
    if(d.dgRetry!=null)return show(true)
    if(d.dgReset!=null){page.batch={};return show(true)}
  }
  show()
  return ()=>{dead=true;stamp++;node.onclick=null;ui.dgRefreshPanel=null}
}
