// Frozen P0 cross-sectional research, 2017-12-29 through 2026-12-18.
// Rows follow rdMethods. Fractions: end return, reached +50%, reached -20%.
const rdStudyResults={
  4:{weeks:456,mean:0.00335657,rows:[
    [-0.01018294, 0.03310527, 0.15471198],
    [-0.02614143, 0.05384445, 0.28517616],
    [-0.00474665, 0.02379903, 0.1449978],
    [-0.01000696, 0.0474817, 0.17461726],
    [-0.01378461, 0.03769401, 0.21064302],
    [-0.01258267, 0.02622301, 0.17496695],
    [-0.01253038, 0.02557883, 0.17574421],
    [-0.02023851, 0.02865961, 0.18761023],
    [-0.02523534, 0.05432373, 0.28115299],
    [-0.02890868, 0.03473451, 0.23915929],
    [-0.04084582, 0.06307109, 0.34856251],
  ]},
  13:{weeks:447,mean:0.0173051,rows:[
    [-0.00178357, 0.11401317, 0.39791052],
    [-0.06773701, 0.14139111, 0.6036488],
    [-0.01054692, 0.11869772, 0.44065114],
    [-0.01960956, 0.10736407, 0.38128011],
    [-0.02203836, 0.12342569, 0.43874513],
    [-0.01566126, 0.12063492, 0.43560091],
    [-0.02324957, 0.11692726, 0.44958078],
    [-0.05141071, 0.10603996, 0.51907357],
    [-0.06728848, 0.14194432, 0.60018257],
    [-0.05717619, 0.12266302, 0.57774738],
    [-0.07030785, 0.14367816, 0.62735632],
  ]},
  26:{weeks:434,mean:0.04084634,rows:[
    [0.00837861, 0.19745223, 0.52984194],
    [-0.08446863, 0.20147303, 0.72511285],
    [0.00249758, 0.20574388, 0.60169492],
    [-0.0172417, 0.17419355, 0.51756272],
    [-0.0172686, 0.20655816, 0.56725706],
    [0.00598546, 0.20873672, 0.56410862],
    [0.00419548, 0.20629699, 0.57612782],
    [-0.04893953, 0.18890201, 0.659268],
    [-0.08515041, 0.20066493, 0.72690572],
    [-0.05947281, 0.19587384, 0.69694095],
    [-0.09397919, 0.20081281, 0.74229022],
  ]},
}
const rdMethods=['综合研究分','RPS 13','52 周跳过近 4 周','距 52 周高点','方向效率 ER 26','26 周波调动量','双周期波调','年化趋势斜率 × R²','行业相对收益','26 周涨幅','4 周涨幅']
function rdStudySummary(h){
  const {rows,mean}=rdStudyResults[h]
  const compare=other=>{
    const points=(rows[0][0]-other)*100
    return Math.abs(points)<.005?'持平':(points>0?'高 ':'低 ')+weeklyUI.num(Math.abs(points),2)+' 个百分点'
  }
  return `${h} 周后，综合前十平均涨跌幅比按 13 周涨幅选出的前十${compare(rows[1][0])}，比全部可比候选${compare(mean)}。`
}
// Separate from the eleven-method table. This check requires all five
// contributions and measures the first boundary reached, not either extreme.
function rdFactorStudy(){
  return `<details class="mt" data-sc-study><summary>综合分接近时，优先看什么？</summary>
    <p class="mt"><b>看上涨效率。</b>结构项同为满分时，上涨效率与随后先涨五成略有正相关。2024 年以来这种关系已很弱，只作参考。</p>
    <p class="mt"><b>看半年最大回撤。</b>过去回撤较小的股票，后续先跌两成的风险相对较低。逐年验证时，预测改善仍不稳定，维持原评分权重。</p>
    <p class="sm mt">单独复核 2018-01-26 至 2026-09-18 的 443 个信号周。取综合榜五个分项齐全的记录，看随后 13 周周收先涨 50% 还是先跌 20%，行情截至 2026-12-18。样本和统计方法与上表不同。</p>
    </details>`
}
function rdStudy(node){
  const {table,ret,pct}=weeklyUI
  function show(h,expanded=false){
    const sample=rdStudyResults[h]
    node.innerHTML=`<section class="panel pad fc-study">
    <div class="row wrap"><div><h2>按综合分选前十，过去表现怎样？</h2>
     <small>固定研究样本 · 2017-12-29 至 2026-12-18 · ${sample.weeks} 个到期周</small></div>
     <div class="flex wrap">${[4,13,26].map(n=>`<button data-rd-h="${n}" aria-pressed="${n===h}" class="ch ${h===n?'on':''}">${n} 周</button>`).join('')}</div></div>
    <div class="hint mt"><b>${rdStudySummary(h)}</b><p>这是历史名单的表现，与所选周、个人权重和账户盈亏无关。</p></div>
    <div class="fc-facts mt">${[['综合前十',sample.rows[0][0]],['13 周强度前十',sample.rows[1][0]],['全部可比候选',sample.mean]].map(([label,value])=>`<span><small>${label}</small><b>${ret(value,2)}</b></span>`).join('')}</div>
    <details class="mt" ${expanded?'open':''}><summary>展开 11 种排序方法与风险对照</summary>
    ${table(['排序方法','期末均值','曾涨 ≥50%','曾跌 ≥20%'],sample.rows.map(([end,up,down],i)=>'<tr><td class="left">'+rdMethods[i]+'</td><td>'+ret(end,2)+'</td><td>'+pct(up,2,false)+'</td><td>'+pct(down,2,false)+'</td></tr>').join(''))}
    <p class="sm mt">每周限定 11 种方法都能计算的候选，各取前十，按周等权。期间极值看周收，曾涨和曾跌可同时发生。持有期有重叠，不能当作独立交易。</p>
    <p class="sm mt">使用当时固定权重。优先十只另有启动预警与去重，成交还受资金和交易条件限制。</p></details>
    ${h===13?rdFactorStudy():''}</section>`
    for(const el of node.querySelectorAll('[data-rd-h]'))el.onclick=()=>{
      const next=+el.dataset.rdH
      show(next,node.querySelector('details').open)
      node.querySelector('[data-rd-h="'+next+'"]')?.focus({preventScroll:true})
    }
  }
  show(13)
}

