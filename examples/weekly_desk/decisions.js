// Private to one discovery page. No host context, storage, or public task dependency.
const wdDecisionFormat='weekly-desk.decisions'
const wdDecisionActions=Object.freeze({choose:'选择',skip:'放弃',replace:'改选'})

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

function wdDecisionAppend(week,input){
  wdDecisionFields(input,['original','action','symbol','reason','invalidation','at'])
  const {original,action,symbol,reason,invalidation,at}=input
  const {board,entries,latest}=week
  wdDecisionCheck(board.picks.some(x=>x.symbol===original) &&
    (action==='choose' && symbol===original || action==='skip' && symbol===null ||
     action==='replace' && symbol!==original && board.candidates.some(x=>x.symbol===symbol)),
     '请核对原始名额和所选股票，改选必须来自当周其他候选。')
  wdDecisionCheck(typeof at==='string' && Number.isFinite(Date.parse(at)) && Date.parse(at)<=Date.now() &&
    new Date(at).toISOString()===at && at>=board.day && (!entries.length || at>=entries.at(-1).at),
    '记录时间与观察日期或记录顺序不符。')
  for(const prior of latest.values()){
    wdDecisionCheck(!symbol || prior.original===original || prior.symbol!==symbol,
      '这只股票已用于其他名额，请先调整原选择。')
  }
  const entry=Object.freeze({original,action,symbol,reason:wdDecisionText(reason,500,true),
    invalidation:wdDecisionText(invalidation,500,true),at})
  entries.push(entry)
  latest.set(original,entry)
}

function wdDecisionExport(journal){
  const weeks=[...journal.values()].map(({board,entries})=>({board,entries}))
  return JSON.stringify({format:wdDecisionFormat,version:1,weeks})
}

