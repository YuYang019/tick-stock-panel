
// Autocomplete searches the selected week's own names and codes, even when
// no category or market gate currently admits a stock.
function wdDiagnosisSearch(form,open){
  const input=form.querySelector('input'),menu=form.querySelector('[role=listbox]')
  let index,stocks,choices=[],active=-1
  function hide(){
    menu.hidden=true
    input.setAttribute('aria-expanded','false')
    input.removeAttribute('aria-activedescendant')
    active=-1
  }
  function select(n){
    active=n
    menu.querySelectorAll('[role=option]').forEach((el,i)=>el.setAttribute('aria-selected',String(i===n)))
    const row=menu.children[n]
    if(row){
      input.setAttribute('aria-activedescendant',row.id)
      row.scrollIntoView?.({block:'nearest'})
    }
  }
  function suggest(){
    if(!index)return
    const term=input.value.trim()
    choices=index.match(term,true).slice(0,8)
    active=-1
    input.removeAttribute('aria-activedescendant')
    input.setAttribute('aria-expanded','true')
    menu.hidden=false
    menu.innerHTML=choices.map((k,i)=>`<button type="button" role="option" aria-selected="false" tabindex="-1" id="dx-opt-${i}" data-code="${k}">
      <b>${esc(stocks[k].name)}</b><span>${k}</span><small class="clip">${esc(stocks[k].l3_name||'')}</small></button>`).join('')||
      '<div class="dx-empty">'+(term?'当周未匹配到股票。请检查代码、观察日期或行情覆盖。':'输入股票名称或六位代码，榜外股票也能诊断。')+'</div>'
  }
  function choose(k){
    hide()
    input.value=''
    open(k)
  }
  input.oninput=suggest
  input.onfocus=()=>{if(input.value)suggest()}
  form.onsubmit=e=>{
    e.preventDefault()
    if(!index)return
    const exact=index.match(input.value)
    if(active>=0&&!menu.hidden)return choose(choices[active])
    if(exact.length===1)return choose(exact[0])
    input.focus()
    suggest()
    if(choices.length===1)choose(choices[0])
  }
  input.onkeydown=e=>{
    if(e.isComposing)return
    if(e.key==='Escape'){e.stopPropagation();e.preventDefault();hide();return}
    if(!['ArrowDown','ArrowUp'].includes(e.key))return
    e.preventDefault()
    if(menu.hidden)suggest()
    if(choices.length)select(active<0?(e.key==='ArrowDown'?0:choices.length-1):(active+(e.key==='ArrowDown'?1:-1)+choices.length)%choices.length)
  }
  menu.onmousedown=e=>e.preventDefault()
  menu.onclick=e=>{const row=e.target.closest('[data-code]');if(row)choose(row.dataset.code)}
  form.onfocusout=e=>{if(!form.contains(e.relatedTarget))hide()}
  return {
    hide,
    bind(source){
      if(source===stocks)return
      stocks=source
      index=source?wdSymbolIndex(source):null
      input.disabled=!index
      form.querySelector('button[type=submit]').disabled=!index
      if(!index){hide();input.value=''}
    },
    preview:(...args)=>index.preview(...args)
  }
}

