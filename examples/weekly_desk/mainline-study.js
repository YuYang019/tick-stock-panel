// A direction is pinned to its original scope. Navigation and text generation
// never read the personal shortlist, scores, watchlist, notes or holdings.
function mrAllowed(p,g){
  if(!g?.scope_id||!g.member_version||!p)return false
  return !['交集','概念'].includes(g.kind)||(p.concept_day===p.day&&p.coverage?.status==='complete')
}
function mrTaskMatch(t,s,g,lane){
  const p=s.lines?.pulse
  return !!(t&&p&&t.schema==='weekly.mainline.v1'&&t.source_id===s.source_id&&t.day===s.day&&p.day===s.day&&
    t.through===(p.follow||p.day)&&t.as_of===(p.follow||friday(p.day))&&
    t.scope_id===g.scope_id&&t.scope?.member_version===g.member_version&&t.lane===lane&&
    /^[a-f0-9]{64}$/.test(t.task_id)&&Array.isArray(t.subjects)&&t.subjects.length&&
    t.subjects.map(v=>v.symbol).join()===t.symbols?.join())
}
function mrTeam(t,assignments){
  const lanes=['industry','valuation','challenge']
  if(t.lane!=='overview'||!t.evidence_id||assignments?.length!==3)return null
  const tasks=assignments.map((a,i)=>{
    if(a.lane!==lanes[i]||a.response_template?.task_id!==a.task_id||a.response_template?.scope_id!==t.scope_id||
      a.response_template?.through!==t.through)return null
    const {lane,label,title,questions,task_id,response_template}=a
    return {...t,lane,label,title,questions,task_id,response_template}
  })
  if(tasks.some(u=>!u))return null
  return {schema:'weekly.mainline.team.v1',evidence_id:t.evidence_id,scope_id:t.scope_id,through:t.through,
    instructions:'按 tasks 分给三个独立对话，各自只看一份任务和可核实原文，独立反方不读已有判断。每份单独按它的模板返回一个 JSON 对象，供用户分次预览。不得自动提交或交易。',tasks}
}
function mrFocus(x){
  const focus={'原价格领先':'股价领先，利润也领先吗？','同步突破':'是否受益于同一批新增订单？','原组独有领先':'独有业务能否解释走强？',
    '成交活跃样本':'换手活跃，有真实需求支持吗？','放量未突破':'回款或订单反而更好吗？','同业对照':'没有该标签，也能拿到订单吗？','同向备选':'盈利改善能否持续？'}
  return focus[x.role]||(x.role.endsWith('独有突破')?'哪项独有业务在增长？':'核对主营、回款和利润归属')
}
function mrSubjects(t){
  const {num}=weeklyUI
  return `<div class="mr-subjects">${t.subjects.map(x=>{
    const note=mrFocus(x)
    const amount=Number.isFinite(x.amount_ratio)?num(x.amount_ratio)+' 倍':t.day===t.through?'周收固定':'成交额待补'
    return `<div class="mr-person"><div><b>${esc(x.name)}</b><small>${esc(x.symbol)}</small></div>
      <span class="mr-role">${esc(x.role)}</span><span class="mr-question">${esc(note)}</span>
      <span class="mr-number">${num(x.close)}<small>${esc(amount)}</small></span></div>`
  }).join('')}</div>`
}
function mrContrast(t){
  const c=t.contrast
  if(!c)return '<p>当前找不到成分可拆分的同行对照，请另查可比公司。</p>'
  const row=(label,a)=>`<div class="mr-split"><span>${label}</span><b>${a.size} 只</b>
    <span>${a.priced?a.up+' / '+a.priced:'—'}</span><span>${a.comparable?a.hits+' / '+a.comparable:'—'}</span>
    <span>${weeklyUI.ret(a.median,2)}</span></div>`
  return `<div class="mr-head"><h3>同业对照 · ${esc(c.industry)}</h3><small>${esc(c.tags.join(' 或 '))}</small></div>
    <div class="mr-split mr-col"><span>观察范围</span><span>样本</span><span>上涨</span><span>放量突破</span><span>涨跌中位</span></div>
    ${row('带上述标签',c.inside)}${row('其余同行',c.outside)}
    <small>${t.day===t.through?'周收固定分组，等待盘后行情。':'按同周成分去重，分母分别只计可比成员。'}标签不证明主营或新增订单。</small>`
}
function mrValuation(t){
  const {num}=weeklyUI
  const usable=t.subjects.filter(x=>x.valuation?.total_mv>0&&x.valuation.pe_ttm>0)
  return `<details class="mr-value" ${t.lane==='valuation'?'open':''}><summary>当前市值需要多少利润？</summary>
    <p>按 ${esc(t.day)} 周收市值计算，单位亿元。</p>
    ${t.subjects.map(x=>`<div class="mr-line"><span>${esc(x.name)}</span><span>市值 ${num(x.valuation?.total_mv)}</span><span>滚动市盈率 ${num(x.valuation?.pe_ttm)}</span></div>`).join('')}
    ${usable.length?`<div class="mr-math"><select class="select" data-mr-company aria-label="选择估值公司">${usable.map(x=>`<option value="${esc(x.symbol)}">${esc(x.name)}</option>`).join('')}</select>
      <input type="number" min="0" step="any" class="field" data-mr-pe aria-label="假设远期市盈率" placeholder="假设远期市盈率">
      <b data-mr-implied>可选试算</b></div>`:''}
    <p>隐含年度净利润 = 周收总市值 ÷ 假设远期市盈率。试算仅供本机查看，不随任务发送。市盈率缺失或亏损时，请另查现金流与毛利。</p></details>`
}
function mrDeltaBlock(t,row){
  if(t.lane!=='update')return ''
  if(!row)return '<div class="hint amber">没有更早的综合判断。可先做综合研判，或在外部自行提供基准。</div>'
  if(!mrUpdateData(t,row))return '<div class="hint amber">原样本暂时无法对照，请核对主线档案中的资料日期与成员版本。未附旧判断。</div>'
  const r=row.result
  return `<div class="mr-delta">
    <div class="mr-head"><b>对照 ${esc(r.through)} 的假设</b><small>${row.backfilled?'事后补录 · ':''}仅本机预览</small></div>
    <p>${esc(r.thesis)}</p><p>失效条件　${esc(r.invalidate)}</p><p>上次待查　${esc(r.next_check)}</p>
    <p class="blue">${esc(mrChangeText(row.delta))}</p>
    ${mrDeltaMore(row)}
    <details><summary>查看可选的分享内容</summary><pre>${esc(JSON.stringify(mrUpdateData(t,row),null,2))}</pre></details>
    <label><input data-mr-include type="checkbox"> 本次复制或下载附上这段摘要</label></div>`
}
function mrCompose(t,row,team){
  const {ic}=weeklyUI
  const g=t.scope
  return `<div class="mr-head"><h2>${esc(g.name)}</h2><span class="mr-role">${esc(g.stage)}</span></div>
    <small>${esc(t.day)} 周收 · ${esc(t.through)} 截止 · ${t.origin==='saved'?'当周留存':'行情重建'} · 三指${mrMarket[t.cycle.state]||'资料待补'}</small>
    <div class="mr-brief"><h3>${esc(t.title)}</h3><p>${esc(mrStatus(t))}</p></div>
    ${mrDeltaBlock(t,row)}
    ${t.lane==='challenge'?'<div class="hint">此任务只含公开事实。独立复核时请另开对话，不提供原研报、持仓和看多结论。</div>':''}
    <div class="mr-actions">
      <button class="btn primary" data-mr-copy>${ic('copy')}复制研究问题</button>
      <button class="btn" data-mr-download>下载任务文件</button>
      ${team?'<button class="link" data-mr-team>下载三方任务</button>':''}
      <button class="link" data-mr-import>导入结论</button>
    </div><small>回填可下载任务或复制带模板的问题。${team?'三方任务可分给产业、估值和反方。':''}不会自动发送。</small>
    <details class="mr-text"><summary>预览问题与回传模板</summary>
      <label><input type="checkbox" data-mr-format> 复制时附上回传模板，方便直接导入结论</label>
      <textarea readonly rows="7" class="field" data-mr-prompt aria-label="本次研究问题"></textarea></details>
    ${t.lane==='valuation'?mrValuation(t):''}
    ${mrContrast(t)}
    <div class="mr-head"><h3>自动选样 · ${t.subjects.length} 家</h3><small>公开样本 · 非推荐顺序</small></div>
    ${mrSubjects(t)}
    <small>末列为收盘价和日均成交额倍数。样本含对照和反例，资料不足时少选。</small>
    ${t.lane==='valuation'?'':mrValuation(t)}
    <details><summary>查看研究问题与核实要求</summary><ol>${t.questions.map(q=>'<li>'+esc(q)+'</li>').join('')}</ol>
      <p>${esc(mrBreakdown(t))}</p><p>公开材料由外部客户端查证。不得用后来涨跌证明此前判断。</p></details>`
}
function mrLinkLabel(t){
  return `${t.through} · ${mrLanes[t.lane]}`
}
function mrHistory(data,offset){
  if(!data.items.length)return '<p class="empty">还没有方向判断。打开主线，点「深研方向」生成任务。</p>'
  const byScope=data.items.reduce((m,row)=>{
    const k=row.result.scope_id
    if(!m.has(k))m.set(k,[])
    m.get(k).push(row)
    return m
  },new Map())
  const groups=[...byScope.values()]
  const cards=groups.map(rows=>{
    const master=r=>['overview','update'].includes(r.result.lane)
    const top=rows.find(master)||rows[0],v=top.result,d=top.delta
    const stable=rows.filter(r=>r.evidence_id&&r.evidence_id===top.evidence_id)
    const roles=Object.keys(mrLanes).map(l=>stable.find(r=>r.result.lane===l)).filter(Boolean)
    const conflict=roles.length>1?`<details><summary>对照同日的 ${roles.length} 份独立判断</summary>
      ${roles.map(r=>`<article><b>${mrLanes[r.result.lane]} · ${esc(r.result.status)}</b><p>${esc(r.result.thesis)}</p><p>反证　${esc(r.result.counter)}</p></article>`).join('')}</details>`:''
    return `<div class="mr-case"><div class="mr-head"><h2>${esc(top.title)}</h2><span class="mr-role">${esc(v.status)}</span></div>
      <small>${esc(mrLinkLabel(v))} · ${top.backfilled?'后补记录 · ':''}本页 ${rows.length} 个版本</small>
      <h3>${esc(v.thesis)}</h3><p>最强反证　${esc(v.counter)}</p>
      <p>失效条件　${esc(v.invalidate)}</p>
      <p>下次核实　${esc(v.next_check)}${v.review_on?' · '+esc(v.review_on):''}</p>
      <div class="hint ${d.reasons.length?'amber':''}">${esc(mrChangeText(d))}</div>
      ${mrDeltaMore(top)}
      ${d.available?`<button type="button" class="btn mt" data-mr-update="${esc(v.scope_id)}" data-mr-mode="${master(top)&&d.through>v.through?'update':'overview'}">${master(top)&&d.through>v.through?'复核新变化':'打开综合研判'}</button>`:
        '<p>原组暂不可对照，继续保留记录。不能据此判断原假设失效。</p>'}
      ${conflict}
      ${rows.map((r,i)=>{
        const older=rows.slice(i+1).find(b=>master(r)?master(b):b.result.lane===r.result.lane)
        return `<details><summary>${esc(mrLinkLabel(r.result))} · 依据与版本</summary>${mrReview(r,older)}</details>`
      }).join('')}</div>`
  }).join('')
  const prev=offset>0?`<button class="link" data-mr-page="${Math.max(0,offset-20)}">上一页</button>`:''
  const next=data.total>offset+data.items.length?`<button class="link" data-mr-page="${offset+20}">下一页</button>`:''
  return `<div class="mr-head"><h3>方向档案 · 共 ${data.total} 个版本</h3>${prev}${next}</div>
    <p>按保存的假设核对新行情与披露日。变化提示只供复核，没有更新经营结论。${Object.values(data.coverage||{}).includes('local')?'财报按可用的本地披露日核对。':'财报披露资料待补。'}</p>${cards}`
}
function mrImportForm(){
  return `<h2>导入方向研究结论</h2><p>使用本次研究的回传模板。原任务、分工、截止时点和成员须匹配。输入内容先在浏览器预览，确认后才写入 Stock 服务。</p>
    <textarea class="field" rows="8" data-mr-content aria-label="方向研究结论 JSON" placeholder="粘贴 weekly.mainline.finding.v1 对象"></textarea>
    <div class="mr-actions"><label class="btn">选择 JSON 文件<input type="file" data-mr-file accept=".json,application/json" hidden></label>
      <button class="btn primary" data-mr-preview>预览并检查</button></div><div data-mr-preview-area></div>`
}

