import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
const {JSDOM}=createRequire(new URL('../../frontend/package.json',import.meta.url))('jsdom')

const src=(await Promise.all(['swing','layout','rules','alerts','recap','workbench','priority','participation','reading','guide-context','pulse','supply','guide-watch','screening','shortlist']
  .map(f=>readFile(new URL(f+'.js',import.meta.url),'utf8')))).join('\n')
const {sqWatch,scFilters,scOptions,scBatch,scLoad,wdShortSwitch,wdShortRows,wdShortView,scPosition,sqProgress,scSelect,scApply,scChange,scAlerts,scBanner,scEvent,scTake,scNotice,scSpot,scNotes,rdRows,rdFacts,rdCapButton,wdLoadRules}=Function('esc',src+
  '\nreturn {sqWatch,scFilters,scOptions,scBatch,scLoad,wdShortSwitch,wdShortRows,wdShortView,scPosition,sqProgress,scSelect,scApply,scChange,scAlerts,scBanner,scEvent,scTake,scNotice,scSpot,scNotes,rdRows,rdFacts,rdCapButton,wdLoadRules}')(String)
const keys=Array.from({length:12},(_,i)=>String(600001+i)+'.SH'),[a,b,c,d,e,f]=keys
function fixture(){
  const day='2026-06-18',stocks={},waves={ends:['2026-05-22','2026-05-29','2026-06-05','2026-06-12',day],rows:{}}
  const rows=keys.map((symbol,i)=>{
    stocks[symbol]={symbol,close:10.4,m10:10,prev_m10:9.9,prev_close:10.7,r13:.28,rps:93,raw_close:10.4,
      plan_trend:true,trend_rank:i+1,plan_ma:10,plan_cycle:9,m30:9,h4:10.25,twice:false,danger:false,plan_adv20:1e8,name:'公司'+i}
    waves.rows[symbol]={active:true,trail:[[10.7,10,10.2,1],[10.4,9.89,10.25,1]],events:{}}
    return {symbol,rank:i===11?null:12-i}
  })
  const s={stocks,waves,day,market:{state:'up'},planReady:true,shortlist:{selected:[a,b],rows:new Map(rows.slice(0,-1).map(row=>[row.symbol,row]))},
    trendCheck:{state:'up',eligible:keys,missing:[],raw:12},insights:{rows:{}},quality:{rows:{}},priority:{lists:{debate:[],weakness:[],volume:[]}}}
  const ui={canFollow:true,shortView:'market',watches:new Set(),rules:wdLoadRules()}
  return {s,ui,stocks,rows}
}
test('靠近十周线保留原距离，确认回踩需要过去已知的上行支撑、周低与周收',()=>{
 const {s,ui,stocks,rows}=fixture()
 stocks[b].close=9.999
 stocks[c].prev_m10=10.1
 stocks[d].prev_close=9.8
 stocks[e].close=10
 s.waves.rows[e].trail.at(-1)[0]=10
 s.waves.rows[f].trail.at(-1)[1]=null
 assert.deepEqual([a,b,c,d,e,f].map(k=>scPosition(s,k).kind),['held','below','flat','recover','touch','dip'])
 const original=rdRows({...ui,rdMode:'position'},s,rows)
 assert.deepEqual(original.slice(0,2).map(x=>x.symbol),[e,b])
 scApply(ui,'pull')
 const hit=()=>scSelect(ui,s,rows).map(r=>r.symbol)
 assert.ok(hit().includes(a)&&!hit().includes(b)&&!hit().includes(c)&&!hit().includes(d))
 ui.scKind='held'
 assert.ok(!hit().includes(f))
 s.waves.rows[a].trail.at(-1)[1]=9.95
 assert.equal(scPosition(s,a).kind,'dip')
 s.waves.rows[a].trail.at(-1)[1]=9.9
 assert.equal(scPosition(s,a).kind,'held')
 s.waves.ends[4]='2026-06-12'
 assert.notEqual(scPosition(s,a).kind,'held')
 stocks[a].prev_m10=null
 assert.equal(scPosition(s,a).kind,'unknown')
})
test('本周达标用全市场和当前规则，保留综合榜外股票，账户阻断优先',()=>{
 const {s,ui,stocks,rows}=fixture()
 const before=JSON.stringify(rows)
 ui.rdCap=true;ui.shortView='picks';ui.waveFilter='changes';ui.shortKeyword='A';ui.shortPage=2
 scApply(ui,'ready')
 assert.equal(ui.shortView,'market')
 assert.equal(ui.shortPage,0)
 assert.equal(ui.waveFilter,'')
 assert.equal(ui.shortKeyword,'')
 const list=()=>scSelect(ui,s,rows.slice().reverse()).map(x=>x.symbol)
 assert.deepEqual(list(),keys)
 stocks[a].r13=.5
 stocks[b].r13=.51
 stocks[c].plan_adv20=null
 stocks[d].plan_trend=false
 ui.heldKeys=[e]
 assert.deepEqual(list(),[a,...keys.slice(5)])
 ui.rules={...ui.rules,maxGain:.6}
 assert(list().includes(b))
 ui.accountBlock='当前回撤已锁定'
 assert.deepEqual(list(),[])
 ui.canFollow=false
 assert(list().includes(e))
 s.market.state='side'
 assert.deepEqual(list(),[])
 s.market.state='transition';stocks[f].reversal_rank=1;stocks[f].reclaim=true
 assert.deepEqual(list(),[f])
 s.planReady=false
 assert.deepEqual(list(),[])
 assert.equal(JSON.stringify(rows),before)
})
test('保留原有筛选，证据独立，保留涨幅与风险提醒，龙头要求行业扩散',()=>{
 const {s,ui,stocks,rows}=fixture()
 for(const k of [a,b,c])s.insights.rows[k]={signals:['leader']}
 s.quality.rows[a]={reading:{peers:8,up:5}}
 s.quality.rows[b]={reading:{peers:4,up:4}}
 s.quality.rows[c]={reading:{peers:8,up:4}}
 const read=key=>{scApply(ui,key);return scSelect(ui,s,rows).map(o=>o.symbol)}
 assert.deepEqual(read('leaders'),[a])
 ui.scKind='solo'
 assert.deepEqual(scSelect(ui,s,rows).map(r=>r.symbol),[c])
 ui.scKind='all'
 assert.deepEqual(scSelect(ui,s,rows).map(r=>r.symbol),[a,b,c])
 assert.match(scSelect(ui,s,rows)[1].screen.text,/样本不足/)
 s.waves.rows[c].events.lifting=[4]
 s.waves.rows[b].shift={signal:s.day}
 assert.deepEqual(read('turn').sort(),[b,c])
 stocks[d].r13=.6;stocks[e].r13=null
 assert.deepEqual(read('hot'),[d])
 assert(!ui.rdCap)
 s.priority.lists.weakness=[a]
 ui.summary={held:[{symbol:b,weak:true}]}
 assert.deepEqual(read('risk'),[b,a])
 ui.canFollow=false
 assert.deepEqual(scSelect(ui,s,rows).map(r=>r.symbol),[a])
})
test('公开十只外提示保留原序、缺数不作达标、失效与大盘暂停分开',()=>{
 const {s,ui}=fixture()
 const original=JSON.stringify(s.trendCheck)
 s.waves.rows[c].trend_change='cooled'
 s.waves.rows[d].trend_change='first'
 s.waves.rows[e].trend_change='again'
 assert.deepEqual(scTake(s).map(r=>r.symbol),[c,d,e])
 assert.match(scBanner(ui,s),/10 只/)
 assert.match(scChange(s,c),/超限/)
 assert.match(scChange(s,d),/首次/)
 assert.equal(scAlerts(s).length,3)
 assert.equal(JSON.stringify(s.trendCheck),original)
 s.trendCheck.eligible=keys.slice(1)
 s.waves.rows[a].trend_change='lost'
 assert.match(scChange(s,a),/不再达标/)
 s.trendCheck.missing=[a];assert.equal(scChange(s,a),'')
 s.trendCheck=null;assert.equal(scBanner(ui,s),'')
 assert.equal(scChange(s,a),'')
 s.market.state='side';s.trendCheck={state:'side',eligible:[],missing:[],raw:4}
 s.waves.rows[a].trend_change='paused'
 assert.match(scChange(s,a),/暂停/)
 assert.equal(scChange(s,d),'')
 assert.equal(scEvent({kind:1,event:true,hit:s.day,status:'触及后守住'},s.day),'回踩原位守住')
 assert.equal(scEvent({kind:1,event:true,hit:s.day,status:'触及后守住',revised:true},s.day),'触及后守住')
})

