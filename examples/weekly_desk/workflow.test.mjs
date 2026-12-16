import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {webcrypto} from 'node:crypto'

const code=(await Promise.all(['recap','insights','deep_research'].map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
const load=storage=>Function('localStorage','swingCode','swingValidDay',code+';return {wdDirectionChoices,wdReadPreferences,wdPreferenceKey,drKey,drStore,wdMidSignals,drSnapshotTask}')(storage,()=>true,()=>true)

test('preferred industries preserve original indices, skip financials and replace hidden leaders',()=>{
  const {wdDirectionChoices}=load()
  const stocks={a:{l1_name:'银行',l3_name:'城商行'},b:{l2_name:'保险Ⅱ',l3_name:'保险Ⅲ'},c:{l3_name:'国有大型银行Ⅲ'},d:{l3_name:'工业'},e:{l3_name:'工业'}}
  const ranked=Object.keys(stocks)
  const s={stocks,quality:{ranked,industries:['城商行','保险Ⅲ','国有大型银行Ⅲ','工业'].map(name=>({name})),rows:Object.fromEntries(ranked.map(k=>[k,{top:true,intact:true}]))}}
  const prefs={bank:true,insurance:true,exclude:['d']}
  assert.deepEqual(wdDirectionChoices(s,prefs).map(a=>[a.index,a.k]),[[3,'e']])
  assert.deepEqual(wdDirectionChoices(s,null).map(a=>a.k),['a','b','c','d'])
})

test('legacy preference records migrate without blocking archive writes or erasing preferences',()=>{
  const db=new Map(),localStorage={getItem:k=>db.get(k),setItem:(k,v)=>db.set(k,v)}
  const {drStore,wdPreferenceKey,drKey,wdReadPreferences}=load(localStorage)
  const old={bank:false,insurance:true,exclude:['600001.SH']}
  db.set(drKey,JSON.stringify(old))
  const store=drStore({localStorage,crypto:webcrypto})
  assert(!store.blocked)
  store.remember({task_id:'a'})
  assert.deepEqual(wdReadPreferences(),old)
  db.set(wdPreferenceKey,JSON.stringify({...old,bank:true}))
  assert.equal(JSON.parse(db.get(drKey)).sent[0].task_id,'a')
})

test('midweek list requires compatible Friday price, applies preferences and keeps the week intact',()=>{
  const {wdMidSignals,drSnapshotTask}=load()
  const day='2026-04-10'
  const s={day,stocks:{a:{name:'银行',l1_name:'银行',close:20,m10:22},b:{name:'乙',close:20,m10:22}},insights:{rows:{a:{},b:{}}}}
  const row={close:23,recent:[20,23],ma:[19,20,21]}
  const ui={preferences:{bank:true,insurance:true,exclude:[]},tape:{tracking:{day:'2026-04-13',days:[day,'2026-04-13'],rows:{a:row,b:row}}}}
  assert.deepEqual(wdMidSignals(ui,s).map(x=>x.k),['b'])
  assert.equal(drSnapshotTask(s,['b'],'entry').subjects[0].close,20)
  ui.tape.tracking.stale=true
  assert.equal(wdMidSignals(ui,s).length,0)
  ui.tape.tracking.stale=false
  row.recent[0]=18
  assert.equal(wdMidSignals(ui,s).length,0)
})
