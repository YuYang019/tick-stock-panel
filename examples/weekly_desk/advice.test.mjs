import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const source=(await Promise.all(['weekly_desk','swing','holdings','advice','rules'].map(
  name=>readFile(new URL(name+'.js',import.meta.url),'utf8')))).join('\n')
const {advise,defaults,join,params}=Function('localStorage', source.replace('export default weeklyDeskPack','')+
  '\nreturn {advise:wdFetchAdvice,defaults:wdLoadRules(),join:wdPlanSnapshot,params:wdWindows}')()
const a='300308.SZ',b='300502.SZ',c='688498.SH'
const day='2025-06-27'
const make=(symbol,extra)=>({symbol,name:symbol,l1_name:'通信',close:99,raw_close:100,r13:.4,plan_trend:true,
  prev_close:85,plan_ma:84,plan_prev_ma:80,plan_cycle:75,plan_prev_cycle:70,h4:90,plan_adv20:100000000,
  danger:false,twice:false,m30:74,...extra})
test('only send a minimal ledger, reject stale prices or mismatched budgets',async()=>{
  const inputs={day,swing:{source_id:'v1'},assets:10000,cash:0,peak:10000,rules:defaults}
  const rows=[{symbol:a,qty:100,cost:8000,account:'PRIVATE',note:'HIDDEN'}]
  const tools={data:{stocks:{[a]:make(a)}},watch:new Set([a])}
  const first={symbol:a,qty:100,price:100,target:100,delta:0,action:'持有'}
  const call=over=>advise({extensionRequest:async(id,path,init)=>{
    assert.equal(id,'research.weekly-desk')
    assert.equal(path,'advice?as_of='+day)
    assert.doesNotMatch(init.body,/HIDDEN|PRIVATE/)
    assert.deepEqual(JSON.parse(init.body).positions,[{symbol:a,qty:100,cost:8000,cycle:false}])
    return {meta:{day,source_id:'v1'},assets:10000,cash:0,rules:defaults,ready:true,items:[first],...over}
  }},inputs,rows,new Set(),tools)
  assert.equal((await call({})).items[0].q.close,99)
  for(const mismatch of [{meta:{day,source_id:'old'}},{cash:10},{items:[{...first,price:88}]},{items:[]},{rules:{}}])
    await assert.rejects(call(mismatch))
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
