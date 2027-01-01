function pdResetState(ui,day){
  Object.assign(ui,{pdDay:day,pdSection:'front',pdQuery:'',pdRailOpen:false,pdMore:false,
    pdAnchor:null,pdIndex:null,pdPart:0,pdTab:'',pdTarget:'',pdAll:false,pdSearch:''})
}
function pdSelect(ui,p,a,part=0){
  Object.assign(ui,{pdIndex:a?.index??null,pdAnchor:a?pdRef(p,a.bundle,part):null,pdPart:part,
    pdTab:'',pdAll:false,pdSearch:'',pdTarget:''})
}
function pdPosition(node){
  return {y:node.closest('.sheet')?.scrollTop,list:node.querySelector('[data-pd-list]')?.scrollTop,
    rail:node.querySelector('.pd-left')?.scrollTop}
}
function pdScroll(node,pos){
  if(!node||!pos)return
  for(const [sel,v] of [['[data-pd-list]',pos.list],['.pd-left',pos.rail]]){
    const el=node.querySelector(sel)
    if(el)el.scrollTop=v||0
  }
  const sheet=node.closest('.sheet')
  if(sheet)sheet.scrollTop=pos.y||0
}
function pdBind(node,s,ui){
  const search=node.querySelector('[data-pd-find]'),panel=node.querySelector('[data-pulse]')
  if(!panel)return
  node.pdSnapshot=s.lines.pulse
  const {selected,part}=pdSelected(ui,s)
  if(selected)ui.pdAnchor=pdRef(s.lines.pulse,selected.bundle,part)
  if(search)search.oninput=()=>{
    ui.pdSearch=search.value
    const g=pdSelected(ui,s).g
    if(g)panel.querySelector('[data-pd-list]').innerHTML=pdStocks(ui,s,g)
  }
  const phase=node.querySelector('[data-pd-phase]')
  if(phase)phase.onchange=()=>{
    if(!node.isConnected||node.pdSnapshot!==s.lines.pulse)return
    const key=phase.value
    if(key!=='front'&&!Object.hasOwn(pdPhaseLabels,key))return
    const group=pdSection(ui,s,key)
    Object.assign(ui,{pdSection:key,pdMore:false,pdQuery:'',pdRailOpen:true})
    pdSelect(ui,s.lines.pulse,group.find(a=>a.index===selected?.index)||group[0])
    node.innerHTML=wdLineBoard(s,ui)
    wdBindLineBoard(node,s,ui)
    node.querySelector('[data-pd-phase]')?.focus({preventScroll:true})
  }
  const query=node.querySelector('[data-pd-direction]')
  if(query)query.oninput=()=>{
    ui.pdQuery=query.value
    const left=panel.querySelector('.pd-left')
    // Replace just the results, so Chinese input composition and cursor survive.
    const tmp=node.ownerDocument.createElement('div')
    tmp.innerHTML=pdRail(ui,s)
    left.replaceWith(tmp.querySelector('.pd-left'))
  }
}
function pdFocus(node,action){
  const control=Array.from(node.querySelectorAll('[data-a]')).find(el=>el.dataset.a===action)
  const target=control?.getClientRects().length?control:node.querySelector('.pd-content')
  target?.focus({preventScroll:true})
}
function pdRedraw(node,s,ui){
  const pos=pdPosition(node)
  const el=node.getRootNode().activeElement
  const dir=el?.matches('[data-pd-direction]'),stock=el?.matches('[data-pd-find]')
  const start=el?.selectionStart,end=el?.selectionEnd
  node.innerHTML=wdLineBoard(s,ui)
  wdBindLineBoard(node,s,ui)
  pdScroll(node,pos)
  if(dir||stock){
    const fresh=node.querySelector(dir?'[data-pd-direction]':'[data-pd-find]')
    fresh?.focus({preventScroll:true})
    fresh?.setSelectionRange(start,end)
  }else if(el?.dataset?.a){
    const action=el.dataset.a
    // Index-labelled controls can refer to different stocks after a close.
    if(/^pd(Group|Part|Overlap):/.test(action)){
      const active=el.getAttribute('aria-pressed')==='true'
      const {selected,part}=pdSelected(ui,s)
      const key=action.startsWith('pdGroup:')?'pdGroup:'+selected?.index:'pdPart:'+part
      pdFocus(node,active&&selected?key:'')
    }else pdFocus(node,action)
  }
}
function pdAction(action,{ui,s,drawer,close,openStock,root,toast,go}){
  const p=s.lines?.pulse
  if(!p||p.day!==s.day)return toast('当前周的主线资料待补')
  const [id,arg]=action.split(':')
  if(ui.pdDay!==s.day)pdResetState(ui,s.day)
  const sheet=root.querySelector('#sheet-content')
  if(id==='pdOpen'){
    if(!pdResolve(ui,s,arg))return toast('原方向或成员已变化，请回到主线核对')
    ui.pdRailOpen=false
    ltShowBoard(drawer,s,ui)
    const target=root.querySelector('[data-pd-target]')
    target?.focus({preventScroll:true})
    target?.scrollIntoView({block:'nearest'})
    return
  }
  if(id==='pdReturn'){
    const pos=sheet?.pdParent
    ltShowBoard(drawer,s,ui)
    return pdScroll(root.querySelector('#sheet-content'),pos)
  }
  // A control rendered against an older snapshot must not use its index on a new one.
  if(sheet?.pdSnapshot&&sheet.pdSnapshot!==p){
    ltShowBoard(drawer,s,ui)
    return toast('主线资料已更新，请核对所选方向')
  }
  const back=weeklyUI.btn('pdReturn','返回主线变化','back','link mt')
  function show(title,body){
    const pos=sheet?.pdParent||(sheet?.querySelector('[data-pulse]')&&pdPosition(sheet))
    const node=drawer(title,body+back)
    node.pdSnapshot=p
    node.pdParent=pos
    return node
  }
  if(id==='pdArchive'){
    const node=show('原批轨迹',pdArchive(ui,s,arg))
    const select=node.querySelector('[data-pd-week]')
    if(select)select.onchange=()=>go('pdArchive:'+select.value)
    return
  }
  if(id==='pdCompare'){
    const node=show('转强还是反弹？',pdCompare(ui,s))
    node.onchange=e=>{
      if(!e.target.matches('[data-pd-peer]'))return
      if(node.pdSnapshot!==s.lines?.pulse)return go('pdReturn')
      node.innerHTML=pdCompare(ui,s,+e.target.value)+back
      node.querySelector('[data-pd-peer]')?.focus()
    }
    return
  }
  const {selected,g}=pdSelected(ui,s)
  if(id==='pdDupes'||id==='pdBranchCompare'||id==='pdOverlap'){
    let node
    if(id==='pdDupes')node=show('重点方向的重复成分',pdDupes(ui,s))
    if(id==='pdBranchCompare')node=show('两个原组的放量突破股',pdBranchCompare(ui,s))
    if(id==='pdOverlap'){
      const other=pdFeed(ui,s).find(x=>x.index===Number(arg))
      if(!other)return toast('对照方向已变化，请重新选择')
      node=show('放量突破名单对照',pdOverlap(ui,s,other.index))
      node.pdPeer=pdRef(p,other.bundle)
    }
    node.pdEvidence=id
    return
  }
  if(['pdStock','pdOrigin','pdEvidenceStock'].includes(id)){
    const day=sheet?.querySelector('[data-pd-archive]')?.dataset.pdArchive
    const origin=day&&p.archive.find(x=>x.day===day)
    const proof=id==='pdEvidenceStock'&&sheet?.pdEvidence
    const codes=origin?Object.keys(origin.values).filter(k=>pdVisible(ui,s,k)):proof?
      [...new Set(Array.from(sheet.querySelectorAll('[data-a^="pdEvidenceStock:"]'),
        b=>b.dataset.a.split(':')[1]).filter(k=>pdVisible(ui,s,k)))]:g?pdKeys(ui,s,g):[]
    if(!codes.includes(arg)||!sheet)return
    const state=Object.fromEntries(Object.entries(ui).filter(([key])=>key.startsWith('pd')&&key!=='pdContext'))
    const pulse={day:origin?.day,code:arg,proof,peer:sheet.pdPeer,parent:sheet.pdParent,state,...pdPosition(sheet)}
    close()
    return openStock(arg,null,null,{codes,name:origin?day+' 原批':proof?'放量突破对照':selected.name,pulse})
  }
  if(id==='pdExport'&&g){
    const payload=pdExport(s,g,selected)
    payload.prompt=['请核对截至 '+payload.through+' 的公开资料，解释以下固定样本的共同需求与最强反证。请区分产业变化和价格修复，注明原始来源和日期。',
      JSON.stringify(payload)].join('\n')
    const node=show('细分主线 · 公开依据','')
    mlShare(node,{...payload,scope:'selected',sampleType:payload.scope})
    node.querySelector('[data-a=mainlines]').dataset.a='pdReturn'
    return
  }
  if(id==='pdToggleRail')ui.pdRailOpen=!ui.pdRailOpen
  else if(id==='pdSection'||id==='pdMore'){
    const mode=id==='pdMore'?(ui.pdSection==='all'?'front':'all'):arg
    if(!['front','first','all','history'].includes(mode))return
    Object.assign(ui,{pdSection:mode,pdMore:mode==='all',pdQuery:'',pdRailOpen:true})
    const list=pdSection(ui,s,mode)
    pdSelect(ui,p,list.find(a=>a.index===selected?.index)||list[0])
  }else if(id==='pdGroup'){
    const item=pdDirections(ui,s).find(x=>x.index===Number(arg))
    if(!item)return toast('该方向已不可见，请重新选择')
    if(!sheet?.querySelector('[data-pulse]'))Object.assign(ui,{pdSection:'front',pdQuery:''})
    ui.pdRailOpen=false
    pdSelect(ui,p,item)
  }else if((id==='pdPart'||id==='pdJumpPart')&&selected?.bundle[Number(arg)]){
    pdSelect(ui,p,selected,Number(arg))
    if(id==='pdJumpPart')Object.assign(ui,{pdTab:'hits',pdAll:true})
  }else if((id==='pdTab'||id==='pdExpand')&&g){
    ui.pdTab=id==='pdExpand'?pdTabName(ui,s,g):arg
    Object.assign(ui,{pdAll:true,pdSearch:'',pdTarget:''})
  }else if(id==='pdAll')Object.assign(ui,{pdAll:!ui.pdAll,pdSearch:'',pdTab:'',pdTarget:''})
  else return toast('请重新打开主线变化')
  if(!sheet?.querySelector('.pd-left'))return ltShowBoard(drawer,s,ui)
  const top=id==='pdSection'||id==='pdMore'?0:sheet.querySelector('.pd-left').scrollTop
  ui.lineMode=''
  sheet.innerHTML=wdLineBoard(s,ui)
  wdBindLineBoard(sheet,s,ui)
  const left=sheet.querySelector('.pd-left')
  if(left)left.scrollTop=top
  // Replacing the panel also removes its focused button from the shadow root.
  // Keep keyboard navigation and Escape in the drawer without jumping the list.
  if(id==='pdGroup'&&sheet.clientWidth<700)sheet.querySelector('.pd-content')?.focus()
  else if(id==='pdAll'&&ui.pdAll)sheet.querySelector('[data-pd-find]')?.focus()
  else pdFocus(sheet,action)
}
function pdRestore(page,s,ui,drawer,root,go){
  const x=page.pulse
  if(x.state?.pdDay===s.day)Object.assign(ui,x.state)
  if(x.day)go('pdArchive:'+x.day)
  else if(x.proof==='pdOverlap'){
    const peer=pdLookup(s.lines.pulse,pdFeed(ui,s),x.peer)
    if(peer)go('pdOverlap:'+peer.selected.index)
    else ltShowBoard(drawer,s,ui)
  }else if(x.proof)go(x.proof)
  else ltShowBoard(drawer,s,ui)
  const node=root.querySelector('#sheet-content')
  if(!node)return
  if(x.parent)node.pdParent=x.parent
  pdScroll(node,x)
  if(swingCode(x.code))node.querySelector('[data-a="pdStock:'+x.code+'"],[data-a="pdOrigin:'+x.code+'"],[data-a="pdEvidenceStock:'+x.code+'"]')?.focus({preventScroll:true})
}
