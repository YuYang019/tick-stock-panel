// Opt-in personal checkpoints never enter snapshots, research tasks or server requests.
const dgStates=['待核实','有支持','出现反证','已失效']
function dgPlanFields(x,day){
  const read=(name,optional=false)=>{
    const text=x[name]
    if(typeof text!=='string'||text.length>500||(!text.trim()&&!optional))throw Error('请填写判断和失效条件，每项不超过 500 字。')
    return text.trim()
  }
  if(!dgStates.includes(x.state))throw Error('请选择目前的判断。')
  const why=read('why'),fail=read('fail'),check=read('check',true),evidence=read('evidence',true)
  if(x.state!=='待核实'&&!evidence)throw Error('改变判断前，请写明依据或出处。')
  if(x.due!==''&&(!drDate(x.due)||x.due<=day))throw Error('复核日须晚于这次周收，也可以留空。')
  return {why,fail,check,due:x.due,state:x.state,evidence}
}
function dgBook(win){
  const key='weekly-desk.logic-checks.v1'
  function read(){
    try{
      const raw=win.localStorage.getItem(key)
      if(raw==null)return []
      const rows=JSON.parse(raw)
      if(!Array.isArray(rows)||new Set(rows.map(v=>v.id)).size!==rows.length)throw Error()
      for(const v of rows){
        if(!/^[a-f0-9]{32}$/.test(v.id)||!swingCode(v.symbol)||!drDate(v.day)||
            !Number.isFinite(Date.parse(v.when))||typeof v.name!=='string'||typeof v.source!=='string')throw Error()
        dgPlanFields(v,v.day)
      }
      return rows
    }catch{return null}
  }
  function write(rows){
    try{win.localStorage.setItem(key,JSON.stringify(rows))}
    catch{throw Error('浏览器未能保存，原记录仍保留。请检查存储权限和空间。')}
  }
  function list(symbol,day){
    return (read()||[]).filter(x=>x.symbol===symbol&&x.day<=day)
  }
  function latest(day){
    const byCode=new Map()
    for(const r of read()||[])if(r.day<=day&&!byCode.has(r.symbol))byCode.set(r.symbol,r)
    return Array.from(byCode.values())
  }
  function append(s,k,x,expected){
    const rows=read(),r=s.stocks[k]
    if(!rows||!r||!swingCode(k)||!drDate(s.day)||!s.source_id)throw Error('本地记录或本周资料异常，未覆盖原记录。')
    const fields=dgPlanFields(x,s.day)
    const old=rows.find(row=>row.symbol===k)
    if(expected!==undefined&&(old?.id||'')!==expected)throw Error('其他页面已更新判断。请重新打开核对。')
    if(old?.day>s.day)throw Error('已有较新记录，不能倒填。')
    if(old?.day===s.day&&old.source===s.source_id&&Object.keys(fields).every(f=>old[f]===fields[f]))
      throw Error('这份判断已保存，无需重复添加。')
    const id=Array.from(win.crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('')
    const row={id,symbol:k,name:r.name||k,day:s.day,when:new Date().toISOString(),source:s.source_id,
      above:r.m10>0&&r.close>0?r.close>=r.m10:null,industry:r.l2_name||'',...fields}
    write([row,...rows])
    return row
  }
  function remove(id){
    const rows=read()
    if(!rows?.some(r=>r.id===id))throw Error('记录已改变，请重新打开核对。')
    write(rows.filter(r=>r.id!==id))
  }
  return {key,append,list,latest,remove,get blocked(){return read()===null}}
}
function dgReview(row,s){
  const stock=s.stocks[row.symbol],items=[]
  if(row.day>s.day)return []
  if(row.due&&row.due<=s.day)items.push('已到复核日')
  if(!stock)return [...items,'本周缺少可比行情']
  const date=s.drCalendar?.reports?.[row.symbol]
  if(date&&date>=row.day&&date<s.day)items.push('有新披露日期 '+date)
  if(row.day===s.day&&row.source!==s.source_id)items.push('当周行情已修订')
  if(row.day<s.day){
    if(stock.close>0&&stock.m10>0&&typeof row.above==='boolean'){
      if((stock.close>=stock.m10)!==row.above)items.push(row.above?'跌破十周线':'回到十周线或以上')
    }else items.push('守线情况待补')
    if(row.industry&&stock.l2_name&&row.industry!==stock.l2_name)items.push('所属行业变化')
    const r=s.dgRotation?.rows?.find(x=>x.name===stock.l2_name)
    if(r?.caution)items.push('行业热后收窄')
  }
  return items
}
function dgPrivateRow(x,caption,reasons=[]){
  const fact=(label,v)=>v?`<p><b>${label}</b>　${esc(v)}</p>`:''
  return `<div class="dg-note">
    <div class="dg-flex dg-spaced"><b>${esc(caption)}</b>${dgPill(x.state,x.state==='出现反证'||x.state==='已失效'?'warn':'')}</div>
    <h3>${esc(x.why)}</h3>
    ${fact('失效条件',x.fail)}${fact('下次核实',x.check)}${fact('证据',x.evidence)}
    ${x.due?'<p>复核日　'+esc(x.due)+'</p>':''}
    ${reasons.length?'<div class="dg-next amber">需复核 · '+esc(reasons.join('、'))+'</div>':''}
    <div class="dg-flex dg-spaced"><small>保存在本浏览器 · ${esc(new Date(x.when).toLocaleString())}</small>
      <button class="link" data-dg-remove="${x.id}">删除这一版</button></div></div>`
}
function dgThesisForm(seed,day){
  const field=(key,title,placeholder,required=false)=>`<label>${title}<textarea data-dg-field="${key}" class="field" rows="2" maxlength="500" autocomplete="off" ${required?'required':''} placeholder="${placeholder}">${esc(seed?.[key]||'')}</textarea></label>`
  return `<form data-dg-plan class="dg-plan">
    ${field('why','我的判断','例　订单会从一次性建设转为持续续约',true)}
    ${field('fail','什么事实会让我改变判断？','例　新签合同减少，回款连续走弱',true)}
    ${field('check','下次查什么 · 可选','留空仍会核对周线、行业与可用披露日')}
    <div class="dg-formrow">
      <label>目前判断<select class="select" data-dg-field="state">${dgStates.map(v=>`<option ${seed?.state===v?'selected':''}>${v}</option>`).join('')}</select></label>
      <label>下次复核 · 可选<input class="field" type="date" data-dg-field="due" value="${seed?.due>day?seed.due:''}"></label>
    </div>
    ${field('evidence','证据或出处','除待核实外，请写明公告、日期或经营依据')}
    <small>按 ${esc(day)} 周收记录。仅保存在本浏览器，清理站点数据会丢失。不会附在研究问题、任务或公开接口中。</small>
    <div class="dg-error" role="alert"></div>
    <div class="dg-foot"><button type="submit" class="btn primary">保存到本机</button><button type="button" data-dg-cancel class="link">取消</button></div>
  </form>`
}
function dgFinancial(d){
  const info=esc(d.missing.join('；'))
  if(!d.ready)return `<div class="dg-hint">没有可核对的经营数据。${info}。请查原始披露，行情不能代替订单或利润证据。</div>`
  const unit=v=>!Number.isFinite(v)?'缺数':v.toLocaleString('zh-CN',{maximumFractionDigits:2})
  return `<div class="dg-matrix"><div class="dg-grid3 dg-cols"><span>本地经营资料</span><span>较上年同期</span><span>公告日</span></div>
  ${d.rows.map(x=>`<div class="dg-grid3"><b>${esc(x.label)}<small>${esc(x.period)} 截止</small></b>
   <b>${x.yoy==null?x.previous==null?'缺同期':'基数非正':weeklyUI.ret(x.yoy)}</b><span>${esc(x.published)}${x.revised||x.previous_revised?' · 有修订':''}</span></div>`).join('')}</div>
   <details><summary>查看数值与资料限制</summary>
   ${d.rows.map(x=>`<p>${esc(x.label)}　${unit(x.current)}，上年同期 ${unit(x.previous)}${x.previous_published?'（公告 '+esc(x.previous_published)+'）':''}。</p>`).join('')}
   <small>按表内原值展示，未推测单位，未拆成单季度。仅纳入 ${esc(d.through)} 前（含当日）的公告。库内有可能存在修订或混合来源。${info}</small></details>`
}
function dgPrivateEvidence(ui,s,k){
  const store=ui.library,old=store&&drLookup(store,k,s.day)
  const prior=ui.cwNote?.(k,s.day)
  const fragments=[]
  if(old?.v){
    const {v,r}=old
    const changes=drTriggers(store,r,s,k)
    fragments.push(`<div class="dg-note"><div class="dg-flex dg-spaced"><b>个股研究 · ${esc(r.task.day)}</b>
       ${dgLink('data-a="archive:'+k+'"','查看原文与版本')}</div>
      <p>${esc(v.thesis)}</p><p>反证　${esc(v.counter)}</p><p>失效条件　${esc(v.invalidate)}</p><p>下次查　${esc(v.next_check)}</p>
      ${changes.length?'<div class="dg-next amber">'+esc(changes.join(' · '))+'</div>':''}</div>`)
  }
  if(prior)fragments.push(`<div class="dg-note"><b>本周判断记录</b><p>${esc(prior.reason)}</p><p>失效条件　${esc(prior.invalidation)}</p></div>`)
  return fragments.join('')
}
function dgThesis(dest,opts){
  const {ui,s,k,alive,service,changed}=opts
  const book=ui.dgBook,local=ui.canFollow,inline=opts.inline
  const reports=dgSection('经营有没有兑现？','按可见公告日核对')+
    '<div data-dg-reports><p>正在核对本地财报…</p></div>'
  const saved=local?'<div data-dg-saved></div>':''
  const tools=inline?'':`<div class="dg-foot">${s.stocks[k]?dgLink('data-a="refreshStudy:'+k+'"','交给外部研究',weeklyUI.ic('next',14)):''}
    ${local?dgLink('data-dg-tab="queue"','全部逻辑跟踪'):''}</div>`
  // The stock page already has the research card and archive actions. Only
  // add the separately dated personal checkpoint and operating evidence.
  dest.innerHTML='<div data-dg-personal></div>'+reports+
    (local&&!inline?dgPrivateEvidence(ui,s,k):'')+saved+tools
  const here=dest.querySelector('[data-dg-personal]')
  if(!local){here.innerHTML=dgBlank('历史周只展示当时可核对的资料。当前个人判断和持仓已隔离。')}
  else{
    function draw(notice=''){
      const rows=book.list(k,s.day),one=rows[0]
      const r=ui.library&&drLookup(ui.library,k,s.day)
      const v=r?.v
      const question=s.insights?.methods?.[s.insights?.rows?.[k]?.lenses?.[0]]?.question
      const canSave=!!s.stocks[k]
      here.innerHTML=(notice?`<p class="dg-next" role="status">${esc(notice)}</p>`:'')+
        (one?dgPrivateRow(one,'我的判断 · '+one.day,dgReview(one,{...s,dgRotation:service.peek('rotation')})):
         inline?'':dgHero('先把能验证的事写下来',v?.thesis||question||'新增订单能否变成实际利润和现金？','每次打开会核对价格、行业与可用披露日。是否改变经营判断，由你决定。'))+
        (book.blocked?'<p class="amber">浏览器存储不可用或记录已损坏。原内容保留。</p>':
        (canSave?`<div class="dg-foot"><button type="button" class="btn primary" data-dg-edit>${one?'更新判断':'记录投资逻辑'}</button>
          <small>每次确认保留一个版本</small></div>`:''))+
        (rows.length>1?`<details><summary>更早的判断 · ${rows.length-1} 版</summary>${rows.slice(1).map(x=>dgPrivateRow(x,x.day)).join('')}</details>`:'')
      here.onclick=e=>{
        const b=e.target.closest('button')
        if(!b||!alive())return
        if(b.dataset.dgRemove){
          if(!here.ownerDocument.defaultView.confirm('确认删除这一版？其他版本仍保留。如果删除最新版，将显示上一版。'))return
          try{book.remove(b.dataset.dgRemove);changed();draw('已删除所选版本。')}catch(err){draw(err.message)}
        }else if(b.dataset.dgEdit!=null){
          here.innerHTML=dgThesisForm(one||(v?{why:v.thesis,fail:v.invalidate,check:v.next_check}:null),s.day)
          const form=here.querySelector('form')
          form.querySelector('[data-dg-cancel]').onclick=()=>draw()
          form.onsubmit=ev=>{
            ev.preventDefault()
            if(!alive())return
            const values=Object.fromEntries([...form.querySelectorAll('[data-dg-field]')].map(t=>[t.dataset.dgField,t.value]))
            try{book.append(s,k,values,one?.id||'');changed();draw('已保存。后续周收会自动核对。')}
            catch(err){form.querySelector('[role=alert]').textContent=err.message}
          }
          form.querySelector('textarea').focus()
        }
      }
    }
    here.dgRecheck=()=>{
      if(!alive()||here.querySelector('form'))return
      const reminder=here.querySelector('[role=status]')?.textContent
      const more=!!here.querySelector('details[open]')
      draw(reminder)
      if(more)here.querySelector('details')?.setAttribute('open','')
    }
    draw()
  }
  const out=dest.querySelector('[data-dg-reports]')
  if(!s.stocks[k]){out.innerHTML='<p>原记录保留，当周资料不足。</p>';return}
  const query=()=>service.read('reports',{symbol:k},true).then(d=>{if(alive())out.innerHTML=dgFinancial(d)+sqReaction(d.reaction)}).catch(()=>{
    if(!alive())return
    out.innerHTML='<p>本地经营资料暂不可用。<button type="button" class="link">重试</button></p>'
    out.querySelector('button').onclick=query
  })
  query()
}

function dgTracked(ui,s,service){
  const items=new Map(),book=ui.dgBook
  if(!ui.canFollow)return {items,held:new Set(),ordered:[],due:0}
  for(const v of book.latest(s.day)){
    const reasons=dgReview(v,{...s,dgRotation:service.peek('rotation')})
    items.set(v.symbol,{title:v.why,check:v.check||v.fail,origin:v.day,tag:'我的判断 · '+v.state,reasons,name:v.name})
  }
  if(ui.library){
    for(const k of ui.library.following(s.day)){
      const {r,v}=drLookup(ui.library,k,s.day)
      if(!v)continue
      const reasons=drTriggers(ui.library,r,s,k)
      if(items.has(k)){
        const personal=items.get(k)
        personal.reasons=[...new Set(personal.reasons.concat(reasons))]
        personal.tag+=' · 另有研究'
      }else items.set(k,{title:v.thesis,check:v.next_check,origin:r.task.day,tag:'个股研究',reasons})
    }
  }
  const positions=new Map([...(ui.summary?.held||[]),...(ui.recapHeld||[])].map(h=>[h.symbol,h]))
  for(const k of ui.heldKeys||[])if(!positions.has(k))positions.set(k,{symbol:k,pending:true})
  const held=new Set(positions.keys())
  const seen=new Set([...held,...(ui.observed||[]),...(ui.canFollow&&ui.watches||[])])
  for(const k of seen){
    if(items.has(k)||(!s.stocks[k]&&!held.has(k)))continue
    const r=s.stocks[k]||{},reason=[]
    if(r.m10>0&&r.close>0&&r.close<r.m10)reason.push('周收低于十周线')
    const sector=service.peek('rotation')?.rows?.find(x=>x.name===r.l2_name)
    if(sector?.caution)reason.push('行业热后收窄')
    const saved=ui.cwNote?.(k,s.day)
    items.set(k,{title:saved?.reason||'还没有明确的经营判断',check:saved?.invalidation||'核实主营、订单和利润归属',origin:saved?.day||'',tag:saved?'本周记录':'待核实',reasons:reason})
  }
  const risks=service.peek('radar')?.risks
  for(const [k,x]of items){
    const z=risks?.[k]
    if(z&&(z.status==='broken'||z.status==='open'&&z.repeat))x.reasons.unshift(sqAlert(z))
    const group=service.peek('rotation')?.rows?.find(y=>y.name===s.stocks[k]?.l2_name)
    if(group?.high_risk&&!group.caution)x.reasons.push('前期强势行业收窄')
  }
  for(const [k,h] of positions){
    const flag=dgPositionFlag(h,s.stocks[k])
    if(!flag)continue
    const item=items.get(k)
    item.priority=true
    item.reasons.unshift(flag.title+' · '+flag.reason)
  }
  const ordered=[...items].sort(([ka,a],[kb,b])=>
    Number(!!b.priority)-Number(!!a.priority)||Number(!!b.reasons.length)-Number(!!a.reasons.length)||Number(held.has(kb))-Number(held.has(ka)))
  const due=ordered.filter(([,x])=>x.reasons.length).length
  return {items,held,ordered,due}
}

function dgQueue(dest,opts){
  const {ui,s,service}=opts
  if(!ui.canFollow){
    dest.innerHTML=dgBlank('历史周不读取个人判断，请回最新周复核。')
    return
  }
  const book=ui.dgBook
  const {items,held,ordered,due}=dgTracked(ui,s,service)
  const row=([k,item])=>{
    const title=s.stocks[k]?.name||item.name||k
    return `<article class="dg-tracked"><div class="dg-flex dg-spaced">
      <h3>${esc(title)} ${held.has(k)?dgPill('持仓'):''}</h3><small>${esc(item.tag)} · ${esc(item.origin||'尚未记录')}</small></div>
      ${item.reasons.length?'<p class="amber">'+esc(item.reasons.join('、'))+'</p>':''}
      <p class="dg-point">${esc(item.title)}</p><p>下次查　${esc(item.check)}</p>
      <div class="dg-flex dg-stocklinks">
       ${dgLink('data-dg-note="'+k+'"','复核判断')}
       ${s.stocks[k]&&s.insights?.rows?.[k]?dgLink('data-dg-open="'+k+'"',held.has(k)?'看持仓风险':'看当前判断'):''}</div></article>`
  }
  dest.innerHTML=dgHero('哪些事情值得重新核实？',
    items.size?`${due} 只需要复核，共跟踪 ${items.size} 只`:'先写下什么会让你改变判断',
    '汇总本浏览器保存的逻辑、跟踪中的个股研究、已核对持仓和长期观察。行情变化只提示复核。')+
    (book.blocked||ui.library?.blocked?'<p class="amber">部分浏览器记录不可读。请先检查存储权限或数据。</p>':'')+
    (ui.library?.unavailable?'<p class="amber">服务端个股档案暂不可用。</p>':'')+
    `<div class="dg-foot">${s.stocks[ui.fcSymbol]?dgLink('data-dg-note="'+ui.fcSymbol+'"','记录 '+s.stocks[ui.fcSymbol].name):''}
      ${dgLink('data-a="archive"','个股研究档案')}${dgLink('data-a="mrRecords"','主线档案')}</div>
    <div data-dg-saved></div>
    ${items.size?dgSection('个股复核',typeof drCoverage==='function'?drCoverage(s):'')+
      ordered.slice(0,Math.max(3,due)).map(row).join('')+
      (ordered.length>Math.max(3,due)?`<details data-dg-rest><summary>其余 ${ordered.length-Math.max(3,due)} 只</summary>${ordered.slice(Math.max(3,due)).map(row).join('')}</details>`:''):
      '<p>从任意个股进入「投资逻辑」，记录依据与失效条件。未写判断也能使用原有观察名单和行情复核。</p>'}`
}

// Keep previously archived reports separate from user-written status and public evidence.
async function dgSaved(dest,opts){
  const {ui,s,k,ctx,alive}=opts
  if(!ui.canFollow||!dest)return
  dest.innerHTML='<p>正在核对主线档案…</p>'
  const through=s.lines?.pulse?.follow||s.day
  const asof=s.lines?.pulse?.follow||ui.dg.asOf
  try{
    const result=await ctx.api.extensionRequest('research.weekly-desk',
      'research-delta?as_of='+asof+'&limit=50',{timeoutMs:120000,quiet:true})
    if(!alive())return
    if(result?.meta?.source_id!==s.source_id||result.meta.day!==s.day||!Array.isArray(result.items))throw Error()
    const top=new Map()
    for(const row of result.items){
      const v=row.result
      if(v.through>through||row.delta.through>through)throw Error()
      if(!['overview','update'].includes(v.lane)||top.has(v.scope_id))continue
      top.set(v.scope_id,row)
    }
    const records=[...top.values()].filter(r=>!k||r.symbols.includes(k)).sort((a,b)=>Number(!!b.delta.reasons.length)-Number(!!a.delta.reasons.length))
    if(!records.length&&!result.total){dest.replaceChildren();return}
    dest.innerHTML=dgSection('已存主线判断',result.total>50?'仅查最近 50 个版本':'每个方向取最新综合或增量判断')+
      (records.length?records.map(row=>{
        const v=row.result
        return `<details class="dg-tracked"><summary><b>${esc(row.title)}</b>　${esc(v.through)} · ${row.backfilled?'后补 · ':''}${esc(v.status)}　${esc(row.delta.reasons[0]||'暂无新提示')}</summary>
          <p>${esc(v.thesis)}</p><p>反证　${esc(v.counter)}</p><p>失效条件　${esc(v.invalidate)}</p><p>下次查　${esc(v.next_check)}</p>
          <p>${esc(row.delta.reasons.join('、'))}</p></details>`
      }).join(''):'<p>未找到关联的综合或增量判断，可到主线档案核对其他记录。</p>')+
      (k||result.total>50?dgLink('data-a="mrRecords"','完整主线档案'):'')
  }catch{
    if(!alive())return
    dest.innerHTML='<p>本次无法核对主线档案。<button type="button" class="link">重新核对</button></p>'
    dest.querySelector('button').onclick=()=>dgSaved(dest,opts)
  }
}