function wdDecisionMerge(journal,text){
  let file
  try{file=JSON.parse(text)}catch{throw Error('无法解析文件，请选择决策 JSON。')}
  wdDecisionFields(file,['format','version','weeks'])
  wdDecisionCheck(file.format===wdDecisionFormat && file.version===1 && Array.isArray(file.weeks))
  // Validate and replay the entire file before publishing any new week.
  const pending=new Map()
  let added=0
  for(const item of file.weeks){
    wdDecisionFields(item,['board','entries'])
    const board=wdDecisionBoard(item.board,true)
    const {day}=board
    wdDecisionCheck(!pending.has(day) && Array.isArray(item.entries) && item.entries.length>0)
    const incoming=wdDecisionWeek(board)
    for(const entry of item.entries)wdDecisionAppend(incoming,entry)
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

const wdDecisionMarkup=`
<style>
  .wd-journal{margin:12px 0;border:1px solid var(--line);border-radius:10px;font-size:13px;overflow-wrap:anywhere}
  .wd-journal>summary{cursor:pointer;padding:11px 13px;font-weight:600}
  .wd-journal>summary span{margin-inline-start:8px;font-weight:400;color:var(--brand)}
  .wd-journal section{padding:0 13px 12px}
  .wd-journal .wd-journal-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:8px 0}
  .wd-journal .wd-journal-inputs{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:10px;margin:9px 0}
  .wd-journal label{display:block;min-width:0;font-weight:500}
  .wd-journal textarea,.wd-journal select,.wd-journal input[type=search]{display:block;font:inherit;font-weight:400;max-width:100%;width:100%;margin-top:5px}
  .wd-journal textarea{resize:vertical;min-height:76px;background:var(--wash);color:inherit;border:1px solid var(--line);border-radius:7px;padding:8px}
  .wd-journal button{min-height:36px}
  .wd-journal button:disabled{cursor:default}
  .wd-journal [aria-pressed=true]{border-color:var(--brand);color:var(--brand);background:var(--tint)}
  .wd-journal [role=status]{font-size:13px;font-weight:500}
  .wd-journal article{padding-block:8px;border-bottom:1px solid var(--line);white-space:pre-wrap}
  .wd-journal [data-wdj-save]{font-weight:600;color:var(--on-action);background:var(--action);border-color:transparent}
</style>
<details class="wd-journal" data-wdj-panel>
  <summary>我的决策<span data-wdj-count></span>　<small style="display:inline">仅本页保留，离开前请导出</small></summary>
  <section>
    <small>仅在本页保留，刷新或离开前请导出。文字随文件保存，请勿填写持仓或账户信息。不会写入公开研究任务。</small>
    <div class="wd-journal-bar">
      <button type="button" data-wdj-export>导出全部决策</button>
      <button type="button" data-wdj-import>导入决策</button>
      <input type="file" hidden data-wdj-file accept=".json,application/json">
      <small data-wdj-total></small>
    </div>
    <p data-wdj-context></p>
    <p data-wdj-warning></p>
    <div data-wdj-editor hidden>
      <label>系统原选
        <select data-wdj-slot></select>
      </label>
      <small data-wdj-facts></small>
      <div class="wd-journal-bar" role="group" aria-label="人工决策">
        <button type="button" data-wdj-choose>选择</button>
        <button type="button" data-wdj-skip>放弃</button>
        <button type="button" data-wdj-replace>改选</button>
      </div>
      <div data-wdj-alternatives class="wd-journal-inputs" hidden>
        <label>搜索全部候选<input type="search" data-wdj-search autocomplete="off" placeholder="输入股票简称或代码"></label>
        <label>改选为<select data-wdj-target></select></label>
      </div>
      <div class="wd-journal-inputs">
        <label>理由<textarea maxlength="500" autocomplete="off" rows="2" data-wdj-why placeholder="哪些周线或行业证据支持你的判断？"></textarea></label>
        <label><span data-wdj-condition></span><textarea maxlength="500" autocomplete="off" rows="2" data-wdj-until placeholder="出现什么变化时要重新判断？"></textarea></label>
      </div>
      <div class="wd-journal-bar">
        <button type="button" class="primary" data-wdj-save>保存决策</button>
        <small>修改会追加一条记录，保留当周原始名单。</small>
      </div>
    </div>
    <p role="status" aria-live="polite" data-wdj-notice></p>
    <details data-wdj-history hidden>
      <summary>已保存的决策 · 北京时间</summary>
      <label>查看记录周<select data-wdj-historyday></select></label>
      <div data-wdj-log></div>
    </details>
  </section>
</details>`

function wdDecisionMount(el,snapshot,journal,session){
  const doc=el.ownerDocument
  el.innerHTML=wdDecisionMarkup
  const get=key=>el.querySelector('[data-wdj-'+key+']')
  const panel=get('panel'),notice=get('notice'),slot=get('slot'),target=get('target')
  const why=get('why'),until=get('until'),file=get('file'),search=get('search')
  const create=(tag,text)=>{const x=doc.createElement(tag);x.textContent=text;return x}
  const option=(value,text)=>{
    const x=create('option',text)
    x.value=value
    return x
  }
  const day=snapshot?.day
  let closed=false,week,original,draft,choices
  panel.open=session.open
  panel.ontoggle=()=>{if(!closed)session.open=panel.open}

  function describe(x,board=week.board){
    const who=board.candidates.find(s=>s.symbol===x.symbol)
    return wdDecisionActions[x.action]+(who?' '+who.name+' '+who.symbol:'')
  }
  function renderTargets(){
    const term=search.value.trim().toUpperCase()
    const matches=choices.filter(x=>x.symbol.includes(term)||x.name.toUpperCase().includes(term))
    const caption=matches.length?'请选择候选 · '+matches.length+' 只':'无匹配项，已选股票不可重复'
    target.replaceChildren(option('',caption),...matches.map(x=>
      option(x.symbol,x.name+' '+x.symbol+' · 第 '+x.rank+' 名 · '+x.routes.join(' / '))))
    if(!matches.some(x=>x.symbol===draft.target))draft.target=''
    target.value=draft.target
    target.disabled=!matches.length
  }
  function renderAction(){
    const owners=[...week.latest.values()].filter(x=>x.original!==original).map(x=>x.symbol)
    choices=week.board.candidates.filter(x=>x.symbol!==original && !owners.includes(x.symbol))
    const blocked=owners.includes(original)
    get('choose').disabled=blocked
    get('replace').disabled=!choices.length
    for(const k of Object.keys(wdDecisionActions))get(k).setAttribute('aria-pressed',String(draft.action===k))
    get('alternatives').hidden=draft.action!=='replace'
    if(draft.action==='replace'){
      search.value=draft.query||''
      renderTargets()
    }
    get('condition').textContent=draft.action==='skip'?'重新考虑条件':'失效条件'
    get('save').disabled=draft.action==='choose'&&blocked || draft.action==='replace'&&!choices.length
    get('save').textContent='记下'+wdDecisionActions[draft.action]
    if(draft.action==='choose'&&blocked)notice.textContent='原选股票已用于其他名额。可以放弃此名额，或另选一只。'
  }
  function edit(){
    const row=week.board.picks.find(x=>x.symbol===original)
    if(!row)return
    session.active=original
    slot.value=original
    get('facts').textContent=(row.routes.join(' / ')||'路线未知')+' · 原研究排名第 '+row.rank+' 名'
    if(!session.drafts.has(original)){
      const last=week.latest.get(original)
      session.drafts.set(original,{action:last?.action||'choose',target:last?.symbol||'',reason:'',invalidation:''})
    }
    draft=session.drafts.get(original)
    why.value=draft.reason
    until.value=draft.invalidation
    renderAction()
  }
  function render(){
    get('export').disabled=!journal.size
    get('total').textContent='本页共 '+journal.size+' 周有记录'
    week=journal.get(day)
    const conflict=week && JSON.stringify(snapshot)!==JSON.stringify(week.board)
    if(!week && snapshot)week=wdDecisionWeek(snapshot)
    const board=week?.board
    const rows=board?.picks||[]
    get('editor').hidden=!rows.length
    get('count').textContent=rows.length?'已记录 '+week.latest.size+' / '+rows.length+' 个名额':'暂无可记录名额'
    get('context').textContent=board?board.day+' · '+board.market+' · 版本 '+board.version:'本周资料不足，可导入或导出已有记录。'
    get('warning').textContent=conflict?'当前名单或版本与原记录不同，以下沿用首次记录时的名单。':
      board&&!rows.length?'当周无系统原选。':''
    if(rows.length){
      slot.replaceChildren(...rows.map((row,i)=>{
        const last=week.latest.get(row.symbol)
        return option(row.symbol,(i+1)+' · '+row.name+' '+row.symbol+' ｜ '+(last?describe(last):'待记录'))
      }))
      original=rows.some(x=>x.symbol===session.active)?session.active:rows[0].symbol
      edit()
    }
    get('history').hidden=!journal.size
    const dates=[...journal.keys()].sort().reverse()
    get('historyday').replaceChildren(...dates.map(d=>option(d,d+' · '+journal.get(d).entries.length+' 条')))
    get('historyday').value=journal.has(day)?day:dates[0]||''
    history()
  }
  function history(){
    const saved=journal.get(get('historyday').value)
    const log=get('log')
    log.replaceChildren()
    if(!saved)return
    const {board}=saved
    log.append(create('p',board.market+' · 版本 '+board.version+' · 原选 '+board.picks.map(x=>x.name).join('、')))
    for(const entry of [...saved.entries].reverse()){
      const before=board.picks.find(x=>x.symbol===entry.original)
      const stamp=new Date(Date.parse(entry.at)+8*3600000).toISOString().slice(0,19).replace('T',' ')
      const item=doc.createElement('article')
      item.append(create('small',stamp+' · 原选 '+before.name+' '+before.symbol),
        create('b',describe(entry,board)),create('p','理由　'+entry.reason),
        create('p',(entry.action==='skip'?'重新考虑　':'失效条件　')+entry.invalidation))
      log.append(item)
    }
  }

  get('historyday').onchange=history
  slot.onchange=()=>{notice.textContent='';original=slot.value;edit()}
  for(const k of Object.keys(wdDecisionActions))get(k).onclick=()=>{
    notice.textContent=''
    draft.action=k
    renderAction()
  }
  target.onchange=()=>{draft.target=target.value}
  search.oninput=()=>{draft.query=search.value;renderTargets()}
  why.oninput=()=>{draft.reason=why.value}
  until.oninput=()=>{draft.invalidation=until.value}
  get('save').onclick=()=>{
    if(closed || !draft)return
    if(!why.value.trim() || !until.value.trim()){
      notice.textContent='请填写理由和'+get('condition').textContent+'。'
      const field=why.value.trim()?until:why
      field.focus()
      return
    }
    const symbol=draft.action==='skip'?null:draft.action==='choose'?original:target.value
    try{
      wdDecisionAppend(week,{original,action:draft.action,symbol,reason:why.value,
        invalidation:until.value,at:new Date().toISOString()})
    }catch(e){notice.textContent=e.message;return}
    journal.set(day,week)
    notice.textContent='已记录 '+describe(week.latest.get(original))+'。'
    session.drafts.delete(original)
    render()
    get('history').open=true
  }
  get('export').onclick=()=>{
    if(closed || !journal.size)return
    const url=URL.createObjectURL(new Blob([wdDecisionExport(journal)],{type:'application/json'}))
    const link=doc.createElement('a')
    link.download='weekly-decisions-'+[...journal.keys()].sort().at(-1)+'.json'
    link.href=url
    try{link.click()}finally{setTimeout(()=>URL.revokeObjectURL(url),1000)}
    notice.textContent='已生成本页全部已保存决策的 JSON 文件。'
  }
  get('import').onclick=()=>file.click()
  file.onchange=async()=>{
    const selected=file.files?.[0]
    file.value=''
    if(closed || !selected)return
    const button=get('import')
    button.disabled=true
    try{
      const text=await selected.text()
      if(closed)return
      const added=wdDecisionMerge(journal,text)
      render()
      get('history').open=true
      notice.textContent='已新增 '+added+' 条。可在下方切换记录周查看。'
    }catch(e){
      if(!closed)notice.textContent=e.message||'导入失败，请检查文件。'
    }finally{if(!closed)button.disabled=false}
  }
  render()
  function release(){
    if(closed)return
    closed=true
    session.open=panel.open
    for(const key of ['panel','slot','target','search','why','until','choose','skip','replace','save','import','export','file','historyday']){
      const node=get(key)
      if(node)node.onclick=node.onchange=node.oninput=node.ontoggle=null
    }
    why.value=until.value=search.value=''
    get('log')?.replaceChildren()
    week=original=draft=choices=null
    el.replaceChildren()
  }
  function select(symbol){
    if(closed||!week?.board.picks.some(p=>p.symbol===symbol))return false
    panel.open=true
    original=symbol
    notice.textContent=''
    edit()
    slot.focus({preventScroll:true})
    panel.scrollIntoView({block:'start'})
    return true
  }
  return {release,select}
}

export function createDecisionJournal(){
  const journal=new Map(),sessions=new Map()
  let active,disposed=false
  function mountDecisions(container,input){
    active?.release()
    if(disposed)return ()=>{}
    let board
    try{board=wdDecisionBoard(input)}catch{board=null}
    const key=board?.day
    if(!sessions.has(key))sessions.set(key,{open:false,active:null,drafts:new Map()})
    const editor=wdDecisionMount(container,board,journal,sessions.get(key))
    active=editor
    return ()=>{
      if(active===editor)active=null
      editor.release()
    }
  }
  mountDecisions.select=symbol=>active?.select(symbol)??false
  mountDecisions.dispose=()=>{
    disposed=true
    active?.release()
    active=null
    for(const session of sessions.values())session.drafts.clear()
    for(const week of journal.values()){
      week.entries.length=0
      week.latest.clear()
    }
    sessions.clear()
    journal.clear()
  }
  return mountDecisions
}
