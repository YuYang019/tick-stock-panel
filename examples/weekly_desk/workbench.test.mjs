import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const source=await readFile(new URL('workbench.js',import.meta.url),'utf8')
const {rounds,context,keys}=Function(source+';return {rounds:wdRounds,context:wdWaveContext,keys:wdFollowKeys}')()
const symbol='600000.SH'
const ends=Array.from({length:53},(_,i)=>new Date(Date.UTC(2025,0,3+i*7)).toISOString().slice(0,10))
function example(){
  const exit={symbol,sale:ends[0],origin:'成交复核'}
  const ui={rounds:{manual:[],imported:[exit],removed:[],bought:[],mine:52,market:26,focus:8,strong:50,cool:4},
    watches:new Set([symbol]),observed:new Set([symbol]),canFollow:true}
  const r={active:true,cross:true,tight:true,breaks:[47,51],public:{start:26}}
  const s={day:ends[51],waves:{ends:ends.slice(0,52),rows:{[symbol]:r}},
    market:{state:'up'},stocks:{[symbol]:{close:15,m30:9,m10:10,r13:.5,trend_rank:1}}}
  return {ui,s,r}
}
test('last eligible week, cooldown and no permanent removal of a long-term selection',()=>{
  const {ui,s,r}=example()
  assert.equal(rounds(ui,s)[0].delayed,true)
  r.breaks=[46,51]
  const old=rounds(ui,s)[0]
  assert.equal(old.alert,true)
  assert.equal(old.age,52)
  ui.activeRounds=new Map([[symbol,old]])
  const x=context(ui,s,symbol)
  assert.equal(x.retry,true)
  assert.equal(x.strong,false)
  assert.equal(x.age,26)
  assert.deepEqual(keys(ui,s),[symbol])
  s.waves.ends=ends
  assert.equal(rounds(ui,s)[0].archived,true)
  assert.equal(context(ui,s,symbol).pub,null)
  assert.deepEqual(keys(ui,s),[symbol])
  ui.canFollow=false
  assert.deepEqual(rounds(ui,s),[])
})
test('a watch is not an order or an automatic exemption from the gain limit',()=>{
  const {ui,s}=example()
  ui.activeRounds=new Map([[symbol,rounds(ui,s)[0]]])
  s.stocks[symbol].r13=.51
  assert.equal(context(ui,s,symbol).retry,false)
  assert.equal(context(ui,s,symbol).reset,true)
  s.stocks[symbol].r13=.2
  s.market.state='dry'
  assert.equal(context(ui,s,symbol).retry,false)
  s.market.state='up'
  ui.activeRounds.get(symbol).origin='手动补记'
  assert.equal(context(ui,s,symbol).retry,false)
})

test('background notifications cap the list, skip weekly picks and retire weak or expired leaders',()=>{
  const changes=Function('wdOmit','lifeChanges',source+';return wdLeaderChanges')(
    (_,k)=>k==='omitted',()=>['收复十周'])
  const {ui,s}=example()
  ui.rounds.take=1
  const ids=['expired','weak','omitted','selected','second','first']
  s.waves.ends=ends
  s.shortlist={rows:new Map(ids.map(k=>[k,{rank:k==='second'?8:1}]))}
  for(const k of ids){
    s.stocks[k]={rps:95}
    s.waves.rows[k]={active:true,weak:k==='weak',events:{trend:[k==='expired'?0:1]}}
  }
  assert.deepEqual(changes(ui,s,new Set(['selected'])),['first'])
  assert.deepEqual(changes(ui,s,new Set(['first','selected'])),['second'])
  assert(ui.watches.has(symbol))
})

test('股性跟踪按位置分层，保留失败案例，排除研究偏好里的公司',()=>{
  const pick=Function('wdOmit',source+';return wdOpportunity')((p,k)=>p.includes(k))
  const sorted=['hot','lost','held','new','skip','other']
  const rows=new Map(sorted.map((symbol,i)=>[symbol,{symbol,rank:i+1}]))
  const ui={shortView:'market',waveFilter:'shift',preferences:['skip'],rounds:{strong:50}}
  const stocks=Object.fromEntries(sorted.map(k=>[k,{}]))
  const info=Object.fromEntries(sorted.map(k=>[k,{shift:k==='other'?null:{state:k==='hot'?'new':k,gap:k==='hot'?.5:.1}}]))
  const data={stocks,shortlist:{rows},waves:{rows:info,ends:['2025-04-18']},insights:{rows:{}}}
  assert.deepEqual(pick(ui,data).map(x=>x.symbol),['held','new','hot','lost'])
  assert.deepEqual([...rows.keys()],sorted)
})
