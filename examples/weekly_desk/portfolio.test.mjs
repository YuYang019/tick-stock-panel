import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'

const parts=['weekly_desk','swing','layout','insights','book','portfolio','changes','cohort','ledger']
const code=(await Promise.all(parts.map(p=>readFile(new URL(p+'.js',import.meta.url),'utf8')))).join('\n')
const {wdBookSummary,wdPortfolioMark,wdPortfolioHome,wdPortfolioDetail,wdPortfolioRefresh,wdPortfolioRisk,wdLedger}=await import(
  'data:text/javascript;base64,'+Buffer.from(code+'\nexport {wdBookSummary,wdPortfolioMark,wdPortfolioHome,wdPortfolioDetail,wdPortfolioRefresh,wdPortfolioRisk,wdLedger}').toString('base64'))
const symbol='600001.SH',day='2025-05-09'
const s={day,source_id:'now',market:{state:'dry'},planReady:true,stocks:{[symbol]:{
  name:'例子甲',close:14,raw_close:15,plan_ma:14.2,plan_cycle:12,m10:12,m24:10,vol:1.1
}}}
const rules={exitWeeks:12,cycleWeeks:26,pause:.3,lock:.4,blockDry:true}
const sample=()=>wdBookSummary([{symbol,qty:100,cost:1000,value:1500,quote:s.stocks[symbol]}],false)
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
    if(path.startsWith('portfolio-risk'))return {meta,basis:'raw',invested:1500,items:[{symbol,value:1500}],
      missing:[],groups:{l3_name:[{name:'同行甲',symbols:[symbol]}],l1_name:[]}}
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

test('the risk panel shows real exposure and never mistakes a hypothetical loss for a pause',()=>{
  const summary=sample()
  wdPortfolioMark(summary,s,rules,new Set())
  summary.risk={assets:300000,peak:415000,cash:142848,invested:157152,drawdown:1-300000/415000,space:9500,
    items:[{symbol,weight:.52384,share:1,value:157152}],groups:{
      l3_name:[{name:'同行甲',repeated:true,symbols:[symbol,'600002.SH'],value:157152,share:1}],l1_name:[]},
    missing:[],scenarios:[{level:5,loss:7857.6,paused:false},{level:10,loss:15715.2,paused:true,space:-6215.2},{level:15,loss:23572.8,paused:true}]}
  const risk=wdPortfolioRisk(summary,s)
  assert.match(risk,/9,500.00 元/)
  assert.match(risk,/415,000.00 元/)
  assert.match(risk,/同行甲/)
  assert.doesNotMatch(risk,/6,215.20|15,715.20|同跌|情景|压力|假设|模拟/)
  assert.doesNotMatch(wdPortfolioHome({rules,summary,tape},s),/同跌|压力|已达到暂停线/)
  summary.risk.paused=true
  summary.risk.space=0
  assert.match(wdPortfolioRisk(summary,s),/暂停/)
  assert.match(wdPortfolioHome({rules,summary,tape},s),/暂停/)
})

test('returning to workbench before account review settles preserves verified funds',()=>{
  const summary=sample()
  wdPortfolioMark(summary,s,rules,new Set())
  summary.funds={assets:3000,peak:4000}
  const html=wdPortfolioHome({rules,summary,tape},s)
  assert.match(html,/50.00%/)
  assert.match(html,/核对中/)
  assert.doesNotMatch(html,/待补总资产|待补账户高点/)
  assert.doesNotMatch(wdPortfolioHome({rules:{...rules},summary,tape},s),/50.00%/)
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

test('weekly exit beats a concentration warning and a cleared form cannot lift the drawdown lock',()=>{
  const summary=sample()
  wdPortfolioMark(summary,s,rules,new Set([symbol]))
  summary.limits=[{symbol,action:'减仓'}]
  assert.match(wdPortfolioDetail(summary,symbol,tape,s),/考虑减仓，核对单股上限/)
  wdPortfolioMark(summary,s,rules,new Set())
  assert.match(wdPortfolioDetail(summary,symbol,tape,s),/考虑退出/)
  summary.locked=true
  summary.funds=null
  assert.match(wdPortfolioHome({rules,summary,tape},s),/回撤已锁定/)
})

test('the private ledger is file-only, excludes paper endpoints and resets consent on replacement',async t=>{
  const {JSDOM}=createRequire(new URL('../../frontend/package.json',import.meta.url))('jsdom')
  const {window}=new JSDOM('<main></main>')
  t.after(()=>window.close())
  const node=window.document.querySelector('main'),calls=[],links=[],synced=[]
  const unexpected=()=>calls.push('paper')
  let response='private'
  const api={paperAccounts:unexpected,paperTrades:unexpected,extensionRequest:async(_,path,opt)=>{
    calls.push({path,payload:JSON.parse(opt.body)})
    return {source:response,meta:{day,source_id:'snapshot'},closed:0,open:1,open_symbols:[symbol],
      net:0,first:0,extra:0,cycles:[],rounds:[],watch:[],streak:0}
  }}
  const close=wdLedger(node,{api},{...s,insights:{source_id:'snapshot'}},true,
    (...args)=>synced.push(args),v=>links.push(v))
  const find=key=>node.querySelector('[data-'+key+']')
  assert.equal(node.querySelector('[data-demo],[data-books],[data-book]'),null)
  assert.equal(find('options').hidden,true)
  const file=find('file'),rows=[{day,id:'t',qty:100,price:10,fee:5,symbol,extra:'not public'}]
  Object.defineProperty(file,'files',{value:[{size:128,text:async()=>JSON.stringify(rows)}]})
  await file.onchange()
  assert.equal(find('options').hidden,false)
  assert.equal(find('run').disabled,true)
  find('track-rounds').checked=true
  await file.onchange()
  assert.equal(find('track-rounds').checked,false)
  assert.equal(find('verified').checked,false)
  find('verified').click()
  await find('run').onclick()
  assert.equal(calls.length,1)
  assert.equal(calls[0].payload.source,'private')
  assert.equal('extra' in calls[0].payload.trades[0],false)
  assert.equal(links.at(-1).source,'private')
  assert.equal(synced.length,0)
  assert.doesNotMatch(node.textContent,/模拟|虚拟|未提前减仓差额|假设/)
  response='simulation'
  find('track-rounds').checked=true
  await find('run').onclick()
  assert.equal(synced.length,0)
  assert.equal(links.at(-1),null)
  assert.equal(find('options').hidden,true)
  assert.match(find('ready').textContent,/无法核对/)
  close()
})
