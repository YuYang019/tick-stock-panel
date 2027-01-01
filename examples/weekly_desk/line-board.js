// The weekly snapshot owns industry signals, candidate order and cap checks.
// A drawer selection stays local until the user opens a row on the workbench.
function lbIndustries(s,ui={}){
  const lines=s.lines
  if(!s.day||lines?.day!==s.day||!Array.isArray(lines.industries))return []
  return lines.industries.flatMap((group,index)=>{
    if(!swingString(group?.name))return []
    const available=lines.queue_ready!==false&&Array.isArray(group.candidates)
    const symbols=available?group.candidates:[]
    const candidates=symbols.flatMap(code=>{
      if(!swingCode(code))return []
      const fact=lines.facts?.[code]
      if(fact?.industry!==group.name)return []
      return [{code,name:swingString(fact.name)||code,leader:fact.leader,over:fact.over}]
    })
    const shown=ui.preferences&&!ui.original?candidates.filter(c=>pdVisible(ui,s,c.code)):candidates
    return [{group,index,candidates:shown,s,incomplete:!available||symbols.length!==candidates.length}]
  })
}

function lbMode(rows,ui){
  if(['early','lasting'].includes(ui.lineMode))return ui.lineMode
  const item=rows.find(r=>r.group.name===(ui.lineBoardGroup||ui.lineGroup))?.group
  if(item?.early)return 'early'
  if(item?.lasting)return 'lasting'
  return rows.some(r=>r.group.early)||!rows.some(r=>r.group.lasting)?'early':'lasting'
}

function lbKnown(g,mode){
  return mode==='early'?!!(swingRank(g.rank13)&&swingRank(g.rank26))&&g.early_known!==false:
    !!swingRank(g.rank26)&&g.lasting_known!==false
}

function lbStamp(s){
  const lines=s.lines
  if(!lines||lines.day!==s.day)return ''
  const revised=Array.isArray(lines.history)&&lines.history.some(r=>r.day===s.day&&r.source==='revised')
  const origin=revised?' · 行情已修订，跟踪保留当周名单':
    lines.recorded===true?' · 当周留存':lines.recorded===false?' · 按行情重建':''
  return origin+(lines.scheduled===false?' · 自动留存未启用':'')
}

function lbDetail(item,mode){
  const {ic,pct,tag,btn}=weeklyUI
  const {group:g,index,candidates,incomplete}=item
  const early=g.early===true,lasting=g.lasting===true
  const v=typeof lcFor==='function'?lcFor(item.s,g.name):null
  const phase=v?lcPhase(g,v):early&&lasting?'提前观察 · 持续领先':lasting?'持续领先':early?'提前观察':'仅作观察'
  const rank=value=>swingRank(value)?'第 '+value+' 名':'资料不足'
  const reason=v?lcJudgment(g,v,item.s.cycle?.thin):!lbKnown(g,mode)?'行业或同期指数资料不足，缺失条件暂不判断。':
    lasting&&(!early||mode==='lasting')?'近半年持续领先，复核前排股票是否仍强。':
    early?'近一季领涨，半年榜还在十名外。':'当周未达到提前观察或持续领先条件。'
  const gauge=Number.isFinite(g.breadth)&&g.breadth>=0&&g.breadth<=1?pct(g.breadth,1,false):'资料不足'
  const action='linePick:'+index+':'
  const lead=candidates.filter(x=>x.leader===true).length
  const summary=candidates.some(x=>typeof x.leader!=='boolean')?'部分领先条件待补':lead+' 只价格领先'
  const eligible=early||lasting
  return `<div class="row wrap"><h2>${esc(g.name)}</h2>${tag(phase,eligible?'blue':'')}</div>
    <p class="mt6 ${v?.caution?'amber':''}">${reason}</p>
    <div class="ml-numbers lb-metrics">
      <div><small>近 13 周排名</small><b>${rank(g.rank13)}</b></div>
      <div><small>近 26 周排名</small><b>${rank(g.rank26)}</b></div>
      <div><small>行业站上 40 周线</small><b>${gauge}</b></div>
    </div>
    ${v?'<details class="lc-inline"><summary>周期依据 · 查看大盘、行业和前期强股</summary>'+lcEvidence(item.s,g)+'</details>':''}
    ${incomplete?'<p class="amber mt" role="status">候选资料待补，仅展示当周可核对的股票。</p>':''}
    ${candidates.length?`<div class="row wrap gap"><h3>突破候选 ${candidates.length} 只</h3>
      <small>${eligible?'自动跟踪 · 无需逐只添加':'仅作观察'}</small></div>
      <div class="lb-members mt6">${candidates.map(c=>`<button type="button" class="lb-stock" data-a="${action}${c.code}">
        <span><b>${esc(c.name)}</b> <small>${c.code.slice(0,6)}</small></span>
        <span>${c.leader===true?tag('价格领先','blue'):c.leader===false?'候选':'领先待补'}</span>
        <span class="${c.over===true?'amber':''}">${c.over===true?'涨幅超限':c.over===false?'涨幅未超限':'涨幅待补'}</span>${ic('next',15)}
      </button>`).join('')}</div>
      <div class="row wrap gap"><small>按原趋势顺序 · ${summary}</small>
       ${btn(action,(eligible?'在工作台查看':'查看形态候选')+ic('arrow'),'','btn primary')}</div>`:
      incomplete?'':`<div class="empty">本周没有突破候选。可继续观察行业变化。</div>`}`
}