test('优先展示遵守少看偏好，完整名单、当前页和原榜外股票仍可查',()=>{
 const {s,ui}=fixture()
 ui.preferences={bank:true,insurance:false,exclude:[d]}
 s.stocks[c].l1_name='银行'
 assert.doesNotMatch(scBanner(ui,s),/pcSpot:60000[34]/)
 assert.equal(scSpot(ui,s,c),false)
 ui.preferences.exclude=keys.slice(3,-1)
 assert.equal(scSpot(ui,s,keys[11]),true)
 assert.equal(ui.pcPage,1)
 assert.equal(ui.fcSymbol,keys[11])
 ui.original=true
 assert.match(scBanner(ui,s),/pcSpot:600003/)
 assert.equal(s.trendCheck.eligible.length,12)
})
test('自动变化按股票合并，持仓与静默优先，原位提示、已读和个人关注保留',()=>{
 const {s,ui}=fixture()
 for(const k of [a,b,c,d,e,f])s.waves.rows[k].trend_change='first'
 ui.watches.add(e)
 ui.fcRead=new Set(['source|近五周首次达标'])
 const items=[{k:b,id:'source',reason:'回踩原位守住 · 个股达标、转强',next:'原观察位 10.25',cross:1,action:'cwInspect:'+b}]
 const add=(group,k,label,what,reason,next,action)=>items.push({group,k,label,what,reason,next,action})
 scNotice(ui,s,items,new Set([a]),add,[{k:c,muted:true},{k:d,age:1}])
 assert.deepEqual(items.map(x=>x.k),[b,d,e,f])
 assert.equal(items[0].read,true)
 assert.equal(items[0].reason,'默认趋势 · 近五周首次达标 · 回踩原位守住 · 转强')
 assert.equal(items[0].action,'cwInspect:'+b)
 assert.equal(items[0].next,'原观察位 10.25')
 assert.match(items[1].next,/下周看/)
 assert.deepEqual(items.slice(1).map(x=>x.group),['auto','watch','market'])
 ui.canFollow=false
 const pub=[]
 scNotice(ui,s,[],new Set(),(group,k)=>pub.push([group,k]),[])
 assert(pub.every(([group])=>group==='market'))
})
test('趋势记录、支撑触及和资料待补不得互相代替',()=>{
 const {s,ui,rows}=fixture()
 scApply(ui,'pull')
 ui.scKind='held'
 const meta={}
 s.waves.rows[a].trail.at(-2)[0]=null
 s.waves.rows[b].trail.at(-1)[1]=null
 s.waves.rows[c].trail.at(-1)[0]=10.399
 assert.deepEqual(scSelect(ui,s,rows,meta).map(x=>x.symbol),keys.slice(3))
 assert.equal(meta.missing,3)
 s.waves.meta={source_id:'old'}
 s.insights.source_id='current'
 assert.equal(scSelect(ui,s,rows,meta).length,0)
 scApply(ui,'risk')
 ui.scKind='lost'
 s.trendCheck=null
 assert.deepEqual(scSelect(ui,s,rows,meta),[])
 assert.match(scNotes(ui,s,meta),/暂不判断/)
 scApply(ui,'ready')
 s.stocks[d].plan_adv20=null
 ui.scKind='pending'
 assert.deepEqual(scSelect(ui,s,rows).map(x=>x.symbol),[d])
 ui.scKind=''
 assert(!scSelect(ui,s,rows).some(x=>x.symbol===d))
})

