// Public, same-week views. The backend owns event timing, members and returns.
const mlLabels={fresh:'本周新进',follow:'启动后跟踪',rising:'持续转强',falling:'前排回落',strong:'本周强势',weekly:'周涨幅全榜'}
const mlStates={new:'待跟踪',held:'连续守住',partial:'回吐部分',lost:'跌破起点',recovered:'重新收复',incomplete:'资料不全'}
const mlGroups=['fresh','follow','rising','falling']
const mlLast=g=>g.event?.follow.at(-1)
function mlBuckets(s){
  const all=s.quality.directions, tracked=all.concat(s.quality.tracking_only||[])
  const weekly=all.slice().sort((a,b)=>a.week_rank-b.week_rank)
  return {
    weekly,strong:weekly.filter(g=>g.weekly_strong),
    fresh:weekly.filter(g=>g.event?.age===0),
    follow:tracked.filter(g=>g.event?.age>0).sort((a,b)=>(mlLast(b).gain??-Infinity)-(mlLast(a).gain??-Infinity)),
    rising:all.filter(g=>g.rising).sort((a,b)=>b.run-a.run||
      ((b.old_rank??-Infinity)-b.rank)-((a.old_rank??-Infinity)-a.rank)||a.rank-b.rank),
    falling:all.filter(g=>g.falling).sort((a,b)=>a.gain4-b.gain4)
  }
}
function mlState(g){
  const state=g.event?.state
  return weeklyUI.tag(mlStates[state]||'待核对',['lost','partial','incomplete'].includes(state)?'amber':'blue')
}
function mlSummary(g){
  const {pct}=weeklyUI,e=g.event
  if(e){
    const f=mlLast(g)
    return e.day+' 启动 '+pct(e.gain,2)+'，'+(f?e.state==='incomplete'?'后续缺价，暂不判断承接':
      '随后 '+e.age+' 周 '+pct(f.gain,2)+'，'+f.held+'/'+e.size+' 家守住启动周收盘。':'后续待观察。')
  }
  return '近 4 周 '+pct(g.gain4,2)+'，'+(g.run!=null?g.run+' 周跑赢指数。':'缺少完整指数。')
}
function mlTrail(g){
  const {pct}=weeklyUI,e=g.event
  if(!e)return `<div class="ml-weeks">${g.excess.map((v,i)=>`<div><small>${i===3?'本周':3-i+' 周前'}</small><b>${pct(v,2)}</b></div>`).join('')}</div>
    <p class="sm">逐周相对中证全指的收益差。站上十周线 ${g.prev_ma} → ${g.ma} 家。${g.fresh_known?'':' 历史或指数不足，无法核实新进。'}</p>`
  const step=(day,t,v,n)=>`<div><small>${day?esc(day.slice(5))+' · ':''}${t}</small><b>${weeklyUI.ret(v,2)}</b><small>${n}</small></div>`
  const f=mlLast(g)
  return `<div class="ml-weeks">${step(e.day,'启动',e.gain,'上涨 '+e.up+'/'+e.size)}
    ${[0,1,2].map(i=>{
      const x=e.follow[i]
      return step(x?.day,'第 '+(i+1)+' 周',x?.gain??null,!x?'待收盘':x.held==null?'有效 '+x.valid+'/'+e.size:'守住 '+x.held+'/'+e.size)
    }).join('')}</div>
    <p class="sm">首格为启动周涨跌。后续各周从启动周收盘起算，固定当时 ${e.size} 家。守住按各股收盘不低于自身启动周收盘统计。</p>
    <div class="hint mt ${['partial','lost','incomplete'].includes(e.state)?'amber':'teal'}">${mlStates[e.state]}　${!f?'本周首次达标，下周再看承接。':e.state==='incomplete'?'观察期间有缺价，不补入新成员。':
    f.held+'/'+e.size+' 家守住启动周，'+f.above_base+'/'+e.size+' 家不低于启动前。同期指数 '+pct(f.benchmark,2)+'。'}</div>`
}
function mlDetail(s,g,day){
  if(!g)return '<div class="empty">请选择一个行业查看证据。</div>'
  const {btn,pct}=weeklyUI,i=s.quality.directions.indexOf(g)
  const codes=g.comparison||[],labels=['本期领涨',codes[1]===g.previous_leader?'上期领涨':'本期次席','四周偏弱']
  return `<div class="row wrap"><h3>${esc(g.name)}</h3><small>${i<0?'仅跟踪启动样本':'本期有效 '+g.valid+' / '+g.total+' 家'}</small></div>
   ${i<0?'':`<div class="ml-numbers">${[['本周',g.gain1],['完整 4 周',g.gain4],['完整 13 周',g.gain13]].map(([k,v])=>`<div><small>${k}</small><b>${weeklyUI.ret(v,2)}</b></div>`).join('')}</div>`}
   ${i<0?'':mlCohort(g,i,day)}
   <h3 class="gap">${g.event?'启动周与后续三周':'每周相对表现'}</h3>${mlTrail(g)}
   ${i<0?'<p class="sm mt">当前可比样本不足，原观察仍保留。</p>':`<div class="row wrap gap"><h3>一起查哪三家</h3><small>近 4 周涨跌</small></div>
    ${codes.map((k,j)=>`<div class="ml-company"><small>${labels[j]}</small>${btn('mainStock:'+i+':'+k+':compare',esc(s.stocks[k]?.name||k),'','link')}<b>${weeklyUI.ret(s.stocks[k]?.r4,2)}</b></div>`).join('')}
    ${g.peers>0?'<p class="sm mt">剔除本期 13 周领涨者后，其余 '+g.peers+' 家中有 '+g.advancing+' 家近四周上涨。</p>':''}
    <p class="sm mt">本期与四周前均取 13 周领涨者。原领涨者重复或不在本期可比池时用当前第二名，另选其余公司中四周最弱者。</p>
    <div class="flex wrap mt">${btn('mainCompare:'+i,'对比 3 家公司','agent','btn primary')}${btn('mainPack:'+i,'复制问题与数据','copy','link')}</div>`}
  `
}
function mlBoard(s,ui,mode,query){
  const {pct,btn,ret}=weeklyUI, buckets=mlBuckets(s),all=s.quality.directions
  const age=mode==='follow'?Number(ui.mainAge)||0:0
  const match=g=>!query||g.name.toUpperCase().includes(query)||[...g.leaders,...(g.comparison||[])].some(k=>k.includes(query)||s.stocks[k]?.name?.toUpperCase().includes(query))
  const rows=query?buckets.weekly.filter(match):buckets[mode].filter(g=>!age||g.event?.age===age)
  const pages=Math.max(1,Math.ceil(rows.length/8)),page=Math.min(pages-1,ui.mainPage||0)
  const visible=rows.slice(page*8,page*8+8), selected=visible[ui.mainRow]||visible[0]
  const follow=!query&&mode==='follow', speed=!!query||['fresh','weekly','strong'].includes(mode)
  const tabs=(keys,action,key)=>keys.map(([id,label])=>btn(action+':'+id,label,'','ch'+(id===key?' on':''))).join('')
  const columns=follow?['行业','启动周','当周涨跌','启动后','守住家数','状态']:speed?
    ['行业','周排名','本周涨跌','上涨家数','近 4 周','近 13 周']:['行业','强度名次','前 4 周','近 4 周','同行上涨','跑赢周']
  const values=g=>follow?[g.event.day.slice(5),ret(g.event.gain,2),ret(mlLast(g).gain,2),mlLast(g).held==null?'—':mlLast(g).held+'/'+g.event.size,mlState(g)]:
    speed?['#'+g.week_rank,ret(g.gain1,2),g.weekly_up+'/'+g.valid,ret(g.gain4,2),ret(g.gain13,2)]:
    [(g.old_rank??'—')+' → '+g.rank,ret(g.prev4,2),ret(g.gain4,2),g.advancing+'/'+g.peers,(g.run??'—')+'/4']
  const notes={fresh:'本周上涨并跑赢中证全指，涨幅前 10%，前四周均未达标。',follow:'按启动后累计涨幅排序。切换同一批次，比较后续表现。',rising:'至少三周跑赢，先看跑赢周数，再看 13 周强度升幅。',falling:'四周前强度居前 20%，近四周下跌且跑输指数。'}
  return `<div class="ml-cards">${mlGroups.map(key=>{
    const g=buckets[key][0],e=g?.event
    const text=!g?'暂无可核实的行业':key==='fresh'?'本周 '+pct(g.gain1,2)+' · '+g.weekly_up+'/'+g.valid+' 家上涨':
      key==='follow'?e.day.slice(5)+' 启动 '+pct(e.gain,2)+' · 随后 '+pct(mlLast(g).gain,2):
      key==='rising'?g.run+' 周跑赢 · 近四周 '+pct(g.gain4,2):'站上十周线 '+g.prev_ma+' → '+g.ma+' 家'
    return `<button data-a="mainOrder:${key}" aria-pressed="${!query&&mode===key}"><small>${mlLabels[key]} · ${buckets[key].length}</small><b>${esc(g?.name||'—')}</b><span>${esc(text)}</span></button>`
  }).join('')}</div>
  ${!all.some(g=>g.fresh_known)?'<div class="hint mt">完整行业历史、指数或可比行业数不足，暂不判断新进。可查看周涨幅全榜。</div>':''}
  <div class="ml-split"><section class="panel pad">
  <div class="row wrap"><h3>${query?'匹配行业':mlLabels[mode]} · ${rows.length}</h3>${btn('mainPack','研究各类首项','agent','link')}</div>
  <p class="sm mt6">${query?'搜索全部合格行业，保留本周涨幅排名。':notes[mode]||'按本周完整涨幅排序，重复走强仍可见。'}</p>
  ${follow?`<div class="flex wrap mt">${tabs([0,1,2,3].map(n=>[n,n?'第 '+n+' 周 · '+buckets.follow.filter(g=>g.event.age===n).length:'全部批次']),'mainAge',age)}</div>`:speed&&!query?`<div class="flex wrap mt">${tabs(['fresh','strong','weekly'].map(k=>[k,mlLabels[k]+' '+buckets[k].length]),'mainOrder',mode)}</div>`:''}
  <div class="ml-lines mt"><div class="ml-line ml-head">${columns.map(k=>'<span>'+k+'</span>').join('')}</div>
  ${visible.map((g,i)=>`<button class="ml-line" data-a="mainRow:${i}" aria-pressed="${selected===g}"><b>${esc(g.name)}</b>${values(g).map((x,j)=>`<span><small>${columns[j+1]}</small>${x}</span>`).join('')}</button>`).join('')||'<div class="empty">当前范围没有记录。可清空搜索或查看周涨幅全榜。</div>'}</div>
  <div class="row wrap mt"><small>${follow?'守住以启动周收盘为准':speed?'按周涨幅排名':'名次为四周前 → 本周'}</small><div class="flex">${page?btn('mainPage:'+(page-1),'上一页','','link'):''}<small>${page+1} / ${pages}</small>${page+1<pages?btn('mainPage:'+(page+1),'下一页','','link'):''}</div></div></section>
  <section data-ml-detail class="panel pad">${mlDetail(s,selected,ui.mainStart)}</section></div>`
}