function lbResults(rows,ui){
  const mode=lbMode(rows,ui)
  const term=(ui.lineBoardQuery||'').trim().toUpperCase()
  const match=name=>name.toUpperCase().includes(term)
  const key=mode==='early'?'rank13':'rank26'
  const list=rows.filter(({group:g,candidates})=>term?
    match(g.name)||candidates.some(c=>match(c.name)||match(c.code)):g[mode]===true)
    .sort((a,b)=>(swingRank(a.group[key])??Infinity)-(swingRank(b.group[key])??Infinity))
  const selected=list.find(r=>r.group.name===(ui.lineBoardGroup||ui.lineGroup))||list[0]
  const scope=term?'搜索全部二级行业及当周突破候选。':mode==='early'?
    '近 13 周上涨并跑赢中证全指，排名在前十且居前两成，近 26 周仍在十名外。':
    '近 26 周上涨并跑赢中证全指，涨幅居前两成。近四周至少三周满足，含本周。'
  const missing=rows.filter(({group:g})=>!lbKnown(g,mode)).length
  const note=`<p class="mt" role="status">申万二级 · ${scope}${missing?' '+missing+' 个行业缺少连续行情或同期指数，部分条件待核对。':''}</p>`
  if(!selected)return note+`<div class="empty">${term?'没有匹配的行业或突破候选。请更换关键词。':'暂无符合条件的行业，可切换分组或查看细分周榜。'}</div>`
  return note+`<div class="lb-grid mt">
    <div class="lb-options" role="group" aria-label="选择二级行业">
      ${list.map(({group:g,candidates,index,incomplete})=>`<button type="button" data-lb-row="${index}" aria-pressed="${selected.index===index}">
        <span><b>${esc(g.name)}</b><small>${selected.s?.lines?.cycles?.[g.name]?.weak?'近一季走弱 · ':''}${candidates.length?candidates.length+' 只突破候选':incomplete?'候选资料待补':'暂无突破候选'}</small></span>${weeklyUI.ic('next',15)}
      </button>`).join('')}
    </div>
    <section class="panel lb-detail" data-lb-detail tabindex="-1">${lbDetail(selected,mode)}</section>
  </div>`
}

