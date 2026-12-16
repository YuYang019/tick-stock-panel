import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const parts=['weekly_desk','swing','layout','insights','book','portfolio']
const code=(await Promise.all(parts.map(p=>readFile(new URL(p+'.js',import.meta.url),'utf8')))).join('\n')
const {wdBookSummary,wdPortfolioMark,wdPortfolioHome,wdPortfolioDetail,wdPortfolioRefresh,wdPortfolioRisk}=await import(
  'data:text/javascript;base64,'+Buffer.from(code+'\nexport {wdBookSummary,wdPortfolioMark,wdPortfolioHome,wdPortfolioDetail,wdPortfolioRefresh,wdPortfolioRisk}').toString('base64'))
const symbol='600001.SH',day='2025-05-09'
const s={day,source_id:'now',market:{state:'dry'},planReady:true,stocks:{[symbol]:{
  name:'例子甲',close:14,raw_close:15,plan_ma:14.2,plan_cycle:12,m10:12,m24:10,vol:1.1
}}}
const rules={exitWeeks:12,cycleWeeks:26,pause:.3,lock:.4,blockDry:true}
const sample=()=>wdBookSummary([{symbol,qty:100,cost:1000,value:1500,quote:s.stocks[symbol]}],false,false)
const tape={day,stale:true,tracking:{day:'2025-05-12',days:[day,'2025-05-12'],rows:{[symbol]:{
  close:15,ma:[12,13,14],state:'日线修复',two:.1,ratio:1.2,ratio5:1.1,recent:[14,15]
}}}}

test('a recovery cannot clear a weekly exit and a cycle position uses its own line',()=>{
  const summary=sample()
  wdPortfolioMark(summary,s,rules,new Set())
  assert.equal(summary.held[0].weak,true)
  const html=wdPortfolioDetail(summary,symbol,tape,s)
  assert.match(html,/考虑退出/)
  assert.match(html,/12 周线/)
  assert.match(html,/日线修复/)
  assert.match(html,/全市场预警 .*待更新/)
  const mismatch=structuredClone(tape)
  mismatch.tracking.rows[symbol].recent[0]=13
  assert.doesNotMatch(wdPortfolioDetail(summary,symbol,mismatch,s),/日线修复/)
  wdPortfolioMark(summary,s,rules,new Set([symbol]))
  const next=wdPortfolioDetail(summary,symbol,tape,s)
  assert.match(next,/周期仓 · 26 周线/)
  assert.doesNotMatch(next,/考虑退出/)
})

test('automatic review excludes costs, cash, personal notes and rule drafts',async()=>{
  const session={summary:sample()},calls=[]
  const api={extensionRequest:async(id,path,opts)=>{
    const payload=JSON.parse(opts.body)
    calls.push(payload)
    const meta={day,source_id:'now'}
    if(path.startsWith('portfolio-risk'))return {meta,basis:'raw',scenarios:[{level:5},{level:10},{level:15}],items:[]}
    return {meta,items:[{symbol,cycle:false,close:14}]}
  }}
  assert.equal(await wdPortfolioRefresh(api,session,s,{...rules,advanced:{weights:{}}},tape),true)
  assert.deepEqual(calls[0].positions,[{symbol,qty:100,cycle:false}])
  assert.deepEqual(calls[1].positions,[{symbol,cycle:false}])
  assert.doesNotMatch(JSON.stringify(calls),/cost|cash|notes|advanced|watch|verified/)
  assert.equal(session.summary.reviewFailed,false)
  assert.equal(session.summary.failed,false)
})

test('requests do not reintroduce stale personal data on account change or revision',async()=>{
  const summary=sample(),session={summary}
  const api={extensionRequest:async()=>({meta:{source_id:'other',day}})}
  const pending=wdPortfolioRefresh(api,session,s,rules,tape)
  session.summary=sample()
  assert.equal(await pending,false)
  assert.equal(session.summary.risk,undefined)
  assert.equal(await wdPortfolioRefresh(api,session,s,rules,tape),true)
  assert.equal(session.summary.failed,true)
  assert.equal(session.summary.reviewFailed,true)
  assert.equal(wdPortfolioHome({summary:null},s),'')
})

test('the same exposure produces different alerts at 5% and 10% without altering any orders',()=>{
  const summary=sample()
  wdPortfolioMark(summary,s,rules,new Set())
  summary.risk={assets:300000,peak:415000,invested:157152,space:9500,items:[],groups:{l3_name:[],l1_name:[]},
    missing:[],scenarios:[{level:5,loss:7857.6,paused:false},{level:10,loss:15715.2,paused:true,space:-6215.2},{level:15,loss:23572.8,paused:true}]}
  const stressed=wdPortfolioRisk(summary,s)
  assert.match(stressed,/6,215.20 元/)
  assert.match(stressed,/15,715.20/)
  assert.match(wdPortfolioHome({rules,summary,tape},s),/同跌 10% 将触及暂停线/)
  summary.level=5
  assert.match(wdPortfolioRisk(summary,s),/同跌 5% 后仍在暂停线以内/)
  assert.doesNotMatch(wdPortfolioHome({rules,summary,tape},s),/将触及暂停线/)
  assert.equal(summary.plan,undefined)
})

test('returning to workbench before pressure review settles preserves verified funds',()=>{
  const summary=sample()
  wdPortfolioMark(summary,s,rules,new Set())
  summary.funds={assets:3000,peak:4000}
  const html=wdPortfolioHome({rules,summary,tape},s)
  assert.match(html,/50.00%/)
  assert.match(html,/核对中/)
  assert.doesNotMatch(html,/待补总资产|待补账户高点/)
  assert.match(wdPortfolioHome({rules:{...rules},summary,tape},s),/待补总资产/)
})

test('new daily warning requires matching fresh tape, respects cycle and weekly exit',()=>{
  const series=structuredClone(tape)
  series.day=series.tracking.day;series.stale=false
  const view=structuredClone(s)
  view.stocks[symbol].plan_ma=10
  view.insights={rows:{[symbol]:{signals:[],position:{gap:.4,zone:'追高风险高',pair:true}}}}
  const summary=sample()
  wdPortfolioMark(summary,view,rules,new Set())
  const item={symbol,broken:false,daily_warning:{confirmed_on:series.day,type:'blade'},alerts:[{confirmed_on:series.day,observed_on:series.day,type:'blade'}]}
  summary.decision={items:[item]}
  series.tracking.rows[symbol].state='日线转弱'
  const output=()=>wdPortfolioDetail(summary,symbol,series,view)
  assert.match(output(),/考虑减仓/)
  series.stale=true
  assert.doesNotMatch(output(),/考虑减仓/)
  series.stale=false
  wdPortfolioMark(summary,view,rules,new Set([symbol]))
  assert.doesNotMatch(output(),/考虑减仓/)
  assert.match(output(),/追高风险高/)
  item.broken=true
  assert.match(output(),/考虑退出/)
})
