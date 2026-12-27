// Page Pack preference only. No holdings, balances or private notes enter this schema.
// Each numeric field is [label, display unit, minimum, maximum]. Percentages are
// whole points in the editor and fractions everywhere else, including exported JSON.
const wdRuleFields={
  slots:['最多持有','只',1,10],totalCap:['总仓位上限','%',1,100],
  entry:['首次建仓','%',1,100],stockCap:['单股仓位上限','%',1,100],
  trial:['过渡期试仓','%',1,100],sectorCap:['同行业上限','%',1,100],
  add:['单次追加上限','%',1,100],
  pause:['回撤暂停线','%',1,99],lock:['风险锁定','%',2,100],
  alertWeeks:['启动预警','周',2,8],trendWeeks:['突破强度','周',4,26],
  exitWeeks:['趋势退出均线','周',5,20],cycleWeeks:['周期退出均线','周',12,30],
  peakDrop:['加速后峰值回撤','%',5,50],maxGain:['新增时 13 周涨幅上限','%',10,200]
}
const wdRuleDefaults=Object.freeze({
  slots:2,entry:.2,stockCap:.3,add:.1,totalCap:.8,trial:.1,sectorCap:null,
  pause:.3,lock:.4,letRun:true,blockDry:true,alertWeeks:2,trendWeeks:13,exitWeeks:10,
  cycleWeeks:24,peakDrop:.2,maxGain:.5,allowAdd:false
})
const wdRuleFormat='weekly-desk.rules'
const wdRuleKey=wdRuleFormat+(typeof wdRuleExtra==='function'?'.v2':'.v1')
const wdRuleStore={revision:0,history:[],raw:null,loaded:false,notice:''}

function wdCheckRules(rules){
  const invalid=(field,message)=>{throw Object.assign(Error(message),{field})}
  if(!rules||typeof rules!=='object'||Array.isArray(rules)||
      Object.keys(rules).some(key=>!Object.hasOwn(wdRuleDefaults,key)&&!(key==='advanced'&&typeof wdValidOptions==='function')))invalid(null,'规则中包含未知字段。')
  for(const key of Object.keys(wdRuleDefaults)){
    const value=rules[key]
    if(!Object.hasOwn(rules,key))invalid(key,'规则字段不完整。')
    if(key==='sectorCap'&&value===null)continue
    if(!wdRuleFields[key]){
      if(typeof value!=='boolean')invalid(key,'规则开关值无效。')
      continue
    }
    const [label,unit,min,max]=wdRuleFields[key]
    const scale=unit==='%'?100:1
    const display=Number.isFinite(value)?Math.round(value*scale):NaN
    if(display/scale!==value||display<min||display>max)invalid(key,label+'请填 '+min+' 至 '+max+' '+unit+' 的整数。')
  }
  if(rules.stockCap>rules.totalCap)invalid('stockCap','单股仓位上限不能超过总仓位上限。')
  if(rules.entry>rules.stockCap)invalid('entry','首次建仓不能超过单股仓位上限。')
  if(rules.add>rules.stockCap)invalid('add','单次追加不能超过单股仓位上限。')
  if(rules.trial>rules.entry)invalid('trial','过渡期试仓不能超过首次建仓。')
  if(rules.sectorCap!==null&&rules.sectorCap>rules.totalCap)invalid('sectorCap','同行业上限不能超过总仓位上限。')
  if(rules.pause>=rules.lock)invalid('pause','回撤暂停线必须低于风险锁定线。')
  if(Object.hasOwn(rules,'advanced'))wdValidOptions(rules.advanced)
  return {...rules}
}

function wdExportRules(rules){
  return JSON.stringify({format:wdRuleFormat,version:rules?.advanced?2:1,rules:wdCheckRules(rules)},null,2)
}

function wdImportRules(raw){
  let file
  try{file=JSON.parse(raw)}catch{throw Error('请导入有效的交易规则 JSON 文件。')}
  if(file?.format!==wdRuleFormat||file.version!==(file.rules?.advanced?2:1)||Object.keys(file).length!==3)
    throw Error('文件类型或规则版本不支持。')
  return wdCheckRules(file.rules)
}

