import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const src=(await Promise.all(['swing','layout','rules','alerts','recap','workbench','priority','participation','reading','screening']
  .map(f=>readFile(new URL(f+'.js',import.meta.url),'utf8')))).join('\n')
const {scPosition,scSelect,scApply,scChange,scAlerts,scBanner,scEvent,scTake,scNotice,scSpot,scNotes,rdRows,rdFacts,rdCapButton,wdLoadRules}=Function('esc',src+
  '\nreturn {scPosition,scSelect,scApply,scChange,scAlerts,scBanner,scEvent,scTake,scNotice,scSpot,scNotes,rdRows,rdFacts,rdCapButton,wdLoadRules}')(String)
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
test('六种筛选的证据独立，保留涨幅与风险提醒，龙头要求行业扩散',()=>{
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