// Compare the previous public ten with the selected week's two consecutive closes.
// No current account, personal shortlist or subsequent quotes enter the result.
function rdPriorRows(s,day,v){
  if(!swingValidDay(day)||day>=s.day||v?.day!==day||v.version!=='priority-3'||!v.revision||!v.source_id||v.page!==1||
     !Array.isArray(v.selected)||v.selected.length>10||new Set(v.selected).size!==v.selected.length||
     !Array.isArray(v.items)||v.items.length!==v.selected.length||v.total!==v.items.length||
     !Number.isSafeInteger(v.full)||v.full<v.total||new Set(v.items.map(r=>r?.rank)).size!==v.total||
     v.items.some((r,i)=>!swingCode(r.symbol)||r.symbol!==v.selected[i]||!Number.isSafeInteger(r.rank)||r.rank<1||r.rank>v.full)){
    throw Error('上期优先名单与所选日期不一致')
  }
  return v.items.map(row=>{
    const k=row.symbol,r=s.stocks[k],a=r?.prev_close,b=r?.close
    const gain=a>0&&b>0&&Number.isFinite(a)&&Number.isFinite(b)?b/a-1:null
    return {k,rank:row.rank,name:r?.name||k,gain,stage:s.insights?.rows?.[k]?.weekly?.stage}
  })
}
async function rdPreviousBoard(ctx,s,day,alive,verifiedOnly=false){
  const pending=typeof wdShortRequests==='undefined'?null:wdShortRequests.get(s.insights)?.task
  const board=s.shortlist||await pending?.catch(()=>null)
  if(!alive())return null
  const prior=board?.day===s.day&&board.previous_day===day?board.previous_picks:null
  if(verifiedOnly&&prior?.day!==day)return null
  const v=prior?.day===day?prior:await ctx.api.extensionRequest('research.weekly-desk','priority?view=picks&size=10&as_of='+friday(day),{timeoutMs:180000,quiet:true})
  return alive()?{board:v,rows:rdPriorRows(s,day,v)}:null
}
async function rdLastWeek(node,ctx,s){
  const {ret,btn}=weeklyUI,days=s.quality?.days
  const day=days?.at(-1)===s.day?days.at(-2):null
  const retry=()=>{node.innerHTML='<p class="hint amber">上期名单暂不可用。'+btn('fcResults','重试','history','link')+'</p>'}
  if(!day||!swingValidDay(day)||day>=s.day){
    node.innerHTML='<p class="hint">缺少相邻两周的完整数据。仍可查往期记录。</p>'
    return
  }
  node.innerHTML='<div class="pad sm" role="status">正在核对 '+esc(day)+' 的优先十只…</div>'
  try{
    const result=await rdPreviousBoard(ctx,s,day,()=>node.isConnected)
    if(!result)return
    const {rows}=result
    if(!rows.length){node.innerHTML='<p class="hint">当周没有入选股票。</p>';return}
    const valid=rows.filter(t=>t.gain!=null)
    const average=valid.length?valid.reduce((a,t)=>a+t.gain,0)/valid.length:null
    const up=valid.filter(t=>t.gain>0).length,down=valid.filter(t=>t.gain<0).length
    node.innerHTML=`<section class="panel fc-last">
     <div class="row wrap fc-head"><div><h2>上期优先名单，过了一周表现如何？</h2>
       <small>${day} 入选 · 截至 ${s.day} · 固定 ${rows.length} 只，不补位</small></div>
       ${btn('short:picks','看所选周的机会','next','link')}</div>
     <div class="fc-facts"><span><small>一周平均涨跌</small><b>${ret(average,2)}</b></span>
      <span><small>上涨 / 持平 / 下跌</small><b>${up} / ${valid.length-up-down} / ${down}</b></span>
      <span><small>收盘价缺失</small><b>${rows.length-valid.length} 只</b></span></div>
     <div class="fc-last-row fc-last-header"><span>上期优先研究</span><span>入选时原榜</span><span>一周涨跌</span><span>本周状态</span></div>
     ${rows.map(r=>`<div class="fc-last-row">
       <div>${btn('fcPrior:'+r.k+':'+day,esc(r.name),'','link','看 '+day+' 入选时的依据')}<small>${r.k}</small></div>
       <span>#${r.rank}</span><b>${ret(r.gain,2)}</b><span>${esc(r.stage||'待核对')}</span>
      </div>`).join('')}
      <div class="sm fc-head">点击名称回到入选周。按复权周收计算，缺价不计入平均。公开名单不代表个人成交。</div></section>`
  }catch{if(node.isConnected)retry()}
}

function rdReviewNav(ui,overview,workbench){
  const {btn}=weeklyUI
  const active=ui.study?'rdStudy':ui.ledger?'wpLedger:1':ui.validation?'wpValidation':overview?'reviewHome':'wpLedger:0'
  const tab=(key,text)=>`<button data-a="${key}" class="ch ${active===key?'on':''}" aria-pressed="${active===key}">${text}</button>`
  return `<div class="fc-review-nav row wrap mb">
   <div class="flex wrap">${workbench?tab('reviewHome','名单表现'):''}${tab('wpLedger:1','我的成交')}${tab('wpValidation','策略模拟')}${workbench?tab('rdStudy','评分回测'):''}</div>
   <div class="flex wrap">${tab('wpLedger:0','往期名单')}${ui.canFollow&&typeof wmLog==='function'?btn('wmLog','周中名单','history','link'):''}
    ${workbench?btn('lifeLookup','查筛选依据','search','link'):''}${btn('wpReplay','主升回放','trend','link')}</div>
   </div><section id="wp-history" class="${ui.ledger?'panel pad':''}"></section>`
}
