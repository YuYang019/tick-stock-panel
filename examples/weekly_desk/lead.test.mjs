import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const source=(await Promise.all(['weekly_desk','changes','lead'].map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
const {leadList,leadTask,leadText}=await import('data:text/javascript;base64,'+Buffer.from(source+'\nexport {leadList,leadTask,leadText}').toString('base64'))
const item={name:'甲股',industry:'测试',symbol:'000001.SZ',code:'A',route:'both',rs_change:.03,low1_day:'2026-09-01',low2_day:'2026-11-06',qty:42,account:'private'}
const day='2026-12-11'
const board={day,items:[item,{route:'rotation'},{route:'divergence'},{route:'both'}],strength:[],stocks:{day,items:[item],rule:'stock-lead-1'}}
test('screen pools overlap by design and the public list is capped',()=>{
  assert.equal(leadList(board,'both').length,2)
  assert.equal(leadList(board,'rotation').length,3)
  assert.equal(leadList(board,'divergence').length,3)
  assert.equal(leadList(board,'stocks').length,1)
  assert.equal(leadList(board,'strength').length,0)
})
test('lead exports whitelist the observation and reject future lows or mixed snapshots',()=>{
  const report={day,lead:board,revision:'abc'}
  const t=leadTask(report,item,'stocks')
  assert.doesNotMatch(JSON.stringify(t),/qty|private|account/)
  assert.match(leadText(t),/中证全指/)
  assert.match(leadText(t),/反证/)
  assert.throws(()=>leadTask(report,{...item,low2_day:day},'stocks'))
  assert.throws(()=>leadTask({...report,day:'2026-11-27'},item,'both'))
})

const helper=await readFile(new URL('./phase.js',import.meta.url),'utf8')
const api=await import('data:text/javascript;base64,'+Buffer.from(source+'\n'+helper+'\nexport {leadTask,leadText,leadRows,leadHistory,leadTrack,leadComparison}').toString('base64'))
const anchor='2026-09-11'
const phase={day:anchor,c4:41.01,h4:45.99,prior_runup:2.5018,sigma13:.1611,account:'private'}
const ice={...item,name:'冰轮环境',symbol:'000811.SZ',rank:3,low1_day:'2026-07-03',low2_day:'2026-08-21',phase_v1:phase,skip_run:true}
const move={...ice,name:'移远通信',symbol:'603236.SH',rank:5,skip_run:false,phase_v1:{...phase,prior_runup:.4684}}
const missing={...ice,name:'位置未知',rank:6,skip_run:null,phase_v1:null}
test('risk filter is off by default, preserves original positions and retains unknowns',()=>{
  const original=[ice,move,missing]
  assert.deepEqual(api.leadRows(original,anchor).map(x=>x.rank),[3,5,6])
  assert.deepEqual(api.leadRows(original,anchor,true).map(x=>x.rank),[5,6])
  assert.deepEqual(original.map(x=>x.rank),[3,5,6])
  assert.equal(api.leadRows([item],anchor,true)[0].rank,1)
})
test('agent receives public selection facts only, without later returns or other snapshots',()=>{
  const report={day:anchor,lead:{day:anchor,stocks:{day:anchor,rule:'stock-lead-1'}}}
  const task=api.leadTask(report,{...ice,move:-.3954,track_v1:{as_of:day}},'stocks')
  assert.equal(task.observation.rank,3)
  assert.equal(task.observation.phase_v1.c4,41.01)
  assert.doesNotMatch(JSON.stringify(task),/private|qty|account|track_v1|0.3954/)
  assert.match(api.leadText(task),/45\.99/)
  assert.match(api.leadText(task),/41\.01/)
  assert.throws(()=>api.leadTask(report,{...ice,phase_v1:{...phase,day}},'stocks'))
  const industry=api.leadTask(report,ice,'both')
  assert.ok(!industry.observation.phase_v1)
  assert.doesNotMatch(api.leadText(industry),/盘中高|45\.99/)
})
const fixed={line:41.01,state:'lost',hit:'2026-09-18',hit_close:41.52,lost:'2026-09-24',lost_close:39.45,return13_state:'pending'}
const track={origin:anchor,as_of:day,age:13,close:22.4,fixed_c4:fixed,fixed_h4:{line:45.99,state:'miss'},rolling_c4:{state:'unknown'},rolling_h4:{state:'pending'}}
const old={day:anchor,stocks:{items:[{...ice,track_v1:track,move:-.3954}]},both:[{name:'锂',fixed_known:true,result:'miss'}]}
test('separate fixed and rolling levels, missing versus pending, and signal versus hit clocks',()=>{
  const result=api.leadHistory(old,'stocks',13,day)
  for(const text of ['冰轮环境','41.01','45.99','41.52','39.45','2026-09-24','未到期','缺数','未越过','滚动','-39.5%'])assert.ok(result.includes(text),text)
  assert.doesNotMatch(api.leadHistory(old,'both',13,day),/盘中高|45\.99|滚动盘中/)
  assert.doesNotMatch(api.leadHistory(old,'stocks',13,'2026-11-20'),/39\.45|41\.52/)
  assert.match(api.leadHistory(null,'stocks',4,day),/历史数据不足/)
})
test('legacy review preserves original close-only status and does not manufacture highs',()=>{
  const legacy={day:anchor,stocks:{items:[{name:'<甲>',fixed:'2026-09-18',result:'miss'}]}}
  const html=api.leadHistory(legacy,'stocks',4,day)
  assert.match(html,/2026-09-18/)
  assert.match(html,/&lt;甲&gt;/)
  assert.doesNotMatch(html,/盘中高|<甲>|undefined|NaN/)
})
test('17-week review anchors post-break returns to the first crossing and separates retest volume',()=>{
  const h={state:'held',line:65.92,hit:'2026-09-18',hit_close:72.54,return13:.25,return13_state:'ready',return13_day:'2026-12-18',next_test:{day:'2026-09-24',held:true,shrinking:true,low:65,close:70}}
  const result=api.leadTrack({fixed_h4:h},17)
  assert.match(result,/缩量回踩守住/)
  assert.match(result,/25\.0%/)
  assert.match(result,/2026-12-18/)
  assert.doesNotMatch(api.leadTrack({fixed_h4:{...h,next_test:{...h.next_test,shrinking:null}}},17),/缩量回踩守住/)
})
test('comparison uses fixed full and skipped cohorts, missing winners are not zero',()=>{
  const a={n:10,valid:9,missing:1,mean:0,median:.05,worst:-.2,winners:4}
  const html=api.leadComparison({all:a,skip_run:{...a,n:7},unknown:1,omitted:3,missed_winners:2},13)
  assert.match(html,/全量/)
  assert.match(html,/跳过前期翻倍/)
  assert.match(html,/跳过.*2 只上涨/)
  assert.doesNotMatch(html,/undefined|NaN/)
})
test('stock lead keeps raw volatility but cannot borrow a rank from another signal group',()=>{
  const report={day:anchor,lead:{day:anchor,stocks:{day:anchor}}}
  const candidate={...ice,phase_v1:{...phase,rank_scope:'trend',rank_n:30,sigma_percentile:.9,high_vol:true}}
  const facts=api.leadTask(report,candidate,'stocks').observation.phase_v1
  assert.equal(facts.sigma13,.1611)
  assert.equal(facts.sigma_percentile,null)
  assert.equal(facts.rank_scope,null)
  assert.throws(()=>api.leadTask(report,{...ice,phase_v1:{...phase,confirmed_on:day}},'stocks'))
})
test('a short review never shows a later loss or a later crossing',()=>{
  const early={...track,age:1,as_of:'2026-09-18'}
  const snapshot={day:anchor,stocks:{items:[{...ice,track_v1:early}]}}
  assert.doesNotMatch(api.leadHistory(snapshot,'stocks',1,early.as_of),/39\.45|2026-09-24/)
  const valid={...early,fixed_c4:{...fixed,lost:null,lost_close:null,state:'crossed'},fixed_h4:{line:45.99,state:'pending'}}
  const next=api.leadHistory({...snapshot,stocks:{items:[{...ice,track_v1:valid}]}},'stocks',1,early.as_of)
  assert.match(next,/41\.52/)
  assert.match(next,/已越过，待复核/)
  assert.match(next,/未到期/)
})