test('不再达标区分超限和突破条件，沿用默认上限并保留持仓风险',()=>{
 const {s,ui,rows}=fixture()
 scApply(ui,'risk')
 ui.scKind='lost'
 s.trendCheck.eligible=keys.slice(3)
 for(const k of [a,b,c])s.waves.rows[k].trend_change='lost'
 ui.rules={...ui.rules,maxGain:.8}
 s.stocks[a].r13=.51
 s.stocks[b].h4=11
 s.stocks[c].rps=89
 const results=scSelect(ui,s,rows)
 assert.deepEqual(results.map(x=>x.symbol),[a,b,c])
 assert.match(results[0].screen.text,/默认 50%/)
 assert.match(results[1].screen.text,/未突破前四周高点 11.00/)
 assert.match(results[2].screen.text,/市场前 10%/)
 ui.summary={held:[{symbol:c,weak:true,reason:'先核对持仓'}]}
 const first=scSelect(ui,s,rows)[0]
 assert.equal(first.symbol,c)
 assert.equal(first.screen.title,'持仓优先')
})

test('距离排序在目的筛选中给出实际距离，涨幅限制是可选开关',()=>{
 const {ui,s}=fixture()
 scApply(ui,'pull')
 ui.rdMode='position'
 assert.match(rdFacts(ui,s,a)[0],/距十周线 .*4.0%/)
 assert.match(rdCapButton(ui),/aria-pressed="false".*只看 13 周涨幅 ≤ 50%/)
 ui.rdCap=true
 assert.match(rdCapButton(ui),/aria-pressed="true".*svg/)
})

