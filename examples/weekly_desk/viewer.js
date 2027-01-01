// Keep the same order, native chart and quality expansion while stepping through a list.
const vwQualityLists=new WeakSet()
function vwSignal(item){
  if(!item)return ''
  return '<section class="vw-grade"><b>周中异动</b>　'+esc(item.slot||item.kind)+' · '+(item.steady?'连续两日守住':'待确认')+'</section>'
}
function vwRail(ui,s){
  const {num,ret}=weeklyUI
  const group=ui.source
  if(group.length<2)return ''
  const start=Math.floor(group.indexOf(ui.stock)/10)*10
  const items=group.slice(start,start+10).map(k=>{
    const r=s.stocks[k],x=s.insights.rows[k],item=ui.moveGroup?.get(k)
    const quote=ui.live&&wdTracking(ui.tape,s,k)
    const change=quote?quote.close/r.close-1:weeklyUI.ratio(r.close,r.prev_close)
    const label=item?(item.slot||item.kind):x.weekly.stage
    return `<button data-a="vwPick:${k}" aria-pressed="${k===ui.stock}">
      <span class="row"><b class="clip">${esc(r.name)}</b>${ret(change,1)}</span>
      <small class="clip">${k.slice(0,6)}　${esc(label)}</small></button>`
  }).join('')
  return `<aside class="panel vw-rail"><div class="row"><b>当前名单</b><small>${ui.live&&ui.tape?.tracking?.day>s.day?'周中涨幅':'周涨跌'}</small></div>
    <div class="vw-codes">${items}</div><small>第 ${1+start/10} / ${Math.ceil(group.length/10)} 页</small></aside>`
}
function vwValuation(s,k){
  const v=s.quality?.valuations?.[k]
  const cells=[['总市值','total_mv','亿'],['流通市值','circ_mv','亿'],['PE (TTM)','pe_ttm','倍'],['PE (静)','pe','倍'],['PB','pb','倍'],['PS (TTM)','ps_ttm','倍']]
  return `<div class="vw-value" aria-label="估值快照"><small>估值 · ${esc(s.day)}${v?'':' · 当日暂无估值'}</small><div>${cells.map(([label,key,unit])=>{
    const n=v?.[key]
    const text=!Number.isFinite(n)?'—':(key==='pe'||key==='pe_ttm')&&n<0?'亏损':weeklyUI.num(n,2)+unit
    return `<span><small>${label}</small><b>${text}</b></span>`
  }).join('')}</div></div>`
}

