// The chart-first page shares the selection model with the classic workspace.
// Only the latter mounts the research, decision journal and portfolio tools.
const deskIcons={
  back:'M19 12H5m6-6-6 6 6 6',prev:'m15 6-6 6 6 6',next:'m9 6 6 6-6 6',
  refresh:'M20 11a8 8 0 1 0-2 6M20 4v7h-7',
  expand:'M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4',
  shrink:'M4 8h4V4m12 4h-4V4M8 20v-4H4m12 4v-4h4',
}
function deskIcon(key){
  return `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${deskIcons[key]}"/></svg>`
}
function deskButton(key,name){
  return `<button type="button" data-go="${key}" title="${name}" aria-label="${name}">${deskIcon(key)}</button>`
}
function deskChange(t,weekly=false){
  const value=weekly?swingGap(t.last.close,t.path.length?t.path.at(-2)?.close:t.stock?.prev_close):swingGap(t.last.close,t.entry?.close)
  const str=weekly&&Number.isFinite(value)?(value>0?'+':'')+(100*value).toFixed(2)+'%':pct(value)
  return `<strong class="rate ${changeTone(value)}">${str}</strong>`
}
function deskGroup(t){
  const state=swStatus(t)
  if(['weak','confirmed','lost'].includes(state))return 'weak'
  if(['strong','breakout'].includes(state))return 'strong'
  return state
}
function deskMatches(prior,filter,search){
  const term=search.trim().toLowerCase()
  return prior.filter(t=>(!filter||deskGroup(t)===filter||filter==='held'&&t.last.events.includes('held'))&&
    (!term||(t.name+' '+t.symbol).toLowerCase().includes(term)))
}
function deskGraph(t,mode){
  return `<div class="plot ${mode}" data-plot="${t.symbol}" data-mode="${mode}" role="group" aria-label="${esc(t.name)} 周 K"></div>`
}
function deskName(t){
  return `<button class="stock-name">${esc(t.name)}</button>`
}
function deskGrid(rows,model,report){
  return `<section><div class="section-title"><h2>本周精选${deskHelp('focus','本周精选',
    '看哪些股票持续领跑，最多选 8 只。',
    '先找趋势突破且站上三十周线的股票。过去 13 周，每周按当时的 13 周涨幅排名，进入市场前 20% 的次数越多越靠前。同分先看总市值，再按代码排。',
    '同一三级行业最多 1 只，跳过前 4 周已入选的股票。点图看依据，去「往期追踪」找老名单。')} <span>${rows.length} 只</span></h2>
    <span>近 26 周 · 本周涨幅</span></div>
    ${rows.length?`<div class="stock-grid">${rows.map(t=>{
      const [tone,evidence]=deskEvidence(t,model,report)
      return `<article class="tile" data-source="focus" data-stock="${t.symbol}">
        ${deskName(t)}${deskChange(t,true)}${deskGraph(t,'card')}<small class="${tone}">${esc(evidence)}</small>
      </article>`
    }).join('')}</div>`:'<p class="empty">本周没有新入选的股票</p>'}</section>`
}
function deskChanges(home,history){
  const rows=home?history.highlights.filter(t=>!['missing','watch'].includes(swStatus(t))):
    ['strong','weak'].map(state=>history.prior.find(t=>deskGroup(t)===state)).filter(Boolean)
  return `<section><div class="section-title"><h2>本周有变化${deskHelp('changes','本周有变化',
    '看看以前入选的股票，哪些还在走强，哪些已经回落。',
    home?'优先展示近期入选、状态有变化的代表，最多 3 只，不占本周精选名额。点「查看全部」找回其他股票。':
      '走强和走弱各取一只代表，有信号才展示。蓝线看十周趋势，虚线看当初突破的前高。',
    '涨跌幅从最近一次入选的周收盘算到所选周。点股票查看变化。')} <span>入选以来</span></h2>
    ${home?'<button class="link" data-go="prior">查看全部 →</button>':'<div class="legend"><span>十周线</span><span class="level">原突破位</span></div>'}</div>
    ${rows.length?`<div class="${home?'highlights':'pairs'}">${rows.map(t=>`
      <article class="${home?'highlight':'comparison'}" data-source="prior" data-stock="${t.symbol}">
        ${deskName(t)}<span>${swLabel(t)}</span>${deskChange(t)}
        ${home?'':`<div class="start">${t.entry.day} 入选　${money(t.entry.close)} → ${money(t.last.close)}</div>
          ${deskGraph(t,'pair')}<b class="verdict">${esc(deskVerdict(t))}</b>`}
      </article>`).join('')}</div>`:'<p class="empty">本周暂无代表性变化</p>'}</section>`
}
function deskTable(rows){
  return `<div class="history-row headings"><span>股票</span><span>近 26 周</span><span>入选日期</span><span>入选以来</span><span>当前状态</span></div>`+
    (rows.map(t=>`<article class="history-row" data-source="table" data-stock="${t.symbol}">
      <div>${deskName(t)}<small>${t.symbol}</small></div>${deskGraph(t,'mini')}
      <span class="date">${t.entry.day}</span>${deskChange(t)}<span>${swLabel(t)}</span></article>`).join('')||
      '<p class="empty">没有符合条件的股票</p>')
}
function deskFilters(filter,search){
  return `<div class="filters"><h2>全部追踪${deskHelp('tracking','全部追踪',
    '搜名称或代码，找回曾经入选的股票。',
    '保留近 13 周的往期精选。更早的股票若再次突破或持续走强，站上十周线、高于入选价并守住原突破位，也会出现。',
    '走强看连续上涨或突破，企稳看回踩后收回，走弱看跌破十周线或未守住原突破位。',
    '点股票后，可在筛选结果中连续切换。')} <span id="total"></span></h2>
    <div>${[['','全部'],['strong','走强'],['held','企稳'],['weak','走弱']].map(([key,text])=>
      `<button data-filter="${key}" aria-pressed="${filter===key}">${text}</button>`).join('')}</div>
    <input type="search" aria-label="查找往期股票" placeholder="搜索名称或代码" value="${esc(search)}"></div><div id="table"></div>`
}

