// Public, point-in-time evidence only. The bundle concatenates modules in a shared scope.
const wdPhaseRoutes = Object.freeze({
  return_watch:'破位后收复 · 观察',trend:'趋势突破',reclaim:'放量收复',retry:'收复四周收盘高点'
})
const wdPhaseObject = x => x !== null && typeof x === 'object' && !Array.isArray(x)
const wdPhaseRead = (x,k) => wdPhaseObject(x) ? Object.getOwnPropertyDescriptor(x,k)?.value : undefined
const wdPhaseDay = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) &&
  Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10) === d
const wdPhaseBool = x => typeof x === 'boolean' ? x : null
const wdPhaseNum = (x,lo=0,hi=Infinity) => Number.isFinite(x) && x>=lo && x<=hi ? x : null
const wdPhasePrice = x => Number.isFinite(x) && x>0 ? x : null

function wdPhaseRank(raw){
  const n=wdPhaseRead(raw,'rank_n')
  const rank_n=Number.isSafeInteger(n) && n>=0 ? n : null
  const sigma_percentile=rank_n>=4 ? wdPhaseNum(wdPhaseRead(raw,'sigma_percentile'),0,1) : null
  const high=wdPhaseBool(wdPhaseRead(raw,'high_vol'))
  return {rank_n,sigma_percentile,high_vol:sigma_percentile!==null && high===(sigma_percentile>.75) ? high : null}
}

// Never spread a host response into a task. Dates belong to the audited observation,
// even when the caller is looking back from a later report.
export function phasePublic(p,day){
  const get=k=>wdPhaseRead(p,k)
  if(!wdPhaseDay(day) || (get('day')??get('as_of'))!==day ||
    (get('as_of')!=null && get('as_of')!==day))return null
  const out={day}
  const choice=(k,choices)=>choices.includes(get(k))?get(k):null
  for(const k of ['close','week_high','week_low','c4','h4','base_close','high_price','ma10','ma10_4w_ago',
    'prev_peak','last_peak','prev_trough','last_trough'])out[k]=wdPhasePrice(get(k))
  for(const k of ['prior_runup','sigma13','volume_ratio10'])out[k]=wdPhaseNum(get(k))
  for(const k of ['above_c4','run','lower','risk','heavy_lower','complete'])out[k]=wdPhaseBool(get(k))
  out.up_to_h4=wdPhaseNum(get('up_to_h4'),-1)
  out.close_position=wdPhaseNum(get('close_position'),0,1)
  out.h4_state=choice('h4_state',['above','rejected','inside'])
  out.ma10_direction=choice('ma10_direction',['up','flat','down'])
  out.structure=choice('structure',['up','down','mixed','unknown'])
  for(const k of ['c4_week','h4_week','base_week','high_week','peak_week','confirmed_on',
    'prev_peak_week','prev_peak_confirmed_on','trough_week','trough_confirmed_on',
    'prev_trough_week','prev_trough_confirmed_on']){
    const d=get(k)
    if(d!=null && (!wdPhaseDay(d) || d>day || (k.endsWith('_week') && d===day)))return null
    out[k]=d??null
  }
  if(out.base_week && out.high_week && out.base_week>=out.high_week)return null
  for(const [key,week,confirmed] of [
    ['last_peak','peak_week','confirmed_on'],['last_trough','trough_week','trough_confirmed_on'],
    ['prev_peak','prev_peak_week','prev_peak_confirmed_on'],['prev_trough','prev_trough_week','prev_trough_confirmed_on']
  ]){
    if(out[week] && out[confirmed] && out[confirmed]<=out[week])return null
    if(!out[week] || !out[confirmed] || !out[key]){
      out[key]=out[week]=out[confirmed]=null
      out.structure='unknown'
    }
  }
  for(const side of ['peak','trough']){
    const prev=out['prev_'+side+'_week'],last=out[side+'_week']
    if(prev && last && prev>=last)return null
  }
  if(out.prior_runup===null)out.run=out.risk=null
  out.rank_scope=choice('rank_scope',Object.keys(wdPhaseRoutes))
  Object.assign(out,wdPhaseRank(out.rank_scope?p:null))
  out.ranks={}
  for(const key of Object.keys(wdPhaseRoutes)){
    const rank=wdPhaseRead(get('ranks'),key)
    if(wdPhaseObject(rank))out.ranks[key]=wdPhaseRank(rank)
  }
  const next=get('next_test')
  out.next_test=null
  if(wdPhaseObject(next)){
    const value=k=>wdPhaseRead(next,k)
    const d=value('breakout_week')
    if(!wdPhaseDay(d) || d>=day)return null
    const h4=wdPhasePrice(value('h4'))
    if(h4)out.next_test={breakout_week:d,h4,held:wdPhaseBool(value('held')),
      volume_ratio:wdPhaseNum(value('volume_ratio')),shrinking:wdPhaseBool(value('shrinking'))}
  }
  return out
}

