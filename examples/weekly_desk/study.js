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
  const active=ui.ledger?'wpLedger:1':overview?ui.cwReview?.deep?'reviewMissed':'reviewHome':'wpLedger:0'
  const tab=(key,text)=>`<button data-a="${key}" ${key==='reviewMissed'?'data-cr-scan-toggle':''} class="ch ${active===key?'on':''}" aria-pressed="${active===key}">${text}</button>`
  return `<div class="fc-review-nav row wrap mb">
    <div class="flex wrap">
      ${workbench?tab('reviewHome','推荐表现')+(ui.cw?tab('reviewMissed','大牛股遗漏'):''):''}
      ${tab('wpLedger:1','我的成交')}
    </div>
    <details class="wr-extra" ${active==='wpLedger:0'?'open':''}><summary>往期与回放</summary><div class="flex wrap">
      ${tab('wpLedger:0','往期名单')}
      ${ui.canFollow&&typeof wmLog==='function'?btn('wmLog','周中名单','history','link'):''}
      ${workbench?btn('lifeLookup','筛选依据','search','link'):''}
      ${btn('wpReplay','主升回放','trend','link')}
    </div></details></div><section id="wp-history" class="${ui.ledger?'panel pad':''}"></section>`
}
