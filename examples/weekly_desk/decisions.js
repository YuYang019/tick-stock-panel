// Private to one discovery page. No host context, storage, or public task dependency.
const wdDecisionFormat='weekly-desk.decisions'
const wdDecisionActions=Object.freeze({choose:'选择',skip:'放弃',replace:'替换重点',watch:'继续观察',priority:'优先研究',pass:'放弃'})

function wdDecisionCheck(condition,message='决策文件格式不符，请使用观察台导出的决策 JSON。'){
  if(!condition)throw Error(message)
}

function wdDecisionFields(item,keys){
  wdDecisionCheck(item && typeof item==='object' && !Array.isArray(item) &&
    Object.keys(item).length===keys.length && keys.every(k=>Object.hasOwn(item,k)))
}

function wdDecisionText(value,limit=120,multiline=false){
  wdDecisionCheck(typeof value==='string' && value.trim() && value.length<=limit &&
    !(multiline?/[\x00-\x08\x0b\x0c\x0e-\x1f]/:/[\x00-\x1f]/).test(value),'请核对名单、理由和失效条件。')
  return value.trim()
}

function wdDecisionBoard(input,fromFile=false){
  if(fromFile)wdDecisionFields(input,['day','version','market','picks','candidates'])
  const {day,version,market,picks,candidates}=input||{}
  wdDecisionCheck(typeof day==='string' && /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10)===day)
  const rows=list=>{
    wdDecisionCheck(Array.isArray(list))
    const used=new Set()
    return Object.freeze(list.map(row=>{
      if(fromFile)wdDecisionFields(row,['symbol','name','rank','routes'])
      const {symbol,name,rank,routes}=row||{}
      wdDecisionCheck(typeof symbol==='string' && /^\d{6}\.(BJ|SH|SZ)$/.test(symbol) &&
        !used.has(symbol) && Number.isSafeInteger(rank) && rank>0 && Array.isArray(routes))
      used.add(symbol)
      return Object.freeze({symbol,name:wdDecisionText(name),rank,
        routes:Object.freeze(routes.map(r=>wdDecisionText(r)))})
    }))
  }
  // Slot identity is the original symbol. The source ranking can tie across routes.
  const pool=rows(candidates)
  const bySymbol=new Map(pool.map(x=>[x.symbol,x]))
  const fixed=rows(picks)
  for(const row of fixed)wdDecisionCheck(JSON.stringify(bySymbol.get(row.symbol))===JSON.stringify(row))
  return Object.freeze({day,version:wdDecisionText(version),market:wdDecisionText(market),
    picks:fixed,candidates:pool})
}

function wdDecisionWeek(board){
  return {board,entries:[],latest:new Map()}
}

function wdDecisionAppend(week,input,version=1){
  // Keep slot-only v1 records byte-for-byte compatible. A v2 note may describe
  // any stock, without inserting it into the frozen machine candidate pool.
  const fields=['original','action','symbol','reason','invalidation','at']
  const note=version===2 && input?.revision!==undefined
  wdDecisionFields(input,note?[...fields,'name','revision']:fields)
  const {original,action,symbol,reason,invalidation,at}=input
  const {board,entries,latest}=week
  const standalone=note && original===null
  if(note){
    const candidate=board.candidates.find(row=>row.symbol===symbol)
    wdDecisionCheck(!candidate||candidate.name===input.name)
    wdDecisionCheck(swingCode(symbol) && (standalone?['watch','priority','pass'].includes(action):
      action==='replace' && board.picks.length<=3 && !board.version.endsWith('-focus8')))
  }
  if(!standalone)wdDecisionCheck(board.picks.some(x=>x.symbol===original) &&
    (action==='choose' && symbol===original || action==='skip' && symbol===null ||
     action==='replace' && symbol!==original && board.candidates.some(x=>x.symbol===symbol)),
     '请核对原始名额和所选股票，改选必须来自当周其他候选。')
  wdDecisionCheck(typeof at==='string' && Number.isFinite(Date.parse(at)) && Date.parse(at)<=Date.now() &&
    new Date(at).toISOString()===at && at>=board.day && (!entries.length || at>=entries.at(-1).at),
    '记录时间与观察日期或记录顺序不符。')
  if(!standalone){
    for(const prior of latest.values()){
      wdDecisionCheck(!symbol || prior.original===original || prior.symbol!==symbol,
        '这只股票已用于其他名额，请先调整原选择。')
    }
  }
  const entry=Object.freeze({original,action,symbol,reason:wdDecisionText(reason,500,true),
    invalidation:wdDecisionText(invalidation,500,true),at,
    ...(note?{name:wdDecisionText(input.name),revision:wdDecisionText(input.revision)}:{})})
  entries.push(entry)
  if(!standalone)latest.set(original,entry)
  else if(action!=='priority'){
    // Changing a replacement back to observation or decline releases its slot.
    for(const prior of latest.values())if(prior.symbol===symbol)latest.delete(prior.original)
  }
}