function wdLongPanel(node,{s,ui,api,store,search,open,change,refresh,scroll}){
  const {num,ic}=weeklyUI
  const sheet=node.closest('.sheet')
  const field=sel=>node.querySelector(sel)
  node.innerHTML=`<p class="sm">保存在系统自选「${wdLongGroup}」。移出只取消这个分组，保留原自选与备注。长期观察不参与仓位试算。</p>
    <details class="dx-import mt"><summary>批量导入</summary>
      <p class="sm mt">粘贴代码或完整名称，用空格、逗号或换行分隔。也可以选择 CSV / TXT 文件。</p>
      <textarea rows="3" aria-label="批量导入股票" placeholder="603236，300308，贵州茅台"></textarea>
      <div class="row wrap"><button class="btn" data-parse>预览名单</button>
      <input type="file" aria-label="选择股票文件" accept=".csv,.txt"></div>
      <div data-preview></div></details>
    <p role="status" class="sm mt" data-notice></p>
    <div class="row wrap gap"><h3 data-count>正在读取…</h3><button data-reload-list class="link">${ic('history')}刷新跟踪</button></div>
    <small>周收 ${s.day}　·　日线 ${esc(ui.tape?.tracking?.day||'待更新')}${ui.tape?.tracking?.stale?'（滞后）':''}</small>
    <div data-members></div>`
  const preview=field('[data-preview]'),notice=field('[data-notice]'),input=field('textarea')
  let request=0
  function draw(){
    if(!node.isConnected)return
    const keys=[...store.members]
    field('[data-count]').textContent=store.known?'长期观察 · '+keys.length+' 只':'暂时无法读取名单'
    field('[data-members]').innerHTML=keys.map(k=>{
      const r=s.stocks[k],x=s.insights?.rows[k]
      const trend=r?.close>0&&r.m10>0? (r.close<r.m10?'低于':'守住')+'十周线':'缺少完整周线'
      return `<div class="dx-member">
        <button class="dx-open" data-open-code="${k}" ${!r?'disabled':''}>
          <span><b>${esc(r?.name||k)}</b><small>${r?k:'当周无可用资料'}</small></span>
          ${r?`<span>周收 ${num(r.close)}　·　强度 ${num(r.rps,1)}<small>${esc(x?.weekly.stage||'周线')} · ${trend} · 量比 ${num(r.vol)} 倍</small>
          ${wdDailyText(ui.tape,s,k)}</span>${ic('next',14)}`:''}
        </button>
        <button class="link" data-unfollow="${k}">移出</button></div>`
    }).join('')||(store.known?'<p class="empty">暂无长期观察。搜索股票后点「加入长期观察」，或从上方批量导入。</p>':'')
  }
  async function load(){
    const seq=++request
    notice.textContent=''
    preview.replaceChildren()
    try{await refresh()}catch{if(seq===request)notice.textContent='暂时无法刷新，请检查系统自选和行情。'}
    if(node.isConnected){draw();sheet.scrollTop=scroll||0;scroll=0}
  }
  async function submit(keys,remove=false){
    if(store.busy)return
    ++request
    notice.textContent='保存中…'
    try{
      await change(keys,remove)
      notice.textContent=remove?'已移出观察分组，仍保留在系统自选。':'已保存到长期观察。'
      preview.replaceChildren()
      input.value=''
      field('[type=file]').value=''
    }catch(e){notice.textContent=e.message;preview.replaceChildren()}
    draw()
  }
  function review(text){
    const {add,unknown,duplicates,already}=search.preview(text,store.members)
    preview.innerHTML=`<div class="hint mt">待加入 ${add.length} 只 · 已观察 ${already} 只 · 重复 ${duplicates} 项 · 未匹配 ${unknown.length} 项
      <div class="dx-codes">${add.map(k=>esc(s.stocks[k].name)+' '+k).join('　')}</div>
      ${unknown.length?'<div class="amber">请检查　'+unknown.map(esc).join('、')+'</div>':''}</div>
      ${add.length?'<button class="btn primary mt" data-confirm-import>确认加入 '+add.length+' 只</button>':''}`
    if(add.length)field('[data-confirm-import]').onclick=()=>submit(add)
  }
  input.oninput=()=>{++request;preview.replaceChildren();field('[type=file]').value=''}
  field('[data-parse]').onclick=()=>{++request;review(input.value)}
  field('[type=file]').onchange=async e=>{
    const seq=++request,file=e.target.files[0]
    preview.replaceChildren()
    if(!file)return
    input.value=''
    try{
      const {candidates}=await api.watchlistImportCsv(file,undefined,true)
      if(seq===request&&node.isConnected)review(candidates.map(r=>r.symbol||r.code||r.name).filter(Boolean).join(' '))
    }catch{
      if(seq===request)preview.textContent='未能读取文件。请检查 CSV / TXT 格式，或直接粘贴六位代码。'
    }
  }
  field('[data-members]').onclick=e=>{
    const remove=e.target.closest('[data-unfollow]'),item=e.target.closest('[data-open-code]')
    if(remove)return submit([remove.dataset.unfollow],true)
    if(item)open(item.dataset.openCode,[...store.members].filter(k=>s.stocks[k]),sheet.scrollTop)
  }
  field('[data-reload-list]').onclick=load
  load()
}

// Match on the as-of pool. Never insert a query into the official lists.
function wdSymbolIndex(stocks){
  const normalize=v=>String(v??'').normalize('NFKC').trim().replace(/\s/g,'').toUpperCase()
  const names=new Map(),keys=Object.keys(stocks).filter(swingCode)
  for(const k of keys){
    for(const field of [k,k.slice(0,6),k.slice(-2)+k.slice(0,6),stocks[k].name]){
      const term=normalize(field)
      if(!term)continue
      if(!names.has(term))names.set(term,new Set())
      names.get(term).add(k)
    }
  }
  function match(value,partial=false){
    const term=normalize(value)
    if(!term)return []
    if(names.has(term))return [...names.get(term)]
    if(!partial)return []
    return keys.filter(k=>k.includes(term)||normalize(stocks[k].name).includes(term))
  }
  function preview(text,existing){
    const tokens=text.normalize('NFKC').trim().split(/[\s,、;|]+/).filter(Boolean)
    const seen=new Set(),add=[],unknown=[]
    let duplicates=0,already=0
    for(const t of tokens){
      const found=match(t)
      if(found.length!==1){unknown.push(t);continue}
      const k=found[0]
      if(seen.has(k)){duplicates++;continue}
      seen.add(k)
      if(existing.has(k))already++
      else add.push(k)
    }
    return {add,unknown,duplicates,already}
  }
  return {match,preview}
}

