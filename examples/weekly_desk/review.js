// Keep cohort statistics on the server. Search and pagination only narrow the visible records.
function mountWeeklyReview(el,ctx,{day,onDay,model,signal,dynamic=false,trendSymbol='',state,onState,onDraw}){
  const lists={picks:'三只重点',focus:'独立八只',trend:'趋势突破',reversal:'放量收复',lead:'背离与轮动'}
  const filters={all:'全部',mature:'已到期',before:'先涨',risk:'先跌',neither:'均未触及',pending:'未到期'}
  const liveFilters={all:'全部',strong:'走强',held:'企稳',weak:'走弱',missing:'缺价'}
  const results={before:['先涨 50%','red'],risk:['先跌 20%','green'],neither:['均未触及',''],pending:['未到期','blue']}
  const canTrack=model?.day===day&&model.tracks instanceof Map
  const size=10
  let bucket='picks',origin='rebuild',outcome='all',page=1,timer,request,disposed=false
  let preferredOrigin=origin
  dynamic=dynamic&&canTrack
  if(signal?.aborted)return ()=>{}
  el.innerHTML=`
    <div class="row intro wrap">
      <div class="flex"><h2 class="pageTitle">往期追踪</h2>
        <select class="select" data-wr-origin aria-label="记录来源">
          <option value="rebuild">历史重建</option><option value="archive">原始归档</option>
        </select>
      </div>
      <div class="flex">
        <button type="button" class="btn" data-a="blind">周线盲测</button>
        <button type="button" class="btn" data-wr-dynamic ${canTrack?'':'disabled title="本周动态追踪数据暂不可用"'}></button>
        <button type="button" class="btn" data-wr-help aria-expanded="false">统计口径</button>
      </div>
    </div>
    <div class="hint mb" data-wr-method hidden>
      以入选周的前复权收盘价为基准，检查随后 26 个完成周的周收。先涨 50% 计为命中，先跌 20% 单列。
      缺价周不补价，未到期的记录不参与统计。分母包括有完整资料但无信号的周，不含缺档或版本冲突周。
      每次入选单独计数，观察窗口可能重叠。查询只筛选明细，不改变当前名单的汇总。
      <br>历史重建会随数据修订变化。原始归档保留当时的名单，以当前同一版价格核对结果。
      独立八只沿用单独的四周提醒间隔，和首页「三只加扩展」分开记录。
    </div>
    <div data-wr-stats></div>
    <section class="panel">
      <div class="row control wrap">
        <select class="select" data-wr-bucket aria-label="研究名单">
          ${Object.entries(lists).map(([key,label])=>`<option value="${key}">${label}</option>`).join('')}
        </select>
        <div class="btns" role="group" aria-label="筛选结果" data-wr-filters></div>
        <label class="search"><input type="search" maxlength="64" aria-label="搜索往期记录" placeholder="名称、代码或入选日期"></label>
      </div>
      <div data-wr-table></div>
    </section>`
  const get=key=>el.querySelector('[data-wr-'+key+']')
  const stats=get('stats'),table=get('table'),input=el.querySelector('input')
  const listSelect=get('bucket'),originSelect=get('origin')
  if(trendSymbol){
    listSelect.value=bucket='trend'
    input.value=trendSymbol
  }
  if(state){
    listSelect.value=bucket=state.bucket
    originSelect.value=origin=state.origin
    preferredOrigin=state.preferredOrigin
    input.value=state.query
    outcome=state.outcome
    page=state.page
    dynamic=state.dynamic&&canTrack
  }
  function controls(){
    get('dynamic').textContent=dynamic?'返回历史统计':'往期八只动态'
    listSelect.hidden=originSelect.hidden=dynamic
    originSelect.disabled=bucket==='lead'
    get('filters').innerHTML=Object.entries(dynamic?liveFilters:filters).map(([key,text])=>
      `<button type="button" class="ch ${outcome===key?'on':''}" aria-pressed="${outcome===key}" data-wr-result="${key}">${text}</button>`
    ).join('')
  }
  function summary(data){
    const {weeks,hit_weeks,n,before,risk,neither,pending,unavailable_weeks,conflict_weeks}=data.summary
    const cards=[
      ['到期观察周',weeks+' 周',lists[bucket]+' · 到期 '+n+' 条',''],
      ['至少一只先涨 50%',weeks?swingRate(hit_weeks/weeks):'—',hit_weeks+' / '+weeks+' 周','teal'],
      ['先涨 50%',before+' 条',n?'占标的次数 '+swingRate(before/n):'暂无到期记录','red'],
      ['先跌 20%',risk+' 条','另有 '+neither+' 条均未触及','green']
    ]
    const notice=origin==='archive'?`<div class="hint mb">
      ${bucket==='lead'?'背离与轮动仅核对已归档的历史名单。':''}
      ${unavailable_weeks?'有 '+unavailable_weeks+' 周资料不足，其中 '+conflict_weeks+' 周存在多个版本，已排除。':''}
      回看使用当前数据重建当周，可能与归档存在差异。</div>`:''
    stats.innerHTML=`<div class="panel pad grid g4 deskStats">
      ${cards.map(([key,value,caption,color])=>`<div><div class="sm">${key}</div>
        <div class="big mvalue ${color}">${value}</div><div class="sm">${caption}</div></div>`).join('')}
      </div>
      <p class="quiet md mt mb">${data.since?data.since+' 至 ':''}${day}　·　按入选后 26 个完成周的周收判断先后。
        ${pending} 条未到期。周命中率不代表交易收益。</p>${notice}`
  }
  function draw(head,rows,total){
    if(!rows.length){
      table.innerHTML='<div class="empty" role="status">'+(dynamic||input.value.trim()||outcome!=='all'?
        '没有符合条件的记录。':origin==='archive'?'暂无可核对的归档，请检查周线归档任务。':'暂无入选记录。')+'</div>'
      return
    }
    const pages=Math.ceil(total/size)
    table.innerHTML=`<div class="scroll"><table><thead><tr>
      ${head.map((title,i)=>`<th class="${i?'':'left'}">${title}</th>`).join('')}
      </tr></thead><tbody>${rows.join('')}</tbody></table></div>
      <div class="row control cuttop wrap"><span class="sm" role="status">共 ${total} 条记录</span>
        <form class="flex wrap"><button type="button" class="btn" data-wr-page="${page-1}" ${page===1?'disabled':''}>上一页</button>
          ${pages>1?`<input type="number" class="select" aria-label="页码" inputmode="numeric" data-wr-jump
            min="1" max="${pages}" required value="${page}" style="width:5.5em;padding-inline:6px">
            <span class="secondary md">/ ${pages}</span><button type="submit" class="btn">跳转</button>`:
            '<span class="secondary md">1 / 1</span>'}
          <button type="button" class="btn" data-wr-page="${page+1}" ${page>=pages?'disabled':''}>下一页</button>
        </form>
      </div>`
  }
  function stockCell(name,symbol,date){
    return `<td class="left"><button type="button" data-wr-day="${date}" data-wr-code="${symbol}"
      title="回看 ${date} 的周线和入选依据"><b>${esc(name||symbol)}</b></button><small>${symbol}</small></td>`
  }
  function record(r){
    const [result,color]=results[r.outcome]
    return `<tr>${stockCell(r.name,r.symbol,r.day)}
      <td>${r.day}${r.revision?`<small title="${esc(r.revision)}">版本 ${esc(r.revision.slice(0,8))}</small>`:''}</td>
      <td><span class="pill ${color}">${result}</span></td>
      <td>${r.rank??'—'}</td><td>${money(r.base)}</td><td>${r.through??'观察中'}</td>
      <td>${r.up_day??'—'}</td><td>${r.down_day??'—'}</td><td>${r.missing??'—'}</td></tr>`
  }
  function live(){
    const query=input.value.trim().toLowerCase()
    const group=t=>({breakout:'strong',confirmed:'weak',lost:'weak'}[swStatus(t)]||swStatus(t))
    const rows=swHistory(model).prior.filter(t=>
      (outcome==='all'||group(t)===outcome)&&[t.name,t.symbol,t.entry.day].some(x=>x.toLowerCase().includes(query)))
    stats.innerHTML='<div class="hint mb">往期动态跟踪独立八只中近 13 周入选的股票，以及更早入选后重新走强的股票。累计涨跌从最近一次入选周收算起。点击股票回看入选当周。</div>'
    draw(['标的','最近入选','当前状态','入选以来','入选周收','原突破位','近 13 周','本周收盘'],rows.slice((page-1)*size,page*size).map(t=>{
      const change=swingGap(t.last.close,t.entry.close)
      return `<tr>${stockCell(t.name,t.symbol,t.entry.day)}<td>${t.entry.day}</td>
        <td><span class="pill ${group(t)==='weak'?'amber':group(t)==='strong'?'teal':''}">${swLabel(t)}</span></td>
        <td class="${change>0?'red':change<0?'green':''}">${pct(change)}</td>
        <td>${money(t.entry.close)}</td><td>${money(t.entry.h4)}</td>
        <td><span class="tiny">${swingSpark(t)}</span></td><td>${money(t.last.close)}</td></tr>`
    }),rows.length)
  }
  function valid(data){
    const s=data?.summary,count=n=>Number.isSafeInteger(n)&&n>=0
    if(data?.day!==day||data.bucket!==bucket||data.origin!==origin||data.page!==page||data.size!==size||
      (data.since!=null&&(!swingValidDay(data.since)||data.since>day))||
      !count(data.total)||!Array.isArray(data.rows)||data.rows.length>size||
      !s||![s.weeks,s.hit_weeks,s.n,s.before,s.risk,s.neither,s.pending,s.unavailable_weeks,s.conflict_weeks].every(count)||
      s.hit_weeks>s.weeks||s.before+s.risk+s.neither!==s.n)return false
    return data.rows.every(r=>{
      if(!swingValidDay(r?.day)||r.day>day||!swingCode(r.symbol)||!Object.hasOwn(results,r.outcome)||
        (outcome==='mature'?r.outcome==='pending':outcome!=='all'&&r.outcome!==outcome)||
        !swingRank(r.rank)||!Number.isFinite(r.base)||r.base<=0||
        (r.revision!=null&&typeof r.revision!=='string'))return false
      if(r.outcome==='pending')return r.up_day==null&&r.down_day==null&&r.through==null&&r.missing==null
      return swingValidDay(r.through)&&r.through>r.day&&r.through<=day&&count(r.missing)&&r.missing<=26&&
        [r.up_day,r.down_day].every(d=>d==null||swingValidDay(d)&&d>r.day&&d<=r.through)
    })
  }
  async function load(debounce=false){
    clearTimeout(timer)
    request?.abort()
    onState?.({bucket,origin,preferredOrigin,query:input.value,outcome,page,dynamic})
    if(dynamic){live();onDraw?.();return}
    if(debounce){
      timer=setTimeout(()=>load(),240)
      return
    }
    const controller=new AbortController()
    request=controller
    const params=new URLSearchParams({as_of:friday(day),bucket,origin,outcome,q:input.value.trim(),page,size})
    table.innerHTML='<div class="empty" role="status">正在核对历史名单与周收，首次计算可能需要几十秒…</div>'
    try{
      const data=await ctx.api.extensionRequest('research.weekly-desk','review?'+params,
        {timeoutMs:120000,quiet:true,signal:controller.signal})
      if(controller.signal.aborted)return
      if(!valid(data))throw Error('周线记录不一致')
      summary(data)
      draw(['标的','入选周','结果','顺位','当周收盘','26 周截止','首次 +50%','首次 −20%','缺价周数'],
        data.rows.map(record),data.total)
      onDraw?.()
    }catch(error){
      if(controller.signal.aborted)return
      const reason=[401,403].includes(error?.status)?'请检查登录状态和访问权限。':'请核对完整交易周、历史行情和归档。'
      table.innerHTML=`<div class="empty" role="alert">暂时无法复核。${reason} <button type="button" class="btn" data-wr-retry>重试</button></div>`
    }
  }
  function reset(){
    outcome='all'
    page=1
    stats.replaceChildren()
    controls()
    load()
  }
  function click(e){
    const button=e.target.closest('button')
    if(!button||button.disabled)return
    const d=button.dataset
    if(d.wrDay)onDay(d.wrDay,d.wrCode)
    else if(d.wrHelp!=null){
      const method=get('method')
      method.hidden=!method.hidden
      button.setAttribute('aria-expanded',String(!method.hidden))
    }else if(d.wrDynamic!=null&&canTrack){dynamic=!dynamic;reset()}
    else if(d.wrRetry!=null)load()
    else if(d.wrPage){page=Number(d.wrPage);load()}
    else if(d.wrResult){outcome=d.wrResult;page=1;controls();load()}
  }
  function change(e){
    if(e.target===originSelect)preferredOrigin=originSelect.value
    bucket=listSelect.value
    origin=bucket==='lead'?'archive':preferredOrigin
    originSelect.value=origin
    reset()
  }
  function jump(e){
    e.preventDefault()
    const target=get('jump')
    if(!target?.checkValidity()||page===target.valueAsNumber)return
    page=target.valueAsNumber
    load()
  }
  function search(e){
    if(e.isComposing||e.type==='keydown'&&e.key!=='Enter')return
    page=1
    load(e.type==='input')
  }
  function dispose(){
    if(disposed)return
    disposed=true
    clearTimeout(timer)
    request?.abort()
    signal?.removeEventListener('abort',dispose)
    el.removeEventListener('click',click)
    table.removeEventListener('submit',jump)
    listSelect.removeEventListener('change',change)
    originSelect.removeEventListener('change',change)
    input.removeEventListener('input',search)
    input.removeEventListener('keydown',search)
    if(el.contains(input))el.replaceChildren()
  }
  el.addEventListener('click',click)
  table.addEventListener('submit',jump)
  listSelect.addEventListener('change',change)
  originSelect.addEventListener('change',change)
  input.addEventListener('input',search)
  input.addEventListener('keydown',search)
  signal?.addEventListener('abort',dispose,{once:true})
  controls()
  load()
  return dispose
}
