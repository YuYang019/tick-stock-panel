// One set of lenses over a fixed membership. No write to score parts or trade rules.
const rdModes={base:'默认顺序',position:'位置复核',path:'路径质量',strength:'原始强度',one:'本周爆发',four:'四周爆发'}
function rdEfficiency(x){
  if(x?.flat)return '没有波动'
  if(!Number.isFinite(x?.er))return '资料不足'
  if(x.er<0)return '净下行'
  if(x.er===0)return '涨跌相抵'
  if(x.er===1)return '高'
  if(!(x.er_total>=3&&Number.isFinite(x.er_pct)))return '样本不足'
  return x.er_pct>200/3?'高':x.er_pct>100/3?'一般':'低'
}
function rdBand(p,labels){
  return !Number.isFinite(p)?'资料不足':labels[p>200/3?0:p>100/3?1:2]
}
function rdPath(q){
  if(!q?.reading?.rank)return q?.reason==='direction'?(q.gain26>0?'趋势未转正':'半年未上涨'):'路径待补'
  return rdBand(q.percentiles?.[0],['走势流畅','流畅度一般','波动反复'])
}
function rdSurge(b){
  if(!b)return '资料不足'
  if(b.gain1<=0)return b.gain1<0&&b.gain4>0?'本周回落':'本周未涨'
  if(b.gain4<0)return '反弹未收复'
  return b.gain4<=b.gain1?'本周拉起':'前三周也上涨'
}
function rdPeers(x){
  return x?.peers?x.up+'/'+x.peers+' 家上涨'+(x.peers<5?' · 样本小':''):'同业不足'
}
function rdLimit(ui,r){
  if(!Number.isFinite(ui.rules?.maxGain)||!Number.isFinite(r.r13))return null
  return r.r13>ui.rules.maxGain+1e-12
}
function rdGap(r){
  return Number.isFinite(r.close)&&r.m10>0?r.close/r.m10-1:null
}
function rdRows(ui,s,list){
  const mode=ui.rdMode||'base'
  const visible=ui.rdCap&&Number.isFinite(ui.rules?.maxGain)?list.filter(a=>rdLimit(ui,s.stocks[a.symbol])===false):list
  if(mode==='base')return visible
  const key=a=>{
    const k=a.symbol,r=s.stocks[k],q=s.quality?.rows[k]
    if(mode==='position'){
      const over=rdLimit(ui,r),gap=rdGap(r)
      return [over===null?2:+over,gap===null?Infinity:Math.abs(gap)]
    }
    const v=mode==='path'?q?.reading?.rank:mode==='strength'?r.rps:mode==='one'?q?.burst?.pct1:q?.burst?.pct4
    return [0,Number.isFinite(v)?(mode==='path'?v:-v):Infinity]
  }
  return visible.map(a=>({a,key:key(a)})).sort((a,b)=>a.key[0]-b.key[0]||a.key[1]-b.key[1]||
    (a.a.rank??Infinity)-(b.a.rank??Infinity)||a.a.symbol.localeCompare(b.a.symbol)).map(x=>x.a)
}
function rdToggle(ui,k,r){
  const on=ui.rdCodes?.includes(k)
  return `<button class="rd-toggle" data-a="rdPick:${k}" aria-pressed="${!!on}" aria-label="对比${esc(r.name||k)}" title="${on?'移出对比':'加入同周对比'}">${on?'✓':'＋'}</button>`
}
function rdTools(ui,s,before,rows){
  const {btn,pct}=weeklyUI,mode=ui.rdMode||'base',p=ui.rdCodes||[]
  const valid=rows.filter(a=>s.quality?.rows[a.symbol]?.reading?.rank).length
  const over=before.filter(a=>rdLimit(ui,s.stocks[a.symbol])===true).length
  const notes={
    base:'原榜名次保留',position:'先按涨幅分组，再看谁离十周线近',path:`上行可比 ${valid} 只，其余列在后面`,
    strength:'按全市场 13 周强度排名',one:'按本周涨幅分位排序',four:'按近四周涨幅分位排序'
  }
  const cap=Number.isFinite(ui.rules?.maxGain)
  return `<section class="rd-tools" data-reading>
    <div class="row wrap"><div class="flex wrap">${Object.entries(rdModes).map(([k,v])=>btn('rdMode:'+k,v,'','ch'+(k===mode?' on':''))).join('')}</div>
    <div class="flex wrap">${cap?btn('rdCap',(ui.rdCap?'✓ ':'')+'仅看 13 周 ≤ '+pct(ui.rules.maxGain,1,false),'','ch'+(ui.rdCap?' on':'')):'<small>涨幅上限待补</small>'}
    ${btn('rdReset','恢复原序','','link')}</div></div>
    <div class="row wrap"><div class="flex wrap"><small>${ui.view===0&&mode==='base'?'':notes[mode]+' · '}${rows.length} 只${ui.rdCap?' · 已隐藏 '+(before.length-rows.length)+' 只':cap?' · 超线 '+over+' 只':''}</small>
    ${p.map(k=>btn('rdPick:'+k,esc(s.stocks[k]?.name||k)+' ×','','link')).join('')}${p.length?btn('rdClear','清空','','link'):''}</div>
    <div class="flex wrap">${btn('rdStudy','评分实证','','link')}${rows.length?btn('rdReview','复核名单','history','link'):''}
    ${btn('rdCompare',p.length>1?'对比 '+p.length+' 家公司':'选 2–3 家对比','','btn'+(p.length>1?' primary':''))}</div></div>
    </section>`
}
function rdFacts(ui,s,k){
  const {ret,num,ratio}=weeklyUI,r=s.stocks[k],q=s.quality?.rows[k],x=q?.reading,b=q?.burst
  const pair=(a,b)=>`<span>${a}</span>${b?'<small>'+b+'</small>':''}`
  const high='距年高 '+ret(ratio(r.close,x?.high52)),gap='距十周线 '+ret(rdGap(r))
  const path=x?.rank?'路径 #'+x.rank+' / '+x.total:rdPath(q)
  const efficiency=x?.er<0?'净下行':'上涨效率'+rdEfficiency(x)
  const flag=rdLimit(ui,r)?'<small class="amber">13 周涨幅超线</small>':''
  const strength='13 周 '+ret(r.r13)+' · 强度 '+num(r.rps,1)
  const rank=b?'本周分位 '+num(b.pct1,1)+' · 四周 '+num(b.pct4,1):'分位待补'
  if(ui.rdMode==='path')return [pair(path,efficiency)+flag,pair(rdPath(q),x?.hold!=null?'守上行线 '+x.hold+'/26 周':'守线待补')+`<small>最大回撤 ${ret(x?.drawdown)}</small>`]
  if(ui.rdMode==='strength')return [pair(strength,'半年 '+ret(q?.gain26))+flag,pair('本周 '+ret(b?.gain1)+' · 四周 '+ret(r.r4),'')]
  if(['one','four'].includes(ui.rdMode))return [pair('本周 '+ret(b?.gain1)+' · 四周 '+ret(b?.gain4),rank)+flag,
    pair(rdSurge(b),'此前三周 '+ret(rdPrior(b)))]
  if(ui.rdMode==='position')return [pair(strength,rdLimit(ui,r)===false?'未超涨幅线':flag?'':'资料待补')+flag,pair(gap,high)]
  return [pair(strength,path+' · '+efficiency)+flag,pair(gap+' · '+high,'')]
}
function rdPrior(b){
  return b&&b.gain1>-1?(1+b.gain4)/(1+b.gain1)-1:null
}
function rdDetail(q,r){
  const x=q.reading
  if(!x)return ''
  const {num,ret,ratio,kv}=weeklyUI
  const grade=rdEfficiency(x)
  return `<div class="rd-quality mt" data-rd-quality>
    <div class="row wrap"><b>上涨效率</b><b class="${grade==='高'?'blue':['低','净下行'].includes(grade)?'amber':''}">${grade}</b></div>
    ${kv('上行路径',rdPath(q)+(x.rank?' · #'+x.rank+' / '+x.total:''))}
    ${q.rank?kv('守住上行十周线',rdBand(q.percentiles[1],['经常守住','表现一般','较少守住'])+' · '+q.hold+'/26 周'):x.hold!=null?kv('守住上行十周线',x.hold+'/26 周'):''}
    ${kv('距 52 周高点',ret(ratio(r.close,x.high52),2))}
    ${kv('同业本周 · 不含本股',rdPeers(x))}
    ${!q.rank?kv('半年最大周收回撤',ret(x.drawdown)):''}
    <details><summary>查看数值与口径</summary>
    ${kv('方向效率 ER',num(x.er,3))}
    ${Number.isFinite(x.er)?`<p>每累计波动 1 元，净${x.er>=0?'涨':'跌'} ${num(Math.abs(x.er),3)} 元。</p>`:''}
    <p>近 26 周净价差除以每周绝对价差之和。净上涨股票按当周效率分三档，单边上涨直接记高。${x.er_total?'共 '+x.er_total+' 只，分位 '+num(x.er_pct,1)+'。':''}</p>
    <p>路径排名只看流畅度和守住上行十周线的周数，两项分位等权。各项在上行组内分三档。效率不加分。</p>
</details></div>`
}
function rdCompare(ui,s){
  const {ret,pct,num,ratio,btn}=weeklyUI,keys=ui.rdCodes
  const row=(name,show,accent='')=>`<div class="rd-band ${accent}"><small>${name}</small>${keys.map(k=>{
    const q=s.quality?.rows[k]||{}
    return '<div>'+show(s.stocks[k],q,q.reading||{},k,s.shortlist?.rows.get(k))+'</div>'
  }).join('')}</div>`
  const cell=(a,b)=>`<b>${a}</b><small>${b}</small>`
  return `<div class="rd-compare" style="--rd-n:${keys.length}">
    <div class="row wrap mb rd-actions"><b>${esc(s.day)} 周收</b><div class="flex wrap">${btn('rdReview:compare','复核这几只','history')}${btn('rdBrief','外部研究问题','','btn primary')}</div></div>
    ${row('公司',(r,q,x,k)=>cell(btn('rdStock:'+k,esc(r.name||k),'','link'),esc(r.l3_name||r.l1_name||k)),'rd-em')}
    ${row('综合研究分',(r,q,x,k)=>'<b>'+num(s.insights.rows[k].scores.general.total,1)+'</b>','rd-em')}
    ${row('综合原榜',(r,q,x,k,a)=>cell(a?'#'+a.rank:'榜外',({top:'综合前五',alert:'独立启动',fill:'综合递补'})[a?.reason]||k))}
    ${row('近 26 周',(r,q,x,k)=>'<span class="plot mini" data-mode="mini" data-bars="26" data-plot="'+k+'"></span>')}
    ${row('本周',(r,q)=>cell(ret(q.burst?.gain1??ratio(r.close,r.prev_close),2),'分位 '+num(q.burst?.pct1,1)),'rd-em')}
    ${row('此前三周',(r,q)=>cell(ret(rdPrior(q.burst),2),rdSurge(q.burst)))}
    ${row('近四周',(r,q)=>cell(ret(r.r4,2),'分位 '+num(q.burst?.pct4,1)))}
    ${row('近 13 周',r=>cell(ret(r.r13,2),'强度 '+num(r.rps,1)))}
    ${row('近 26 周',(r,q)=>cell(ret(q.gain26,2),q.weekly_rate==null?'趋势待补':q.weekly_rate>0?'趋势向上':'趋势未转正'))}
    ${row('上涨效率',(r,q,x)=>'<b>'+rdEfficiency(x)+'</b>','rd-em')}
    ${row('上行路径',(r,q,x)=>cell(rdPath(q),x.rank?'#'+x.rank+' / '+x.total:'未参与排名'))}
    ${row('守上行线',(r,q,x)=>x.hold!=null?x.hold+' / 26 周':'—')}
    ${row('最大回撤',(r,q,x)=>pct(x.drawdown,2))}
    ${row('价格位置',(r,q,x)=>cell('距十周线 '+pct(rdGap(r)),'距年高 '+pct(ratio(r.close,x.high52))))}
    ${row('同业本周',(r,q,x)=>rdPeers(x))}
    ${row('下周复核',(r,q,x,k)=>cell('前高 '+num(s.insights.rows[k]?.h4),rdLimit(ui,r)===null?'上限待补':rdLimit(ui,r)?'<span class="amber">涨幅超线</span>':'未超涨幅线'))}
    <p class="sm mt">同业按当周细分行业剔除本股。前高为此前四周最高价。点公司看走势，返回继续对比。</p></div>`
}
function rdPublic(s,keys){
  const {pct,num}=weeklyUI
  const items=keys.map(k=>{
    const r=s.stocks[k],q=s.quality?.rows[k],x=q?.reading
    return {symbol:k,name:r.name,industry:r.l3_name,close:r.close,gain1:q?.burst?.gain1,prior3:rdPrior(q?.burst),
      gain4:r.r4,gain13:r.r13,gain26:q?.gain26,high4:s.insights.rows[k]?.h4,ma10:r.m10,
      high52:x?.high52,er26:x?.er,efficiency:rdEfficiency(x),peers:x?.peers,up:x?.up}
  })
  const facts=items.map(r=>r.name+'（'+r.symbol+'，'+(r.industry||'行业待补')+'）周收 '+num(r.close)+'，本周 '+pct(r.gain1,2)+'，此前三周 '+pct(r.prior3,2)+'，近 13 周 '+pct(r.gain13,2)+'，上涨效率'+r.efficiency+'，十周线 '+num(r.ma10)+'，前四周高点 '+num(r.high4)+'，同业 '+rdPeers(r)+'。')
  const prompt=['只使用截至 '+s.day+' 已公开的资料，逐条注明来源、日期，区分事实、假设和未知。',...facts,
    '哪些新增事实能解释强弱差异？核实共同催化、业务关联、订单兑现和利润归属，区分直接受益与短期反弹。',
    '逐家列出反证、未来四周的证伪条件与最早复核日期。缺资料请明示，不以价格推断机构意图。'].join('\n\n')
  return {schema:'weekly.comparison.v1',day:s.day,source_id:s.insights.source_id,price_basis:'qfq',items,prompt}
}
function rdBrief(node,s,keys){
  const pack=rdPublic(s,keys),doc=node.ownerDocument
  node.innerHTML=`<p class="sm">仅含截至 ${esc(s.day)} 的公开行情和问题，不自动发送。</p><textarea class="rd-text mt" readonly></textarea>
    <div class="row wrap mt"><button class="btn primary" data-rd-copy>复制文字</button><button class="btn" data-rd-file>下载公开包</button>${weeklyUI.btn('rdCompare:back','返回对比','','link')}</div><small role="status"></small>`
  const field=node.querySelector('textarea')
  field.value=pack.prompt
  node.querySelector('[data-rd-copy]').onclick=async()=>{
    try{await doc.defaultView.navigator.clipboard.writeText(field.value);node.querySelector('small').textContent='已复制'}
    catch{field.focus();field.select();node.querySelector('small').textContent='文字已选中，请手动复制'}
  }
  node.querySelector('[data-rd-file]').onclick=()=>drSaveFile(doc,'同周对比-'+s.day,pack)
}