function vwDetail(ui,s,k,{tags,concepts,notes,evidence}){
  const {btn,tag,ret,ratio,num,kv}=weeklyUI
  const r=s.stocks[k],x=s.insights.rows[k],item=ui.moveGroup?.get(k)
  const recent=wdTracking(ui.tape,s,k),d=ui.live&&recent
  const rail=ui.source.length>1
  const change=d?d.change:ratio(r.close,r.prev_close)
  const view=vwReading(ui,s,k)
  const evidencePanel=vwFold('入榜与量价依据',esc(view.route),
    vwSignal(item)+wdPosition(x,true)+'<div data-shift-for="'+k+'">'+wdShiftDetail(s,k)+'</div>'+
    wdWaveDetail(ui,s,k,true)+notes+evidence,'data-vw-evidence')
  const basics=kv('周量比',num(r.vol)+' 倍')+kv('距十周线',ret(ratio(r.close,r.m10)))+
    kv('距前四周高点',ret(ratio(r.close,x.h4)))+
    (weeklyAlert(s,r)?kv(s.settings.alert_weeks+' 周涨幅',ret(r.alert_return))+
      kv(s.settings.alert_weeks+' 周 RPS',num(r.alert_rps,1)):'')
  const quality=wdQualityDetail(view.q,r,x.scores.general.total,true)+
    '<div data-vw-peers></div>'+
    vwFold('相对强度曲线','个股 / 中证全指','<div data-vw-rs></div>','data-vw-relative')+
    vwFold('日、周、月走势',esc(x.weekly.stage),basics+wdEvidenceDetail(ui,s,k,true),'data-vw-periods')+
    evidencePanel
  const qualityPanel=vwFold('趋势质量','走势、同行与量价依据',quality,
    'data-vw-quality'+(vwQualityLists.has(ui.source)?' open':''))
  const diagnosis='<div class="vw-diagnosis" data-vw-diagnosis="'+k+'">'+
    '<div data-vw-anchors>'+vwAnchors(view)+'</div>'+
    '<div data-vw-signals>'+vwFacts(view)+'</div>'+
    (ui.dg?'<div data-sq-response="'+k+'"><small>正在核对量价…</small></div>':'')+
    '<div data-rank-for="'+k+'">'+wdRankStory(s,k)+'</div>'+
    qualityPanel+
    '<div data-vw-record>'+vwRecord(vwCarry(ui,s,k))+'</div>'+
    (typeof pdStockNote==='function'?pdStockNote(ui,s,k):'')+
    (typeof leaderTrail==='function'?'<div data-leader-trail="'+esc(k)+'">'+leaderTrail(ui,s,k)+'</div>':'')+
    vwHolding(ui,s,view)+(ui.lineView&&s.lines?ltStrip(ui,s,k):'')+
    (ui.replay||typeof lcStock!=='function'?'':'<div data-lc-stock="'+k+'">'+lcStock(s,k)+'</div>')+
    '<button class="vw-recent" data-a="vwHistory"><b>近期变化</b><span data-vw-recent>正在核对…</span>'+weeklyUI.ic('next',14)+'</button>'+
    '<div class="jr-facts" data-vw-repair></div><div data-dx-note></div></div>'
  const momentum=typeof wmProof==='function'?wmProof(ui,s,k):''
  const history=(ui.dg?'<div class="dg-page vw-paths" data-vw-paths></div>':'')+
    '<div data-journey-facts><p class="pad sm">正在核对近期走势…</p></div>'+
    vwFold('周线关键节点','入榜与历周名次','<section data-life class="life-box"></section>'+
      btn('past:'+k,'看历周突破记录','history','link pad'),'data-vw-weeks')+
    vwFold('日线形态与提示',momentum?'含持续走强记录':'近 240 日',
      momentum+'<div class="pt-detail" data-pt-detail></div>','data-vw-patterns'+(momentum&&item?' open':''))
  const card=drCard(ui.canFollow?ui:{...ui,activeRounds:null,library:{history:()=>[]}},s,k,true)
  const thesis=(ui.dg?'<div class="dg-page vw-thesis" data-vw-thesis></div>':'')+card+concepts
  // Pane 1 was a standalone quality page. Old internal links reopen Current.
  const panes=[[0,'当前判断',diagnosis],[2,'趋势演变',history],[3,'投资逻辑',thesis]]
  const active=panes.some(([id])=>id===ui.pane)?ui.pane:0
  const stats=[['周收 '+s.day.slice(5),num(r.close)],['周中涨幅',recent?ret(recent.close/r.close-1,2):'—'],
    [recent?'五日量比':'周量比',num(recent?recent.ratio5:r.vol)+'×'],['十周线',num(r.m10)],['二十周线',num(x.ma20)]]
  return `<section class="vw" data-pane="${active}">
   <div class="row vw-top">
    <div class="flex"><button class="btn vw-back" data-a="back" title="返回${esc(ui.origin)}">← <span class="clip">返回${esc(ui.origin)}</span></button>
    ${rail?btn('vwRail',ui.hideRail?'展开名单':'收起名单','list','link vw-fold'):''}</div>
    <div class="flex">${rail?btn('switch:-1','','prev','btn square','上一只')+'<small>'+(ui.source.indexOf(k)+1)+' / '+ui.source.length+'</small>'+btn('switch:1','','next','btn square','下一只'):''}
    ${ui.canPreview?btn('quote','完整行情','stock','btn'):''}${btn('edit:'+k,'记录本周选择','edit','btn')}</div>
   </div>
   <div class="vw-shell ${!rail||ui.hideRail?'vw-wide':''}">
    ${vwRail(ui,s)}
    <section class="panel vw-center">
     <div class="row wrap vw-title"><div class="flex wrap"><h2 class="pageTitle">${esc(r.name)}</h2><small>${k}</small>${tag(esc(r.l3_name||'—'))}${tags}</div>
     <div class="flex"><b>${num(d?d.close:r.close)}</b>${ret(change,2)}<small>${d?esc(d.day)+(d.stale?' 上次日收':' 日收'):s.day+' 周收'}</small></div></div>
     ${vwValuation(s,k)}
     <div class="row wrap vw-tools"><div class="flex">
       ${[26,52].map(n=>btn('period:'+n,n+' 根','',ui.period===n?'on':'')).join('')}
       ${recent?btn('track',d?'回看周收 '+s.day.slice(5):(recent.stale?'上次日收 ':'最新日 ')+recent.day.slice(5),'','link'):''}</div>
       <div class="flex">${btn('wpReplay:'+k,'逐日回放','history','link')}${btn('lifeAt:'+s.day,'逐周看趋势','history','link')}</div></div>
     ${ui.cwChart?cwChartNote(ui,s,k):''}
     <div class="sq-chart" data-sq-chart hidden></div>
     <div class="chartwrap"><slot name="native-chart"></slot></div>
     <div class="jr-track" data-journey></div>
     <div class="vw-stats">${stats.map(([n,v])=>`<div><small>${n}</small><b>${v}</b></div>`).join('')}</div>
    </section>
    <aside class="panel vw-right vw-reader">
      ${vwSummary(view)}
      <div class="vw-tabs">${panes.map(([i,title])=>`<button data-a="vwPane:${i}" aria-pressed="${i===active}">${title}</button>`).join('')}</div>
      <div class="vw-actions">
        <div class="row">${ui.canFollow?'<button class="link" data-follow data-a="follow:'+k+'">加入长期观察</button>':''}
        ${btn('contrast','对比研究','list','link')+btn('archive:'+k,'研究档案','book','link')}</div>
        <div class="flex">${btn('watch:'+k,ui.watches.has(k)?'取消星标':'加入星标','star','btn')+btn('export','整理研究问题','agent','btn primary')}</div>
      </div>
      ${panes.map(([i,title,markup])=>`<section class="vw-pane" aria-label="${title}" data-vw-pane="${i}" ${i===active?'':'hidden'}>${markup}</section>`).join('')}
    </aside>
   </div>
  </section>`
}
function vwFit(box,root,host){
  const shell=root.querySelector('.vw-shell')
  if(!shell)return ()=>{}
  const win=box.ownerDocument.defaultView
  const clearFolds=vwFitFolds(root)
  const chart=shell.querySelector('.vw-center>.chartwrap')
  const release=chart&&host&&typeof fcFitChart==='function'?fcFitChart(chart,host):null
  function fit(){
    // The extension host may size itself to its content. Measuring its height
    // here would make every resize shrink the three columns to their minimum.
    const top=root.querySelector('header').offsetHeight+root.querySelector('.vw-top').offsetHeight+
      root.querySelector('#message').offsetHeight+root.querySelector('#pref-note').offsetHeight
    shell.style.setProperty('--room',Math.floor(win.innerHeight-top-12)+'px')
  }
  fit()
  const observer=win.ResizeObserver&&new win.ResizeObserver(fit)
  win.addEventListener('resize',fit)
  observer?.observe(root.querySelector('header'))
  observer?.observe(root.querySelector('.vw-top'))
  return ()=>{clearFolds();release?.();observer?.disconnect();win.removeEventListener('resize',fit)}
}

