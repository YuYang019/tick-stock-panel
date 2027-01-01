// The lists are public. Reader filters never fill a hidden slot with another stock.
const sqStages={restart:'整理后再突破',base:'横盘整理',dip:'缩量回落',fast:'加速中',watch:'继续观察'}
const sqOutcomes={confirmed:'已首破',waiting:'等突破',expired:'到期未破',missing:'资料中断'}
const sqSources={saved:'当周留存',rebuilt:'历史重建',revised:'原名单 · 行情有修订'}
// A symbol can recur in separate screening combinations. Show the earliest
// ongoing observation, unless a prior batch just confirmed this week.
function sqProgress(d){
  const labels=new Map()
  for(const x of d?.tracked||[]){
    const last=labels.get(x.symbol)
    const priority=t=>t.status==='confirmed'&&t.confirmed===d.day?2:t.status==='waiting'?1:0
    if(last&&(priority(last)>priority(x)||priority(last)===priority(x)&&
      (x.status==='waiting'?last.day<=x.day:last.day>=x.day)))continue
    labels.set(x.symbol,x)
  }
  for(const [k,x] of labels){
    const source=x.source==='rebuilt'?'重建 · ':x.source==='revised'?'有修订 · ':''
    const status=x.status==='waiting'?x.age?'跟踪第 '+x.age+' 周':'本周纳入':
      x.status==='confirmed'?x.confirmed.slice(5)+' 首破':sqOutcomes[x.status]
    labels.set(k,source+status)
  }
  return labels
}
function sqMode(v){return v.dual?(v.impact?'both':'dual'):v.impact?'impact':'pre'}
function sqStrength(x){
  return x.dual?'涨跌都强':x.dual==null?'同行待补':x.down&&x.won_down*2>x.down?'回落抗跌':
    x.up&&x.won_up*2>x.up?'上涨领先':'暂无优势'
}
function sqImpact(x){return x.thin?'缩量易波动':x.impact?'上行更容易':x.impact==null?'冲击待补':'上行无优势'}
function sqMatch(v,x,s,ui){
  const a=s.stocks[x.symbol]
  const query=(v.term||'').trim().toUpperCase()
  return (!query||[x.symbol,a?.name,a?.l2_name,a?.l3_name].join(' ').toUpperCase().includes(query))
    &&(v.hidden||!a||pdVisible(ui,s,x.symbol))
}
function sqList(d,v,s,ui){
  const watch=v.section==='tracked',late=v.section==='late'
  const mode=sqMode(v),names=d.picks[mode]
  const byId=new Map(d.candidates.map(x=>[x.symbol,x]))
  const hits=x=>(!v.dual||x.dual)&&(!v.impact||x.impact)
  const batch=v.batch||d.weeks.at(-2)
  const progress=sqProgress(d)
  let rows,copy,options='',labels
  const choose=(id,title,on)=>`<label class="dg-check"><input type="checkbox" data-sq-opt="${id}" ${on?'checked':''}> ${title}</label>`
  const switches=(key,items,val)=>`<div class="dg-switch">${items.map(([k,l])=>`<button data-sq-${key}="${k}" aria-pressed="${val===k}">${esc(l)}</button>`).join('')}</div>`
  if(late){
    const all=d.over.filter(x=>rdLimit(ui,{r13:x.gain})===true)
    rows=all.filter(x=>!v.stage||x.phase===v.stage)
    copy='涨幅超出你的设置，继续跟踪走势。出现整理或再突破也不能绕过原参与条件。'
    options=switches('stage',[['','全部 '+all.length],...Object.entries(sqStages).map(([k,n])=>[k,n+' '+all.filter(x=>x.phase===k).length])],v.stage||'')
    labels=['行业','当前变化','13 周涨幅']
  }else{
    options=choose('dual','涨跌都强',v.dual)+choose('impact','上行更容易',v.impact)
    if(watch){
      rows=d.tracked.filter(x=>x.day===batch&&x.views.includes(mode))
      const ok=rows.filter(x=>x.status==='confirmed').length
      options+=switches('batch',d.weeks.slice(0,-1).reverse().map(k=>[k,k.slice(5)+' 那周']),batch)
      copy=`${batch} · ${esc(sqSources[rows[0]?.source]||'无候选')}　当时 ${rows.length} 只，已有 ${ok} 只首破。只跟四周，离榜仍保留。`
      labels=['跟踪结果','首次突破周','以来涨跌']
    }else{
      const all=d.candidates.filter(hits)
      rows=v.full?all:names.map(symbol=>({symbol,...(d.facts?.[symbol]||byId.get(symbol))}))
      copy=`距前高一成以内，仍在十周线上。${esc(sqSources[d.source])} · ${v.full?'符合 '+all.length+' 只':'本周观察 '+rows.length+' 只，前四周入选过的暂不重复'}。`
      options+=choose('full','看全部候选（'+all.length+'）',v.full)
      labels=['距前高','量价表现','13 周涨幅']
    }
  }
  const shown=rows.filter(x=>sqMatch(v,x,s,ui)),pages=Math.ceil(shown.length/10)
  v.p=Math.max(0,Math.min(v.p||0,pages-1))
  const one=x=>{
    const k=x.symbol,a=s.stocks[k],over=!watch&&!late&&rdLimit(ui,{r13:x.gain})
    const item=watch?[sqOutcomes[x.status],x.confirmed||'第 '+x.age+' 周',x.change]:
      late?[a?.l2_name||'待补',sqStages[x.phase]||'待补',x.gain]:[x.gap==null?'待补':dgSign(Math.abs(x.gap)),sqStrength(x),x.gain]
    const tracking=!watch&&progress.get(k)
    const extra=watch&&x.original?'当时距高点 '+dgSign(Math.abs(x.original.gap)):watch||late?'':sqImpact(x)
    return `<button type="button" class="dg-watch-row sq-result" data-dg-open="${esc(k)}" ${!a||!s.insights?.rows?.[k]?'disabled':''}>
      <b>${esc(a?.name||k)}<small>${esc(a?(watch||late?k:a.l2_name||k):'不在当周池')}</small></b>
      <span>${esc(item[0])}${tracking?'<small>'+esc(tracking)+'</small>':''}</span>
      <span>${esc(item[1])}${extra?'<small>'+esc(extra)+'</small>':''}</span>
      <span>${item[2]==null?'待补':weeklyUI.ret(item[2],1)}${over?'<small class="amber">涨幅超限</small>':''}</span>${weeklyUI.ic('next',14)}</button>`
  }
  return `<div class="dg-flex sq-opts">${options}</div>
    <div class="dg-say">${copy}${rows.length!==shown.length?' 筛选后显示 '+shown.length+' 只。':''}</div>
    ${shown.length?`<div class="dg-matrix"><div class="dg-watch-row dg-cols sq-result"><span>股票</span>${labels.map(t=>'<span>'+t+'</span>').join('')}</div>${shown.slice(v.p*10,v.p*10+10).map(one).join('')}</div>`:
      dgBlank('当前范围没有匹配项。可更换批次或取消阅读筛选。')}
    ${pages>1?`<div class="dg-flex dg-pager"><button data-sq-page="-1" ${v.p?'':'disabled'}>上一页</button><small>${v.p+1} / ${pages} 页</small><button data-sq-page="1" ${v.p+1<pages?'':'disabled'}>下一页</button></div>`:''}
    <details><summary>${late?'怎样区分整理和再突破？':'名单和量价表现怎么看？'}</summary>
      ${late?'<p>先看整理后再突破，再看缩量回落、横盘和加速。只按周收区分形态，涨幅上限仍由交易规则决定。</p>':
       '<p>近 13 周涨幅居前两成，近八周无同类突破，周收接近此前 13 周最高价但尚未突破。按涨幅排列。每种筛选组合独立取前十，搜索和少看偏好只改变显示。缺留存时按当时行情重建，不能证明当时看过。</p><p>近 20 日，同行涨和跌时都在多数日跑赢，记为涨跌都强。日均成交额没有下降、相同成交额下上涨幅度更大，记为上行更容易。缺样本不推断。四周内首次周收突破此前 13 周最高价才确认。</p>'}
      <small>这里用于观察，不替换首页十只，不推测资金身份。</small></details>`
}
function sqWatch(dest,v,s,ui,opts,refresh){
  const routes={pre:'突破前观察',tracked:'四周跟踪',paths:'突破起点',late:'超限跟踪'}
  v.section=v.section||'pre'
  if(v.section==='tracked'&&ui.purpose==='early'){
    v.dual??=['dual','both'].includes(ui.scKind)
    v.impact??=['impact','both'].includes(ui.scKind)
  }
  dest.innerHTML=`<div class="dg-switch sq-tabs" role="group" aria-label="观察范围">${Object.entries(routes).map(([k,t])=>`<button data-sq-section="${k}" aria-pressed="${v.section===k}">${t}</button>`).join('')}</div><div data-sq-area></div>`
  const area=dest.querySelector('[data-sq-area]')
  let request=0
  async function show(force=false){
    const id=++request,topic=v.section==='paths'?'watch':'radar'
    const current=()=>opts.alive()&&request===id
    area.onclick=area.oninput=area.onchange=null
    dest.setAttribute('aria-busy','true')
    area.innerHTML=dgBlank(topic==='watch'?dgLoading.watch:'正在核对周收、成交额和同行表现…')
    try{
      const r=await opts.service.read(topic,{},force)
      if(!current())return false
      if(!r.ready){
        area.innerHTML=dgBlank(r.reason||'本周资料待补。')+dgLink('data-dg-retry','重新核对')
      }else if(topic==='watch')dgWatch(area,r,v,s,ui)
      else results(r)
      opts.changed()
    }catch(e){
      if(!current())return false
      area.innerHTML=dgBlank(dgError(e))+dgLink('data-dg-retry','重试')
    }finally{
      if(current())dest.removeAttribute('aria-busy')
    }
    return true
  }
  function results(r){
    area.innerHTML=`<div class="dg-flex dg-filter"><input class="field" type="search" maxlength="48" placeholder="搜索名称、代码或行业" aria-label="搜索观察名单" data-sq-term value="${esc(v.term||'')}">
      <label class="dg-check"><input type="checkbox" data-sq-hide ${v.hidden?'checked':''}> 包含少看项</label></div><div data-sq-result></div>`
    const list=area.querySelector('[data-sq-result]')
    function paint(key=''){
      list.innerHTML=sqList(r,v,s,ui)
      if(key)list.querySelector(key)?.focus({preventScroll:true})
    }
    area.oninput=e=>{if(e.target.hasAttribute('data-sq-term')){v.term=e.target.value;v.p=0;paint()}}
    area.onchange=e=>{
      const id=e.target.dataset.sqOpt
      if(id)v[id]=e.target.checked
      else if(e.target.hasAttribute('data-sq-hide'))v.hidden=e.target.checked
      else return
      v.p=0;paint(id?'[data-sq-opt="'+id+'"]':'')
    }
    area.onclick=e=>{
      const el=e.target.closest('button'),a=el?.dataset
      if(!a)return
      if(a.sqPage){v.p+=Number(a.sqPage);paint();list.scrollIntoView({block:'nearest'});return}
      if(a.sqBatch)v.batch=a.sqBatch
      else if(a.sqStage!=null)v.stage=a.sqStage
      else return
      v.p=0;paint('[aria-pressed=true]')
    }
    paint()
  }
  dest.querySelector('.sq-tabs').onclick=e=>{
    const b=e.target.closest('button')
    if(!b||b.dataset.sqSection===v.section)return
    v.section=b.dataset.sqSection;v.p=0
    for(const el of b.parentElement.children)el.setAttribute('aria-pressed',String(el===b))
    show()
  }
  return show(refresh)
}
