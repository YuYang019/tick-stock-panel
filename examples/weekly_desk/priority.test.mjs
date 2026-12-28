import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const source=await Promise.all(['rules','priority','swing','participation'].map(n=>readFile(new URL(n+'.js',import.meta.url),'utf8')))
const {load,check,settings,sort,read,write}=Function('localStorage',source.join('\n')+';return {load:wdLoadRules,check:wdCheckRules,settings:wdOptions,sort:wdRankSort,read:wdImportRules,write:wdExportRules}')({getItem(){return null}})
test('5.6 preferences round trip, including pressure and six distinct sets of weights',()=>{
  const old=load()
  const advanced=settings(old)
  advanced.pressure.enabled=true
  advanced.weights.push=[40,20,10,10,20]
  const r={...old,entry:.5,stockCap:.5,slots:5,advanced}
  assert.deepEqual(read(write(r)),r)
  assert.deepEqual(read(write(old)),old)
  assert.throws(()=>check({...r,stockCap:.3}))
  assert.throws(()=>check({...r,advanced:{...advanced,weights:{...advanced.weights,push:[5,5,10,10,20]}}}))
  assert.throws(()=>check({...r,advanced:{...advanced,privateNote:'x'}}))
  assert.equal(settings(old).pressure.enabled,false)
})
test('order all results first, retain ties, put missing last, never change formal ranks',()=>{
  const keys=['A','B','C','D']
  const value={A:null,B:20,C:70,D:70}
  assert.deepEqual(sort(keys,k=>value[k]),['C','D','B','A'])
  assert.deepEqual(keys,['A','B','C','D'])
})


test('research lists deduplicate independent routes and ignore raw local lows',()=>{
  const {pools,risk}=Function('wdPullback','weeklyAlert',source[1]+';return {pools:wdPools,risk:wdRiskGroup}')(()=>false,()=>false)
  const a='000001.SZ',b='000002.SZ',c='000003.SZ'
  const fixture={stocks:{[a]:{trend_rank:1,plan_trend:true,rps:95},[b]:{rps:12},[c]:{rps:98}},top:[a],
    insights:{rows:{
      [a]:{signals:['leader','surge'],daily:{stage:'主升推进'}},
      [b]:{signals:[],daily:{stage:'震荡回落'},events:[{type:'bottom'}]},
      [c]:{signals:['blade','failure'],daily:{stage:'分歧下沿失守'}}
    }}}
  const {lists}=pools(fixture)
  assert.deepEqual(lists.first.filter(k=>k===a),[a])
  assert.deepEqual(lists.run,[a])
  assert.deepEqual(lists.shocks,[])
  assert.ok(!lists.daily.includes(b))
  assert.deepEqual(lists.volume,[c])
  assert.deepEqual(lists.weakness,[c])
  assert.equal(risk('volume'),true)
  assert.equal(risk('cycle'),false)
  assert.deepEqual(fixture.top,[a])
})
test('old saved preferences survive the first advanced save and rollback',()=>{
  const store=new Map(),legacy={...load(),slots:5,entry:.5,stockCap:.5}
  const key='weekly-desk.rules.v1'
  const raw=JSON.stringify({version:1,revision:1,history:[legacy]})
  store.set(key,raw)
  const disk={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)}
  const boot=()=>Function('localStorage',source.join('\n')+';return {load:wdLoadRules,save:wdSaveRules}')(disk)
  const old=boot()
  assert.deepEqual(old.load(),legacy)
  const advanced=settings(legacy)
  advanced.volume=1.7
  old.save({...legacy,advanced})
  assert.equal(store.get(key),raw)
  assert.deepEqual(boot().load(),{...legacy,advanced})
})

test('public research cannot override a verified exit, market pause or account limit',()=>{
  const decide=Function(source.join('\n')+';return wdConclusion')()
  const k='002738.SZ'
  const row={close:77.17,m10:78.38,plan_ma:78.38,m30:66,raw_close:82,h4:79,danger:false,twice:false,plan_adv20:1e7,plan_trend:true,r13:.12}
  const s={planReady:true,market:{state:'up'},stocks:{[k]:row},insights:{rows:{
    [k]:{signals:['leader','high','rebound'],scores:{general:{total:100}}}
  }}}
  const ui={rules:load(),canFollow:true,recapHeld:[{symbol:k,action:'退出',reason:'失守十周线'}]}
  assert.equal(decide(ui,s,k)[0],'考虑退出')
  ui.recapHeld[0].action='减仓'
  assert.equal(decide(ui,s,k)[0],'考虑减仓')
  ui.recapHeld=[]
  assert.equal(decide(ui,s,k)[0],'等待确认')
  assert.match(decide(ui,s,k)[1],/均线/)
  row.close=82
  s.market.state='dry'
  assert.equal(decide(ui,s,k)[0],'规则限制')
  assert.match(decide(ui,s,k)[1],/不开新仓/)
  s.market.state='up'
  ui.accountBlock='名额已满'
  assert.equal(decide(ui,s,k)[0],'规则限制')
  assert.equal(decide(ui,s,k)[1],'名额已满')
  ui.accountBlock=''
  assert.equal(decide(ui,s,k)[0],'条件符合')
  s.insights.rows[k].scores.general.total=0
  assert.equal(decide(ui,s,k)[0],'条件符合')
})

test('只编辑综合研究分，导入的其他参数可原样保存',()=>{
  const {markup,fields}=Function(source[1]+';return {markup:wdRuleExtra,fields:wdOptionFields}')()
  const ui=markup()
  assert.equal((ui.match(/name="general[0-4]"/g)||[]).length,5)
  assert.doesNotMatch(ui,/name="(push|pull|start|risk|repair)[0-4]"/)
  const rules=load()
  rules.advanced=settings(rules)
  rules.advanced.weights.push=[40,20,10,10,20]
  const elements={}
  const form={elements:{namedItem:k=>elements[k]??=( {get valueAsNumber(){return Number(this.value)}} )}}
  fields(form,rules)
  elements.general0.value=30
  elements.general1.value=20
  const next=fields(form)
  assert.deepEqual(next.weights.general,[30,20,20,15,15])
  assert.deepEqual(next.weights.push,rules.advanced.weights.push)
  assert.deepEqual(rules.advanced.weights.general,[25,25,20,15,15])
})
