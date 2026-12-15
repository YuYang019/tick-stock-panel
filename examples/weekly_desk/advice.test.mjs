import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const source=(await Promise.all(['weekly_desk','swing','holdings','advice','rules'].map(
  name=>readFile(new URL(name+'.js',import.meta.url),'utf8')))).join('\n')
const {advise,defaults,join,params}=Function('localStorage', source.replace('export default weeklyDeskPack','')+
  '\nreturn {advise:wdAdvice,defaults:wdLoadRules(),join:wdPlanSnapshot,params:wdWindows}')()
const a='300308.SZ',b='300502.SZ',c='688498.SH'
const day='2025-06-27'
const make=(symbol,extra)=>({symbol,name:symbol,l1_name:'通信',close:99,raw_close:100,r13:.4,plan_trend:true,
  prev_close:85,plan_ma:84,plan_prev_ma:80,plan_cycle:75,plan_prev_cycle:70,h4:90,plan_adv20:100000000,
  danger:false,twice:false,m30:74,...extra})
const lot=(symbol,qty)=>({symbol,qty,cost:qty*80,value:qty*100,sector:'通信',complete:true})
function plan({rows=[],watch=[a,b],quotes={},assets=100000,peak=assets,config={},state='up',...extra}={}){
  const market={day,state,close:99,ma10:80,ma20:70,ma20_prev:64,return4:.2,volume_ratio:1.3}
  const stocks=Object.fromEntries([a,b,c].map(k=>[k,make(k,quotes[k])]))
  const data={market,day,planReady:true,stocks,model:{reversal:[b]}}
  return advise({data,rules:{...defaults,...config},rows,watch:new Set(watch),assets,peak,verified:true,
    swing:{day,ready:true,market,reversal:[b]},cash:assets-rows.reduce((n,v)=>n+v.value,0),...extra})
}
const orders=p=>p.items.map(v=>[v.action,v.target])
test('only explicit stars or holdings, raw price, one combined cash, slot and sector budget',()=>{
  assert.deepEqual(orders(plan({watch:[]})),[])
  assert.deepEqual(orders(plan()),[['买入',200],['买入',200]])
  for(const config of [{slots:1},{sectorCap:.25},{totalCap:.25,stockCap:.25}])
    assert.deepEqual(orders(plan({config})),[['买入',200],['等待',0]])
  assert.deepEqual(orders(plan({cash:30000})),[['买入',200],['等待',0]])
  assert.deepEqual(orders(plan({watch:[c],cash:19999})),[['等待',0]])
  assert.deepEqual(orders(plan({quotes:{[a]:{plan_adv20:1000000},[b]:{r13:.51}}})),[['买入',100],['不追高',0]])
  assert.deepEqual(orders(plan({config:{sectorCap:.3},quotes:{[a]:{l1_name:null}}})),[['等待',0],['买入',200]])
})
test('block incomplete, unverified and high drawdown accounts, preserve the lock and require a confirmed route',()=>{
  for(const v of [{verified:false},{problem:'不完整'},{locked:true},{peak:150000},{cash:0},{swing:null},
    {state:'side'},{state:'dry'},{state:'missing'},{state:'down'},{peak:110000,config:{pause:.08}}]){
    assert.ok(plan(v).items.every(i=>!i.delta))
  }
  assert.equal(plan({peak:200000}).budget.lock,true)
  for(const q of [{plan_adv20:null},{plan_ma:110},{plan_trend:false,alert:true},{danger:true},{r13:null},{raw_close:null}]){
    assert.equal(plan({quotes:{[a]:q}}).items[0].delta,0)
  }
  const transition={state:'transition',quotes:{[b]:{reversal_rank:1,reclaim:true,plan_trend:false}}}
  assert.deepEqual(orders(plan(transition)),[['等待',0],['试仓',100]])
  assert.equal(plan({...transition,rows:[lot(a,100)]}).items[1].delta,0)
  assert.equal(plan({...transition,state:'dry',config:{blockDry:false}}).items[1].delta,100)
})
test('exit first, no reuse of occupied slots or sale proceeds, allow drift by default, additions require profit',()=>{
  const rows=[lot(a,400)]
  assert.deepEqual(orders(plan({rows})),[['持有',400],['买入',200]])
  assert.deepEqual(orders(plan({rows,config:{letRun:false}})),[['减仓',300],['买入',200]])
  const exit={rows,quotes:{[a]:{plan_ma:100}},config:{slots:1,letRun:false}}
  assert.deepEqual(orders(plan(exit)),[['退出',0],['等待',0]])
  assert.deepEqual(orders(plan({...exit,config:{},cash:0})),[['退出',0],['等待',0]])
  assert.equal(plan({...exit,cycles:new Set([a])}).items[0].action,'减仓')
  const add={rows:[lot(a,100)],config:{slots:1,allowAdd:true}}
  assert.deepEqual(orders(plan(add)),[['加仓',200],['等待',0]])
  assert.equal(plan({...add,rows:[{...lot(a,100),cost:10500}]}).items[0].delta,0)
})
test('reject stale, duplicate and mismatched windows without mutating the research pool',()=>{
  const data={day,stocks:{[a]:make(a),[b]:make(b)}}
  const settings=params(defaults)
  const columns='symbol alert alert_fresh alert_return alert_rps plan_trend plan_return plan_rps plan_ma plan_prev_ma plan_cycle plan_prev_cycle h4 plan_adv20'.split(' ')
  const rows=[a,b].map(k=>columns.map(f=>make(k)[f]??(['alert','alert_fresh'].includes(f)?false:null)))
  const reply={day,source_id:'v1',columns,rows,settings}
  const merge=over=>join(data,{...reply,...over},settings,'v1')
  assert.ok(merge({}).planReady)
  for(const o of [{rows:[rows[0],rows[0]]},{source_id:'v0'},{day:'2020-01-01'},{settings:{}},{columns:['symbol','name']}]){
    assert.equal(merge(o).planReady,false)
  }
  assert.equal(data.stocks[a].alert,undefined)
})