function wdLineBoard(s,ui){
  const rows=lbIndustries(s,ui),mode=lbMode(rows,ui)
  const pulse=s.lines?.pulse&&typeof pdDirections==='function'&&
    (pdDirections(ui,s).length||s.lines.pulse.archive?.length||s.lines.pulse.coverage)
  const active=pulse&&!ui.lineMode
  const tab=(key,label)=>{
    const count=rows.some(r=>lbKnown(r.group,key))?rows.filter(r=>r.group[key]===true).length:'待补'
    return `<button type="button" data-lb-mode="${key}" aria-pressed="${!active&&mode===key}">${label} ${count}</button>`
  }
  const tabs=(pulse?'<button type="button" data-lb-mode="pulse" aria-pressed="'+!!active+'">主线变化</button>':'')+
    (rows.length?tab('early','提前观察')+tab('lasting','半年领先'):'')
  const status=s.linesLoading?'正在读取本周行业资料…':s.linesError||'暂无可核对的当周二级行业资料，可查看细分周榜。'
  return `<div class="ml-panel lb-board" data-line-board>
    <div class="row wrap ml-toolbar">
      <div class="ml-sort" role="group" aria-label="产业主线分组">${tabs}<button type="button" data-a="mainOrder:weekly">细分周榜</button></div>
      ${rows.length&&!ui.lineView&&ui.view===0?weeklyUI.btn('lineOpen','跟踪原批','history','link'):''}
      ${rows.length?`<input class="field" type="search" ${active?'hidden':''} data-lb-search placeholder="搜索行业或股票" aria-label="搜索行业或股票" value="${esc(ui.lineBoardQuery||'')}">`:''}
    </div>
    ${active?pdPanel(ui,s):`<small class="lb-day">${esc(s.day)} 周收${lbStamp(s)} · 细分周榜按申万三级行业统计</small>
    ${rows.length&&s.lines.queue_ready===false?'<div class="hint mt">个股总市值资料不足，暂不显示突破候选和顺序。</div>':''}
    ${rows.length?`<div data-lb-results>${lbResults(rows,ui)}</div>`:`<div class="hint mt" role="status">${esc(status)}</div>`}`}
  </div>`
}

function wdBindLineBoard(node,s,ui){
  const board=node.querySelector('[data-line-board]'),search=board?.querySelector('[data-lb-search]')
  if(!search){if(board?.querySelector('[data-pulse]'))pdBind(node,s,ui);return}
  const rows=lbIndustries(s,ui),results=board.querySelector('[data-lb-results]')
  if(results)ui.lineMode=lbMode(rows,ui)
  if(!results)pdBind(node,s,ui)
  const redraw=()=>{
    ui.lineBoardQuery=search.value
    results.innerHTML=lbResults(rows,ui)
  }
  if(results)search.oninput=redraw
  board.onclick=e=>{
    const tab=e.target.closest('[data-lb-mode]')
    if(tab){
      if(!results||tab.dataset.lbMode==='pulse'){
        ui.lineMode=tab.dataset.lbMode==='pulse'?'':tab.dataset.lbMode
        ui.lineBoardQuery=''
        node.innerHTML=wdLineBoard(s,ui)
        wdBindLineBoard(node,s,ui)
        node.querySelector('[data-lb-mode="'+tab.dataset.lbMode+'"]')?.focus({preventScroll:true})
        return
      }
      ui.lineMode=tab.dataset.lbMode
      board.querySelectorAll('[data-lb-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b===tab)))
      search.value=''
      redraw()
      return
    }
    const row=e.target.closest('[data-lb-row]')
    if(!row)return
    const item=rows.find(r=>r.index===Number(row.dataset.lbRow))
    if(!item)return
    ui.lineBoardGroup=item.group.name
    const detail=board.querySelector('[data-lb-detail]')
    board.querySelectorAll('[data-lb-row]').forEach(b=>b.setAttribute('aria-pressed',String(b===row)))
    detail.innerHTML=lbDetail(item,lbMode(rows,ui))
    if(board.clientWidth<=700){
      detail.focus({preventScroll:true})
      detail.scrollIntoView?.({block:'start'})
    }
  }
}
