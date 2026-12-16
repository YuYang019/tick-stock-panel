// Snapshot selection, review, and handoff each keep the original observation date.
const leadModes={stocks:'个股交集',both:'行业交集',divergence:'行业背离',rotation:'行业轮动',strength:'行业强度对照'}
const turnoverText=x=>Number.isFinite(x)?(x>=1e8?(x/1e8).toFixed(2)+' 亿元':(x/1e4).toFixed(1)+' 万元'):'—'
const leadShare=x=>Number.isFinite(x)?(x*100).toFixed(3)+'%':'—'
const leadPoints=x=>Number.isFinite(x)?(x>0?'+':'')+(100*x).toFixed(2)+' 个百分点':'—'
const leadLines={fixed_c4:'原周收高',fixed_h4:'原盘中高',rolling_c4:'滚动周收高',rolling_h4:'滚动盘中高'}
function leadList(board,mode){
  if(mode==='stocks')return board.stocks?.items||[]
  if(mode==='strength')return board.strength||[]
  return (board.items||[]).filter(x=>x.route===mode||x.route==='both').slice(0,3)
}
function leadPhase(item,day){
  const p=item.phase_v1
  if(!p)return null
  if(typeof phaseForRoute==='function')return phaseForRoute(p,day,null)
  return typeof phasePublic==='function'?phasePublic(p,day):null
}
function leadRows(items,day,hide=false){
  return items.map((item,i)=>{
    const p=leadPhase(item,day)
    const risk=Number.isFinite(p?.prior_runup)?p.prior_runup>=1-1e-12:null
    return {item,rank:item.rank??i+1,risk}
  }).filter(row=>!hide||row.risk!==true)
}
function leadTask(report,item,mode){
  const b=report.lead,stock=mode==='stocks'
  if(b.day!==report.day||(stock&&b.stocks?.day!==b.day)||item.low2_day>=b.day||
    (item.low1_day&&item.low1_day>=item.low2_day))throw Error('观察日期冲突')
  const observation=pickFacts(item,'name symbol industry code n close m10 m24 rps high gap avg_amount4 r13 prior_excess13 excess4 prior_share4 share4 low1_day low2_day price_change rs_change rs_divergence rotation')
  if(stock&&item.phase_v1&&typeof phasePublic==='function'){
    const phase=leadPhase(item,b.day)
    if(!phase)throw Error('阶段日期冲突')
    observation.rank=Number.isSafeInteger(item.rank)?item.rank:null
    observation.phase_v1=phase
  }
  return {
    schema:'weekly-desk.lead.v1',mode,
    ...pickFacts(report,'day available_at review_after revision price_basis source'),
    rule:stock?b.stocks.rule:b.rule,
    benchmark:stock?'中证全指 000985':'当周股票池归一价格中位数',
    observation,
    definitions:'观察周收盘未超过前四周最高周收。背离用信号周之前相邻两段各六周的最低周收，两低点间隔至少两周，后低不高于前低且价格与基准之比抬升。轮动要求四周前行业十三周未跑赢市场、本期四周跑赢、四周平均成交额占比提升。收益和占比用小数，gap 为回到原周收高所需涨幅，avg_amount4 为近四周周均成交额，单位元。',
    review:observation.phase_v1?'分别固定入选前四周最高周收和盘中最高价，按周收确认。记录后四周首次越过、越过后四周内是否失守，另列滚动线。13 周回报从入选日和各线首次越过日分别起算。':'四周内核查首次超过原周收高和滚动周收高的日期，保留失败及缺失。检查十三周相对表现与下行。',
    questions:['仅用截至观察日可核验的公开资料，列出原始出处和发布日期。价格变动后才公开的消息须注明时间。','列出支持和反对新一轮扩散的证据，找出最强反证和下次验证条件。比较同涨幅或同前高距离的对象，区分市场反弹与独立走强。','成交占比不等于净买入。仅供研究，不下单。']
  }
}
function leadText(t){
  const x=t.observation,p=x.phase_v1
  const percent=v=>Number.isFinite(v)?(100*v).toFixed(2)+'%':'—'
  return [
    `# 突破前观察 · ${x.name} ${x.symbol||x.code} · ${t.day}`,
    `${leadModes[t.mode]} · ${x.industry||t.source} · ${t.rule} · ${t.price_basis} · ${t.benchmark}`,
    `13 周涨幅 ${pct(x.r13)}，回到原周收高需 ${pct(x.gap)}。`+(t.mode==='stocks'?`周收 ${money(x.close)}，原周收高 ${money(x.high)}。近四周周均成交额 ${turnoverText(x.avg_amount4)}。`:''),
    p?`原名单第 ${x.rank??'—'} 位。前四周收盘高 ${money(p.c4)}，盘中高 ${money(p.h4)}，当周最高 ${money(p.week_high)}。前期涨幅 ${percent(p.prior_runup)}，13 周波动 ${percent(p.sigma13)}。`:'',
    `比较 ${x.low1_day||'—'} 和 ${x.low2_day||'—'}，低点变化 ${pct(x.price_change)}，相对强度变化 ${pct(x.rs_change)}。`,
    `四周前行业 13 周超额 ${leadPoints(x.prior_excess13)}，最近四周超额 ${leadPoints(x.excess4)}，行业成交占比 ${leadShare(x.prior_share4)} → ${leadShare(x.share4)}。`,
    t.definitions,t.review,`观察截止 ${t.day}，下次复核 ${t.review_after||'下一完整交易周'}。`,...t.questions,`记录摘要 SHA-256　${t.revision}`
  ].filter(Boolean).join('\n')
}