function wdDecisionExport(journal){
  const weeks=[...journal.values()].map(({board,entries})=>({board,entries}))
  const version=weeks.some(w=>w.entries.some(e=>e.revision))?2:1
  return JSON.stringify({format:wdDecisionFormat,version,weeks})
}

function wdDecisionMerge(journal,text){
  let file
  try{file=JSON.parse(text)}catch{throw Error('无法解析文件，请选择决策 JSON。')}
  wdDecisionFields(file,['format','version','weeks'])
  wdDecisionCheck(file.format===wdDecisionFormat && [1,2].includes(file.version) && Array.isArray(file.weeks) &&
    (file.version===1 || file.weeks.some(w=>Array.isArray(w?.entries)&&w.entries.some(e=>e?.revision))))
  // Validate and replay the entire file before publishing any new week.
  const pending=new Map()
  let added=0
  for(const item of file.weeks){
    wdDecisionFields(item,['board','entries'])
    const board=wdDecisionBoard(item.board,true)
    const {day}=board
    wdDecisionCheck(!pending.has(day) && Array.isArray(item.entries) && item.entries.length>0)
    const incoming=wdDecisionWeek(board)
    for(const entry of item.entries)wdDecisionAppend(incoming,entry,file.version)
    const old=journal.get(day)
    if(old){
      const shared=Math.min(old.entries.length,incoming.entries.length)
      wdDecisionCheck(JSON.stringify(old.board)===JSON.stringify(board) &&
        old.entries.slice(0,shared).every((x,i)=>JSON.stringify(x)===JSON.stringify(incoming.entries[i])),
        day+' 的原始名单或决策历史冲突。未导入，当前记录保持不变。')
    }
    const gain=incoming.entries.length-(old?.entries.length||0)
    pending.set(day,gain>0?incoming:old)
    added+=Math.max(0,gain)
  }
  for(const [day,week] of pending)journal.set(day,week)
  return added
}

// Classify each save using the next weekly cutoff, including holiday-shortened weeks.
function wdDecisionTiming(day,at){
  const next=Date.parse(friday(day)+'T16:00:00+08:00')+7*DAY
  return Date.parse(at)>=next?'历史回看':'当周记录'
}

