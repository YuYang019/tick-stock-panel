// Only the evidence explicitly shown in the update preview may leave the archive.
const mrLanes={overview:'综合研判',industry:'产业研究',valuation:'财务估值',challenge:'独立反方',update:'增量复核'}
const mrFields={thesis:'核心假设',expectation:'原有预期',change:'本次变化',pricing:'定价条件',counter:'最强反证',invalidate:'失效条件',next_check:'下次核实'}
const mrMarket={up:'上行',down:'下行',mixed:'分化',missing:'待补'}
function mrStatus(t){
  const g=t.scope,j=g.joint
  if(!j?.comparable?.length)return t.follow_missing?'盘后资料待补，保留周收证据。':'仅有周收资料，不能判断盘后新增。'
  const coverage=j.comparable.length===g.size?g.size+' 只中':g.size+' 只中有 '+j.comparable.length+' 只可比，'
  const paired=j.paired?.length===j.comparable.length?'':j.paired?.length+' 只可比，'
  const extra=j.paired?.length&&Array.isArray(j.added)&&Array.isArray(j.exited)?`较 ${j.previous}，${paired}新增 ${j.added.length} 只，退出 ${j.exited.length} 只。`:''
  return `${coverage} ${j.hits.length} 只放量突破，${j.outside.length} 只在周收领先名单外。`+extra
}
function mrPeerText(c){
  if(!c)return '没有可拆分的同业样本，需外部补充对照。'
  const title=`${c.industry} · 按是否属于${c.tags.join('或')}划分。`
  const part=(name,r)=>name+` ${r.size} 只`+(r.priced?`，${r.priced} 只有价，${r.up} 只上涨，中位涨跌 ${weeklyUI.pct(r.median,2)}`:'')+
    (r.comparable?`，放量突破 ${r.hits}/${r.comparable}。`:'，放量突破待核对。')
  return title+part('带标签',c.inside)+part('其余同行',c.outside)+'按成分重合挑选对照，标签不能证明主营，样本规模与前期涨幅可能不同。'
}
function mrBreakdown(t){
  const g=t.scope,w=g.weekly,j=g.joint
  const piece=(label,codes)=>codes?.length?label+' '+codes.slice(0,10).join('、')+(codes.length>10?' 等':''):''
  const detail=[]
  if(w&&w.previous){
    const diff=[piece('新进',w.entered),piece('离开',w.left),piece('不可比',w.unknown)].filter(Boolean)
    detail.push('与 '+w.previous+' 周收相比，'+(diff.join('，')||'领先名单不变'))
  }
  if(j?.paired?.length)detail.push([piece('新增突破',j.added),piece('退出',j.exited)].filter(Boolean).join('，'))
  if(t.branches?.length)detail.push('原组有重合，不能相加。'+t.branches.map(b=>b.name+' '+b.size+' 只'+(b.comparable?'，放量突破 '+b.hits+'/'+b.comparable:'')).join('。'))
  return detail.filter(Boolean).join('。')
}
function mrChangeText(d){
  const pair=Array.isArray(d.added)?`两次观察均可比 ${d.paired} 只，新增放量突破 ${d.added.length} 只，退出 ${d.exited.length} 只。`:''
  const roles=d.leaders_in?.length||d.leaders_out?.length?`领先名单新进 ${d.leaders_in.length} 只，离开 ${d.leaders_out.length} 只。`:''
  return [d.through+' 对照 '+d.from_day,d.reasons.join('、')||'未触发已设复核条件',roles,pair].filter(Boolean).join('　')
}
function mrDeltaDetails(d){
  const names=new Map([...Object.entries(d.names||{}),...(d.quotes||[]).map(x=>[x.symbol,x.name])])
  const name=k=>names.get(k)||k
  const listed=(label,rows)=>rows?.length?label+'　'+rows.map(name).join('、'):''
  const changes=[listed('新进领先',d.leaders_in),listed('离开领先',d.leaders_out),listed('暂不可比',d.leaders_unknown),
    listed('新增突破',d.added),listed('退出突破',d.exited),listed('跌回前高',d.quotes?.filter(x=>x.lost).map(x=>x.symbol)),
    ...(d.reported||[]).map(q=>'披露待查　'+name(q.symbol)+' · '+q.day)]
  if(d.stage&&d.stage!==d.previous_stage)changes.unshift('方向状态　'+d.previous_stage+' → '+d.stage)
  return changes.filter(Boolean)
}
function mrDeltaMore(row){
  const d=row.delta,lines=mrDeltaDetails(d)
  const prices=(d.quotes||[]).filter(q=>q.now!=null&&q.before!=null)
  if(d.from_day>=d.through||(!prices.length&&!lines.length))return ''
  return `<details><summary>核对变化明细与原样本</summary>
    ${lines.map(x=>'<p>'+esc(x)+'</p>').join('')}
    ${prices.length?`<p>两次收盘原价（元），除权时不可直接计算涨幅。</p>
      ${prices.map(q=>`<div class="mr-line"><b>${esc(q.name)}</b><span>${weeklyUI.num(q.before)} → ${weeklyUI.num(q.now)}</span></div>`).join('')}`:''}
    </details>`
}
function mrUpdateData(t,prior){
  if(t.lane!=='update'||!prior?.delta?.available||prior.result.scope_id!==t.scope_id||
      prior.delta.through!==t.through||prior.delta.from_day!==prior.result.through||
      (prior.day===t.day&&prior.scope&&prior.scope.member_version!==t.scope.member_version)||
      prior.result.through>=t.through||!['overview','update'].includes(prior.result.lane))return null
  const v=prior.result
  return {through:v.through,saved_at:prior.when,backfilled:prior.backfilled===true,status:v.status,
    earnings:v.earnings,thesis:v.thesis,expectation:v.expectation,pricing:v.pricing,counter:v.counter,
    invalidate:v.invalidate,next_check:v.next_check,review_on:v.review_on,
    changes:mrChangeText(prior.delta),details:mrDeltaDetails(prior.delta)}
}
function mrPrompt(t,prior,returnable=false){
  const {num,pct}=weeklyUI,g=t.scope
  const sections=['# '+g.name+' · '+t.label,t.title,
    `周收固定于 ${t.week_cutoff}，本次研究截止 ${t.cutoff}。分开列出两个时点的已知事实。`,
    `三指环境 ${mrMarket[t.cycle.state]||'待补'}，方向样本 ${g.size} 只。${mrStatus(t)}`,
    mrBreakdown(t),'同业对照　'+mrPeerText(t.contrast)].filter(Boolean)
  const before=mrUpdateData(t,prior)
  if(before)sections.push('上次研究摘要（仅作待验证假设，不能当作原始证据）',JSON.stringify(before))
  if(t.lane==='update'&&!before)sections.push('未附上次判断。先索取基准，不能假设此前的立场。')
  sections.push('样本由公开量价选出，不能把标签当成业务证据。')
  const methods=new Map()
  for(const x of t.subjects){
    if(x.method)methods.set(x.method.id,x.method)
    const value=x.valuation
    const track=x.tracking
    sections.push([
      `${x.role} · ${x.name} ${x.symbol}，${x.industry||'行业待补'}。`,
      `收盘 ${num(x.close)} 元，前高 ${num(x.prior_high)} 元，前四周涨跌 ${pct(x.gain4,2)}。`,
      x.change!=null?`周收以来 ${pct(x.change,2)}，日均成交额为前四周的 ${num(x.amount_ratio)} 倍。`:'盘后变化待补。',
      value?`周收市值 ${num(value.total_mv)} 亿元，滚动市盈率 ${num(value.pe_ttm)}，滚动市销率 ${num(value.ps_ttm)}。`:'缺周收估值。',
      x.cycle?.caution?'对应二级行业有风险提示，核对同行走弱。':'',
      track?`原批 ${track.origin}，截至 ${track.last_day} 距高点 ${pct(track.drawdown,2,false)}。${track.gap?'路径有缺口。':''}`:'',
      x.method?.name?`主营待核，参照${x.method.name}。`:''
    ].filter(Boolean).join(''))
  }
  for(const m of methods.values())sections.push(`${m.name}　${m.checks}。反证　${m.reversal}。${m.valuation||''}。`)
  sections.push(t.basis,...t.questions,...t.instructions,
    '请用中文，未知项要列明怎样核实。不要发交易指令。')
  if(returnable)sections.push(t.response_rules,'response_template',JSON.stringify(t.response_template))
  else sections.push('第一页只写一句结论、各公司获利依据和反证、什么事实会让你改判。')
  return sections.join('\n\n')
}
function mrExact(obj,fields){
  if(!obj||typeof obj!=='object'||Array.isArray(obj)||Object.keys(obj).some(k=>!fields.includes(k)))throw Error('请只保留回传模板字段，不要带入私人信息。')
}
function mrPreview(r,t){
  const fixed=['task_id','as_of','through','lane','scope_id']
  mrExact(r,[...fixed,'schema','sources','earnings','status','missing','review_on','companies',...Object.keys(mrFields)])
  if(r.task_id!==t.task_id&&fixed.slice(1).every(k=>r[k]===t[k]))throw Error('任务版本已变化，请返回主线重新核对当周名单和跟踪记录，再使用最新模板。')
  if(r.schema!=='weekly.mainline.finding.v1'||fixed.some(k=>r[k]!==t[k]))throw Error('任务、方向、分工或截止时间不符。请打开原任务核对。')
  if(!Array.isArray(r.sources)||r.sources.length>15)throw Error('最多列 15 份原文。')
  const sources=r.sources.map(s=>{mrExact(s,['title','url','published_at']);return drSource(s,t.cutoff)})
  const missing=drText(r.missing,700,true)
  if(!['待核实','初步支持','增强','不变','削弱','失效'].includes(r.status)||!['未知','上调','持平','下调'].includes(r.earnings))throw Error('请按模板填写逻辑和盈利预期变化。')
  if(!sources.length&&(!missing||r.status!=='待核实'||r.earnings!=='未知'))throw Error('没有来源只能标为待核实，盈利预期选未知，写清资料缺口。')
  if(r.review_on!=null&&(!drDate(r.review_on)||r.review_on<=t.through))throw Error('复核日期须晚于本次截止日。')
  for(const [k,label] of Object.entries(mrFields)){
    if(!drText(r[k],700,true))throw Error('请填写'+label)
    for(const m of r[k].matchAll(/\[(\d+)\]/g))if(+m[1]<1||+m[1]>sources.length)throw Error('正文引用序号不存在。')
  }
  if(r.status!=='待核实'&&!/\[\d+\]/.test(r.thesis+r.change))throw Error('请在核心假设或本次变化中用 [1] 等标明关键出处。')
  if(r.earnings!=='未知'&&!/\[\d+\]/.test(r.expectation))throw Error('预期变化要注明事前来源序号。')
  if(!Array.isArray(r.companies)||r.companies.length!==t.symbols.length)throw Error('公司范围不符。')
  const companies=t.symbols.map(symbol=>{
    const c=r.companies.find(x=>x?.symbol===symbol)
    if(!c)throw Error('缺少 '+symbol+' 的判断。')
    mrExact(c,['symbol','profit','evidence','risk','source_no'])
    if(c.source_no==null?!missing:(!Number.isInteger(c.source_no)||!sources[c.source_no-1]))throw Error('请核对公司引用序号，缺少资料请写明缺口。')
    for(const text of [c.profit,c.evidence,c.risk,missing]){
      for(const m of drText(text,700,true).matchAll(/\[(\d+)\]/g))if(+m[1]<1||+m[1]>sources.length)throw Error('公司或缺口引用序号不存在。')
    }
    return {symbol,profit:drText(c.profit),evidence:drText(c.evidence),risk:drText(c.risk),source_no:c.source_no??null}
  })
  return {...r,sources,companies,missing}
}
function mrReport(v,subjects){
  const field=(label,text)=>`<div class="dr-fact"><span>${label}</span><div>${esc(text)}</div></div>`
  return `<div class="mr-report">
    <div class="row wrap"><b>${esc(mrLanes[v.lane])} · ${esc(v.status)}</b><small>盈利预期　${esc(v.earnings)}</small></div>
    ${Object.entries(mrFields).map(([k,title])=>field(title,v[k])).join('')}
    ${v.review_on?field('复核日期',v.review_on):''}${v.missing?field('资料缺口',v.missing):''}
    <details><summary>逐家公司 · ${v.companies.length} 家</summary>
      ${v.companies.map(c=>`<article><b>${esc(subjects.find(x=>x.symbol===c.symbol)?.name||c.symbol)}</b>
        ${c.source_no?'['+c.source_no+']':'<small>来源待补</small>'}
        <p>利润归属　${esc(c.profit)}</p><p>依据　${esc(c.evidence)}</p><p>风险　${esc(c.risk)}</p></article>`).join('')}</details>
    <div class="mr-sources"><b>原始出处</b>${v.sources.map((s,i)=>`<p>[${i+1}] <a class="link" target="_blank" rel="noreferrer noopener" href="${esc(s.url)}">${esc(s.title)}</a>　${esc(s.published_at)}</p>`).join('')||'<p>暂无原始出处，保留待核实。</p>'}</div>
  </div>`
}
function mrReview(row,previous){
  const v=row.result,d=row.delta
  const compare=previous?Object.entries(mrFields).filter(([k])=>v[k]!==previous.result[k]):[]
  const changed=previous?`<details><summary>对照 ${esc(previous.result.through)} · ${compare.length} 项文字变化</summary>
    <p>逻辑　${esc(previous.result.status)} → ${esc(v.status)}　盈利预期　${esc(previous.result.earnings)} → ${esc(v.earnings)}</p>
    ${compare.map(([k,n])=>`<article><b>${n}</b><p>原　${esc(previous.result[k])}</p><p>现　${esc(v[k])}</p></article>`).join('')}</details>`:''
  return `<article class="mr-version">
    <small>${esc(v.through)} 截止 · 保存于 ${esc(new Date(row.when).toLocaleString())}${row.backfilled?' · 后补记录':''}</small>
    <div class="hint mt">${esc(mrChangeText(d))}</div>
    ${mrDeltaMore(row)}${changed}${mrReport(v,row.subjects)}
    <div class="row wrap mt"><button type="button" data-mr-export="${esc(row.id)}" class="link">导出这份结论</button>
      <button type="button" data-mr-delete="${esc(row.id)}" class="link amber">删除这个版本</button></div></article>`
}