function screens(){
  const x=fixture(),{ui,s}=x
  const radar={day:s.day,source_id:'now',ready:true,tracked:[],risks:{},over:[{symbol:d,phase:'base'}],
    candidates:[
      {symbol:a,gain:.12,gap:-.05,dual:true,impact:false},
      {symbol:b,gain:.31,gap:-.01,dual:false,impact:true},
      {symbol:c,gain:.27,gap:-.02,dual:true,impact:true},
      {symbol:keys.at(-1),gain:.22,gap:-.09,dual:null,impact:null}
    ]}
  const watch={day:s.day,source_id:'now',ready:true,rows:[
    {symbol:a,paths:['breakout'],anchor:s.day},
    {symbol:b,paths:['base','staged'],anchor:'2026-05-22'},
    {symbol:c,paths:['pullback'],anchor:'2026-06-05'}
  ]}
  s.source_id='now'
  s.priority.lists.trend=[a,d]
  ui.dg={peek:key=>({radar,watch})[key]}
  return {...x,radar,watch}
}

test('按四类发现，保留原来筛选和全市场榜外股票，双向与冲击可分别查看',()=>{
  const {s,ui,rows}=screens()
  const group=scFilters(ui)
  assert.deepEqual([...group.matchAll(/data-a="scPick:([^"]+)"/g)].map(x=>x[1]),['early','launch','leaders','risk'])
  for(const label of ['潜伏观察','主升启动','强势龙头','风险预警'])assert(group.includes(label))
  const source=JSON.stringify(s.shortlist.selected)
  scApply(ui,'early')
  const ids=kind=>{ui.scKind=kind;return scSelect(ui,s,rows).map(r=>r.symbol)}
  assert.deepEqual(ids(''),[b,c,keys.at(-1),a])
  assert.deepEqual(ids('dual'),[c,a])
  assert.deepEqual(ids('impact'),[b,c])
  assert.deepEqual(ids('both'),[c])
  assert.deepEqual(ids(''),[b,c,keys.at(-1),a])
  assert.equal(JSON.stringify(s.shortlist.selected),source)
  scApply(ui,'turn')
  assert.match(scFilters(ui),/scPick:early" aria-pressed="true"/)
  scApply(ui,'hot')
  s.stocks[d].r13=.65
  assert.match(scSelect(ui,s,rows)[0].screen.text,/横盘/)
  assert.equal(ui.rules.maxGain,.5)
})

test('主升启动汇总首破与趋势等形态，重复命中只列一次，不绕过大盘暂停',()=>{
  const {s,ui,rows,watch}=screens()
  s.market.state='dry'
  scApply(ui,'launch')
  const ids=kind=>{ui.scKind=kind;return scSelect(ui,s,rows).map(r=>r.symbol)}
  assert.deepEqual(ids(''),[a,b,c,d])
  assert.deepEqual(ids('trend'),[a,d])
  assert.deepEqual(ids('breakout'),[a])
  assert.deepEqual(ids('base'),[b])
  assert.deepEqual(ids('staged'),[b])
  assert.deepEqual(ids('pullback'),[c])
  watch.day='2026-06-12'
  assert.deepEqual(ids('breakout'),[])
  assert.deepEqual(ids('trend'),[a,d])
  scApply(ui,'ready')
  assert.deepEqual(scSelect(ui,s,rows),[])
})

test('只取同周同源的候选与分歧，收复、资料中断、到期不会误报',()=>{
  const {s,ui,rows,radar}=screens()
  radar.risks={
    [a]:{status:'broken',repeat:true,low:10},
    [b]:{status:'open',repeat:true,low:12},
    [c]:{status:'relief',repeat:true},
    [d]:{status:'cancel',repeat:true},
    [e]:{status:'expired',repeat:true},
    [f]:{status:'open',repeat:false}
  }
  ui.summary={held:[{symbol:keys.at(-1),weak:true}]}
  scApply(ui,'risk')
  const ids=kind=>{ui.scKind=kind;return scSelect(ui,s,rows).map(r=>r.symbol)}
  assert.deepEqual(ids(''),[keys.at(-1),a,b])
  assert.deepEqual(ids('broken'),[a])
  assert.deepEqual(ids('repeat'),[b])
  radar.source_id='old'
  assert.deepEqual(ids(''),[keys.at(-1)])
  scApply(ui,'early')
  assert.deepEqual(ids(''),[])
  radar.source_id='now';radar.ready=false
  assert.deepEqual(ids(''),[])
  assert.equal(ui.rules.maxGain,.5)
})

test('自动观察按原批次区分等待、确认、到期和中断，重建不作实录',()=>{
  const {s,ui,radar}=screens()
  const first={symbol:a,source:'saved',day:'2026-06-05',age:2,status:'waiting'}
  radar.tracked=[first,{...first,age:0,day:s.day},
    {...first,symbol:b,source:'rebuilt',status:'confirmed',confirmed:'2026-06-12'},
    {...first,symbol:c,source:'revised',status:'missing'},
    {...first,symbol:d,age:4,status:'expired',day:'2026-05-22'}]
  const labels=sqProgress(scBatch(ui,s,'radar'))
  assert.match(labels.get(a),/第 2 周/)
  assert.match(labels.get(b),/重建.*06-12.*首破/)
  assert.match(labels.get(c),/修订.*中断/)
  assert.match(labels.get(d),/到期/)
  radar.day='2026-06-12'
  assert.equal(sqProgress(scBatch(ui,s,'radar')).size,0)
})

test('名单缺数允许手动重试，切周不覆盖新的内容',async()=>{
  const {s,ui,rows,radar}=screens()
  scApply(ui,'early')
  let batch,resolve,updates=0,calls=0
  const dg=ui.dg={
    peek:()=>batch,
    read:async(topic,q,refresh)=>{
      calls++
      assert.equal(topic,'radar')
      if(!refresh)throw Error('missing')
      batch=await new Promise(done=>resolve=done)
    }
  }
  let current=true
  const render=()=>updates++
  const run=refresh=>scLoad(dg,'radar',()=>current,render,refresh)
  await run(false)
  assert.equal(updates,1)
  assert.equal(calls,1)
  const meta={}
  assert.deepEqual(scSelect(ui,s,rows,meta),[])
  assert.equal(meta.retry,'radar')
  await run(false)
  assert.equal(calls,1)
  const retry=run(true)
  current=false
  resolve(radar)
  await retry
  assert.equal(calls,2)
  assert.equal(updates,1)
})

test('潜伏观察和主升启动共用排序、二级行业搜索与原榜，跟踪结果落在对应股票旁',()=>{
  const {s,ui,rows,radar}=screens()
  Object.assign(ui,{rounds:{},view:1,shortView:'market',shortPage:0,shortKeyword:'',preferences:{}})
  Object.assign(s.shortlist,{items:rows,full:12,previous_day:'2026-06-12',history_complete:true})
  for(const [i,z] of rows.entries()){
    const symbol=z.symbol
    s.stocks[symbol].l2_name=i<2?'同一行业':'其他行业'
    const score={total:60+i,coverage:100,parts:[25,15,10,5,5+i]}
    s.insights.rows[symbol]={weekly:{stage:'测试'},signals:[],scores:{general:score}}
    Object.assign(z,{ranks:{},score,stage:'测试'})
  }
  radar.tracked=[{symbol:b,source:'saved',day:'2026-06-05',age:2,status:'waiting'}]
  const header=wdShortSwitch(ui,s)
  assert.match(header,/潜伏观察.*主升启动.*强势龙头.*风险预警/)
  assert.match(header,/short:market/)
  assert.doesNotMatch(header,/data-a="rt:/)
  const more=wdShortSwitch({...ui,proOpen:true},s)
  assert.equal((more.match(/data-a="rt:/g)||[]).length,7)
  assert.match(more,/short:original/)
  assert.match(more,/启动预警/)
  scApply(ui,'early')
  assert.match(scOptions(ui),/dg:watch:tracked/)
  assert.match(scOptions(ui),/scPick:turn/)
  ui.shortKeyword='同一行业';ui.sortBy='score'
  assert.deepEqual(wdShortRows(ui,s).map(x=>x.symbol),[b,a])
  ui.shortKeyword=''
  assert.deepEqual(wdShortRows(ui,s).map(x=>x.symbol),[keys.at(-1),c,b,a])
  const markup=wdShortView(ui,s,()=>'<i/>').results()
  assert.match(markup,/跟踪第 2 周/)
  assert(markup.includes(keys.at(-1)))
  assert.equal((markup.match(/跟踪第 2 周/g)||[]).length,1)
  assert.equal(s.shortlist.rows.has(keys.at(-1)),false)
  scApply(ui,'launch')
  assert.equal(ui.sortBy,'')
  assert.match(scOptions(ui),/dg:watch:paths/)
  assert.match(scOptions(ui),/scPick:ready/)
})

test('观察抽屉只取所选资料，切页丢弃晚到结果，返回仍在原页，失败可重试',async()=>{
  const {ui,s,watch,radar}=screens()
  const node=new JSDOM('<main></main>').window.document.querySelector('main')
  const v={full:true},calls=[]
  const requests=[]
  const opts={alive:()=>true,changed:()=>{},service:{peek:()=>null,read:(topic,q,refresh)=>{
    calls.push([topic,!!refresh])
    return new Promise((resolve,reject)=>requests.push({resolve,reject}))
  }}}
  Object.assign(radar,{weeks:['2026-06-12',s.day],picks:{pre:[]},source:'saved',
    candidates:keys.map((symbol,i)=>({symbol,gap:-.01,gain:.5-i/100,dual:true,impact:true}))})
  watch.coverage={total:12,valid:12}
  const settle=()=>new Promise(resolve=>setImmediate(resolve))
  const open=force=>sqWatch(node,v,s,ui,opts,force)
  const pending=open(false)
  assert.deepEqual(calls,[['radar',false]])
  assert.equal(node.getAttribute('aria-busy'),'true')
  node.querySelector('[data-sq-section="paths"]').click()
  assert.deepEqual(calls.at(-1),['watch',false])
  requests[1].resolve(watch)
  await settle()
  assert(node.querySelector('[data-dg-stocklist]'))
  node.querySelector('[data-sq-section="pre"]').click()
  requests[0].resolve({ready:false,reason:'过期结果'})
  await pending
  assert(!node.textContent.includes('过期结果'))
  requests[2].resolve(radar)
  await settle()
  assert(!node.hasAttribute('aria-busy'))
  node.querySelector('[data-sq-result]').scrollIntoView=()=>{}
  node.querySelector('[data-sq-page="1"]').click()
  assert.equal(v.p,1)
  const previous=node.querySelector('[data-dg-open]').dataset.dgOpen
  const restore=open(false)
  requests[3].reject(Error('暂不可用'))
  await restore
  assert(node.querySelector('[data-dg-retry]'))
  const retry=open(true)
  assert.deepEqual(calls.at(-1),['radar',true])
  requests[4].resolve(radar)
  await retry
  assert.equal(node.querySelector('[data-dg-open]').dataset.dgOpen,previous)
  assert.equal(node.querySelectorAll('[data-dg-open]').length,2)
  scApply(ui,'early')
  ui.scKind='both'
  const next={section:'tracked'}
  const batch=sqWatch(node,next,s,ui,opts,false)
  requests[5].resolve(radar)
  await batch
  assert(node.querySelector('[data-sq-opt=dual]').checked)
  assert(node.querySelector('[data-sq-opt=impact]').checked)
  node.querySelector('[data-sq-opt=dual]').click()
  assert.equal(next.dual,false)
  const back=sqWatch(node,next,s,ui,opts,false)
  requests[6].resolve(radar)
  await back
  assert.equal(node.querySelector('[data-sq-opt=dual]').checked,false)
})