function mountDesk(el,ctx){
  const doc=el.ownerDocument,box=doc.createElement('div')
  el.append(box)
  const root=box.attachShadow({mode:'open'})
  const get=id=>root.getElementById(id)
  root.innerHTML=`<style>${deskStyle}</style><div class="page">
    <header><h1>周线观察台</h1>
      <nav aria-label="周线观察台"><button data-go="home">本周发现</button><button data-go="prior">往期追踪</button></nav>
      <div class="dates">${deskButton('prev','上一周')}<input type="date" aria-label="回看日期">${deskButton('next','下一周')}
        <button id="latest" data-go="latest">最新</button>${deskButton('refresh','刷新')}</div></header>
    <main tabindex="-1"></main></div>`
  const help=bindDeskHelp(root,box)
  const main=root.querySelector('main'),date=root.querySelector('input')
  const series=deskSeries(ctx.api),mountChart=ctx.ui?.mountStockChart
  let model,history,focus,shown,selection,report,industry,peers,all=false,reportError=false
  let page=0,screen='home',filter='',search='',asOf=reviewFriday(cutoff()),generation=0
  let releasePlots,releasePeers,releaseTable,chartHandle,origin
  // Project host controls into the shadow layout without hiding the host CSS.
  const target=doc.createElement('div')
  target.slot='native-chart'
  box.append(target)
  function controls(){
    const latest=reviewFriday(cutoff())
    date.max=latest
    date.value=model?.day||asOf
    root.querySelector('[data-go="next"]').disabled=asOf>=latest
    get('latest').hidden=asOf>=latest
    for(const b of root.querySelectorAll('nav button'))b.setAttribute('aria-pressed',String(b.dataset.go===screen))
  }
  function stop(){
    help.close()
    releasePlots?.()
    releasePeers?.()
    releaseTable?.()
    chartHandle?.unmount()
    releasePlots=releasePeers=releaseTable=chartHandle=null
  }
  function showTable(){
    releaseTable?.()
    shown=deskMatches(history.prior,filter,search)
    for(const b of root.querySelectorAll('[data-filter]'))b.setAttribute('aria-pressed',String(b.dataset.filter===filter))
    get('total').textContent=shown.length+' 只'
    get('table').innerHTML=deskTable(shown)
    releaseTable=deskCharts(get('table'),model,series,mountChart,shown)
  }
  function showIndustries(){
    help.close()
    releasePeers?.()
    const section=get('sectors')
    get('market').innerHTML=deskMarket(model,report)
    if(!report){
      section.innerHTML=reportError?'<p class="empty">行业数据暂不可用　<button class="link" data-go="retry-industry">重试</button></p>':
        '<p role="status" class="empty">正在核对行业变化…</p>'
      return
    }
    const scroll=section.querySelector('.industries')?.scrollTop||0
    section.innerHTML=deskIndustries(report,industry,all)
    if(!industry)return
    section.querySelector('.industries').scrollTop=scroll
    peers=deskIndustryRows(model,industry)
    const pane=section.querySelector('.peers')
    pane.innerHTML=deskPeers(industry,peers,model,page)
    releasePeers=deskCharts(pane,model,series,mountChart,peers)
  }
  function render(){
    controls()
    if(!model)return
    stop()
    box.scrollTop=0
    if(screen==='home'){
      main.innerHTML='<div class="market" id="market"></div><section id="sectors"></section><div id="focus"></div>'+deskChanges(true,history)
      showIndustries()
      get('focus').innerHTML=deskGrid(focus,model,report)
      releasePlots=deskCharts(get('focus'),model,series,mountChart,focus)
    }else{
      main.innerHTML=deskChanges(false,history)+deskFilters(filter,search)
      releasePlots=deskCharts(main,model,series,mountChart,history.prior)
      showTable()
      main.querySelector('input').oninput=e=>{search=e.target.value;showTable()}
    }
  }
  function back(){
    if(!selection)return
    selection=null
    render()
    const scroll=root.querySelector('.industries')
    if(scroll)scroll.scrollTop=origin.industryScroll
    const pane=root.querySelector('.peer-grid')
    if(pane)pane.scrollTop=origin.peerScroll
    box.scrollTop=origin.top
    const b=main.querySelector(`[data-source="${origin.source}"][data-stock="${origin.symbol}"] .stock-name`)
    const target=b||main
    target.focus({preventScroll:true})
  }
  function select(symbol){
    const t=selection.rows.find(row=>row.symbol===symbol)
    if(!t)return
    help.close()
    selection.current=t
    for(const btn of get('stocks').querySelectorAll('button')){
      const active=btn.dataset.switch===symbol
      btn.setAttribute('aria-pressed',String(active))
      if(active){
        const area=btn.parentElement
        if(btn.offsetTop<area.scrollTop)area.scrollTop=btn.offsetTop
        else if(btn.offsetTop+btn.offsetHeight>area.scrollTop+area.clientHeight)
          area.scrollTop=btn.offsetTop+btn.offsetHeight-area.clientHeight
      }
    }
    get('quote').innerHTML=`<h2>${esc(t.name)}${deskHelp('chart','个股图表',
      '默认看最近 52 周，日期截止到当前选中的交易周。',
      '悬停查看某根 K 线，双指缩放，拖动回看。点「主图」调整均线，点「指标设置」选择指标。',
      '图上标记触发或入选的时间。「完整行情」和「当前行情」会打开最新行情。')}</h2><span>${esc(symbol)} · ${esc(t.event?.industry||t.stock?.l3_name||'')}</span>
      <b>${money(t.last.close)}</b>${deskChange(t,true)}
      <div class="actions">${t.entry?`<span>${t.event?'触发':'入选'} ${esc(t.entry.day)} · ${money(t.entry.close)}</span>`:''}${ctx.ui?.openStockPreview?`<button class="host" data-go="host">${asOf<reviewFriday(cutoff())?'当前':'完整'}行情 ↗</button>`:''}${deskButton('expand','全屏')}</div>`
    get('research').innerHTML=deskResearch(t,model,report)
    get('picker').value=symbol
    syncExpand()
    if(!mountChart){get('message').textContent='请更新主程序以启用嵌入图表';return}
    const entry=t.entry
    const options={mode:'detail',symbol,asOf:model.day,period:'weekly',visibleBars:52,level:entry?.h4,
      expectedClose:t.last.close,marker:entry?{date:entry.day,label:t.event?'触发':'入选'}:undefined}
    if(chartHandle)chartHandle.update(options)
    else chartHandle=mountChart(target,options)
  }
  function detail(row){
    const {stock:symbol,source}=row.dataset
    const rows={focus,peers,table:shown,prior:history.prior}[source]
    const weekly=source==='focus'||source==='peers'&&!industry.age
    const title=source==='focus'?'本周精选':source==='peers'?industry.industry:'往期追踪'
    origin={top:box.scrollTop,symbol,source,industryScroll:root.querySelector('.industries')?.scrollTop||0,
      peerScroll:root.querySelector('.peer-grid')?.scrollTop||0}
    stop()
    selection={rows}
    box.scrollTop=0
    main.innerHTML=`<div class="back-row"><button data-go="back">${deskIcon('back')}返回${screen==='home'?'本周发现':'往期追踪'}</button>
      <select id="picker" aria-label="切换股票">${rows.map(r=>`<option value="${r.symbol}">${esc(r.name)}</option>`).join('')}</select></div>
      <div class="workspace"><aside><div class="column-head"><b>${esc(title)}${deskHelp('list','切换股票',
          '这里沿用进入详情时的名单。点击名称或按 ↑ ↓ 切股，按 Esc 返回原位置。',
          weekly?'涨跌幅对比上一周收盘价。':'涨跌幅从入选或触发当周的收盘价算起。')}</b><span>${weekly?'周涨幅':'入选以来'}</span></div>
        <div id="stocks">${rows.map(r=>`<button data-switch="${r.symbol}"><span>${esc(r.name)}</span>${deskChange(r,weekly)}</button>`).join('')}</div>
        <div class="keys">↑　↓　切换股票　　 Esc 返回</div></aside>
        <div id="chart" tabindex="-1"><div id="quote" class="price"></div><div id="message"></div>
        <slot name="native-chart"></slot><div id="research"></div></div></div>`
    get('picker').onchange=e=>select(e.target.value)
    select(symbol)
    main.focus({preventScroll:true})
  }
  function expanded(){
    return !!root.fullscreenElement||get('chart')?.classList.contains('fullscreen')
  }
  function syncExpand(){
    const b=root.querySelector('[data-go="expand"]')
    if(!b)return
    b.innerHTML=deskIcon(expanded()?'shrink':'expand')
    b.title=expanded()?'退出全屏':'全屏'
    b.setAttribute('aria-label',b.title)
  }
  async function expand(){
    const chart=get('chart')
    if(root.fullscreenElement)await doc.exitFullscreen()
    else if(chart.classList.contains('fullscreen'))chart.classList.remove('fullscreen')
    else{
      try{await chart.requestFullscreen()}
      catch{chart.classList.add('fullscreen')}
    }
    syncExpand()
    chart.focus({preventScroll:true})
  }
  function navigate(id){
    selection=null
    screen=id
    render()
  }
  const request=(key,day,timeoutMs=60000)=>ctx.api.extensionRequest('research.weekly-desk',key+'?as_of='+day,{timeoutMs})
  async function loadIndustries(token,day){
    reportError=false
    try{
      const next=await request('changes',day)
      if(token!==generation)return
      checkReport(next,model.day)
      if(next.previous_market?.day>=model.day||next.events.some(e=>!e.then?.n||e.stocks.length>e.then.n))throw Error('行业数据不一致')
      report=next
      industry=report.events[0]
    }catch{
      if(token!==generation)return
      reportError=true
    }
    if(selection)get('research').innerHTML=deskResearch(selection.current,model,report)
    else if(screen==='home'){
      showIndustries()
      for(const [i,el] of root.querySelectorAll('.tile small').entries()){
        const [tone,evidence]=deskEvidence(focus[i],model,report)
        el.className=tone
        el.textContent=evidence
      }
    }
  }
  async function load(day){
    const token=++generation
    const latest=reviewFriday(cutoff())
    asOf=day&&day<=latest?reviewFriday(day):latest
    selection=model=report=industry=null
    page=0
    all=reportError=false
    stop()
    controls()
    box.scrollTop=0
    main.innerHTML='<p role="status" class="empty">正在核对本周名单…</p>'
    const requestDay=asOf
    try{
      const data=decodeSnapshot(await request('discover',requestDay),requestDay)
      if(token!==generation)return
      if(!data.swing?.ready)throw Error('本周行情或历史资料不足')
      const board=await request('swing',requestDay,90000)
      if(token!==generation)return
      if(board.day!==data.day||!data.swing.source_id||board.source_id!==data.swing.source_id)
        throw Error('行情已更新，请刷新')
      const next=swingModel({...data,swing:board})
      if(!next||!Array.isArray(board.focus_picks))throw Error('本周名单暂不可用')
      next.stocks=new Map(data.stocks.map(s=>[s.symbol,s]))
      history=swHistory(next)
      focus=next.focus.map(symbol=>next.tracks.get(symbol)||{
        symbol,name:next.index.get(symbol).name,stock:next.stocks.get(symbol),path:[],last:{close:null,events:['missing']}
      })
      model=next
      render()
      loadIndustries(token,requestDay)
    }catch(error){
      if(token!==generation)return
      main.innerHTML=`<p role="alert" class="empty">${esc(error.message||'加载失败')} <button class="link" data-go="refresh">重试</button></p>`
    }
  }
  date.onchange=()=>load(date.value)
  root.addEventListener('click',e=>{
    const button=e.target.closest('button')
    const go=button?.dataset.go
    if(go==='prev'||go==='next')load(reviewFriday(asOf,go==='prev'?-1:1))
    else if(go==='latest')load()
    else if(go==='refresh'){series.clear();load(asOf)}
    else if(['home','prior'].includes(go))navigate(go)
    else if(go==='retry-industry'){loadIndustries(generation,asOf);showIndustries()}
    else if(go==='industries'){all=!all;showIndustries()}
    else if(button?.dataset.page){page+=Number(button.dataset.page);showIndustries()}
    else if(button?.hasAttribute('data-industry')){
      page=0
      industry=report.events[Number(button.dataset.industry)]
      showIndustries()
    }
    else if(go==='back')back()
    else if(go==='expand')expand()
    else if(go==='host'){
      const {name,symbol}=selection.current
      if(!ctx.ui.openStockPreview({name,symbol,navList:selection.rows.map(({name,symbol})=>({name,symbol}))}))
        get('message').textContent='当前版本不支持打开完整行情'
    }else if(button?.hasAttribute('data-filter')){
      filter=button.dataset.filter
      showTable()
    }else if(button?.dataset.switch)select(button.dataset.switch)
    else{
      const row=e.target.closest('[data-stock]')
      if(row)detail(row)
    }
  })
  root.addEventListener('keydown',e=>{
    if(!selection||e.defaultPrevented||e.target.closest('input,select,textarea,[contenteditable=true],[role=menu],[role=dialog]')||e.altKey||e.metaKey||e.ctrlKey)return
    if(e.key==='Escape'){
      if(expanded())expand()
      else back()
    }else if(['ArrowDown','ArrowUp'].includes(e.key)){
      const {rows,current}=selection
      const i=rows.indexOf(current)
      const next=rows[(i+(e.key==='ArrowDown'?1:-1)+rows.length)%rows.length]
      select(next.symbol)
      if(!expanded())main.focus({preventScroll:true})
    }else return
    e.preventDefault()
    e.stopPropagation()
  })
  root.addEventListener('fullscreenchange',syncExpand)
  load(asOf)
  return ()=>{
    generation++
    stop()
    help.dispose()
    series.clear()
    box.remove()
  }
}

weeklyDeskPack.routes[0].mount=(el,ctx)=>ctx.demo?mountHub(el,ctx):mountDesk(el,ctx)
weeklyDeskPack.routes.push({id:'weekly-desk-classic',path:'/weekly-desk-classic',mount:mountHub})