// The drawer owns a request generation. A late job, upload or read must never
// overwrite the current report or enable saving against a different subject.
function mrOpen(node,ctx,s,initial,go,toast,entry='board'){
  const doc=node.ownerDocument,get=q=>node.querySelector(q)
  const sheet=node.closest('.sheet')
  sheet.classList.add('dr-wide','mr-wide')
  const original=s.lines?.pulse,week=friday(s.day)
  const asOf=original?.follow||week
  let current=initial,lane='overview',area=initial?'compose':'history'
  let ticket=0,closed=false,task=null,team=null,prior=null,records=[],offset=0,accepted=null,saving=false
  const active=n=>!closed&&n===ticket&&node.isConnected
  const currentPulse=()=>s.lines?.pulse===original
  const post=body=>({method:'POST',body:JSON.stringify(body)})
  const call=(path,args={},params={})=>ctx.api.extensionRequest('research.weekly-desk',
    path+'?'+new URLSearchParams({as_of:asOf,...args}),{timeoutMs:180000,quiet:true,...params})
  const info=msg=>{const el=get('[data-mr-message]');if(el)el.textContent=msg}
  function frame(){
    const nav=entry==='stock'?'返回研究档案':'返回主线变化'
    node.innerHTML=`<div class="mr-work">
      <div class="mr-tools"><button class="link" data-mr-back>${weeklyUI.ic('back')}${nav}</button>
       <div class="flex wrap">${current&&area!=='compose'?'<button class="link" data-mr-resume>本次任务</button>':''}
       ${area!=='history'?'<button class="link" data-mr-history>主线档案</button>':''}
       ${area==='history'?'<button class="link" data-mr-import>导入结论</button>':''}</div></div>
      ${area==='compose'?`<div class="mr-tabs" role="group" aria-label="研究分工">${Object.entries(mrLanes).map(([k,v])=>
       `<button data-mr-lane="${k}" aria-pressed="${k===lane}">${v}</button>`).join('')}</div>`:''}
      <div role="status" class="mr-message" data-mr-message></div>
      <section data-mr-body><p class="empty">正在核对周收、成员和截止时间…</p></section></div>`
    sheet.scrollTop=0
    const focus=area==='compose'?get('[data-mr-lane][aria-pressed=true]'):get('[data-mr-back]')
    focus?.focus({preventScroll:true})
  }
  const body=html=>{get('[data-mr-body]').innerHTML=html}
  function retry(msg){
    info(msg)
    body('<button type="button" data-mr-retry class="btn">重新核对</button>')
  }
  function datesMatch(reply){
    return reply?.meta?.day===s.day&&reply.meta.source_id===s.source_id
  }
  // Reuse one snapshot for the three independent roles inside this drawer only.
  let loaded=null
  async function fetchTask(g,mode){
    const cached=mode==='overview'?loaded?.research_task:loaded?.pack?.tasks.find(x=>x.lane===mode)
    if(currentPulse()&&mrTaskMatch(cached,s,g,mode))return {research_task:cached,assignments:loaded.assignments}
    const res=await call('mainline-context',{scope_id:g.scope_id,lane:mode,team:mode==='overview'})
    if(!currentPulse()||!datesMatch(res)||!mrTaskMatch(res.research_task,s,g,mode))throw Error('方向、成员或截止日已变化，请返回主线重新核对。')
    return res
  }
  function shared(){return get('[data-mr-include]')?.checked?prior:null}
  function prompt(){
    const field=get('[data-mr-prompt]')
    if(field&&task)field.value=mrPrompt(task,shared(),get('[data-mr-format]')?.checked)
  }
  async function show(){
    const id=++ticket
    accepted=null;prior=null;task=null;team=null;records=[]
    frame()
    try{
      if(area==='history'){
        const data=await call('research-delta',{offset,limit:20})
        if(!active(id))return
        if(!datesMatch(data)||!currentPulse())return retry('周收资料已变化，请返回重新打开。')
        records=data.items
        body(mrHistory(data,offset))
        return
      }
      if(area==='import'){body(mrImportForm());return}
      const {research_task:t,assignments}=await fetchTask(current,lane)
      if(!active(id))return
      if(lane==='update'){
        const data=await call('research-delta',{scope_id:current.scope_id,prior_to:t.through,limit:1})
        if(!active(id))return
        if(!datesMatch(data)||!currentPulse())return retry('行情已更新，请重新核对。')
        prior=data.items.find(r=>r.result.through<t.through&&['overview','update'].includes(r.result.lane))||null
      }
      task=t
      team=mrTeam(t,assignments)
      if(team)loaded={research_task:t,assignments,pack:team}
      body(mrCompose(t,prior,team))
      prompt()
    }catch(e){
      if(!active(id))return
      const msg=String(e?.message||'')
      if(area==='compose'&&current&&currentPulse()&&!/版本|截止|重新|已变化|409/.test(msg)){
        const bundle=original.bundles.find(b=>b.includes(current))
        if(bundle&&typeof pdExport==='function'){
          const name=(bundle.length>1?bundle.slice(1):bundle).map(g=>g.name).join(' · ')
          const payload=pdExport(s,current,{name,bundle})
          const query='完整任务不可用。请只依据截至 '+payload.through+' 的公开原文，核实需求、利润去向、最强反证和下次检查。资料不足请明说。'
          body('<p>仍可复制已加载的公开行情。此简版不能用于回传。</p><textarea class="field" rows="7" data-mr-prompt readonly></textarea><div class="mr-actions"><button class="btn" data-mr-copy>复制简版提问</button><button class="link" data-mr-retry>重试完整任务</button></div>')
          get('[data-mr-prompt]').value=query+'\n'+JSON.stringify(payload)
          return info('完整研究任务暂不可用，请检查扩展版本和资料。')
        }
      }
      retry(/版本|截止|重新|已变化|409/.test(msg)?'资料版本已变化，请返回主线重新核对。':'暂时无法读取研究资料，请检查服务后再试。')
    }
  }
  function resetPreview(){
    accepted=null
    get('[data-mr-preview-area]')?.replaceChildren()
    info('')
  }
  async function preview(){
    const id=++ticket
    resetPreview()
    try{
      const raw=get('[data-mr-content]').value
      if(raw.length>300000)throw Error('文件过大，请仅提交回传对象。')
      const x=JSON.parse(raw)
      if(x?.schema!=='weekly.mainline.finding.v1'||!Object.hasOwn(mrLanes,x.lane)||
        !drDate(x.as_of)||!drDate(x.through)||x.as_of>asOf||x.through>asOf||
        typeof x.scope_id!=='string'||!/^[a-z0-9-]+:[a-f0-9]{64}$/.test(x.scope_id))throw Error('请核对方向回传格式和观察日期。')
      if(current&&current.scope_id!==x.scope_id)throw Error('此结论属于另一方向，请从主线档案导入。')
      info('正在用公开标识核对原任务，尚未发送结论。')
      const result=await call('mainline-context',{as_of:x.as_of,scope_id:x.scope_id,lane:x.lane})
      if(!active(id))return
      const t=result.research_task
      if(!t||t.schema!=='weekly.mainline.v1'||t.scope_id!==x.scope_id||t.day!==result.meta?.day||t.source_id!==result.meta?.source_id)throw Error('原任务资料无法核对，请检查服务版本。')
      const v=mrPreview(x,t)
      if(t.through>asOf||!currentPulse())throw Error('资料已变化，请退出后重新打开。')
      accepted=v
      get('[data-mr-preview-area]').innerHTML=`<div class="dr-preview"><h3>${esc(t.scope.name)} · ${esc(t.through)} 截止</h3>
        ${mrReport(v,t.subjects)}
        <p>请核对原文。确认后写入本机 Stock 服务，获授权读取研究档案的客户端可见。不会调整推荐或交易条件。</p>
        <button class="btn primary mt" data-mr-save>确认保存并跟踪</button></div>`
      info('任务和格式已核对，原文真实性待人工确认。')
      get('[data-mr-save]').focus({preventScroll:true})
      get('[data-mr-preview-area]').scrollIntoView({block:'nearest'})
    }catch(e){
      if(active(id))info(e instanceof SyntaxError?'JSON 无法解析，请只粘贴回传对象。':String(e.message||'原任务无法核对。'))
    }
  }
  async function mutate(work,message){
    const id=++ticket
    saving=true
    for(const el of node.querySelectorAll('button,textarea,input'))el.disabled=true
    try{
      const result=await work()
      if(!active(id))return
      saving=false;area='history';offset=0
      await show()
      if(active(id+1)&&!get('[data-mr-retry]'))info(result?.status==='unchanged'?'同一结论已保存，没有重复写入。':message)
    }catch{
      if(!active(id))return
      saving=false
      for(const el of node.querySelectorAll('button,textarea,input'))el.disabled=false
      info('服务未确认操作，请核对原任务、日期、权限和档案后重试。')
    }
  }
  node.oninput=e=>{
    if(e.target.matches('[data-mr-content]')){ticket++;resetPreview()}
    if(e.target.matches('[data-mr-pe],[data-mr-company]')){
      const x=task?.subjects.find(i=>i.symbol===get('[data-mr-company]').value)
      const pe=get('[data-mr-pe]').valueAsNumber
      const value=x?.valuation.total_mv/pe
      get('[data-mr-implied]').textContent=pe>0&&Number.isFinite(value)?'需净利润 '+weeklyUI.num(value)+' 亿元':'请填正数倍数'
    }
  }
  node.onchange=async e=>{
    if(e.target.matches('[data-mr-include],[data-mr-format]'))prompt()
    if(!e.target.matches('[data-mr-file]'))return
    const id=++ticket,file=e.target.files[0]
    e.target.value=''
    resetPreview()
    if(!file||file.size>300000)return info('请选择小于 300 KB 的文件。')
    try{
      const text=await file.text()
      if(active(id)){get('[data-mr-content]').value=text;await preview()}
    }catch{if(active(id))info('文件无法读取，请重新选择。')}
  }
  node.onclick=async e=>{
    const button=e.target.closest('button')
    if(!button||saving)return
    const d=button.dataset
    if(d.mrBack!=null)return go(entry==='stock'?'archive':'pdReturn')
    if(d.mrLane){lane=d.mrLane;return show()}
    if(d.mrResume!=null){area='compose';return show()}
    if(d.mrHistory!=null||d.mrPage!=null){area='history';offset=Number(d.mrPage)||0;return show()}
    if(d.mrImport!=null){if(area==='history')current=null;area='import';return show()}
    if(d.mrRetry!=null)return show()
    if(d.mrUpdate){
      const g=s.lines?.pulse?.bundles.flat().find(q=>q.scope_id===d.mrUpdate)
      if(!mrAllowed(s.lines?.pulse,g)||!currentPulse())return info('该方向当前不可核对，原记录保留。')
      current=g;area='compose';lane=d.mrMode==='update'?'update':'overview';return show()
    }
    if(d.mrPreview!=null)return preview()
    if(d.mrSave!=null&&accepted){
      const result=accepted
      return mutate(()=>call('mainline-result',{as_of:result.as_of},post({result,watch:[]})),'已保存，按后续行情和披露日期复核。')
    }
    if(d.mrCopy!=null||d.mrDownload!=null||d.mrTeam!=null){
      if(!currentPulse())return info('行情已变化，请返回主线重新核对。')
      if(d.mrTeam!=null&&team){
        drSaveFile(doc,'主线三方研究-'+task.through,team)
        return info('已下载三份独立任务。分别使用三个对话，分次导入结论。')
      }
      if(d.mrDownload!=null&&task){
        const payload={research_task:task}
        const priorData=mrUpdateData(task,shared())
        if(priorData)payload.approved_previous=priorData
        drSaveFile(doc,'主线研究-'+task.through+'-'+task.lane,payload)
        return info('任务已下载。请外部客户端按回传模板返回一个 JSON 对象。')
      }
      const field=get('[data-mr-prompt]'),id=ticket
      try{
        await doc.defaultView.navigator.clipboard.writeText(field.value)
        if(active(id))info('已复制。请粘贴至外部金融 Agent。')
      }catch{
        if(!active(id))return
        const detail=field.closest('details')
        if(detail)detail.open=true
        field.focus();field.select();info('浏览器不允许自动复制，请手动复制选中的文字。')
      }
    }
    if(d.mrDelete||d.mrExport){
      const row=records.find(r=>r.id===(d.mrDelete||d.mrExport))
      if(!row)return
      if(d.mrExport)return drSaveFile(doc,'方向判断-'+row.result.through,row.result)
      if(!doc.defaultView.confirm('删除此版本？其他版本保留，原行情和个股推荐不变。'))return
      return mutate(()=>call('mainline-remove',{record:row.id},{method:'POST'}),'已删除所选版本。')
    }
  }
  show()
  return ()=>{closed=true;ticket++;node.onclick=node.oninput=node.onchange=null}
}