function wdRulesNotice(){return wdRuleStore.notice}

function wdLoadRules(){
  const state=wdRuleStore
  if(!state.loaded){
    state.loaded=true
    try{
      state.raw=localStorage.getItem(wdRuleKey)
      const legacy=state.raw===null&&wdRuleKey.endsWith('.v2')?localStorage.getItem(wdRuleFormat+'.v1'):null
      const saved=state.raw??legacy
      if(saved!==null){
        const file=JSON.parse(saved)
        if(file?.version!==1||!Array.isArray(file.history)||!file.history.length||file.history.length>5||
          !Number.isSafeInteger(file.revision)||file.revision<file.history.length||
          file.revision===Number.MAX_SAFE_INTEGER)throw Error()
        state.history=file.history.map(wdCheckRules)
        state.revision=file.revision
      }
    }catch{
      state.notice=state.raw===null?'浏览器存储不可用，规则仅在本页生效。':
        '无法读取原规则，已采用默认设置。更改仅在本页生效，原规则保留。'
    }
  }
  return {...(state.history[0]||wdRuleDefaults)}
}

function wdSaveRules(rules){
  const next=wdCheckRules(rules)
  const state=wdRuleStore
  if(!state.loaded)wdLoadRules()
  const unchanged=state.raw!==null&&state.history.length&&JSON.stringify(next)===JSON.stringify(state.history[0])
  const history=[next,...state.history.slice(0,4)]
  const revision=state.revision+1
  if(!state.notice){
    const raw=JSON.stringify({version:1,revision,history})
    let stale=false
    try{
      stale=localStorage.getItem(wdRuleKey)!==state.raw
      if(!stale&&!unchanged){
        localStorage.setItem(wdRuleKey,raw)
        state.raw=raw
      }
    }catch{
      state.notice='未能写入浏览器，规则仅在本页生效。请导出备份。'
    }
    if(stale)throw Error('其他页面已更新规则，请先导出草稿，刷新后再修改。')
  }else if(state.revision===0){
    state.notice='浏览器无法保存规则，修改仅在本页生效。请导出备份。'
  }
  if(unchanged)return next
  state.history=history
  state.revision=revision
  return {...next}
}

