import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const text=(await Promise.all(['weekly_desk','swing','layout','alerts','diagnosis'].map(
  part=>readFile(new URL(part+'.js',import.meta.url),'utf8')))).join('\n')
const {wdSymbolIndex,wdDiagnosis,wdLongStore}=await import('data:text/javascript;base64,'+
  Buffer.from(text+'\nexport {wdSymbolIndex,wdDiagnosis,wdLongStore}').toString('base64'))

const a='600001.SH',b='000002.SZ',c='920001.BJ'
test('exact and fuzzy matches use only the selected week and batch preview never guesses',()=>{
  const stocks={[a]:{name:'演示通信'},[b]:{name:'演示科技'},[c]:{name:'演示科技'}}
  const idx=wdSymbolIndex(stocks)
  for(const term of [a,'sh600001','６００００１',' 演 示 通 信 '])
    assert.deepEqual(idx.match(term),[a])
  assert.deepEqual(idx.match('演示科技'),[b,c])
  assert.deepEqual(idx.match('演示',true),[a,b,c])
  assert.deepEqual(idx.match('600001.SZ'),[])
  assert.deepEqual(idx.preview('600001，SH600001\n000002.SZ 920001 演示科技 无效',new Set([b])),{
    add:[a,c],already:1,duplicates:1,unknown:['演示科技','无效']
  })
  assert.deepEqual(wdSymbolIndex({[a]:stocks[a]}).match('演示科技'),[])
})

test('a saved group preserves existing membership, notes and timestamps; removals are group-only',async()=>{
  const rows=[{symbol:a,group_ids:['old'],added_at:'original',note:'keep'}]
  const groups=[]
  const calls=[]
  const store=wdLongStore({
    watchlistList:async()=>({symbols:structuredClone(rows)}),
    watchlistGroups:async()=>({groups}),
    watchlistGroupCreate:async(name,color)=>{
      const group={name,color,id:'follow'}
      groups.push(group);return {group}
    },
    watchlistGroupAddMember:async(g,k)=>{
      calls.push(['join',k]);rows.find(r=>r.symbol===k).group_ids.push(g)
    },
    watchlistBatchAdd:async(keys,n,g)=>{
      calls.push(['add',keys]);rows.push(...keys.map(symbol=>({symbol,group_ids:[g]})))
    },
    watchlistGroupRemoveMember:async(g,k)=>{
      calls.push(['leave',k]);const r=rows.find(row=>row.symbol===k)
      r.group_ids=r.group_ids.filter(id=>id!==g)
    }
  })
  await store.refresh()
  assert.equal(groups.length,0)
  await store.change([a,b,a])
  await store.change([a,b])
  assert.deepEqual([...store.members],[a,b])
  await store.change([a],true)
  assert.deepEqual(calls,[['join',a],['add',[b]],['leave',a]])
  assert.deepEqual(rows[0],{symbol:a,group_ids:['old'],added_at:'original',note:'keep'})
  assert.equal(groups.length,1)
})

test('failed saves do not announce success and can be retried',async()=>{
  const groups=[{name:'周线长期观察',id:'x'}]
  let changed=false
  const store=wdLongStore({watchlistGroups:async()=>({groups}),
    watchlistList:async()=>({symbols:changed?[{symbol:a,group_ids:['x']}]:[]}),
    watchlistBatchAdd:async()=>{}})
  await assert.rejects(store.change([a]),/未确认/)
  assert.equal(store.busy,false)
  assert.equal(store.members.size,0)
  changed=true
  await store.change([a])
  assert.equal(store.members.has(a),true)
})

test('single-stock diagnosis separates market permission, trend filters and actual account action',()=>{
  const ui={rules:{maxGain:.5,exitWeeks:12,cycleWeeks:26,blockDry:true}}
  const stock={name:'<stock>',rps:99,r13:.2,plan_ma:10,plan_cycle:9,plan_adv20:10000,
    plan_trend:true,h4:11,m30:8,close:12,danger:false,twice:false}
  const model={day:'2025-06-27',stocks:{[a]:stock},market:{state:'dry'},planReady:true}
  const report=()=>wdDiagnosis(ui,model,a)
  assert.match(report(),/暂不开新仓/)
  assert.doesNotMatch(report(),/符合趋势初筛|<stock>|undefined|NaN/)
  model.market.state='up'
  assert.match(report(),/符合趋势初筛/)
  assert.match(report(),/12 周线 10.00/)
  stock.r13=.501
  assert.match(report(),/不追高/)
  model.planReady=false
  assert.match(report(),/资料不全/)
  ui.recapHeld=[{symbol:a,action:'退出',weeks:26,line:9,reason:'已跌破'}]
  assert.match(report(),/退出 · 已跌破/)
  assert.equal(Object.hasOwn(stock,'action'),false)
})