function mlResearch(s,index,day){
  const meta={schema:'weekly.directions.v1',day:s.day,source_id:s.insights?.source_id,
    price_basis:'qfq',unit:'涨跌为小数，评分为 0–100'}
  if(index==='all')return {...meta,scope:'all',items:s.quality.directions,tracking_only:s.quality.tracking_only||[]}
  const one=index!=null,groups=mlBuckets(s)
  const selected=one?[[null,s.quality.directions[index]]]:mlGroups.map(k=>[k,groups[k][0]]).filter(([,g])=>g)
  const items=selected.map(([k,g])=>({
    reason:k?mlLabels[k]:'指定行业',direction:g,
    companies:(g.comparison||[]).map(code=>{
      const r=s.stocks[code],q=s.quality.rows[code]
      return {symbol:code,name:r.name,gain4:r.r4,gain13:r.r13,research_score:s.insights?.rows?.[code]?.scores?.general?.total,burst:q.burst?pickFacts(q.burst,'gain1 gain4 pct1 pct4 total'):null}
    })
  }))
  const lines=items.map(({direction:g,companies,reason})=>
    reason+' · '+g.name+'　'+mlSummary(g)+mlEvidence(g,day)+' 近 13 周 '+weeklyUI.pct(g.gain13,2)+'，近 4 周 '+weeklyUI.pct(g.gain4,2)+'。'+companies.map(c=>c.name+' '+c.symbol+' 四周 '+weeklyUI.pct(c.gain4,2)).join('，'))
  return {...meta,
    scope:one?'selected':'first_per_group',items,
    prompt:['请只用截至 '+s.day+' 北京时间收盘已公开的原文，先独立检验下列市场变化。',...lines,
      '核实领涨者与落后者的实际业务、客户和新增订单，比较共同需求、盈利变化和超跌修复。给出最强反证、来源链接、首次披露日和下次复核条件。资料不足保留未知，不推断资金身份。'].join('\n')}
}
function mlShare(node,payload){
  node.closest('.sheet').classList.add('recap-wide')
  node.innerHTML=`<p class="sm">${esc(payload.day)} 周收 · ${payload.scope==='selected'?'当前行业':'各类取首项，可重叠，空组跳过'} · 仅公开行情，手动分享</p>
    <textarea class="field wide mt" rows="12" data-ml-prompt aria-label="研究问题与数据" readonly></textarea>
    <div class="flex wrap mt"><button class="btn primary" data-ml-copy>复制问题与数据</button><button class="btn" data-ml-save>下载证据 JSON</button>${weeklyUI.btn('mainlines','返回产业主线','','link')}</div><p class="sm mt" role="status"></p>`
  const text=node.querySelector('textarea'),doc=node.ownerDocument,status=node.querySelector('[role=status]')
  text.value=payload.prompt
  node.querySelector('[data-ml-copy]').onclick=async()=>{
    try{await doc.defaultView.navigator.clipboard.writeText(text.value);status.textContent='已复制，请交给外部客户端核实。'}
    catch{text.focus();text.select();status.textContent='请手动复制已选文字。'}
  }
  node.querySelector('[data-ml-save]').onclick=()=>drSaveFile(doc,'产业主线-'+payload.day,payload)
}
// Same-date breadth and the original members' path answer different questions.
function mlHeadline(g){
  if(!g?.valid||!Number.isFinite(g.gain1))return '行业资料待补'
  if(g.falling)return '前排回落'
  if(g.weekly_up*2>g.valid&&g.gain4<0)return '本周普涨，四周仍跌'
  if(g.weekly_up*2<g.valid&&g.gain4>0)return '四周上涨，本周多数回落'
  if(g.ma*2<g.valid&&g.weekly_up*2>g.valid)return '本周普涨，多数仍在十周线下'
  if(g.rising)return '近四周持续转强'
  return g.weekly_up*2>g.valid?'本周多数上涨':'本周上涨未过半'
}
function mlAnchor(g,day){
  const rows=g?.cohorts||[]
  return rows.find(x=>x.day===day)||rows.find(x=>x.day===g.event?.day)||rows.at(-1)
}
function mlEvidence(g,day){
  const r=mlAnchor(g,day)
  if(!r)return ''
  return ' 固定 '+r.day+' 的 '+r.size+' 家，'+(r.gain==null?'后续覆盖不足。':
    r.held+'/'+r.valid+' 家周收不低于起点，累计涨跌中位数 '+weeklyUI.pct(r.gain,2)+'。')
}
function mlCohort(g,i,day){
  const r=mlAnchor(g,day)
  const bar=(label,n,total)=>`<div class="cw-gauge"><span>${label}</span><i><i style="width:${total?Math.max(0,Math.min(100,n*100/total)):0}%"></i></i><b>${total?n+' / '+total:'待补'}</b></div>`
  if(!r)return '<div class="sm mt">历史成分不足，先看当周覆盖。</div>'
  const result=r.gain==null?'同批有效价格不足，不判断延续。':
    r.held*2<r.valid?'从这个起点看，多数公司已经回落。':
    r.held*2===r.valid?'从这个起点看，仍有一半公司守住。':'从这个起点看，多数公司仍守住。'
  return `<section class="cw-cohort" data-ml-cohort="${i}">
    <h3>${mlHeadline(g)}</h3>
    ${bar('本周上涨',g.weekly_up,g.valid)}${bar('站上十周线',g.ma,g.valid)}
    <div class="row wrap cw-line"><b>固定同行复核</b>
    <select class="select" data-ml-start="${i}" aria-label="固定行业样本的起始周">
    ${[...g.cohorts].reverse().map(b=>`<option value="${esc(b.day)}" ${r===b?'selected':''}>${esc(b.day)} · ${b.age} 周前${g.event?.day===b.day?' · 启动':''}</option>`).join('')}</select></div>
    <small>周涨幅排名　第 ${r.week_rank} → 第 ${g.week_rank}　·　固定 ${r.size} 家 · 有效 ${r.valid} 家 · 累计中位数 ${weeklyUI.ret(r.gain,2)}</small>
    ${bar('周收不低于起点',r.held,r.valid)}${bar('同批站上十周线',r.ma,r.ma_valid)}
    <p class="sm">${result} 成分按起点锁定，缺价单列。</p>
  </section>`
}
