function pdResetState(ui,day){
  Object.assign(ui,{pdDay:day,pdIndex:null,pdPart:0,pdAll:false,pdSearch:'',pdMore:false})
}
function pdBind(node,s,ui){
  const search=node.querySelector('[data-pd-find]'),panel=node.querySelector('[data-pulse]')
  if(!panel)return
  if(search)search.oninput=()=>{
    ui.pdSearch=search.value
    const g=pdSelected(ui,s).g
    if(g)panel.querySelector('[data-pd-list]').innerHTML=pdStocks(ui,s,g)
  }
}
function pdAction(action,{ui,s,drawer,close,openStock,root,toast,go}){
  const p=s.lines?.pulse
  if(!p)return
  const [id,arg]=action.split(':')
  if(ui.pdDay!==s.day)pdResetState(ui,s.day)
  if(id==='pdReturn')return ltShowBoard(drawer,s,ui)
  const back=weeklyUI.btn('pdReturn','返回主线变化','back','link mt')
  if(id==='pdArchive'){
    const node=drawer('原批轨迹',pdArchive(ui,s,arg)+back)
    const select=node.querySelector('[data-pd-week]')
    if(select)select.onchange=()=>go('pdArchive:'+select.value)
    return
  }
  if(id==='pdCompare'){
    const node=drawer('转强还是反弹？',pdCompare(ui,s)+back)
    node.onchange=e=>{
      if(!e.target.matches('[data-pd-peer]'))return
      node.innerHTML=pdCompare(ui,s,+e.target.value)+back
      node.querySelector('[data-pd-peer]')?.focus()
    }
    return
  }
  const {selected,g}=pdSelected(ui,s)
  if(id==='pdStock'||id==='pdOrigin'){
    const day=root.querySelector('[data-pd-archive]')?.dataset.pdArchive
    const origin=day&&p.archive.find(x=>x.day===day)
    const codes=origin?Object.keys(origin.values).filter(k=>pdVisible(ui,s,k)):g?pdKeys(ui,s,g):[]
    if(!codes.includes(arg))return
    const node=root.querySelector('#sheet-content')
    const pulse={day:origin?.day,y:node.closest('.sheet').scrollTop,list:node.querySelector('[data-pd-list]')?.scrollTop,
      rail:node.querySelector('.pd-left')?.scrollTop,code:arg}
    close()
    return openStock(arg,null,null,{codes,name:origin?day+' 原批':selected.name,pulse})
  }
  if(id==='pdExport'&&g){
    const payload=pdExport(s,g,selected)
    payload.prompt=['请核对截至 '+payload.through+' 的公开资料，解释以下固定样本的共同需求与最强反证。请区分产业变化和价格修复，注明原始来源和日期。',
      JSON.stringify(payload)].join('\n')
    const node=drawer('细分主线 · 公开依据','')
    mlShare(node,{...payload,scope:'selected',sampleType:payload.scope})
    node.querySelector('[data-a=mainlines]').dataset.a='pdReturn'
    return
  }
  if(id==='pdGroup'||id==='pdPart'){
    if(id==='pdGroup')Object.assign(ui,{pdIndex:Number(arg),pdPart:0})
    else ui.pdPart=Number(arg)
    ui.pdAll=false
    ui.pdSearch=''
  }else if(id==='pdMore')ui.pdMore=!ui.pdMore
  else if(id==='pdAll'){ui.pdAll=!ui.pdAll;ui.pdSearch=''}
  else return toast('请重新打开主线变化')
  const node=root.querySelector('#sheet-content')
  const rail=node?.querySelector('.pd-left')
  if(!rail)return ltShowBoard(drawer,s,ui)
  const top=rail.scrollTop
  ui.lineMode=''
  node.innerHTML=wdLineBoard(s,ui)
  wdBindLineBoard(node,s,ui)
  const left=node.querySelector('.pd-left')
  if(left)left.scrollTop=top
  if(id==='pdGroup'&&node.clientWidth<700)node.querySelector('.pd-content')?.focus()
}
function pdRestore(page,s,ui,drawer,root,go){
  const x=page.pulse
  if(x.day)go('pdArchive:'+x.day)
  else ltShowBoard(drawer,s,ui)
  const sheet=root.querySelector('#sheet-content')?.closest('.sheet')
  if(!sheet)return
  for(const [sel,v] of [['[data-pd-list]',x.list],['.pd-left',x.rail]]){
    const node=sheet.querySelector(sel)
    if(node)node.scrollTop=v||0
  }
  sheet.scrollTop=x.y
  if(swingCode(x.code))sheet.querySelector('[data-a="pdStock:'+x.code+'"],[data-a="pdOrigin:'+x.code+'"]')?.focus({preventScroll:true})
}
