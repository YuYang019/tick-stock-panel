// Research notes live in the current browser. The public task is read-only.
const drKey='weekly-desk.research.v1'
const drModes={auto:'按行情选题',discover:'首次发现',entry:'参与前复核',conviction:'提高投入前',risk:'转弱复核',profit:'高位复核',reentry:'重新走强',compare:'同业与持仓比较',update:'跟踪更新'}
const drTitles={auto:'按当前行情研究',compare:'哪家公司更值得占用持仓名额？',discover:'这次走强，值得花时间深研吗？',entry:'突破有没有基本面支持？',conviction:'凭什么提高确信度？',risk:'投资逻辑是否受损？',profit:'盈利兑现能否支撑当前预期？',reentry:'原来的风险消除了吗？',update:'哪些新证据改变了判断？'}
function drScenario(ui,s,k){
  const x=s.insights?.rows[k]
  if(!x)return 'discover'
  if(x.research_mode==='risk'||x.research_mode==='profit')return x.research_mode
  if(ui.activeRounds?.has(k)&&(x.signals.includes('recover')||x.signals.includes('retry')||s.stocks[k].trend_rank))return 'reentry'
  if(s.stocks[k].trend_rank)return 'entry'
  return x.research_mode||'discover'
}
function drDate(d){
  return typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d
}
function drText(x,max=700,optional=false){
  if(optional&&x==null)return ''
  if(typeof x!=='string'||(!optional&&!x.trim())||x.length>max)throw Error('请检查回传模板中的文字、必填项与长度')
  return x.trim()
}
function drSource(x,until){
  const title=drText(x?.title,240),url=drText(x.url,1024),stamp=drText(x.published_at,40)
  let u
  try{u=new URL(url)}catch{throw Error('引用需要完整的原文链接')}
  if(!['https:','http:'].includes(u.protocol)||u.username||u.password)throw Error('仅接受公开网页链接')
  if(!drDate(stamp.slice(0,10))||!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?(Z|[+-]\d\d:\d\d)$/.test(stamp)||!Number.isFinite(Date.parse(stamp))||Date.parse(stamp)>Date.parse(until))throw Error('来源晚于任务截止时点，或未给出带时区的首次公开时间')
  return {title,url:u.href,published_at:stamp}
}
function drFinding(input,task){
  if(!task||input?.schema!=='weekly.finding.v1'||input.task_id!==task.task_id||input.as_of!==task.day)throw Error('任务编号或截止周不符，请使用对应研究任务回传')
  if((input.mode!=null&&input.mode!==task.mode)||(input.symbol!=null&&input.symbol!==task.symbol))throw Error('回传公司或研究目的不匹配')
  if(task.response_template&&input.conclusion===task.response_template.conclusion)throw Error('请用实际结论替换模板')
  if(!Array.isArray(input.findings)||input.findings.length!==task.symbols.length)throw Error('请逐一返回所有比较公司')
  const findings=task.symbols.map(symbol=>{
    const v=input.findings.find(x=>x?.symbol===symbol)
    if(!v||!['重点研究','继续跟踪','暂缓','待核实'].includes(v.priority))throw Error('股票代码或研究优先级不匹配')
    const template=task.response_template?.findings.find(x=>x.symbol===symbol)
    if(template&&['thesis','fact','counter','invalidate','next_check','missing'].some(k=>v[k]===template[k]))throw Error('请填写实际研究内容，不能保留模板占位文字')
    if(!Array.isArray(v.sources)||v.sources.length>15)throw Error('每只股票请列出 0 至 15 个原始出处')
    const sources=v.sources.map(x=>drSource(x,task.cutoff))
    const missing=drText(v.missing,700,true)
    if(!sources.length&&(v.priority!=='待核实'||!missing))throw Error('没有可信来源时只能标为待核实，并写清缺少什么')
    if(v.review_on!=null&&(!drDate(v.review_on)||v.review_on<=task.day))throw Error('复核日期应晚于观察周')
    const above=v.price_above??null,below=v.price_below??null
    if([above,below].some(p=>p!=null&&(!Number.isFinite(p)||p<=0))||above!=null&&below!=null&&above<=below)throw Error('请核对上下观察价，必须为正数且上限高于下限')
    return {symbol,priority:v.priority,narrative:nrFinding(v.narrative,sources),thesis:drText(v.thesis),fact:drText(v.fact),counter:drText(v.counter),invalidate:drText(v.invalidate),next_check:drText(v.next_check),sources,missing,review_on:v.review_on??null,price_above:above,price_below:below}
  })
  return {schema:input.schema,mode:task.mode,symbol:task.symbol,task_id:task.task_id,as_of:task.day,conclusion:drText(input.conclusion),findings}
}
function drStore(win){
  const uid=()=>Array.from(win.crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('')
  let state={records:[],sent:[],news:[]},blocked=false
  try{
    const raw=win.localStorage.getItem(drKey)
    if(raw){
      const v=JSON.parse(raw)
      // 5.15 and older could leave a preference object at the archive key.
      if(typeof v.bank==='boolean'&&typeof v.insurance==='boolean'&&Array.isArray(v.exclude)&&!('records' in v)){
        if(!win.localStorage.getItem(wdPreferenceKey))win.localStorage.setItem(wdPreferenceKey,raw)
      }else{
      if(!['records','sent','news'].every(k=>Array.isArray(v[k])))throw Error()
      for(const r of v.records){
        if(!drDate(r.task?.day)||!r.task.subjects.every(s=>swingCode(s.symbol)))throw Error()
        r.result=drFinding(r.result,r.task)
      }
      if(v.news.some(n=>!swingCode(n.symbol)||!drDate(n.day)||typeof n.note!=='string'))throw Error()
      state=v
      }
    }
  }catch{blocked=true}
  let remote=[],unavailable=false
  function sync(rows){
    unavailable=!Array.isArray(rows)
    remote=(rows||[]).map(r=>{
      if(!r.server||!/^[a-f0-9]{64}$/.test(r.id)||!drDate(r.task?.day)||!r.task.symbols.every(swingCode))throw Error('档案格式异常')
      return {...r,result:drFinding(r.result,r.task)}
    })
  }
  const merged=()=>[...state.records,...remote].sort((a,b)=>b.task.day.localeCompare(a.task.day)||b.when.localeCompare(a.when))
  function write(change){
    if(blocked)throw Error('浏览器存储不可用或档案损坏，请先备份并检查站点数据')
    const next={...state,...change}
    try{win.localStorage.setItem(drKey,JSON.stringify(next))}catch{throw Error('写入失败，原记录未改动。请检查浏览器存储权限和可用空间。')}
    state=next
  }
  function remember(t){
    write({sent:[t,...state.sent.filter(x=>x.task_id!==t.task_id)].slice(0,40)})
  }
  function save(t,result){
    const clean=drFinding(result,t)
    if(state.records.some(x=>JSON.stringify(x.result)===JSON.stringify(clean)))throw Error('该结论已保存，没有重复写入')
    const record={task:t,result:clean,when:new Date().toISOString(),id:uid()}
    write({records:[record,...state.records]})
  }
  function history(k,day){
    return merged().filter(r=>r.task.day<=day&&r.task.symbols.includes(k))
  }
  function following(day){
    const latest=new Map()
    for(const r of remote)if(r.task.day<=day)for(const k of r.task.symbols)if(!latest.has(k))latest.set(k,r.watch.includes(k))
    return [...new Set([...state.records.filter(r=>r.task.day<=day).flatMap(r=>r.task.symbols),...[...latest].filter(([,on])=>on).map(([k])=>k)])]
  }
  return {save,remember,history,sync,following,removed:id=>{remote=remote.filter(r=>r.id!==id)},
    get unavailable(){return unavailable},get blocked(){return blocked},get state(){return {...state,records:merged()}},
    forget:id=>write({records:state.records.filter(r=>r.id!==id)}),
    clear:()=>write({records:[],sent:[],news:[]}),
    note:(symbol,day,note)=>write({news:[{symbol,day,note:drText(note,240),id:uid()},...state.news]}),
    remove:id=>write({news:state.news.filter(x=>x.id!==id)})}
}
function drTriggers(store,r,s,k){
  const q=s.stocks[k],v=r.result.findings.find(x=>x.symbol===k),x=s.insights?.rows[k]
  const first=r.task.subjects.find(x=>x.symbol===k)
  const reasons=[]
  if(v.review_on&&v.review_on<=s.day)reasons.push('到复核日 '+v.review_on)
  const announced=s.drCalendar?.reports?.[k]
  if(announced&&announced>=r.task.day&&announced<s.day)reasons.push('财报披露 '+announced)
  for(const n of store.state.news)if(n.symbol===k&&n.day<=s.day&&n.day>r.task.day)reasons.push(n.note)
  if(q&&r.task.day<s.day){
    if(q.close>0&&v.price_below&&q.close<=v.price_below)reasons.push('周收触及下限 '+v.price_below)
    if(q.close>0&&v.price_above&&q.close>=v.price_above)reasons.push('周收达到 '+v.price_above)
    if(q.m10>0&&q.close>0&&first.close>0&&first.ma10>0&&(q.close>=q.m10)!==(first.close>=first.ma10))reasons.push(q.close<q.m10?'失守十周线':'收复十周线')
    if(x&&q.l3_name===first.industry&&x.peers>=5&&first.industry_total>=5){
      const change=x.above/x.peers-first.industry_above/first.industry_total
      if(Math.abs(change)>=.2)reasons.push('同行站上十周线占比'+(change>0?'上升':'回落')+Math.round(Math.abs(change)*100)+' 个百分点')
    }
  }
  return reasons
}
function drLookup(store,k,day){
  const rows=store.history(k,day)
  const one=r=>r?.result.findings.find(v=>v.symbol===k)
  return {rows,r:rows[0],v:one(rows[0]),old:one(rows[1])}
}
function drNotices(store,s){
  if(!store||!s?.stocks||!store.following(s.day).length)return ''
  const {btn,tag}=weeklyUI
  const symbols=new Set(store.following(s.day))
  const items=[]
  for(const k of symbols){
    const {r,v}=drLookup(store,k,s.day)
    const reasons=drTriggers(store,r,s,k)
    if(reasons.length)items.push(`<div class="dr-notice"><b>${esc(s.stocks[k]?.name||k)}</b>${tag(esc(reasons[0]),'amber')}<span>${esc(v.next_check)}</span>${btn('archive:'+k,'查看依据','next','link')}</div>`)
  }
  if(!items.length)return ''
  return items.slice(0,2).join('')+(items.length>2?btn('v:3','全部复核 '+items.length+' 只','next','link'):'')
}
function drCoverage(s){
  const all=Object.values(s.drCalendar?.coverage||{})
  return !all.length?'财报覆盖待核对':all.every(x=>x==='local')?'按本地财报披露日核对':all.some(x=>x==='local')?'财报只覆盖部分报表':'本地财报资料不足'
}
function drCard(ui,s,k,compact=false){
  const store=ui.library,{btn,tag}=weeklyUI
  const {r,v,old}=drLookup(store,k,s.day)
  const mode=drScenario(ui,s,k)
  const e=s.insights.rows[k]
  const lenses=(e.lenses||[]).map(id=>s.insights.methods?.[id]).filter(Boolean)
  const lens=lenses[0]
  const headline=esc(v?.thesis||lens?.question||drTitles[mode])
  const origin=r?tag(esc(v.priority),'blue'):tag(drModes[mode],'blue')
  const prior=old?'<small>上次 '+esc(old.priority)+' → 本次 '+esc(v.priority)+' · '+esc(r.task.day)+'</small>':''
  const source=r?'<small>'+(r.server?'Agent 档案':'本浏览器研究')+' · '+esc(r.task.day)+' · '+
    (v.sources.length?v.sources.length+' 条待核原文':'无可验证来源')+'</small>':''
  const support=esc(v?.fact||e.support?.slice(0,2).join('、')||e.weekly.stage)
  const risk=esc(v?.counter||e.counter?.find(t=>!t.includes('默认新增上限'))||
    (!e.complete?'部分行情缺失':'仅凭价格无法确认经营变化。'))
  const check=esc(v?.next_check||lens?.checks||(mode==='risk'?'查公告、订单变化和同业是否同步走弱':
    mode==='profit'?'核查利润兑现、产能扩张与估值预期':'核实收入来源、客户订单与现金回款'))
  const attention=lens?.reversal&&!v?'<small>留意是否出现「'+esc(lens.reversal)+'」</small>':''
  const clues=lenses.length?'<small>研究线索　'+lenses.map(l=>esc(l.name)).join(' · ')+'</small>':''
  const narrative=nrSummary(e.relative_windows,v?.narrative,old?.narrative)
  if(compact){
    const point=(label,body,tone='')=>'<div class="vw-point"><span class="'+tone+'">'+label+'</span><div>'+body+'</div></div>'
    return '<section class="dr-block vw-logic">'+
      vwBlock(v?'已记录的研究判断':'最值得核实的问题',origin,'<b class="dr-headline">'+headline+'</b>'+prior+clues+source)+
      vwBlock(v?'研究依据与反证':'行情能说明什么',esc(s.stocks[k].l3_name||''),point('支持',support)+point(v?'反证':'局限',risk,'amber'))+
      vwBlock('还需要外部核实','待查证','<p>'+check+'</p>'+attention)+narrative+'</section>'
  }
  return '<section class="dr-block"><div class="row wrap"><h3>投资逻辑</h3>'+origin+'</div>'+
    clues+'<b class="dr-headline">'+headline+'</b>'+prior+
    '<div><span>支持</span><div class="dr-excerpt">'+support+'</div></div>'+
    '<div><span>风险</span><div class="dr-excerpt">'+risk+'</div></div>'+
    '<div><span>再看</span><div class="dr-excerpt">'+check+'</div></div>'+attention+narrative+source+
    '<div class="flex wrap">'+btn('export',r?'更新研究':'发起深研','agent','link')+btn('contrast','对比持仓','list','link')+
    btn('archive:'+k,r?'对照历次判断':'研究档案','book','link')+'</div></section>'
}

function drSaveFile(doc,name,obj){
  const blob=new Blob([JSON.stringify(obj,null,2)],{type:'application/json'})
  const url=URL.createObjectURL(blob),a=doc.createElement('a')
  a.href=url;a.download=name+'.json';a.click()
  setTimeout(()=>URL.revokeObjectURL(url),2000)
}
function drValue(x,key,unit='倍'){
  const v=x.valuation?.[key]
  if(!Number.isFinite(v))return '—'
  if(key.startsWith('pe')&&v<0)return '亏损'
  return weeklyUI.num(v,2)+unit
}
function drPricing(x){
  return x.valuation?`总市值 ${drValue(x,'total_mv','亿')}，流通市值 ${drValue(x,'circ_mv','亿')}，PE (TTM) ${drValue(x,'pe_ttm')}，静态 PE ${drValue(x,'pe')}，PB ${drValue(x,'pb')}，PS (TTM) ${drValue(x,'ps_ttm')}`:'当日估值缺失，暂不反推隐含盈利'
}
function drDirection(x){
  const g=x.direction
  if(!g)return '同行覆盖不足，需另查产业证据。'
  const pct=n=>Number.isFinite(n)?(n*100).toFixed(1)+'%':'—'
  const track=g.event&&typeof mlSummary==='function'?' '+mlSummary(g):''
  return `${g.name} · 13 周涨幅中位数 ${pct(g.gain13)}，4 周 ${pct(g.gain4)}；剔除 13 周领涨股后 ${g.advancing}/${g.peers} 家近 4 周上涨。${g.down?`指数下跌时有 ${g.resilient}/${g.down} 周行业中位表现跑赢中证全指。`:'缺少指数下跌周对照。'}${track}`
}
function drPrompt(task){
  const {num,pct}=weeklyUI
  const facts=task.subjects.map(x=>[
    x.name+' '+x.symbol+' · '+(x.industry||'行业资料不足')+' · '+(x.concepts.join('、')||'无概念快照'),
    '观察日估值（不复权） · '+drPricing(x),drDirection(x),
    ...x.methods.map(m=>'候选研究方法 '+m.name+'。'+m.question+m.checks+'。估值思路　'+m.valuation+'。检验反面情形　'+m.reversal+'。'),
    '周收 '+num(x.close)+'，十周线 '+num(x.ma10)+'，二十周线 '+num(x.ma20)+'，前四周最高 '+num(x.prior_high)+'。13 周涨幅 '+pct(x.gain13,2)+'，相对强度 '+num(x.rps,1)+'，周量比 '+num(x.volume_ratio)+'。',
    '周线 '+x.weekly+'，截至周收的日线 '+x.daily_at_week_close+'。支持证据 '+(x.support.join('、')||'未识别')+'。反证及限制 '+(nrLimits(x).join('、')||'未识别，仍须查证')+'。',
    ...(x.weekly_position?.zone?['距十周线 '+pct(x.weekly_position.gap,1)+'，'+x.weekly_position.zone+'。'+(x.weekly_position.pair?'连续两周阳线实体至少7%。':'')+(x.weekly_position.upper?'放量长上影。':'')]:[]),
    ...(x.companions?.peers?.length?['跨行业同伴（此前13周扣除行业中位数后的相关系数） '+x.companions.peers.map(p=>(p.name||p.symbol)+' '+p.symbol+' '+(p.industry||'')+' '+num(p.correlation,2)).join('、')+'。联动原因待查。']:[]),
    ...(x.breadth_fill?['行业样本不足五家，计分广度 '+pct(x.industry_breadth,1,false)+'，其中 '+pct(x.breadth_fill.weight,0,false)+' 参考'+({l2:'二级行业其他股票',l1:'一级行业其他股票',neutral:'中性基准'}[x.breadth_source]||'补充数据')+'。']:[]),
    ...(x.quality_path?.gain26!=null?['完整半年涨跌 '+pct(x.quality_path.gain26,2)+'，最大周收回撤 '+pct(x.quality_path.drawdown,2)+'。']:[]),
    ...(x.quality_path?.burst?['本周 '+pct(x.quality_path.burst.gain1,2)+'，近四周 '+pct(x.quality_path.burst.gain4,2)+'。']:[]),
    ...(x.sustained_strength?['连续走强 '+x.sustained_strength.day+' · 近五日 '+pct(x.sustained_strength.gain,2)+'，同期市场中位数 '+pct(x.sustained_strength.market,2)+'，当时距 50 日线 '+pct(x.sustained_strength.gap,2)+'。核实业务兑现与市场共振两种解释。']:[]),
    ...(x.shift?[esc(x.shift.signal)+' 周收突破前半年高点 '+num(x.shift.platform)+'，此前四周上涨 '+pct(x.shift.gain4)+'，强度 '+num(x.shift.rps_before,1)+' → '+num(x.shift.rps,1)+'，最高周量比 '+num(x.shift.volume_peak)+' 倍。'+wdShiftLabel(x.shift)+'。核实预期、订单或产业链地位是否变化，寻找反证。']:[]),
    nrLine(x.relative_windows),
    '同业站上十周线 '+x.industry_above+' / '+x.industry_total+'。首次趋势信号 '+(x.first_trend||'未核实')+'。'
  ].join('\n')).join('\n\n')
  return ['# '+task.title,'截至 '+task.cutoff+'，前复权。研究 A 股中长期趋势，重视行业地位、业绩兑现、风险和机会成本。',facts,
    ...(task.narrative_questions||[]),...task.questions,...task.instructions.slice(0,2),
    '先说市场可能在交易的预期及证据，再给经营兑现判断。用同业、不同技术路线、替代供应商和反例检验。分开判断概念稀缺、环节必要、产品必要和利润可得性。比较利好与利空后的相对表现。不能仅凭涨跌判断拥挤或见顶。',
    '先核实主营和利润来源，再选择匹配的方法，剔除只有概念关联的业务。沿终端需求、关键部件、有效供给、替代风险寻找利润归属，避免重复计算。没有足够资料就列出缺口。',
    '直接用中文写给投资者。先给一句结论，列最有力的支持、最强反证和下一检查点。区分事实与假设，附首发时间和原文链接。按适用估值口径列出下行、基准、上行情景和当前价格隐含条件。不可编造目标价或给出交易指令。'].join('\n\n')
}
function drComparison(task){
  const {num,pct}=weeklyUI
  const cols=[
    ['总市值',x=>drValue(x,'total_mv','亿')],['流通市值',x=>drValue(x,'circ_mv','亿')],
    ['PE (TTM)',x=>drValue(x,'pe_ttm')],['静态 PE',x=>drValue(x,'pe')],['PB',x=>drValue(x,'pb')],['PS (TTM)',x=>drValue(x,'ps_ttm')],
    ['研究方法',x=>x.methods.map(m=>m.name).join(' · ')],['周线结构',x=>x.weekly],['13 周涨幅',x=>pct(x.gain13,2)],['相对强度',x=>num(x.rps,1)],
    ['近四周相对同行',x=>nrSpread(x.relative_windows?.recent)],['此前四周相对同行',x=>nrSpread(x.relative_windows?.prior)],
    ['同行站上十周线',x=>x.industry_above+' / '+x.industry_total],['周量比',x=>num(x.volume_ratio)+' ×'],
    ['十周 / 二十周',x=>num(x.ma10)+' / '+num(x.ma20)],['默认趋势条件',x=>x.restrictions.join('、')||x.default_trend_checks],
    ['仍需核实',()=> '产业地位、利润弹性与估值']]
  return '<div class="dr-table scroll"><table><thead><tr><th>横向比较</th>'+task.subjects.map(x=>'<th>'+esc(x.name)+'<small>'+esc(x.symbol)+'</small></th>').join('')+'</tr></thead><tbody>'+
    cols.map(([label,val])=>'<tr><td>'+label+'</td>'+task.subjects.map(x=>'<td>'+esc(val(x))+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'
}
// Copy never depends on the archive, account, or a second scan of the market.
function drSnapshotTask(s,codes,mode){
  const subjects=codes.map(symbol=>{
    const r=s.stocks[symbol],e=s.insights?.rows?.[symbol]||{}
    const methods=(e.lenses||[]).map(id=>s.insights.methods?.[id]).filter(Boolean)
    return {symbol,name:r.name||symbol,industry:r.l3_name,concepts:Array.isArray(r.concepts)?r.concepts.slice(0,8):[],
      valuation:s.quality?.valuations?.[symbol],direction:s.quality?.directions?.find(g=>g.name===r.l3_name),
      close:r.close,ma10:r.m10,ma20:e.ma20,prior_high:e.h4,gain13:r.r13,rps:r.rps,volume_ratio:r.vol,
      shift:s.waves?.rows[symbol]?.shift,weekly_position:e.position,relative_windows:e.relative_windows,weekly:e.weekly?.stage||'待核实',daily_at_week_close:e.daily?.stage||'待核实',
      methods,support:e.support||[],counter:e.counter||[],restrictions:[],industry_breadth:e.industry_breadth,breadth_fill:e.breadth_fill,breadth_source:e.breadth_source,industry_above:e.above??'—',industry_total:e.peers??'—'}
  })
  const title=drTitles[mode==='auto'?subjects.length>1?'compare':s.insights?.rows?.[codes[0]]?.research_mode||'discover':mode]||drTitles.discover
  return {subjects,title,cutoff:s.day+'T15:00:00+08:00',
    narrative_questions:['对照旧预期与新预期，市场在交易什么？经营事实是否发生变化？','为什么可能选择这家公司？请比较同业、替代路线和利润归属，指出预期已兑现多少。'],
    questions:[...subjects.flatMap(x=>x.methods.slice(0,1).map(m=>x.name+' · '+m.question+' '+m.checks)),title,'用同日市值倒推隐含利润，核查共同订单、盈利兑现与风格共振。列出最强反证、失效条件和下一项可核实事件。'],
    instructions:['仅使用截止时点已经公开的材料，注明出处、首次公开时间和链接。','区分事实、假设与资料缺口。不能用事后表现解释当时判断。']}
}
async function drRequest(ctx,s,k,mode,peers){
  const list=[...peers].sort()
  const query=new URLSearchParams({as_of:friday(s.day),symbol:k,mode,compare:list.join(',')})
  const r=await ctx.api.extensionRequest('research.weekly-desk','research-task?'+query,{timeoutMs:180000,quiet:true})
  const t=r.research_task
  if(r.meta?.source_id!==s.source_id||t?.day!==s.day||t?.source_id!==s.source_id||
    t?.schema!=='weekly.research.v1'||(mode!=='auto'&&t.mode!==mode)||!Array.isArray(t.narrative_questions)||!t.subjects.every(x=>Array.isArray(x.methods))||t.symbol!==k||t.symbols.join()!==[k,...list].join()||
    t.subjects.map(x=>x.symbol).join()!==t.symbols.join()||!/^[a-f0-9]{64}$/.test(t.task_id))throw Error('研究任务与观察周不一致，请重新扫描')
  return t
}

function drCompose(node,ctx,ui,s,k,compare,toast,close,initialPeers=[]){
  const {btn,tag,num,pct}=weeklyUI
  const store=ui.library,doc=node.ownerDocument
  const selected=new Set(initialPeers.filter(code=>code!==k&&s.stocks[code]).slice(0,4))
  const known=new Set(ui.canFollow?[...(ui.heldKeys||[]),...(ui.summary?.held||[]).map(p=>p.symbol)]:[])
  let task=null,seq=0,disposed=false,mode=compare?'compare':store.history(k,s.day).length?'update':drScenario(ui,s,k)
  const options=Object.entries(drTitles).map(([v,n])=>`<option value="${v}">${n}</option>`).join('')
  node.closest('.sheet').classList.add('dr-wide')
  node.innerHTML=`<div class="dr-top row wrap"><div><h2>${esc(s.stocks[k].name)}　<small>${k}</small></h2><small>${s.day} 15:00 北京时间 · 公开行情</small></div>
   <details class="dr-aim"><summary>换个研究问题</summary><select class="select" aria-label="研究目的" data-dr-mode>${options}</select></details></div>
   <div data-dr-picks></div><div data-dr-out></div><div data-dr-status></div><div class="dr-message" role="status"></div>
   <footer class="flex wrap"><button class="btn primary" data-dr-copy disabled>复制研究问题</button><button class="btn" id="download" disabled>下载研究文件</button>
   ${btn('archive:'+k,'研究档案','book','link')}</footer>`
  const get=q=>node.querySelector(q),out=get('[data-dr-out]'),message=get('[role=status]'),members=get('[data-dr-picks]')
  const selector=get('[data-dr-mode]'),copy=get('[data-dr-copy]'),download=get('#download')
  selector.value=mode
  const active=()=>!disposed&&node.isConnected
  function choices(){
    members.innerHTML=''
    if(mode!=='compare')return
    const keys=[...new Set([...selected,...known,...ui.watches,...(ui.observed||[])])].filter(t=>t!==k&&s.stocks[t])
    members.innerHTML=`<div class="dr-compare">
      <div class="row wrap"><b>选择比较公司 · 已选 ${selected.size} / 4</b>${ui.canFollow?'<button class="link" data-dr-lots>读取本机登记持仓</button>':'<small>历史周不读取当前账户</small>'}</div>
      <div class="flex wrap">${keys.slice(0,24).map(code=>`<button class="btn" data-dr-pick="${code}" aria-pressed="${selected.has(code)}">${selected.has(code)?'✓ ':''}${esc(s.stocks[code].name)}${known.has(code)?' · 持仓':''}</button>`).join('')}</div>
      <form class="flex wrap"><input class="field" placeholder="其他股票的完整名称或代码" name="stock" aria-label="添加比较公司" required><button class="btn">加入比较</button></form>
</div>`
    members.querySelector('form').onsubmit=e=>{
      e.preventDefault()
      const ids=wdSymbolIndex(s.stocks).match(e.target.elements.stock.value)
      if(ids.length!==1||ids[0]===k||selected.has(ids[0])){message.textContent='请填写另一家公司的完整名称或代码。';return}
      pick(ids[0])
    }
    const lots=get('[data-dr-lots]')
    if(lots)lots.onclick=async()=>{
      lots.disabled=true
      try{
        const reply=await ctx.api.lotsList()
        if(!active()||!lots.isConnected)return
        const candidates=reply.lots.filter(l=>l.symbol!==k&&s.stocks[l.symbol]&&l.qty>0&&l.buy_date<=s.day)
        for(const v of candidates)known.add(v.symbol)
        choices();message.textContent=candidates.length?'已读取。请选择要比较的公司。':'没有可在本周比较的其他登记持仓，仍可按名称添加。'
      }catch{message.textContent='未能读取登记持仓，可以按名称添加。';lots.disabled=false}
    }
    for(const b of members.querySelectorAll('[data-dr-pick]'))b.onclick=()=>pick(b.dataset.drPick)
  }
  function pick(code){
    if(selected.has(code))selected.delete(code)
    else if(selected.size>=4){message.textContent='最多添加四家公司。';return}
    else selected.add(code)
    choices();refresh()
  }
  function show(t){
    const x=t.subjects[0]
    const prior=drLookup(store,k,s.day)
    const reminder=mode==='update'&&prior.v?'<details class="mt"><summary>对照上次判断 · 仅本机可见</summary><p>'+esc(prior.v.thesis)+'</p><p>上次要查　'+esc(prior.v.next_check)+'</p><p>失效条件　'+esc(prior.v.invalidate)+'</p></details>':''
    out.innerHTML=`<div class="dr-problem"><h3>${esc(t.title)}</h3>
      <p>${t.subjects.map(q=>esc(q.name)+' '+esc(q.symbol)).join('　·　')}</p></div>
      ${reminder}
      <h3 class="mt">产业主线 · 待验证</h3><p>${esc(drDirection(x))}</p>
      <p>核对终端需求、替代路线与利润归属。若只是同一市场风格推动，什么证据会先出现？</p>
      ${mode==='compare'?'':'<p>'+esc(drPricing(x))+'</p>'}
      ${mode==='compare'?drComparison(t):`<div class="dr-figures">${[['周收盘',num(x.close)],['13 周涨幅',pct(x.gain13,2)],['相对强度',num(x.rps,1)],['周量比',num(x.volume_ratio)+' ×']].map(([n,v])=>'<span>'+n+'<b>'+v+'</b></span>').join('')}</div>
      <p>支持　${esc(x.support.join('、')||x.weekly)}</p><p>风险　${esc(nrLimits(x).join(' · ')||'暂无明确反证')}</p>
      <div class="flex wrap mt">${x.methods.map(m=>tag(esc(m.name),'blue')).join('')}</div>`}
      <h3 class="gap">市场在定价什么？</h3>
      ${mode==='compare'?'':nrPanel(x.relative_windows)}
      <ol>${t.narrative_questions.map(q=>'<li>'+esc(q)+'</li>').join('')}</ol>
      <details class="mt"><summary>经营与估值</summary><ol>${t.questions.map(q=>'<li>'+esc(q)+'</li>').join('')}</ol></details>
      <details class="mt"><summary>预览完整提问</summary><textarea class="field" rows="11" readonly></textarea></details>`
    get('textarea').value=drPrompt(t)
    copy.disabled=false
  }
  async function refresh(){
    const id=++seq
    task=null;copy.disabled=download.disabled=true;message.textContent=''
    const status=get('[data-dr-status]')
    status.replaceChildren()
    if(mode==='compare'&&!selected.size){out.innerHTML='<div class="empty">选择要和当前标的比较的公司。</div>';return}
    const peers=mode==='compare'?[...selected].sort():[]
    const fallback=drSnapshotTask(s,[k,...peers],mode)
    show(fallback)
    status.textContent='正在核对完整文件…'
    try{
      const t=await drRequest(ctx,s,k,mode,peers)
      if(!active()||id!==seq)return
      const previewOpen=get('textarea').closest('details').open
      if(!previewOpen)show(t)
      task=t
      status.replaceChildren()
      download.disabled=false
    }catch(e){
      if(!active()||id!==seq)return
      if(!get('textarea'))show(fallback)
      const reason=String(e?.message||'')
      const detail=/观察周|版本|重新扫描|409/.test(reason)?'数据版本有变化，请重新扫描后再下载。':
        /404|not found/i.test(reason)?'请检查扩展后端版本并重启服务。':
        /timeout|超时/i.test(reason)?'完整文件请求超时。':'完整文件暂不可用。'
      status.innerHTML='<small>已用当前页面行情生成提问。'+detail+'</small><button class="link">重新获取文件</button>'
      status.querySelector('button').onclick=refresh
    }
  }
  selector.onchange=()=>{mode=selector.value;selector.closest('details').open=false;choices();refresh()}
  function issue(t){
    try{store.remember(t);return true}catch(e){message.textContent=e.message;return false}
  }
  copy.onclick=async()=>{
    const field=get('textarea')
    if(!field?.value)return
    const text=field.value,id=seq
    if(task)issue(task)
    try{
      await doc.defaultView.navigator.clipboard.writeText(text)
      if(active()&&id===seq)message.textContent='已复制，粘贴给金融 Agent 即可。'
    }catch{
      if(!active()||id!==seq)return
      const current=get('textarea')
      current.closest('details').open=true
      current.focus();current.select()
      message.textContent='浏览器未开放剪贴板，请复制选中的文字。'
    }
  }
  download.onclick=async()=>{
    if(!task)return
    const id=seq,t=task
    download.disabled=true
    const file=deskPublicTask(s,t.symbols,null)
    file.research_task=t
    file.questions=t.questions
    file.definitions+=' '+t.definitions
    if(t.symbols.length===1){
      try{file.lifecycle=await lifeRead(s,k,ctx)}
      catch{file.lifecycle_status='资料不足，未包含历史节点'}
    }
    if(!active()||id!==seq)return
    const remembered=issue(t)
    if(remembered)message.textContent='研究任务已生成。收到结果后在本机导入。'
    drSaveFile(doc,'weekly-research-'+k+'-'+s.day,file)
    download.disabled=false
    if(file.lifecycle_status)toast(file.lifecycle_status)
    if(remembered)close()
  }
  choices();refresh()
  return ()=>{disposed=true;seq++}
}


function drDiff(v,prior){
  if(!prior)return '首次记录'
  const changes=[]
  for(const [k,label] of [['priority','优先级'],['thesis','投资假设'],['fact','已核实依据'],['counter','反证'],['invalidate','失效条件'],['next_check','下次检查']])if(prior[k]!==v[k])changes.push(label)
  if(JSON.stringify(v.narrative)!==JSON.stringify(prior.narrative))changes.push('市场叙事')
  return changes.length?'变化项　'+changes.join('、'):'核心判断未变'
}
function drResult(result,task,store,s){
  const records=store.state.records
  return `<h3>${esc(result.conclusion)}</h3>${result.findings.map(v=>{
    const sub=task.subjects.find(x=>x.symbol===v.symbol)
    const idx=records.findIndex(r=>r.result===result)
    const prev=store.history(v.symbol,task.day).find(r=>idx<0||records.indexOf(r)>idx)?.result.findings.find(f=>f.symbol===v.symbol)
    const checks=[v.review_on,'上看 '+(v.price_above??'—'),'下看 '+(v.price_below??'—')].filter(Boolean)
    return `<section class="dr-report"><div class="row wrap"><b>${esc(sub.name)}　${v.symbol}</b>${weeklyUI.tag(esc(v.priority),'blue')}</div>
      <small>${drDiff(v,prev)}</small>
      ${nrReport(v,prev)}
      ${[['thesis','投资假设'],['fact','事实依据'],['counter','最强反证'],['invalidate','失效条件'],['next_check','下次检查'],['missing','仍需核对']].map(([k,label])=>!v[k]?'':`<div class="dr-fact"><span>${label}</span><div>${esc(v[k])}${prev&&prev[k]&&prev[k]!==v[k]?'<small>此前　'+esc(prev[k])+'</small>':''}</div></div>`).join('')}
      <p>复核条件　${checks.join(' · ')}</p>
      ${v.sources.length?v.sources.map(a=>'<p><a class="link" target="_blank" rel="noreferrer noopener" href="'+esc(a.url)+'">'+esc(a.title)+'</a>　'+esc(a.published_at)+'</p>').join(''):'<small>暂无可验证来源</small>'}
      </section>`
  }).join('')}`
}

function drArchive(node,ctx,ui,s,k,changed){
  const store=ui.library,doc=node.ownerDocument,{btn,tag}=weeklyUI
  node.closest('.sheet').classList.add('dr-wide')
  let id=0
  const get=q=>node.querySelector(q)
  function draw(text=''){
    const all=store.state.records.filter(r=>r.task.day<=s.day)
    const rows=k?store.history(k,s.day):all
    const state=k?drLookup(store,k,s.day):null
    const reasons=state?.r?drTriggers(store,state.r,s,k):[]
    node.innerHTML=`<div class="row wrap"><h2>${k?esc(s.stocks[k]?.name||k):'全部公司'} · ${rows.length} 份判断</h2>
     <div class="flex wrap">${typeof mrOpen==='function'?btn('mrRecords','主线档案','book','link'):''}${k?btn('archive','全部档案','list','link'):''}${k&&s.stocks[k]?btn('refreshStudy:'+k,'复核新变化','agent','link'):''}</div></div>
     <p>手动导入保存在本浏览器，Agent 归档保存在 Stock 服务。来源及结论仍须人工核实。${store.unavailable?'服务档案暂不可用，请刷新。':''}${drCoverage(s)}。</p>
     ${reasons.length?'<div class="hint amber mt">本次需复核　'+esc(reasons.join('　·　'))+'</div>':''}
     <div role="status" class="dr-message">${esc(store.blocked?'浏览器存储不可用，请检查站点数据':text)}</div>
     <details class="dr-inbox" ${!rows.length?'open':''}><summary>导入金融 Agent 结论</summary>
     <p>粘贴任务对应的 JSON 回传。通过 API 或 MCP 直接取得的任务，请切换至原观察周导入。导入前请检查公司、日期与引用原文。</p>
     <textarea class="field" rows="6" data-dr-json aria-label="研究结论 JSON" placeholder="粘贴 weekly.finding.v1 结果"></textarea>
     <div class="flex wrap mt"><label class="btn">选择 JSON 文件<input hidden type="file" accept=".json,application/json" data-dr-file></label><button class="btn primary" data-dr-preview>预览并检查</button></div><div data-dr-result></div></details>
     ${k?`<details class="dr-inbox"><summary>记录公告或产业变化</summary>
     <p>记录已核实的新事实。发生在上次研究以后的变化，会出现在工作台待复核事项中。</p>
     <form class="flex wrap"><input type="date" name="day" class="select" max="${s.day}" value="${s.day}" required><input class="field" name="note" placeholder="公告标题或产业变化，最多 240 字" maxlength="240" required><button class="btn">记录</button></form>
     ${store.state.news.filter(n=>n.symbol===k&&n.day<=s.day).map(n=>`<p>${n.day}　${esc(n.note)}　<button class="link" data-dr-remove="${esc(n.id)}">移除</button></p>`).join('')}</details>`:''}
     <div class="dr-list">${rows.map((r,i)=>{
       const sub=r.task.subjects.find(q=>q.symbol===k)||r.task.subjects[0]
       const v=r.result.findings.find(q=>q.symbol===sub.symbol)
       return `<details ${i===0&&k?'open':''}><summary>${r.task.day}　${esc(sub.name)}　${tag(esc(v.priority),'blue')}　${esc(r.task.mode_label)}</summary>
       <p>${r.server?("本机服务 · "+(r.watch.includes(sub.symbol)?"研究跟踪中":"仅归档")):"浏览器"} · 观察周 ${r.task.day} · 保存于 ${esc(new Date(r.when).toLocaleString())}</p>
       ${drResult(r.result,r.task,store,s)}
       <div class="flex wrap mt">${!k?btn('archive:'+sub.symbol,'历次比较','','link'):''}${s.stocks[sub.symbol]?btn('stk:'+sub.symbol,'看图','','link'):''}
       <button class="link" data-dr-export="${i}">导出本次结论</button><button class="link amber" data-dr-delete="${i}">删除本次</button></div>
       </details>`}).join('')||'<small>还没有研究记录。没有外部研究来源时，不会替你生成结论。</small>'}</div>
     <div class="row wrap gap"><small>删掉最新版后恢复上一版。个人判断记录和长期自选独立保留。</small><button class="link" data-dr-clear>清空浏览器研究记录</button></div>`
    const field=get('[data-dr-json]'),preview=get('[data-dr-result]'),notice=get('[role=status]')
    function message(t){notice.textContent=t;notice.scrollIntoView({block:'nearest'})}
    field.oninput=()=>{id++;preview.replaceChildren()}
    get('[data-dr-file]').onchange=async e=>{
      const file=e.target.files[0];e.target.value=''
      const ticket=++id
      preview.replaceChildren()
      if(!file||file.size>300000){message('请选择小于 300 KB 的研究结果文件');return}
      try{const content=await file.text();if(id===ticket&&field.isConnected)field.value=content}catch{message('文件读取失败')}
    }
    get('[data-dr-preview]').onclick=async()=>{
      const ticket=++id
      preview.replaceChildren()
      try{
        if(field.value.length>300000)throw Error('研究结果过大')
        const input=JSON.parse(field.value)
        let task=[...store.state.sent,...store.state.records.map(x=>x.task)].find(t=>t.task_id===input?.task_id)
        if(!task&&input?.as_of===s.day&&input.schema==='weekly.finding.v1'&&/^[a-f0-9]{64}$/.test(input.task_id)&&
            Object.hasOwn(drModes,input.mode)&&input.mode!=='auto'&&Array.isArray(input.findings)&&input.findings.length<=5){
          const codes=input.findings.map(x=>x?.symbol)
          const peers=codes.filter(c=>c!==input.symbol)
          if(codes.includes(input.symbol)&&(!k||codes.includes(k))&&new Set(codes).size===codes.length&&
              codes.every(c=>typeof c==='string'&&swingCode(c)&&s.stocks[c])&&(input.mode==='compare')===!!peers.length){
            // Reconstruct from public identifiers only. Never transmit findings or notes.
            task=await drRequest(ctx,s,input.symbol,input.mode,peers)
          }
        }
        if(!task||task.day>s.day||k&&!task.symbols.includes(k))throw Error('找不到对应任务。请在同一观察周、同一标的和模式生成原任务后再导入。')
        const result=drFinding(input,task)
        if(!field.isConnected||ticket!==id)return
        preview.innerHTML=`<div class="dr-preview"><h3>待确认 · ${task.day} · ${esc(task.mode_label)}</h3>${drResult(result,task,store,s)}<button class="btn primary" data-dr-save>确认保存到本机</button></div>`
        notice.textContent='日期和格式通过，尚未验证来源内容。'
        get('[data-dr-save]').onclick=()=>{
          if(id!==ticket)return
          try{store.save(task,result);changed();draw('已保存，新旧判断可逐项对照。')}catch(e){message(e.message)}
        }
      }catch(e){message(e instanceof SyntaxError?'无法解析 JSON，请保留完整回传对象。':e.message)}
    }
    if(k)get('form').onsubmit=e=>{
      e.preventDefault()
      const form=new FormData(e.target)
      if(!drDate(form.get('day'))||form.get('day')>s.day)return message('请核对事件日期')
      try{store.note(k,form.get('day'),form.get('note'));changed();draw('已记录，可在公告或产业变化中移除。')}catch(e){message(e.message)}
    }
    node.onclick=async e=>{
      const b=e.target.closest('button')
      if(!b)return
      if(b.dataset.nrEvent)return nrReaction(b,ctx,s)
      const d=b.dataset
      if(d.drExport!=null){drSaveFile(doc,'weekly-finding-'+rows[+d.drExport].task.day,rows[+d.drExport].result);return}
      if(d.drDelete==null&&d.drRemove==null&&d.drClear==null)return
      if(!b.hasAttribute('data-confirm')){b.setAttribute('data-confirm','');b.textContent=d.drDelete!=null&&rows[+d.drDelete].server?'确认从服务删除整份报告':'再次点击确认删除';return}
      try{
        if(d.drDelete!=null){
          const row=rows[+d.drDelete]
          if(row.server){
            b.disabled=true
            try{
              await ctx.api.extensionRequest('research.weekly-desk','research-remove?record='+row.id,{method:'POST',quiet:true})
            }catch{b.disabled=false;message('服务端删除失败，请刷新核对');return}
            store.removed(row.id)
            if(!b.isConnected)return
          }else store.forget(row.id)
        }
        else if(d.drRemove!=null)store.remove(d.drRemove)
        else store.clear()
        changed();draw('已删除所选记录。')
      }catch(e){message(e.message)}
    }
  }
  draw()
  return ()=>{id++;node.onclick=null}
}

// The simulation is a strategy audit. Daily diagnosis uses market facts only.
function drMarketReview(node,info){
  const rows=info.weeks.filter(r=>r.events.length>0).reverse()
  node.innerHTML='<summary>逐周看入榜与限制</summary><div class="life-reasons">'+rows.map(r=>{
    const reason=r.events.includes('eligible')?'趋势达标，另看资金条件':lifeBarrier(r,null)
    const source=r.archived?(r.rank?'综合 #'+r.rank:'综合榜外')+' · '+(r.events.includes('short')?'优先十只':'未进优先十只'):'该周无排名归档'
    return `<button data-a="lifeAt:${r.day}"><b>${r.day}　${reason}</b><small>${source}</small></button>`
  }).join('')+'</div><small>按公开默认条件重建，不代表实际浏览或个人买卖。</small>'
}
function drLab(node,ctx,s,ui){
  node.innerHTML=`<form class="flex wrap"><input class="field" name="code" placeholder="股票名称或代码" required><button class="btn primary">复核模拟组合</button></form>
    <p class="sm mt">研究用途。按固定排序、初始 100 万元、两只或三只持仓复盘。名额占用只描述这条路径，与个人账户无关。</p><div data-sim-trace></div>`
  let serial=0
  node.querySelector('form').onsubmit=async e=>{
    e.preventDefault()
    const ticket=++serial,dest=node.querySelector('[data-sim-trace]')
    const [symbol,...rest]=wdSymbolIndex(s.stocks).match(e.target.elements.code.value)
    if(!symbol||rest.length){dest.textContent='请填写完整股票名称或代码';return}
    dest.textContent='正在核对历史资格和账本…'
    try{
      const info=await lifeRead(s,symbol,ctx)
      if(ticket!==serial||!node.isConnected)return
      dest.innerHTML='<h3 class="gap">'+esc(s.stocks[symbol].name)+'</h3>'+lifeReasons()
      const part=dest.querySelector('[data-life-trace]')
      part.open=true;lifeTrace(part,ctx,s,symbol,info)
    }catch{if(ticket===serial)dest.textContent='该日期的历史资料不完整'}
  }
}


function drReview(store,s,fills){
  const {btn,tag}=weeklyUI
  const symbols=new Set(store.state.records.filter(r=>r.task.day<=s.day).flatMap(r=>r.task.symbols))
  const rows=[...symbols].map(k=>{
    const {r,v,old}=drLookup(store,k,s.day)
    return {k,r,v,old,reasons:drTriggers(store,r,s,k)}
  }).sort((a,b)=>Number(!!b.reasons.length)-Number(!!a.reasons.length)||b.r.task.day.localeCompare(a.r.task.day))
  const tradeReview=drTradeReview(store,fills,s.day)
  const trades=tradeReview?'<section class="panel pad gap">'+tradeReview+'</section>':
    rows.length?'':'<div class="row wrap gap"><small>判断和外部研究记录可以单独复核。</small>'+btn('archive','研究档案','book','link')+'</div>'
  if(!rows.length)return trades
  return `<section class="panel pad"><div class="row wrap"><h2>我的判断有变化吗？</h2>${btn('archive','全部研究档案','book','link')}</div>
    ${rows.slice(0,10).map(({k,r,v,old,reasons})=>`<div class="dr-notice"><b>${esc(s.stocks[k]?.name||k)}<small>　${r.task.day}</small></b>
    ${v.narrative?tag(esc(v.narrative.phase),'blue'):''}${tag(esc((old?old.priority+' → ':'')+v.priority),'blue')}<span>${esc(reasons.length?reasons.join('、'):drDiff(v,old))}<br>下次核对　${esc(v.next_check)}</span>
    ${btn('archive:'+k,'查看依据','next','link')}</div>`).join('')||'<p class="sm gap">在个股页发起深研，导入结论后，这里会列出投资假设、反证和需要复核的变化。</p>'}
    <small>${rows.length?'优先展示需复核的公司，最多十只。'+drCoverage(s):'可直接复核历史名单和个人成交。'}</small></section>
    ${trades}`
}

// Server records never enter the browser journal or a public research request.
async function drReadServer(ctx,snap,asOf,active){
  const records=[]
  while(active()){
    const reply=await ctx.api.extensionRequest('research.weekly-desk',
      'research-history?as_of='+asOf+'&limit=50&offset='+records.length,{timeoutMs:15000,quiet:true})
    if(reply.meta?.source_id!==snap.swing.source_id||reply.meta.day!==snap.day||!Array.isArray(reply.records))throw Error('研究周已变更')
    records.push(...reply.records)
    if(!reply.more)return records
    if(!reply.records.length)throw Error('研究记录不完整')
  }
  return []
}
function drTradeReview(store,fills,day){
  const rows=[]
  for(const t of fills||[]){
    if(t.day>day)continue
    const record=store.history(t.symbol,t.day).find(r=>{
      // Without the fill time only use evidence saved before that trading day in CST.
      const saved=new Date(Date.parse(r.when)+8*3600000).toISOString().slice(0,10)
      return saved<t.day&&r.task.day<t.day
    })
    if(!record)continue
    const v=record.result.findings.find(x=>x.symbol===t.symbol)
    rows.push(`<div class="dr-notice"><b>${esc(t.symbol)}　${esc(t.day)} ${esc(t.side)}</b><span>${record.task.day} · ${esc(v.priority)}　${esc(v.thesis)}<br>失效条件　${esc(v.invalidate)}</span>${weeklyUI.btn('archive:'+t.symbol,'看记录','next','link')}</div>`)
  }
  return rows.length?'<h3 class="gap">本次同步成交前已有的判断</h3>'+rows.reverse().slice(0,10).join('')+'<small>仅对照时间和当时依据，盈亏看“我的成交”。</small>':''
}