function leadLineStatus(line){
  return ({pending:'未到期',unknown:'缺数',miss:'未越过',crossed:'已越过，待复核',lost:'收复失守',held:'越过后守住四周'})[line?.state]||'缺数'
}
function leadAfter(value,state){
  if(state==='pending')return '未到期'
  if(state==='miss')return '未越过'
  return state==='ready'&&Number.isFinite(value)?pct(value):'缺数'
}
function leadTrack(track,age){
  const origin=age>=13?`入选后 13 周 ${leadAfter(track.origin_return13,track.origin_return13_state)} ${esc(track.origin_return13_day||'')} · `:''
  const details=Object.entries(leadLines).map(([key,label])=>{
    const l=track[key],next=l?.next_test
    const hit=l?.hit?` · ${esc(l.hit)} 周收 ${money(l.hit_close)} 越过`:''
    const lost=l?.lost?` · ${esc(l.lost)} 周收 ${money(l.lost_close)} 回到线下`:''
    const after=l?.hit?` · 越线后 13 周 ${leadAfter(l.return13,l.return13_state)} ${esc(l.return13_day||'')}`:''
    const check=next?`<small>${esc(next.day)} 次周低点 ${money(next.low)}，周收 ${money(next.close)}，日均量为越线周的 ${money(next.volume_ratio)} 倍。${next.held&&next.shrinking?'缩量回踩守住':next.held?'触线后收在线上':next.held===false?'未满足回踩守线条件':'回踩资料不足'}</small>`:''
    return `<div><b>${label} ${money(l?.line)}</b> · ${esc(leadLineStatus(l))}${hit}${lost}${after}${check}</div>`
  })
  return `<div class="note">${origin}复核周收 ${money(track.close)}${details.join('')}</div>`
}
function leadComparison(c,age){
  if(!c?.all||!c?.skip_run)return ''
  const cells=(label,field)=>`<span>${label}</span><b>${field(c.all)}</b><b>${field(c.skip_run)}</b>`
  const num=n=>Number.isFinite(n)?n:'—'
  const hits=line=>line?num(line.hits)+' / '+num(line.known):'—'
  return `<div class="lead-compare">
    <small>入选后 ${age} 周</small><b>全量</b><b>跳过前期翻倍</b>
    ${cells('有效 / 原名单',s=>num(s.valid)+' / '+num(s.n))}
    ${cells('涨幅中位数',s=>pct(s.median))}
    ${cells('最差周收均值',s=>pct(s.worst))}
    ${cells('原周收高 · 越过 / 可判',s=>hits(s.fixed_c4))}
    ${cells('原盘中高 · 越过 / 可判',s=>hits(s.fixed_h4))}
  </div>
  <small>跳过 ${num(c.omitted)} 只，其中 ${num(c.missed_winners)} 只上涨。位置未知 ${num(c.unknown)} 只保留，不补位。仅作名单比较，未模拟交易。</small>
  <details><summary>查看滚动对照与样本覆盖</summary><div class="lead-compare">
    <small>入选后 ${age} 周</small><b>全量</b><b>跳过前期翻倍</b>
    ${cells('上涨 / 缺价',s=>num(s.winners)+' / '+num(s.missing))}
    ${cells('路径完整',s=>num(s.worst_valid))}
    ${cells('滚动周收高 · 越过 / 可判',s=>hits(s.rolling_c4))}
    ${cells('滚动盘中高 · 越过 / 可判',s=>hits(s.rolling_h4))}
    ${age===17?Object.entries(leadLines).map(([k,label])=>cells(label+'后 13 周均值 / 样本',s=>pct(s[k]?.return13_mean)+' / '+num(s[k]?.return13_n))).join(''):''}
  </div><small>最差周收相对入选周收盘计算，包含起点，只统计路径完整的样本。首次越线日期缺失或仍在观察期时，暂不计入可判分母。</small></details>`
}
function leadDatesMatch(track,origin,age,day){
  if(!track)return true
  if(track.as_of!==day||track.origin!==origin||track.age!==age)return false
  const inside=d=>!d||(d>origin&&d<=day)
  return inside(track.origin_return13_day)&&Object.keys(leadLines).every(k=>{
    const line=track[k]
    return [line?.hit,line?.lost,line?.next_test?.day,line?.return13_day].every(inside)
  })
}
function leadHistory(old,mode,age,day){
  const stock=mode==='stocks',list=stock?old?.stocks?.items:old?.[mode]
  if(!Array.isArray(list))return '<small>历史数据不足，暂不能复核。</small>'
  if(!list.length)return '<small>当周无匹配对象。</small>'
  if(old.day>=day||(stock&&list.some(r=>!leadDatesMatch(r.track_v1,old.day,age,day))))
    return '<small>复核日期不符，请重新扫描。</small>'
  const expanded=stock&&list.some(r=>r.track_v1)
  const comparison=stock?leadComparison(old.stocks.comparison_v1,age):''
  const title=expanded&&age===17?['原周收高后','原盘中高后','入选后']:
    age>=13?['期末涨幅','相对市场','最差周收']:expanded?['原周收高','原盘中高','区间涨幅']:['原周收高','滚动周收高','四周变化']
  const rows=list.map((r,i)=>{
    const tr=stock?r.track_v1:null
    const name=`${esc(r.rank??i+1)}　${esc(r.name||r.symbol||r.code)}`
    const status=line=>line?.hit?esc(line.hit)+'<small>'+esc(leadLineStatus(line))+'</small>':esc(leadLineStatus(line))
    const legacy=[r.fixed?esc(r.fixed):r.fixed_known?'未越过':'缺数',r.crossed?esc(r.crossed):r.result==='miss'?'未越过':'缺数',pct(r.move)]
    const after=l=>leadAfter(l?.return13,l?.return13_state)
    const cells=expanded&&age===17?[after(tr?.fixed_c4),after(tr?.fixed_h4),leadAfter(tr?.origin_return13,tr?.origin_return13_state)]:
      age>=13?[pct(r.move),leadPoints(r.excess),pct(r.worst)]:
      expanded?[status(tr?.fixed_c4),status(tr?.fixed_h4),pct(r.move)]:legacy
    const row=`<b>${name}${stock&&r.skip_run?'<small>前期翻倍</small>':''}</b>${cells.map(c=>'<span>'+c+'</span>').join('')}`
    if(!tr)return `<div class="lead-result">${row}</div>`
    const phase=leadPhase(r,old.day)
    return `<details><summary class="lead-result">${row}</summary>${leadTrack(tr,age)}
      ${phase&&typeof phaseDetail==='function'?phaseDetail(phase):''}</details>`
  })
  return `${comparison}<div class="lead-result columns"><span>原名单</span>${title.map(t=>'<span>'+t+'</span>').join('')}</div>
    <div class="lead-scroll">${rows.join('')}</div>`
}
function mountLead(el,ctx,report){
  const board=report.lead
  if(!board||board.day!==report.day){
    el.textContent='该截面缺少连续 13 周的行业观察，暂不列出名单。'
    return
  }
  const find=id=>el.querySelector('#'+id)
  let mode='stocks',selected,release,age=4,hide=false
  function render(){
    release?.();release=null
    const stock=mode==='stocks',s=board.stocks
    const all=leadList(board,mode), rows=leadRows(all,board.day,stock&&hide)
    const active=rows.find(row=>row.item===selected)||rows[0],x=active?.item
    selected=x
    const phase=stock&&x&&leadPhase(x,board.day)
    const tabs=[[4,'四周突破',board.review],[13,'十三周结果',board.quarter]]
    if(stock)tabs.unshift(...[[1,'次周复核',board.prior],[2,'第 2 周',board.second],[3,'第 3 周',board.third]].filter(t=>t[2]))
    if(stock&&board.mature)tabs.push([17,'越线后 13 周',board.mature])
    if(!tabs.some(([n])=>n===age))age=4
    const old=tabs.find(([n])=>n===age)[2]
    const n=stock?s?.counts?.both:mode==='strength'?board.eligible:(board.counts?.both||0)+(mode==='both'?0:board.counts?.[mode]||0)
    const caption=stock?(s?`${s.counts?.strength??'—'} 只未突破 · ${s.counts?.divergence??'—'} 只背离 · ${s.counts?.rotation??'—'} 只行业轮动 · 交集 ${n??'—'} 只，按 13 周涨幅取前十`:'中证全指或 14 周价格不完整，个股交集暂停。'):`${board.eligible??'—'} 个未突破行业 · ${mode==='strength'?'按 13 周涨幅':n+' 个符合，按四周超额'}取前三`
    const fact=(title,val,hint)=>`<div><small>${title}</small><b>${val}</b><small>${hint}</small></div>`
    const filter=stock&&all.some(r=>leadPhase(r,board.day))
    const dual=stock&&old?.stocks?.items?.some(r=>r.track_v1)
    el.innerHTML=`<style>
      #leadBoard .lead-scroll{max-height:330px;overflow:auto}
      #leadBoard summary{cursor:pointer}
      #leadBoard summary.lead-result b:before{content:'▸ ';color:var(--brand)}
      #leadBoard details[open]>summary.lead-result b:before{content:'▾ '}
      #leadBoard .lead-compare{display:grid;grid-template-columns:1.4fr 1fr 1fr;gap:3px 6px;margin:8px 0;padding:10px;background:var(--wash);font-size:13px;font-variant-numeric:tabular-nums}
      #leadBoard .lead-compare b{text-align:right}
      #leadBoard .lead-caption{grid-column:1/-1;opacity:.9}
      #leadBoard .lead-compare+small{margin-bottom:12px}
    </style>
    <div class="fields" style="margin:14px 0 8px">${Object.entries(leadModes).map(([k,v])=>`<button data-lead="${k}" class="${mode===k?'on':''}" aria-pressed="${mode===k}">${v}</button>`).join('')}</div>
    <small>${esc(caption)}。观察名单不触发交易。${report.archived?'':'本次没有写入本地存档。'}</small>
    ${filter?`<div class="fields"><label><input type="checkbox" id="leadSkip" ${hide?'checked':''}> 隐藏前期翻倍</label>
      <small role="status">本期原名单 ${all.length} 只，隐藏 ${all.length-rows.length} 只。位置未知保留，不递补。</small></div>`:''}
    <div class="body" style="margin:10px 0">
      <div style="max-height:300px;overflow:auto">${rows.map(({item:r,rank,risk},i)=>`<button data-pick="${i}" class="item ${x===r?'on':''}" aria-pressed="${x===r}">
        <b>${esc(rank)}　${esc(r.name||r.symbol||r.code)}</b><span>${pct(r.r13)}</span>
        <small>${esc(stock?r.industry:r.n+' 只成分')}</small><small style="text-align:right">距周收高 ${pct(r.gap)}</small>
        ${filter?`<small class="lead-caption">${risk?'前期翻倍':risk===null?'前期位置未知':'前期涨幅 '+pct(r.phase_v1?.prior_runup)}</small>`:''}
      </button>`).join('')}</div>
      <section class="card">${!x?(stock&&!s?'请核对 000985 的周末收盘。':all.length?'本期原名单已全部隐藏。取消“隐藏前期翻倍”可恢复。':'本周没有满足条件的对象，保留空名单。'):`
      <div class="heading"><b>${esc(x.name)}　${esc(x.symbol||x.code)} · ${esc(x.industry||'申万三级')}</b>
      <div class="fields"><button id="leadExport">交给金融 Agent</button>
      ${stock?'<button id="leadRisk">查看退出条件</button>':''}
      ${stock&&ctx.ui?.openStockPreview?'<button id="leadChart">当前行情 ↗</button>':''}</div></div>
      ${phase?`<p class="terms">原第 ${esc(active.rank)} 位 · 个股背离与行业轮动 · ${typeof phaseSummary==='function'?phaseSummary(phase):''}</p>`:''}
      <div class="change-market compact-stats">
        ${fact('回到原周收高还需',pct(x.gap),stock?'周收 '+money(x.close)+' / 周收高 '+money(x.high):'13 周涨幅 '+pct(x.r13))}
        ${fact('价格低点变化',pct(x.price_change),esc(x.low1_day||'—')+' → '+esc(x.low2_day||'—'))}
        ${fact('低点相对强度变化',pct(x.rs_change),stock?'相对中证全指':'相对市场中位路径')}
        ${fact('行业成交占比',leadShare(x.share4),'前四周 '+leadShare(x.prior_share4))}
      </div>
      ${phase&&typeof phaseDetail==='function'?phaseDetail(phase):''}
      <p class="terms">行业四周前的 13 周超额为 ${leadPoints(x.prior_excess13)}，最近四周超额为 ${leadPoints(x.excess4)}。</p>
      ${stock?`<p class="terms">近四周周均成交额 ${turnoverText(x.avg_amount4)}。开盘可成交数量仍需核实。</p>`:''}
      <small>${stock?'个股背离叠加行业轮动，行业本身可以已突破。按相似涨幅比较，未验证稳定的 13 周超额。':'匹配距前高相近的行业后，交集的突破优势不明确。'} 成交占比上升不能确认资金净流入。</small>
      <div id="leadPath"></div><div id="leadHandoff"></div>`}</section></div>
      <div class="heading"><div class="fields">
        ${tabs.map(([n,title])=>`<button data-history="${n}" class="${age===n?'on':''}" aria-pressed="${age===n}">${title}</button>`).join('')}
        <b>原名单 · ${esc(old?.day||'—')}</b></div>
        <small>${age===17?'取 17 周前的名单，对比首次越线后与入选后各 13 周的涨幅':age===13?'同期市场中位涨幅 '+pct(old?.market)+' · 最差周收相对起点，含起点':dual?'首次周收越过原压力位 · 展开查看滚动线与回落日期':'分别检查首次超过原周收高和滚动周收高的日期'}</small></div>
      ${leadHistory(old,mode,age,board.day)}
      <details><summary>筛选方法和复核限制</summary>
      <p>个股以中证全指为基准。行业价格用当周成分各自归一到观察周的周收中位数，和市场同口径比较。比较本周之前相邻两个六周区间的最低周收，间隔至少两周，后低不高于前低且相对强度抬升，记为背离。轮动要求四周前行业十三周未胜市场、近四周跑赢且成交占比四周均值升高。单条件包含交集。每周使用当时上市的非 ST 股票。</p>
      ${dual?'<p>入选前四周的最高周收、盘中最高价各自固定。入选后四周内周收严格越过才记录首次日期，其后四周内周收若回到原线或以下则记录失守。滚动线使用当周以前四周，旧高移出也可能触发。前期翻倍只影响可选展示，历史保留完整原名单。</p>':''}
      <p>复核按本地当前归档重建原截面，固定当时成分，随后不换股。突破前出现缺数则不确认。相对市场为期末涨幅减去同期起始股票池涨幅中位数。变化从观察周收盘起算，未计交易费用。实际当时数据可能有修订。${esc(report.revision)}</p></details>`
    for(const b of el.querySelectorAll('[data-lead]'))b.onclick=()=>{mode=b.dataset.lead;selected=null;render()}
    for(const b of el.querySelectorAll('[data-pick]'))b.onclick=()=>{
      selected=rows[+b.dataset.pick].item
      render()
      const target=el.querySelector('[data-pick="'+b.dataset.pick+'"]')
      target.focus({preventScroll:true});target.scrollIntoView({block:'nearest'})
    }
    for(const b of el.querySelectorAll('[data-history]'))b.onclick=()=>{
      age=+b.dataset.history;render()
      el.querySelector('[data-history="'+age+'"]').focus({preventScroll:true})
    }
    if(find('leadSkip'))find('leadSkip').onchange=e=>{
      hide=e.target.checked;render();find('leadSkip').focus({preventScroll:true})
    }
    if(!x)return
    find('leadExport').onclick=()=>{
      const slot=find('leadHandoff')
      try{
        const t=leadTask(report,x,mode)
        showHandoff(slot,t,leadText(t),x.name,(x.symbol||x.code)+'-'+mode)
      }catch{slot.textContent='观察日期冲突，请重新扫描。'}
    }
    if(find('leadRisk'))find('leadRisk').onclick=()=>{
      if(release){release();release=null}
      else release=mountRiskReview(find('leadPath'),ctx,{symbol:x.symbol,name:x.name,weekDay:board.day,asOf:friday(board.day)})
    }
    if(find('leadChart'))find('leadChart').onclick=()=>ctx.ui.openStockPreview({symbol:x.symbol,name:x.name,navList:rows.map(({item:{symbol,name}})=>({symbol,name}))})
  }
  render()
  return ()=>release?.()
}