// A stock can belong to multiple routes with different volatility percentiles.
// Unranked lists (e.g. the lead board) display only the observed volatility.
export function phaseForRoute(raw,day,route){
  const p=phasePublic(raw,day)
  if(!p)return null
  const rank=typeof route==='string' && Object.hasOwn(wdPhaseRoutes,route) ?
    p.ranks[route]??(route===p.rank_scope?wdPhaseRank(p):null) : null
  p.rank_scope=rank?route:null
  Object.assign(p,rank??wdPhaseRank(null))
  p.ranks=rank?{[route]:rank}:{}
  return p
}

const wdPhaseView = raw => phasePublic(raw,wdPhaseRead(raw,'day')??wdPhaseRead(raw,'as_of'))
const wdPhaseMoney = x => x===null?'—':x.toFixed(2)
const wdPhasePct = x => x===null?'—':(100*x).toFixed(2)+'%'
function wdPhaseLine(p){
  if(p.h4===null || p.close===null)return '越线信息不足'
  if(p.h4_state==='above')return '周收越过四周盘中高'
  if(p.h4_state==='rejected')return '越过盘中高后回落'
  if(p.h4_state==='inside'){
    if(Math.abs(p.week_high-p.h4)<=p.h4*1e-12)return '触及四周盘中高'
    return p.above_c4?'仅收复四周收盘高点':'未越过四周盘中高'
  }
  return '越线信息不足'
}

export function phaseSummary(raw){
  const p=wdPhaseView(raw)
  if(!p)return ''
  const labels=[wdPhaseLine(p)]
  if(p.run===true)labels.push('前期涨幅大')
  else if(p.prior_runup===null)labels.push('前期位置未知')
  if(p.high_vol)labels.push('本组波动较高')
  return `<span class="wd-phase-summary${p.run||p.high_vol?' wd-phase-caution':''}">${labels.join(' · ')}</span>`
}

function wdPhaseStructure(p){
  const swing=(x,w,d)=>x===null?'不足':`<span>${wdPhaseMoney(x)} <small>${w} 发生<br>${d} 确认</small></span>`
  const shape={up:'峰谷双升',down:'峰谷双降',mixed:'峰谷混合'}[p.structure]||'峰谷不足'
  const evidence=[]
  if(p.run===true)evidence.push('前期涨幅大')
  if(p.lower===true)evidence.push('三段高点递降')
  if(p.ma10_direction==='down')evidence.push('十周线低于四周前')
  const counter=[]
  if(p.last_trough && p.prev_trough && p.last_trough>p.prev_trough)counter.push('低点仍在抬高')
  if(p.last_peak && p.prev_peak && p.last_peak>p.prev_peak)counter.push('高点仍在抬高')
  if(p.h4_state==='above')counter.push('周收已越过四周盘中高')
  if(p.ma10_direction==='up')counter.push('十周线高于四周前')
  return `<section><h4>${shape} · 两周后确认</h4>
    <div class="wd-phase-swing">峰 ${swing(p.prev_peak,p.prev_peak_week,p.prev_peak_confirmed_on)}<span>→</span>${swing(p.last_peak,p.peak_week,p.confirmed_on)}</div>
    <div class="wd-phase-swing">谷 ${swing(p.prev_trough,p.prev_trough_week,p.prev_trough_confirmed_on)}<span>→</span>${swing(p.last_trough,p.trough_week,p.trough_confirmed_on)}</div>
    <p><b>转弱线索</b> ${evidence.join('、')||'暂缺'}。</p>
    <p><b>反证</b> ${counter.join('、')||'继续看低点能否抬高'}。单凭形态不能确认顶部。</p></section>`
}

function wdPhaseReview(p){
  const note=[]
  if(p.c4 && p.above_c4===true)note.push(`若周收回到 ${wdPhaseMoney(p.c4)} 或以下，记为“收复失守”。`)
  if(p.h4_state==='above' && p.h4)note.push(`留意周低是否回踩 ${wdPhaseMoney(p.h4)}、周收能否守在线上，以及日均量是否减少。`)
  else if(p.h4){
    const old=p.high_price>p.h4?`，再看更早的 ${wdPhaseMoney(p.high_price)}`:''
    note.push(`观察周收能否超过 ${wdPhaseMoney(p.h4)}${old}。`)
  }
  const test=p.next_test
  let current=''
  if(test){
    const status=test.held===null?'回踩资料不足':test.held?
      (test.shrinking===true?'缩量回踩守住':'回踩守住'):'未同时满足触线和周收守住'
    const vol=test.volume_ratio===null?'':`，周日均量为突破周的 ${test.volume_ratio.toFixed(2)} 倍`
    current=`<p>${test.breakout_week} 越过 ${wdPhaseMoney(test.h4)}，本周${status}${vol}。</p>`
  }
  return `<section><h4>下周复核</h4>${current}<p>${note.join('')||'等待完整周线后复核。'}</p></section>`
}

