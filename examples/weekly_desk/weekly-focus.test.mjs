import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const files=['recap','workbench','lifecycle','weekly-focus']
const src=(await Promise.all(files.map(n=>readFile(new URL(n+'.js',import.meta.url),'utf8')))).join('\n')
const {wfPlan,wdWeekPicks,wdLegacyPicks}=Function(src+';return {wfPlan,wdWeekPicks,wdLegacyPicks}')()
const code=i=>String(600000+i)+'.SH',day='2026-12-25'
function context(){
 const items=Array.from({length:30},(_,i)=>({symbol:code(i),rank:i+1,score:{total:98-i},alert:i>=10&&i<16,last_shown:i===10||i===20?'2026-12-11':null}))
 const rows=new Map(items.map(r=>[r.symbol,r])),picks=[...items.slice(0,5),...items.slice(11,16)]
 const shortlist={items,rows,selected:picks.map(r=>r.symbol),picks,scan:items,history_complete:true}
 const stocks=Object.fromEntries(items.map(({symbol:k},i)=>[k,{name:k,l1_name:i===0?'银行':'设备',l3_name:i===1?'港口':'组'+i}]))
 const group=(name,ids,gain=.1)=>({name,kind:'概念',leaders:ids.map(code),gain,stage:'观察',weak:false,focus:{checks:[]}})
 const A=group('设备',[20,21,22]),B=group('材料',[23,24],.2)
 const pulse={day,concept_day:day,stocks:Object.fromEntries(items.map(({symbol:k})=>[k,{streak:4,level:10}])),bundles:[[B],[A]],follow:'2026-12-29',saved:true}
 const ui={canFollow:true,preferences:{bank:true,insurance:true,port:true,exclude:[]}}
 return {s:{day,stocks,shortlist,lines:{day,pulse}},ui,pulse,A,B,group}
}
const ids=rows=>rows.map(r=>Number(r.symbol.slice(4,6)))
test('固定两条方向，先过滤再选前五，启动四周排重，个人与公开顺序独立',()=>{
 const {s,ui}=context(),before=JSON.stringify(s.shortlist)
 assert.deepEqual(ids(wdWeekPicks(ui,s)),[20,23,2,3,4,5,6,11,12,13])
 assert.deepEqual(ids(wdWeekPicks({...ui,original:true},s)),[0,1,2,3,4,11,12,13,14,15])
 assert.equal(JSON.stringify(s.shortlist),before)
 const changed=wdWeekPicks({...ui,heldKeys:[code(20),code(2)]},s)
 assert(!ids(changed).some(i=>[20,2].includes(i)))
 assert.equal(changed.length,10)
})
test('周中按最早确认日选择，支持共同组以外的原方向领先股，跨日不追换',()=>{
 const {s,ui,A,B,pulse,group}=context()
 const hit=(n,part=0)=>({[code(n)]:{price:12,level:11,ratio:1.8,part}})
 const origin=group('原方向',[20,21,22,9,7])
 A.kind='交集'
 pulse.bundles=[[A,origin,group('第二组',[20,21,22])],[B]]
 A.focus.checks=[{day:'2026-12-28',codes:hit(9,1)},{day:'2026-12-29',codes:hit(7,1)}]
 B.focus.checks=[{day:'2026-12-29',codes:hit(24)}]
 let plan=wfPlan(ui,s)
 assert.deepEqual(ids(plan.rows),[20,23,2,3,4,5,6,11,12,9])
 assert.equal(plan.swap.day,'2026-12-28')
 assert.equal(plan.swap.out,code(13))
 pulse.bundles.reverse()
 assert.deepEqual(ids(wfPlan(ui,s).rows),ids(plan.rows))
 assert.equal(wfPlan({...ui,canFollow:false},s).swap,null)
 pulse.follow='2026-12-27'
 assert.equal(wfPlan(ui,s).swap,null)
})
test('过期概念、反弹、无持续领先不抢位，重复方向和同股不能多占',()=>{
 const {s,ui,A,B,pulse,group}=context()
 pulse.concept_day='2026-12-18'
 assert.deepEqual(wdWeekPicks(ui,s),wdLegacyPicks(ui,s))
 pulse.concept_day=day
 pulse.bundles.push([group('重复',[22,21])])
 assert.deepEqual(ids(wdWeekPicks(ui,s)).slice(0,2),[20,23])
 pulse.bundles=[[A],[B]]
 B.weak=true
 pulse.stocks[code(20)].streak=2
 pulse.stocks[code(21)].streak=2
 pulse.stocks[code(22)].streak=2
 assert.deepEqual(wdWeekPicks(ui,s),wdLegacyPicks(ui,s))
})
test('同一细分行业最多三只，后备候选不能越过持仓及偏好',()=>{
 const {s,ui,A,B}=context()
 for(const i of [2,3,4,5,6,20,21])s.stocks[code(i)].l3_name='同业'
 A.focus.checks=[{day:'2026-12-29',codes:{[code(21)]:{price:12,ratio:2,level:11,part:0}}}]
 B.focus.checks=[{day:'2026-12-29',codes:{[code(24)]:{price:12,ratio:2,level:11,part:0}}}]
 const plan=wfPlan(ui,s)
 assert.equal(plan.rows.filter(r=>s.stocks[r.symbol].l3_name==='同业').length,3)
 assert.equal(plan.swap.in,code(24))
 assert.equal(wfPlan({...ui,heldKeys:[code(24)]},s).swap,null)
})

test('历史不足不猜去重，资料缺失时可恢复原榜，不虚构榜外名次',()=>{
 const {ui,s,pulse}=context()
 s.shortlist.rows.delete(code(20))
 const plan=wfPlan(ui,s)
 assert.equal(plan.rows[0].symbol,code(20))
 assert.equal(plan.rows[0].rank,null)
 s.shortlist.history_complete=false
 assert.equal(wfPlan(ui,s).verified,false)
 assert(!wfPlan(ui,s).rows.some(r=>r.focus.role==='独立启动'))
 pulse.day='2026-12-18'
 assert.deepEqual(wdWeekPicks(ui,s),wdLegacyPicks(ui,s))
 delete s.lines
 assert.deepEqual(wdWeekPicks(ui,s),wdLegacyPicks(ui,s))
})
test('同日多个确认取原综合顺位，周中回落或新高后不再改选',()=>{
 const {s,ui,A,B}=context()
 const hit={price:12,level:10,ratio:2,part:0}
 A.focus.checks=[{day:'2026-12-28',codes:{[code(22)]:hit,[code(21)]:hit}}]
 B.focus.checks=[{day:'2026-12-28',codes:{[code(24)]:hit}}]
 A.stage='分化'
 const before=wfPlan(ui,s)
 assert.equal(before.swap.in,code(21))
 assert.equal(before.fixed.at(-1).symbol,code(13))
 assert.equal(before.rows.length,10)
 assert.equal(wfPlan({...ui,preferences:{...ui.preferences,exclude:[code(21)]}},s).swap.in,code(22))
})