// Read-only context. Account overrides and quantities belong to the advice service.
function wdDiagnosis(ui,s,k){
  const {num,pct,tag,marketNames}=weeklyUI
  const r=s.stocks[k],x=s.insights?.rows[k],q=s.quality?.rows[k]
  const {exitWeeks=10,cycleWeeks=24,maxGain,blockDry}=ui.rules||{}
  const held=ui.recapHeld?.find(i=>i.symbol===k)
  const position=ui.summary?.held.find(i=>i.symbol===k)
  const state=s.market.state,trial=wdMarketPolicy(state,{blockDry}).trial
  const trendLine=s.planReady?r.plan_ma:(exitWeeks===10?r.m10:null)
  const cycleLine=s.planReady?r.plan_cycle:(cycleWeeks===24?r.m24:null)
  const level=x?.h4??r.h4,price=r.close
  const available=n=>Number.isFinite(n)&&n>0
  const cycle=held?.cycle??position?.cycle
  const exitLine=cycle?cycleLine:trendLine
  const below=available(price)&&available(exitLine)&&price<exitLine*(1-1e-12)
  const checkLine=trial?cycleLine:trendLine
  const label=r.trend_rank?'趋势突破 #'+r.trend_rank:r.reversal_rank?'周期收复 #'+r.reversal_rank:
    weeklyAlert(s,r)?'启动预警':r.lead?'背离与轮动':'未入突破或收复榜'
  const trendText=available(trendLine)?exitWeeks+' 周线 '+num(trendLine)+' 元':'趋势线数据不足'
  const cycleText=available(cycleLine)?cycleWeeks+' 周线 '+num(cycleLine)+' 元':'周期线数据不足'
  const holdText=held?held.action+' · '+held.reason+'。'+held.weeks+' 周退出参考 '+num(held.line)+' 元。':
    position?.weeks?(cycle?'周期仓看 '+cycleText:'趋势仓看 '+trendText)+(below?'，已失守，考虑退出。':'。'):
    '趋势仓看 '+trendText+'，周期仓看 '+cycleText+'。'+(below?'趋势线已失守，优先检查退出条件。':'')
  let entry
  if(!available(price)||!s.planReady)entry='资料不全，不能确认入场条件。'
  else if(state!=='up'&&!trial)entry='暂不开新仓，也不给已有持仓加仓。'
  else if(ui.accountBlock)entry=ui.accountBlock
  else if(held)entry=held.action+' · '+held.reason
  else if(position)entry='已登记持仓。加仓条件可在「算仓位」中查看。'
  else if(trial&&ui.heldKeys?.length)entry='已有持仓，不能使用空仓试仓名额。'
  else if(trial&&!(r.reversal_rank&&r.reclaim))entry='只观察，当前只允许空仓复核放量收复。'
  else if(!available(checkLine)||!trial&&!available(level)||!available(r.m30)||!available(r.plan_adv20)||!Number.isFinite(r.r13))entry='均线、涨幅或成交额不足，暂不确认。'
  else if(r.r13>maxGain+1e-12)entry='不追高，13 周涨幅超过 '+pct(maxGain,0,false)+'。'
  else if(price<checkLine||price<=r.m30||r.danger!==false||r.twice!==false)entry='先观察，趋势转弱或风险依据不全。'
  else if(trial)entry='仅空仓可进一步核对周期试仓。'
  else if(!r.plan_trend||price<=level)entry='等待趋势突破，尚未满足开仓条件。'
  else entry='符合趋势初筛，加入星标后再核算账户额度。'
  const risk=(x?.signals||[]).filter(t=>['blade','failure','stall','high','upthrust','dowrisk','climax','weekhigh','lowerhigh'].includes(t)).map(t=>s.insights.labels[t]).filter(Boolean)
  if(below)risk.unshift('周收低于 '+(cycle?cycleWeeks:exitWeeks)+' 周线')
  if(r.danger)risk.push('加速后回落')
  if(r.r13>maxGain+1e-12&&!entry.includes('13 周涨幅'))risk.unshift('13 周涨幅超过 '+pct(maxGain,0,false)+' 上限')
  const challenge=available(price)&&available(level)?
    (price>level?'回踩时看能否守住前四周高点 ':'关注周收能否突破前四周高点 ')+num(level)+' 元。':'前四周高点暂缺。'
  const next=below?'先看周收能否重新站上 '+(cycle?cycleText:trendText)+'。':r.reversal_rank&&available(cycleLine)?'观察回踩时能否守住 '+cycleText+'。':challenge
  const strength=[Number.isFinite(r.rps)?'13 周相对强度 '+num(r.rps,1)+'/100':'相对强度暂无',
    x?.peer!=null?'行业前 '+pct(x.peer,1,false):'同行样本不足',q?.rank?'守住上行十周线 '+q.hold+'/26 周':''].filter(Boolean).join(' · ')
  const stage=x?'周线 '+x.weekly.stage+' · 日线 '+x.daily.stage+(x.monthly?' · 月线 '+x.monthly:''):'结构数据不足，参考下方已完成周证据。'
  const warning=risk.length?risk.slice(0,3).join('、'):!x||!x.complete?'量价数据不全，风险尚不能排除。':'留意跌破支撑或放量冲高回落。'
  const rationale=x?x.weekly.stage+' · '+(available(level)&&price>level?'周收突破前四周高点':Number.isFinite(r.r13)?'13 周涨幅 '+pct(r.r13):strength):strength
  const riskLine=['主要风险',warning+(x?.from_high!=null?'　距 26 周高点 '+pct(x.from_high):''),risk.length?'amber':'']
  const holding=[held||position?'持仓判断':'如果持有',holdText,below?'amber':'']
  const rows=[['为什么看',rationale],riskLine,['下周关注',next,'bold'],['开仓条件',marketNames[state]?.[0]+' · '+entry],holding,['强度与阶段',strength+'。'+stage]]
  if(held||position)rows.unshift(...rows.splice(4,1))
  return '<section class="dx-report pad cut"><div class="row wrap"><h2>个股诊断 <span class="dx-mobile-name">'+esc(r.name||k)+'</span></h2>'+tag(esc(label),'blue')+'</div>'+
    '<small>截至 '+esc(s.day)+' 周收 · 仅供研究</small><dl>'+rows.map(([title,value,tone])=>
      '<div><dt>'+title+'</dt><dd class="'+(tone||'')+'">'+esc(value)+'</dd></div>').join('')+'</dl>'+
    (ui.live||ui.tape&&wdTracking(ui.tape,s,k)?(position&&typeof wdPortfolioDetail==='function'&&ui.summary?.rules===ui.rules?wdPortfolioDetail(ui.summary,k,ui.tape,s):wdDailyText(ui.tape,s,k,true)):'')+'</section>'
}

