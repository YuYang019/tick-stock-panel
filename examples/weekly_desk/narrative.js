// Dated market observations are public. A story only comes from an explicit finding.
const nrFields={story:'市场假设',previous:'此前预期',change:'预期变化',leadership:'为何选它',substitute:'可替代标的',priced_in:'价格已计入',alternative:'其他解释',catalyst:'下一催化'}
const nrRoutes={name:'路线或情景',link:'共同环节',product:'产品必要性',company:'公司可替代性',profit:'利润归属',bypass:'绕过方式'}
const nrPhases=['待核实','萌芽','形成','扩散','强化','升级','拥挤','钝化','破裂']
function nrFinding(input,sources){
  if(input==null)return null
  const phase=input.phase,source_no=input.source_no??null
  if(!nrPhases.includes(phase)||phase!=='待核实'&&source_no==null||
    source_no!=null&&(!Number.isInteger(source_no)||source_no<1||source_no>sources.length))
    throw Error('请核对叙事阶段和原文序号。没有原文时只能标注待核实。')
  const values=(x,fields)=>Object.fromEntries(Object.keys(fields).map(k=>[k,drText(x?.[k],280)]))
  const routes=input.routes===undefined?[]:input.routes
  if(!Array.isArray(routes)||routes.length>6)throw Error('请提供最多六条不同的路线')
  const items=routes.map(r=>values(r,nrRoutes))
  if(new Set(items.map(r=>r.name.toLowerCase())).size!==items.length)throw Error('路线名称不可重复')
  return {phase,source_no,...values(input,nrFields),routes:items}
}
function nrSpread(x){
  if(x?.gain==null)return '缺行情'
  if(x.spread==null)return '同行不足'
  return (x.spread>=0?'+':'')+(100*x.spread).toFixed(2)+' 个百分点'
}
function nrLine(w){
  if(!w)return ''
  return '相对同行中位数　前四周 '+nrSpread(w.prior)+' → 近四周 '+nrSpread(w.recent)
}
function nrPanel(w){
  if(!w)return ''
  const {pct}=weeklyUI
  const row=(label,x)=>`<div><span>${label}</span><span>${x.gain==null?'—':pct(x.gain,1)}</span><span>${x.median==null?'—':pct(x.median,1)}</span><b>${nrSpread(x)}</b></div>`
  return `<div class="nr-window"><div><span>区间</span><span>个股</span><span>同行中位</span><span>相差</span></div>${row('此前四周',w.prior)}${row('最近四周',w.recent)}</div>
    <small>${w.dates.map(esc).join(' → ')} · 剔除自身，分别有 ${w.prior.count} / ${w.recent.count} 家可比公司，少于四家不比较。</small>`
}
function nrLimits(x){
  const alreadyShown=x.counter.some(v=>v.startsWith('13 周涨幅超过默认新增上限'))
  return [...new Set([...x.counter,...x.restrictions.filter(v=>!alreadyShown||v!=='13 周涨幅超过 50%')])]
}
function nrSummary(w,n,old){
  const {tag}=weeklyUI
  const note=n?tag(esc((old&&old.phase!==n.phase?old.phase+' → ':'')+n.phase),['拥挤','钝化','破裂'].includes(n.phase)?'amber':'blue'):''
  return `<section class="nr-summary"><div class="row wrap"><b>市场在定价什么？</b>${note}</div>
    ${n?'<p class="dr-excerpt">'+esc(n.story)+'</p><p class="dr-excerpt">预期变化　'+esc(n.change)+'</p>':''}
    ${w?'<small>'+esc(nrLine(w))+'</small>':''}
    <small>${n?'研究判断 · 需核对原文':'价格只反映相对表现，叙事待核实。'}</small></section>`
}
function nrReport(v,prior){
  const n=v.narrative,old=prior?.narrative
  if(!n)return old?'<small>本次未研究市场叙事，原判断没有更新。</small>':''
  const source=n.source_no?v.sources[n.source_no-1]:null
  return `<section class="nr-report"><div class="row wrap"><h3>市场叙事 · 研究判断</h3>${weeklyUI.tag(esc((old?old.phase+' → ':'')+n.phase),'blue')}</div>
  ${Object.entries(nrFields).map(([k,label])=>`<div class="dr-fact"><span>${label}</span><div>${esc(n[k])}${old&&old[k]!==n[k]?'<small>此前　'+esc(old[k])+'</small>':''}</div></div>`).join('')}
  ${n.routes.length?`<h3 class="gap">多条路线下，谁能留下利润？</h3>
    <div class="dr-table scroll"><table><thead><tr><th>逐项核对</th>${n.routes.map(r=>'<th>'+esc(r.name)+'</th>').join('')}</tr></thead><tbody>
    ${Object.entries(nrRoutes).slice(1).map(([k,label])=>'<tr><td>'+label+'</td>'+n.routes.map(r=>'<td>'+esc(r[k])+'</td>').join('')+'</tr>').join('')}</tbody></table></div>
    <small>${n.routes.length<2?'仅一条路线，无法判断跨路线受益。':'环节共同存在，仍需分别验证产品用量、企业份额与利润。'}</small>`:''}
  ${source?`<p>关键原文　<a class="link" target="_blank" rel="noreferrer noopener" href="${esc(source.url)}">${esc(source.title)}</a> · ${esc(source.published_at)}</p>
    <button class="btn" data-nr-event="${esc(source.published_at)}" data-nr-code="${esc(v.symbol)}">查看披露后市场反应</button><div data-nr-result role="status"></div>`:'<small>无可验证原文，仅保留为假设。</small>'}</section>`
}
async function nrReaction(button,ctx,s){
  const out=button.nextElementSibling
  const symbol=button.dataset.nrCode,event_at=button.dataset.nrEvent
  const query=new URLSearchParams({symbol,event_at,as_of:friday(s.day)})
  button.disabled=true
  out.textContent='正在核对披露前后交易日…'
  try{
    const data=await ctx.api.extensionRequest('research.weekly-desk','catalyst-reaction?'+query,{quiet:true,timeoutMs:90000})
    if(!out.isConnected)return
    if(data.meta?.day!==s.day||data.meta?.source_id!==s.source_id||data.symbol!==symbol||data.published_at!==event_at)throw Error()
    const {pct}=weeklyUI
    out.innerHTML=`<p>截至 ${esc(s.day)} · 基准收盘 ${esc(data.baseline)}</p>`+data.windows.map(x=>{
      const result=x.status==='pending'?'窗口未结束':x.status==='missing'?'停牌或缺行情':esc(x.through)+'　个股 '+pct(x.gain,2)+'　相对同行 '+nrSpread(x)+'（'+x.count+' 家）'
      return `<p>第 ${x.sessions} 个交易日　${result}</p>`
    }).join('')+'<small>'+esc(data.definition)+'</small>'
  }catch{out.textContent='披露时间超出近 84 周、行情缺失或版本已更新，请核对后重试。'}
  finally{button.disabled=false}
}