export function createWeeklyJournal(){
  const journal=new Map()
  let disposed=false,releaseEditor,releaseHistory
  const size=()=>[...journal.values()].reduce((total,week)=>total+week.entries.length,0)
  function edit(el,{symbol,model,stock,close,saved}){
    releaseEditor?.()
    if(disposed)return
    let snapshot
    try{
      wdDecisionCheck(swingCode(symbol)&&model?.revision&&Array.isArray(model.picks))
      snapshot=wdDecisionBoard(swingJournal({...model,expanded:false,focus:model.picks}))
    }catch{
      el.innerHTML='<p class="hint">原名单未就绪，暂不能保存判断。请等本周数据加载完成后重试。</p>'
      const message=el.firstElementChild
      releaseEditor=()=>message.remove()
      return releaseEditor
    }
    const {day}=snapshot
    const existing=journal.get(day)
    const week=existing||wdDecisionWeek(snapshot)
    const {board}=week
    const originalRevision=week.entries.find(e=>e.revision)?.revision
    const frozen=JSON.stringify(snapshot)!==JSON.stringify(board)||originalRevision&&model.revision!==originalRevision
    const who=board.candidates.find(row=>row.symbol===symbol)
    const name=who?.name||stock?.name||symbol
    const legacy=board.version.endsWith('-focus8')||board.picks.length>3
    const slots=legacy||!who?[]:board.picks.filter(p=>p.symbol!==symbol)
    const owner=[...week.latest.values()].find(e=>e.symbol===symbol&&e.action==='replace')
    const get=key=>el.querySelector('[data-wdj-'+key+']')
    const actions=['watch','priority','replace','pass']
    let selected='watch',closed=false
    el.innerHTML=`
      <div class="row wrap">
        <div class="flex wrap"><h2>${esc(name)}</h2><small>${esc(symbol)}</small></div>
        <span class="pill purple">私人记录</span>
      </div>
      <p class="mt">${day} 完成周　·　${esc(swingStates[model.market.state][1])}</p>
      <div class="hint gap">
        <small>当周机器原名单 · ${legacy?'旧版八只':'首次保存后固定'}</small>
        <div class="mt6" data-wdj-picks>${board.picks.map(p=>esc(p.name)).join('　')||'当周没有重点标的'}</div>
        ${frozen?'<p class="mt6">当周名单或版本有变，沿用首次保存的名单。</p>':''}
        ${legacy?'<p class="mt6">旧版名额独立保留，可另记个人判断。</p>':''}
      </div>
      <label class="gap">我的选择</label>
      <div class="btns mt6" role="group" aria-label="我的选择">
        ${actions.map(key=>`<button type="button" class="ch" data-wdj-${key}>${wdDecisionActions[key]}</button>`).join('')}
      </div>
      <select aria-label="替换原标的" class="field" data-wdj-slot>
        ${slots.map(p=>`<option value="${p.symbol}">替换 ${esc(p.name)} · ${p.symbol}</option>`).join('')}
      </select>
      ${owner?'<p class="mt6">此前替换了 '+esc(owner.original)+'。改为观察或放弃会解除替换。</p>':''}
      ${!who?'<p class="mt6">此标的不在原候选池，可独立记录，不能替换重点。</p>':''}
      <label class="gap">判断依据
        <textarea rows="3" maxlength="500" autocomplete="off" class="field" data-wdj-why
          placeholder="写下看好或放弃的主要依据"></textarea>
      </label>
      <label class="gap">什么情况会改变判断？
        <textarea rows="3" maxlength="500" autocomplete="off" class="field" data-wdj-until
          placeholder="例如周收重新跌回关键均线下方"></textarea>
      </label>
      <p class="gap flag">${wdDecisionTiming(day,new Date().toISOString())}，仅本页保留。刷新或离开前请导出。每次保存都追加记录，不写入公开研究文件。</p>
      <p role="alert" data-wdj-notice></p>
      <footer><button type="button" class="btn" data-wdj-cancel>取消</button>
        <button type="button" class="btn primary" data-wdj-save>保存判断</button></footer>`
    const slot=get('slot'),why=get('why'),until=get('until'),notice=get('notice')
    const select=action=>{
      selected=action
      notice.textContent=''
      for(const key of actions){
        get(key).classList.toggle('on',key===action)
        get(key).setAttribute('aria-pressed',String(key===action))
      }
      slot.classList.toggle('hide',action!=='replace')
    }
    for(const key of actions)get(key).onclick=()=>select(key)
    get('replace').disabled=!slots.length
    select(selected)
    get('cancel').onclick=()=>close()
    get('save').onclick=()=>{
      if(closed)return
      if(!why.value.trim()||!until.value.trim()){
        notice.textContent='请填写判断依据和失效条件。'
        const field=why.value.trim()?until:why
        field.focus()
        return
      }
      try{
        wdDecisionCheck(journal.get(day)===existing,'记录已更新，请重新打开判断栏。')
        wdDecisionAppend(week,{symbol,name,revision:model.revision,action:selected,
          original:selected==='replace'?slot.value:null,
          reason:why.value,invalidation:until.value,at:new Date().toISOString()},2)
      }catch(e){notice.textContent=e.message;return}
      journal.set(day,week)
      saved(week.entries.at(-1))
    }
    releaseEditor=()=>{
      if(closed)return
      closed=true
      for(const button of el.querySelectorAll('button'))button.onclick=null
      why.value=until.value=''
      el.replaceChildren()
      releaseEditor=null
    }
    return releaseEditor
  }

  function mount(el,onChange){
    releaseHistory?.()
    if(disposed)return
    let closed=false
    el.innerHTML=`<section class="panel pad gap">
      <div class="row wrap">
        <div class="flex"><h2>我的判断</h2><span class="pill purple">私人记录</span></div>
        <div class="flex wrap">
          <button class="btn" type="button" data-wdj-import>导入记录</button>
          <input type="file" hidden data-wdj-file accept=".json,application/json">
          <button class="btn" type="button" data-wdj-export>导出全部判断</button>
        </div>
      </div>
      <p class="mt sm">仅本页保留，刷新或离开前请导出。支持导入旧版决策 JSON。保存时间按北京时间显示。</p>
      <p class="mt6" role="status" data-wdj-notice></p>
      <select class="field" aria-label="查看记录周" data-wdj-historyday></select>
      <div data-wdj-log style="overflow-wrap:anywhere"></div>
    </section>`
    const get=key=>el.querySelector('[data-wdj-'+key+']')
    const file=get('file'),notice=get('notice'),select=get('historyday'),log=get('log')
    const importButton=get('import'),exportButton=get('export')
    function history(){
      const week=journal.get(select.value)
      if(!week){
        log.innerHTML='<div class="empty">暂无判断记录。打开个股详情，点击「记录判断」开始记录。</div>'
        return
      }
      const {board,entries}=week
      const names=new Map(board.candidates.map(p=>[p.symbol,p.name]))
      log.innerHTML=`<div class="hint gap">${esc(board.market)} · ${esc(board.version)} · 原名单　${board.picks.map(p=>esc(p.name)).join('、')||'空'}</div>`+
        [...entries].reverse().map(e=>{
          const stamp=new Date(Date.parse(e.at)+8*3600000).toISOString().slice(0,19).replace('T',' ')
          const code=e.symbol||e.original
          const label=wdDecisionActions[e.action]+(e.action==='replace'?' · 原选 '+names.get(e.original):'')
          return `<article class="gap cut" style="padding-bottom:15px">
            <div class="flex wrap">
              <span class="pill teal">${esc(label)}</span>
              <h3>${esc(e.name||names.get(code))}</h3><small>${esc(code)}</small>
              <small>${stamp} · ${wdDecisionTiming(board.day,e.at)}</small>
            </div>
            <p class="mt md" style="white-space:pre-wrap">判断依据　${esc(e.reason)}</p>
            <p class="mt6 secondary md" style="white-space:pre-wrap">失效条件　${esc(e.invalidation)}</p>
          </article>`
        }).join('')
    }
    function render(){
      exportButton.disabled=!journal.size
      select.classList.toggle('hide',!journal.size)
      select.innerHTML=[...journal.keys()].sort().reverse().map(day=>
        `<option value="${day}">${day} · ${journal.get(day).entries.length} 条</option>`).join('')
      history()
    }
    select.onchange=history
    importButton.onclick=()=>file.click()
    file.onchange=async()=>{
      const selected=file.files?.[0]
      file.value=''
      if(closed||!selected)return
      importButton.disabled=true
      try{
        const text=await selected.text()
        if(closed)return
        const added=wdDecisionMerge(journal,text)
        render()
        notice.textContent='已新增 '+added+' 条判断。'
        onChange?.()
      }catch(e){if(!closed)notice.textContent=e.message||'导入失败，请检查文件。'}
      finally{if(!closed)importButton.disabled=false}
    }
    exportButton.onclick=()=>{
      if(closed||!journal.size)return
      const url=URL.createObjectURL(new Blob([wdDecisionExport(journal)],{type:'application/json'}))
      const link=el.ownerDocument.createElement('a')
      link.download='weekly-decisions-'+[...journal.keys()].sort().at(-1)+'.json'
      link.href=url
      try{link.click()}finally{setTimeout(()=>URL.revokeObjectURL(url),1000)}
      notice.textContent='已生成本页全部已保存记录的私人 JSON 文件。'
    }
    render()
    releaseHistory=()=>{
      if(closed)return
      closed=true
      select.onchange=file.onchange=importButton.onclick=exportButton.onclick=null
      el.replaceChildren()
      releaseHistory=null
    }
    return releaseHistory
  }
  return {edit,mount,size,decision(day,symbol){
    return journal.get(day)?.entries.findLast(x=>x.symbol===symbol||!x.symbol&&x.original===symbol)
  },symbols(day){
    return new Set([...journal].filter(([date])=>date<=day).flatMap(([,week])=>week.entries.map(e=>e.symbol||e.original)))
  },dispose(){
    disposed=true
    releaseEditor?.()
    releaseHistory?.()
    journal.clear()
  }}
}