const wdLongGroup='周线长期观察'
function wdLongStore(api){
  let members=new Set(),busy=false,serial=0,known=false
  async function read(create=false){
    const ticket=++serial
    let group=(await api.watchlistGroups()).groups.find(g=>g.name===wdLongGroup)
    if(!group&&create){
      try{group=(await api.watchlistGroupCreate(wdLongGroup,'blue')).group}
      catch(error){
        group=(await api.watchlistGroups()).groups.find(g=>g.name===wdLongGroup)
        if(!group)throw error
      }
      if(!group?.id)throw Error('未能创建观察分组')
    }
    const entries=group?(await api.watchlistList()).symbols:[]
    const owned=new Set(entries.filter(r=>swingCode(r.symbol)&&r.group_ids?.includes(group.id)).map(r=>r.symbol))
    if(serial===ticket){members=owned;known=true}
    return {group,owned,listed:new Set(entries.map(r=>r.symbol))}
  }
  async function change(keys,remove=false){
    if(busy||!keys.length||!keys.every(swingCode)||remove&&keys.length!==1)throw Error('请等待上次操作完成')
    busy=true
    try{
      const {group,owned,listed}=await read(!remove)
      if(remove){
        if(owned.has(keys[0]))await api.watchlistGroupRemoveMember(group.id,keys[0])
      }else{
        // /batch also replaces notes and timestamps on existing symbols.
        const insert=[]
        for(const k of new Set(keys)){
          if(!listed.has(k))insert.push(k)
          else if(!owned.has(k))await api.watchlistGroupAddMember(group.id,k)
        }
        if(insert.length)await api.watchlistBatchAdd(insert,'',group.id)
      }
      const saved=await read()
      if(keys.some(k=>saved.owned.has(k)===remove))throw Error()
    }catch{
      known=false
      try{await read()}catch{}
      throw Error('未确认全部保存，请刷新名单后重试。已保存的股票会自动去重。')
    }finally{busy=false}
  }
  return {change,refresh:()=>busy?Promise.resolve():read(),get members(){return members},get known(){return known},get busy(){return busy}}
}