export function phaseDetail(raw){
  const p=wdPhaseView(raw)
  if(!p)return ''
  const money=wdPhaseMoney,pct=wdPhasePct
  const dateOf=d=>d?`（${d}）`:''
  const gap=p.up_to_h4>0?`，还需涨 ${pct(p.up_to_h4)} 触及盘中高`:''
  const run=p.prior_runup===null?'前期位置未知':`前期涨幅 ${pct(p.prior_runup)}`
  const basis=p.base_week && p.high_week && p.base_close && p.high_price
    ? `<p>${p.base_week} 周收 ${money(p.base_close)} → ${p.high_week} 周高 ${money(p.high_price)}。</p>`:''
  const direction={up:'上行',down:'下行',flat:'持平'}[p.ma10_direction]||'方向未知'
  const rank=p.sigma_percentile!==null
    ? `<p>${wdPhaseRoutes[p.rank_scope]} · ${p.rank_n} 只，波动分位 ${pct(p.sigma_percentile)}${p.high_vol?'，本组波动较高':''}。</p>`:''
  const pos=p.close_position===null?'周收位置未知':`周收在当周高低区间的 ${pct(p.close_position)} 处`
  const vol=p.volume_ratio10===null?'日均量比未知':`日均量为此前十周均值的 ${p.volume_ratio10.toFixed(2)} 倍`
  return `<details class="wd-phase-detail"><summary>阶段证据与复核 <span>截至 ${p.day}</span></summary>
    <div class="wd-phase-grid">
      <section><h4>${wdPhaseLine(p)}</h4>
        <p>周收 <b>${money(p.close)}</b> · 周高 ${money(p.week_high)} · 周低 ${money(p.week_low)}</p>
        <p>前四周最高周收 ${money(p.c4)}${dateOf(p.c4_week)}${p.above_c4===null?'':p.above_c4?'，已越过':'，未越过'}。</p>
        <p>前四周盘中高 ${money(p.h4)}${dateOf(p.h4_week)}${gap}。</p></section>
      <section><h4>${run}</h4>${basis}
        <p>前 26 周内，比较最高价和此前最低周收。</p>
        <p>十周线${direction} · 四周前 ${money(p.ma10_4w_ago)} → 本周 ${money(p.ma10)}</p></section>
      ${wdPhaseStructure(p)}
      <section><h4>量能与波动</h4><p>${vol}，${pos}。${p.heavy_lower?'放量、收在下半区。':''}</p>
        <p>近 13 周收益标准差 ${pct(p.sigma13)}，未年化。</p>${rank}</section>
      ${wdPhaseReview(p)}
    </div><small>前复权价格，单位为元。日期为对应交易周的最后交易日。</small></details>`
}

export function phaseStyles(){
  return `
    .wd-phase-summary{display:block;min-width:0;font-size:12px;line-height:1.55;white-space:normal;overflow-wrap:anywhere}
    .wd-phase-caution{border-inline-start:3px solid #c88a2a;padding-inline-start:7px}
    .wd-phase-detail{grid-column:1/-1;min-width:0;max-width:100%;margin-block:6px;font-size:13px;line-height:1.6;white-space:normal;overflow-wrap:anywhere;text-align:left}
    .wd-phase-detail>summary{padding:8px 0;cursor:pointer;font-weight:600}
    .wd-phase-detail>summary:focus-visible{outline:2px solid var(--brand);outline-offset:2px}
    .wd-phase-detail>summary span{font-size:12px;font-weight:400;opacity:.8}
    .wd-phase-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:8px;font-variant-numeric:tabular-nums}
    .wd-phase-grid>section{padding:10px 12px;min-width:0;background:var(--wash);border:1px solid var(--line);border-radius:8px}
    .wd-phase-grid>section:last-child{grid-column:1/-1;border-inline-start:3px solid var(--brand)}
    .wd-phase-grid h4{margin:0 0 6px;font-size:13px}
    .wd-phase-grid p{margin:4px 0}
    .wd-phase-swing{display:grid;grid-template-columns:auto minmax(0,1fr) auto minmax(0,1fr);gap:5px;margin-block:6px}
    .wd-phase-detail small{display:block;opacity:.78;font-size:12px}
  `
}