// Routing the chart's range link back into the reading column avoids a second stock dialog.
function vwJump(body,tab,go){
  const id=tab==='entry'?2:tab==='thesis'?3:0
  go('vwPane:'+id)
  const reader=body.querySelector('.vw-reader')
  const section=reader.querySelector('[data-vw-pane="'+id+'"]')
  const range=tab==='hold'&&section.querySelector('[data-vw-range]')
  const target=range?range.querySelector('summary'):reader.querySelector('[data-a="vwPane:'+id+'"]')
  if(range)range.open=true
  else section.scrollTop=0
  target.focus({preventScroll:true})
  target.scrollIntoView({block:'nearest'})
}

function vwInspect(root,ctx,ui,s,changed){
  const panel=root.querySelector('.vw-reader')
  if(!panel)return
  const quality=panel.querySelector('[data-vw-quality]')
  if(quality&&Array.isArray(ui.source)){
    const list=ui.source
    quality.ontoggle=()=>quality.open?vwQualityLists.add(list):vwQualityLists.delete(list)
  }
  const service=ui.dg,k=ui.stock
  if(!service)return
  const response=panel.querySelector('[data-sq-response]')
  const paths=panel.querySelector('[data-vw-paths]')
  const thesis=panel.querySelector('[data-vw-thesis]')
  let disposed=false
  const alive=()=>!disposed&&panel.isConnected&&ui.stock===k&&service.active()
  const opts={ui,s,k,ctx,service,changed,alive,inline:true}
  function fill(el,topic,render,refresh=false){
    if(!el||el.dataset.requested&&!refresh)return
    el.dataset.requested=topic
    el.setAttribute('aria-busy','true')
    el.innerHTML='<small>正在核对'+(topic==='paths'?'突破和回踩':'量价变化')+'…</small>'
    service.read(topic,{symbol:k},refresh).then(d=>{
      if(!alive())return
      el.removeAttribute('aria-busy')
      el.innerHTML=render(d)
      if(topic==='response'){
        const page=panel.querySelector('[data-vw-diagnosis]')
        if(page&&page.dataset.vwDiagnosis===k)vwRefreshTable(page,ui,s)
      }
    }).catch(e=>{
      if(!alive())return
      el.removeAttribute('aria-busy')
      el.innerHTML='<div class="sm pad">'+esc(dgError(e))+' <button type="button" class="link">重试</button></div>'
      el.querySelector('button').onclick=()=>fill(el,topic,render,true)
    })
  }
  const update=()=>{
    if(!alive())return
    if(ui.pane===2)fill(paths,'paths',d=>dgEntry(d,s,ui,true))
    else if(ui.pane===3&&thesis&&!thesis.hasChildNodes()){
      dgThesis(thesis,opts)
      if(ui.canFollow)dgSaved(thesis.querySelector('[data-dg-saved]'),opts)
    }
  }
  const recheck=()=>thesis?.querySelector('[data-dg-personal]')?.dgRecheck?.()
  panel.vwChanged=update
  ui.dgRefreshStock=recheck
  // The chart shares this week's single request with the frozen range and price table.
  fill(response,'response',d=>sqResponse(d,ui,'inline'))
  update()
  return ()=>{
    disposed=true
    panel.vwChanged=null
    if(ui.dgRefreshStock===recheck)ui.dgRefreshStock=null
  }
}