// Render inside the desk's own drawer. Its owner manages close, Escape and focus.
function wdEditRules(container,current,onSave){
  const {history,revision}=wdRuleStore
  const field=key=>{
    const [label,unit,min,max]=wdRuleFields[key]
    return `<label>${label}<span class="field"><input type="number" name="${key}" inputmode="numeric" min="${min}" max="${max}" step="1"
      aria-label="${label}" title="${min} 至 ${max} ${unit}" ${key==='sectorCap'?'placeholder="不限"':'required'}><span>${unit}</span></span></label>`
  }
  const fields=(...keys)=>'<div class="grid g2 mt">'+keys.map(field).join('')+'</div>'
  const toggle=(key,title,detail)=>`<label class="wr-toggle"><input type="checkbox" name="${key}">
    <span>${title}<small>${detail}</small></span></label>`
  container.innerHTML=`
    <style>
      .wd-rules {font-size:13px}
      .wd-rules .grid {gap:12px 16px}
      .wd-rules .field {display:flex;align-items:center;gap:4px;padding:7px 10px;margin-top:5px;border:1px solid var(--bd);color:var(--dim)}
      .wd-rules .field:focus-within {border-color:var(--teal)}
      .wd-rules .field:has([aria-invalid]) {border-color:var(--amber)}
      .wd-rules .field input {flex:1;width:100%;color:var(--ink);font-size:15px;outline:none;padding:0;scroll-margin-block:90px}
      .wd-rules .field input::placeholder {color:var(--dim);font-size:13px}
      .wd-rules label.wr-toggle {display:flex;align-items:flex-start;gap:9px;cursor:pointer}
      .wd-rules .wr-toggle input {width:16px;height:16px;margin:2px 0 0;flex:none;accent-color:var(--teal);cursor:pointer}
      .wd-rules small {display:block;font-weight:400;margin-top:3px}
      .wd-rules .wr-add {display:grid;grid-template-columns:minmax(0,1fr) 31%;align-items:center;gap:12px}
      .wd-rules details {border-top:1px solid var(--bd);padding:12px 0}
      .wd-rules summary {color:var(--ink);font-size:14px;font-weight:500}
      .wd-rules summary:focus-visible {outline:2px solid var(--teal)}
      .wd-rules select {width:100%;padding:8px;background:var(--canvas);border:1px solid var(--bd);border-radius:7px}
      .wd-rules .wr-actions {position:sticky;bottom:0;z-index:1;background:var(--bg);border-top:1px solid var(--bd);padding:13px 0 3px}
      .wd-rules [role=status]:not(:empty) {margin-bottom:10px}
      .wd-rules .wr-actions .link {margin-right:auto}
      @media(max-width:400px){
        .wd-rules .grid {gap:9px}
        .wd-rules .field input {font-size:16px}
        .wd-rules .wr-add {grid-template-columns:minmax(0,1fr) 38%}
        .wd-rules .wr-actions .btn {padding:0 10px}
      }
    </style>
    <form class="wd-rules" novalidate autocomplete="off">
      <div class="row"><h3>仓位管理</h3><small>${revision?'第 '+revision+' 版':'默认规则'} · ${wdRulesNotice()?'仅本页':'本浏览器'}</small></div>
      <small>仓位按含现金的账户总资产计算，建议不会自动下单。</small>
      ${fields('slots','totalCap','entry','stockCap','trial','sectorCap')}
      <button type="button" class="link amber mt" data-fit hidden>首次建仓、单股或总仓上限冲突，点此提高草稿上限</button>
      <div class="wr-add mt">${toggle('allowAdd','允许加仓','仅强市中，已核实盈利的趋势仓再次有效突破时考虑。')}${field('add')}</div>
      <div class="mt">${toggle('letRun','允许已有仓位自然增长','单股超限时不主动减仓，仍限制追加。关闭后按上限减仓。')}</div>
      <div class="mt mb">${toggle('blockDry','缩量下跌时不开新仓','关闭后仅空仓可试一只放量收复股，不能给已有持仓加仓。')}</div>
      <details><summary>账户回撤控制</summary>
        <small class="mt">从已核对的账户净值高点计算回撤。触及锁定线后，本页持续暂停开仓和加仓。</small>
        ${fields('pause','lock')}
      </details>
      <details><summary>预警与买卖点参数</summary>
        <small class="mt">调整建议的观察窗口，原有选股排名保持不变。</small>
        ${fields('alertWeeks','trendWeeks','exitWeeks','cycleWeeks','peakDrop','maxGain')}
        <small class="mt">峰值回撤以加速后的日收盘高点为准，用于判断是否退出。</small>
      </details>
      ${typeof wdRuleExtra==='function'?wdRuleExtra():''}
      <details><summary>历史版本与备份</summary>
        <small class="mt">保留最近 5 版。导入和恢复只改草稿，保存后生效。文件不含持仓或资金。</small>
        ${history.length?`<select class="mt" aria-label="载入历史版本">${history.map((r,i)=>
          '<option value="'+i+'">第 '+(revision-i)+' 版'+(i===0?'（当前）':'')+' · '+r.slots+' 只 · 单股 '+Math.round(r.stockCap*100)+'% · 总仓 '+Math.round(r.totalCap*100)+'%</option>').join('')}</select>`:''}
        <div class="flex wrap mt"><button type="button" class="btn" data-export>导出当前草稿</button>
          <button type="button" class="btn" data-import>导入规则</button><input type="file" hidden accept=".json,application/json"></div>
      </details>
      <div class="wr-actions"><div role="status"></div>
        <div class="flex"><button type="button" class="link" data-defaults>恢复默认</button>
        <button type="button" class="btn" data-a="close">取消</button>
        <button type="submit" class="btn primary">保存规则</button></div>
      </div>
    </form>`
  const form=container.querySelector('form'),get=key=>form.elements.namedItem(key)
  const find=s=>form.querySelector(s)
  const historySelect=find('select'),file=find('input[type=file]'),status=find('[role=status]')
  let active=true,reading=false
  function importing(busy){
    reading=busy
    for(const control of form.elements)if(control.dataset.a!=='close')control.disabled=busy
  }
  function notice(text,warn=false){
    status.className=warn?'amber':'teal'
    status.textContent=text
  }
  function fill(rules,text=''){
    if(typeof wdOptionFields==='function')wdOptionFields(form,rules)
    for(const [key,value] of Object.entries(rules)){
      if(key==='advanced')continue
      const input=get(key)
      input.removeAttribute('aria-invalid')
      if(input.type==='checkbox')input.checked=value
      else input.value=value===null?'':wdRuleFields[key][1]==='%'?Math.round(value*100):value
    }
    conflict()
    notice(text||wdRulesNotice(),!text)
  }
  function read(){
    const rules={}
    for(const key of Object.keys(wdRuleDefaults)){
      const input=get(key)
      input.removeAttribute('aria-invalid')
      if(input.type==='checkbox')rules[key]=input.checked
      else if(key==='sectorCap'&&!input.value&&!input.validity.badInput)rules[key]=null
      else rules[key]=input.valueAsNumber/(wdRuleFields[key][1]==='%'?100:1)
    }
    if(typeof wdOptionFields==='function')rules.advanced=wdOptionFields(form)
    return rules
  }
  function report(error){
    notice(error.message,true)
    if(!error.field){
      if(typeof wdOptionFields==='function')for(const section of form.querySelectorAll('details'))if(section.querySelector('[name=general0],[name=budget]'))section.open=true
      return
    }
    const input=get(error.field)
    const section=input.closest('details')
    if(section)section.open=true
    input.setAttribute('aria-invalid','true')
    input.focus()
  }
  const adjust=find('[data-fit]')
  function conflict(){
    if(!adjust)return
    const first=get('entry').valueAsNumber,cap=get('stockCap').valueAsNumber,total=get('totalCap').valueAsNumber
    adjust.hidden=!(first>=1&&first<=100&&cap>=1&&total>=1&&(first>cap||cap>total))
  }
  if(adjust)adjust.onclick=()=>{
    get('stockCap').value=Math.max(+get('entry').value,+get('stockCap').value)
    get('totalCap').value=Math.max(+get('stockCap').value,+get('totalCap').value)
    conflict();notice('仅已调整草稿，请核对后保存。')
  }
  fill(current)
  form.oninput=e=>{
    conflict()
    e.target.removeAttribute('aria-invalid')
    notice(wdRulesNotice(),true)
  }
  find('[data-defaults]').onclick=()=>fill(wdRuleDefaults,'已恢复默认值，保存后生效。')
  if(historySelect)historySelect.onchange=()=>fill(history[historySelect.value],'已载入选中版本，保存后生效。')
  find('[data-export]').onclick=()=>{
    let raw
    try{raw=wdExportRules(read())}catch(error){return report(error)}
    try{
      const link=container.ownerDocument.createElement('a')
      const url=URL.createObjectURL(new Blob([raw],{type:'application/json'}))
      try{
        link.href=url
        link.download='weekly-desk-rules.json'
        link.click()
      }finally{setTimeout(()=>URL.revokeObjectURL(url),0)}
    }catch{notice('当前浏览器无法导出规则。',true)}
  }
  find('[data-import]').onclick=()=>file.click()
  file.onchange=async()=>{
    const chosen=file.files?.[0]
    if(!chosen||reading)return
    file.value=''
    if(chosen.size>16384)return notice('请选择不超过 16 KB 的交易规则文件。',true)
    importing(true)
    notice('正在读取规则…')
    try{
      const text=await chosen.text()
      if(active){
        try{fill(wdImportRules(text),'已载入规则，请核对后保存。')}
        catch(error){notice(error.message,true)}
      }
    }catch{if(active)notice('无法读取所选文件。',true)}
    finally{importing(false)}
  }
  form.onsubmit=event=>{
    event.preventDefault()
    if(!active||reading)return
    let next
    try{next=wdSaveRules(read())}catch(error){return report(error)}
    onSave(next)
  }
  return ()=>{active=false}
}
