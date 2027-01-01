
function ltTimeline(ui,s,k,all=false){
  const {btn,tag,pct}=weeklyUI
  const trail=ltTrail(ui,s,k)
  if(!trail.length)return '<div class="hint">这只股票未在所选周纳入该批次。可切换到当周突破名单查看。</div>'
  const items=trail.map((r,i)=>{
    const prev=trail[i-1],f=r.fact
    const status=ltStage(f,prev?.known&&prev.ready?prev.fact:null,!i,r.ready)
    const change=!!r.review||!i||i===trail.length-1||['leader','lost','recover'].includes(status.kind)||
      (status.kind==='risk'&&prev?.fact?.above10!==false)||
      (status.kind==='missing'&&prev?.fact?.above10!=null)
    const reason=!f||f.above10==null?'本周缺少可比资料，保留原记录。':f.above10===false?'周收低于十周线，先核对原有风险条件。':
      ltKindText(f)+'。'+(!r.ready?'突破资料待补。':f.rank?f.over?'突破，涨幅超出默认上限。':'符合突破形态。':'本周未进突破名单。')
    const original=r.initial&&r.source==='revised'?'当时留存的全池原序 #'+r.initial.rank+'，近 13 周 '+pct(r.initial.gain13,2)+'。下方按修订数据核对。':''
    return {change,html:`<div class="lt-step"><div class="row">
      <time>${r.day}</time>${i===trail.length-1?tag('本周','blue'):btn('lineJump:'+r.day+':'+k,'回看当周','','link')}</div>
      <b>${!i?'纳入跟踪':status.text}</b>
      ${r.review?'<p class="sm blue">'+esc(lcReviewText(r.review))+' · '+(r.review.rebuilt?'按历史资料复核':'周收留存')+'</p>':''}
      ${original?'<p class="sm amber">'+esc(original)+'</p>':''}<p class="sm">${esc(reason)}</p></div>`}
  })
  const hidden=items.some(x=>!x.change)
  return `<div class="hint">${esc(ui.lineGroup)} · ${ui.lineDay} 纳入 · ${ltSource(trail[0])}
     ${!trail[0].known?'<p>较早记录只展示起点，近期按近 13 个周收复核。中间未显示的周不推断变化。</p>':''}</div>
    <div class="row wrap mt"><b>${all?'每周记录':'关键变化'}</b>
    ${hidden?btn((all?'lineLess:':'lineMore:')+k,all?'只看关键变化':'查看全部 '+items.length+' 周','','link'):''}</div>
    <div class="lt-steps">${items.filter(r=>all||r.change).reverse().map(r=>r.html).join('')}</div>
    <small>价格领先仅反映价格表现。回看不读取当前持仓，不产生交易。</small>`
}
function ltWhy(ui,s,k){
  const f=s.lines.facts[k]
  if(!f||!s.stocks[k])return '<p>当周没有可核对的个股资料。</p>'
  const origin=ltAnchor(ui,s)?.group,now=ltGroup(ui,s)
  const sector=origin?.candidates.includes(k)?origin:now
  const {btn,pct}=weeklyUI
  const over=f.over===true?'超出':f.over===false?'未超出':'待核对'
  return `<div class="hint">${esc(ltReason(ui,s,k))}</div>
    ${typeof lcReview==='function'?lcReviewInfo(ui,s,k):''}
    <h3 class="gap">观察来源</h3>
    <p class="sm mt">${esc(sector?.name||f.industry||'行业待补')} · ${sector?.early?'提前观察':sector?.lasting?'持续领先':'当周行业'}。${s.lines.queue_ready===false?'当周排序资料不足，突破顺位待核对。':f.rank?'本周不设涨幅及大盘条件的趋势序位为第 '+f.rank+'。':'本周未进突破名单。'}</p>
    <h3 class="gap">价格领先</h3><p class="mt">${esc(ltKindText(f))}。</p>
    <p class="sm mt">沿用「寻找龙头」。近 13 周至少 8 周在市场前两成，同时近 13 周涨幅进入一级行业前 10%。同行扩散按本周细分同行、扣除本股核对。</p>
    <h3 class="gap">涨幅与开仓条件</h3>
    <p class="sm mt">13 周涨幅 ${pct(f.gain13,2)}，${over}默认 50% 上限。${s.market.state==='up'?'中证全指处于强市。':'原市场未开放趋势新增。'}个人限制以交易规则为准。</p>
    <div class="flex wrap gap">${btn('fcScore:'+k,'综合分依据','','link')}${btn('market','大盘与开仓条件','','link')}</div>`
}
function ltOriginSwitch(s,ui){
  const list=new Map()
  for(const t of s.lines.history.slice().reverse())for(const g of t.groups){
    if(!list.has(g.name))list.set(g.name,{g,t})
  }
  return `<div class="hint">按最后纳入周排列。切换行业可再选跟踪起始周。早期档案保留当时名单，历史重建仅作复盘。</div>
    <div class="gap">${Array.from(list.values()).map(({t,g})=>`<button class="lt-group row" data-a="lineArchive:${s.lines.history.indexOf(t)}:${t.groups.indexOf(g)}">
       <b>${esc(g.name)}</b><small>${t.day} · ${g.candidates.length} 只</small>${weeklyUI.ic('next')}</button>`).join('')||'暂无历史批次'}</div>`
}
function ltShowBoard(drawer,s,ui,locate=false){
  const group=ltGroup(ui,s)
  ui.lineBoardGroup=locate&&group?group.name:''
  ui.lineBoardQuery=locate&&group&&!group.early&&!group.lasting?group.name:''
  ui.lineMode=locate&&group?(group.early?'early':'lasting'):''
  if(typeof pdResetState==='function'&&ui.pdDay!==s.day)pdResetState(ui,s.day)
  const node=drawer('产业主线',wdLineBoard(s,ui))
  node.closest('.sheet').classList.add('wp-wide','ml-wide')
  wdBindLineBoard(node,s,ui)
}
function ltAction(action,opts){
  const {ui,s,go,drawer,close,load,render,box,body,toast}=opts
  const [id,arg,k]=action.split(':')
  if(id==='lineLeaders'){
    const p=s.lines?.pulse
    const primary=p&&pdFeed(ui,s).find(x=>x.front&&pdLeads(ui,s,x.g).length)
    if(!primary)return ltShowBoard(drawer,s,ui)
    pdResetState(ui,s.day)
    pdSelect(ui,p,primary)
    ui.pdTab='leaders'
    ui.pdAll=true
    return ltShowBoard(drawer,s,ui)
  }
  if(id==='lineBoard'||id==='lineBasis')return ltShowBoard(drawer,s,ui,id==='lineBasis')
  if(id==='lineLeave'){
    Object.assign(ui,ui.lineBack||{fcSymbol:''},{lineView:false,lineBack:null})
    close();render(box.scrollTop);return
  }
  if(!s.lines)return toast(s.linesLoading?'正在核对本周主线':'资料未齐，请重新扫描')
  if(id==='lineCycle'){
    const name=arg?s.stocks?.[arg]?.l2_name:ui.lineGroup
    const group=s.lines.industries.find(g=>g.name===name)
    if(!group)return toast('这个行业的当周资料待补')
    const origin=!arg&&!ui.lineNow?s.lines.history.find(r=>r.day===ui.lineDay):null
    const node=drawer(name+' · 周期依据',lcEvidence(s,group,origin))
    node.closest('.sheet').classList.add('wp-wide','lc-wide')
    return
  }
  if(id==='lineWhy'||id==='lineTrail'||id==='lineMore'||id==='lineLess'){
    if(!swingCode(arg))return
    const label=s.stocks[arg]?.name||arg
    return drawer(label+(id==='lineWhy'?' · 个股依据':' · 跟踪轨迹'),
      id==='lineWhy'?ltWhy(ui,s,arg):ltTimeline(ui,s,arg,id==='lineMore'))
  }
  if(id==='lineJump'){
    if(swingCode(k)&&swingValidDay(arg)&&arg<=s.day&&ltTrail(ui,s,k).some(r=>r.day===arg)){
      ui.fcSymbol=k
      ui.lineCap=ui.lineNow=false
      return load(friday(arg))
    }
    return
  }
  if(id==='lineChanges')return drawer('各行业主线变化',ltChanges(s,ui))
  if(id==='lineArchiveList')return drawer('自动跟踪的行业',ltOriginSwitch(s,ui))
  const open=(name,day,code)=>{
    if(!ui.lineView)ui.lineBack=ltBookmark(ui)
    Object.assign(ui,{lineView:true,pcMode:false,fcPanel:'',jrFilter:null,lineGroup:name,lineDay:day,
      fcSymbol:code||'',lineNow:false,lineCap:false,linePage:0,lineSort:'',lineFocus:null,lineBeforeCap:null})
    ltRestore(ui,s)
  }
  if(id==='lineOpen'){
    if(ui.lineView)return go('lineArchiveList')
    const g=ltBest(s,ui),t=s.lines.history.slice().reverse().find(r=>r.groups.some(z=>!ui.preferences||ui.original||z.candidates.some(k=>pdVisible(ui,s,k))))
    const selected=g?.candidates.length?g:t?.groups.find(z=>!ui.preferences||ui.original||z.candidates.some(k=>pdVisible(ui,s,k)))
    if(!selected)return go('lineBoard')
    open(selected.name,g?.candidates.length?s.day:t.day,selected.candidates.find(k=>!ui.preferences||ui.original||pdVisible(ui,s,k)))
  }else if(id==='linePick'){
    if(ui.view!==0||ui.stock||ui.replay)opts.home()
    if(!ltSelect(ui,s,+arg,k))return toast('当周候选已变化，请重新选择')
    ui.linePage=Math.floor(ltList(ui,s).keys.indexOf(ui.fcSymbol)/10)
  }else if(id==='lineArchive'){
    const t=s.lines.history[+arg],g=t?.groups[+k]
    if(!g)return
    open(g.name,t.day)
  }else if(id==='lineEvent'){
    const e=s.lines.events[arg]
    if(!e||!swingCode(arg))return
    const target=e.review||e
    open(target.industry,target.origin,arg)
  }else if(id==='lineDate'){
    if(!ltOrigins(s,ui.lineGroup).some(o=>o.day===arg))return
    open(ui.lineGroup,arg,ui.fcSymbol)
  }else if(id==='lineScope'||id==='lineCap'){
    ltToggle(ui,s,id==='lineScope'?arg:'cap')
  }else if(id==='linePage'&&Number.isInteger(+arg)){
    ui.linePage=+arg;ui.fcSymbol=''
  }else if(id==='lineSort'&&['','strength','move','week','score'].includes(arg)){
    ui.lineSort=arg;ui.linePage=0;ui.fcSymbol=''
  }else return
  if(!['lineScope','lineSort','linePage','lineCap'].includes(id))ui.lineNotice=''
  close();render(box.scrollTop)
  const list=body.querySelector('[data-line-list]')
  if(list&&['lineOpen','lineEvent','linePick','lineArchive'].includes(id)){
    if(id==='linePick'&&k&&s.stocks[k]&&list.querySelector('.fc-reader')?.offsetWidth===0)return go('stk:'+k)
    if(list.querySelector('.fc-reader')?.offsetWidth===0)box.scrollTop=0
    else body.querySelector('[data-line-panel]')?.scrollIntoView?.({block:'nearest'})
  }
}