async function rdReview(node,ctx,s,keys,compare){
  const {btn,ret}=weeklyUI
  node.innerHTML='<p class="sm">正在核对后续完整周收…</p>'
  try{
    const z=await ctx.api.extensionRequest('research.weekly-desk','reading-review?as_of='+friday(s.day),{quiet:true,timeoutMs:120000})
    if(!node.isConnected)return
    if(z.meta?.day!==s.day||z.meta.source_id!==s.insights.source_id||!z.periods||keys.some(k=>!z.rows[k]))throw Error()
    let idx=z.periods.length-1,pg=0
    function paint(){
      const col=z.periods[idx],values=keys.map(k=>z.rows[k][idx]),valid=values.filter(x=>x?.gain!=null),paths=values.filter(x=>x?.peak!=null)
      const mean=valid.length?valid.reduce((sum,x)=>sum+x.gain,0)/valid.length:null
      const ratio=test=>paths.length?paths.filter(test).length+'/'+paths.length:'—'
      node.innerHTML=`<div class="row wrap"><b>${esc(s.day)} 起 · 固定 ${keys.length} 只</b>${compare?btn('rdCompare:back','返回对比','','link'):''}</div>
      <div class="flex wrap mt">${[1,2,3,4,13,26].map((n,i)=>i<z.periods.length?'<button class="ch '+(idx===i?'on':'')+'" data-rd-period="'+i+'">'+n+' 周</button>':'<small>'+n+' 周未到期</small>').join('')}</div>
      ${col?`<div class="hint mt">截至 ${esc(col.day)}　平均 ${ret(mean,2)}　期末缺价 ${keys.length-valid.length} 只
        <small>完整路径中，曾涨至少 50% 有 ${ratio(x=>x.peak>=.5)}，曾跌至少 20% 有 ${ratio(x=>x.trough<=-.2)}。</small></div>
        <div class="rd-history mt"><small>入选时</small><small>累计涨跌</small><small>期间最高</small><small>期间最低</small>
        ${keys.slice(pg*10,pg*10+10).map(k=>{
          const x=z.rows[k][idx],a=s.shortlist?.rows.get(k)
          return '<span>'+esc(s.stocks[k].name||k)+'<small>'+(a?'原榜 #'+a.rank:'榜外')+'</small></span>'+[x.gain,x.peak,x.trough].map(v=>'<b>'+ret(v,2)+'</b>').join('')
        }).join('')}</div>
        <div class="flex wrap mt">${pg?'<button class="link" data-rd-page="-1">上一页</button>':''}${pg+1} / ${Math.ceil(keys.length/10)}${(pg+1)*10<keys.length?'<button class="link" data-rd-page="1">下一页</button>':''}</div>`:'<p class="hint mt">起始周后还没有完整周收。</p>'}
        <p class="sm mt">以当时周收为基准，复核到 ${esc(z.through)}，最长 26 周。离榜不补位，缺价不计均值。仅为本次所选名单的价格表现。</p>`
      for(const b of node.querySelectorAll('[data-rd-period]'))b.onclick=()=>{idx=+b.dataset.rdPeriod;paint()}
      for(const b of node.querySelectorAll('[data-rd-page]'))b.onclick=()=>{pg+=Number(b.dataset.rdPage);paint()}
    }
    paint()
  }catch{node.innerHTML='<p class="hint amber">未取得同一版本的后续周收，请核对行情和历史归档后重试。</p>'+btn(compare?'rdReview:compare':'rdReview','重试')}
}
