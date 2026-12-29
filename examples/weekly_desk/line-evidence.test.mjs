import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
const req=createRequire(new URL('../../frontend/package.json',import.meta.url))
const {JSDOM}=req('jsdom')
const src=await Promise.all(['weekly_desk','swing','layout','line-track','line-board','line-evidence','line-panel','line-navigation'].map(
  k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))
const {lcJudgment,lcEvidence,ltAddEvents,lcReviewText,lcReview,lcStock,lcUpdate,ltChanges,ltTimeline,wdLineBoard}=await import('data:text/javascript;base64,'+Buffer.from(src.join('\n')+
  ';export {lcJudgment,lcEvidence,ltAddEvents,lcReviewText,lcReview,lcStock,lcUpdate,ltChanges,ltTimeline,wdLineBoard}').toString('base64'))
const day='2026-09-24',first='2026-09-04',k='601234.SH'
function context(){
 const group={name:'测试元件',gain13:-.19,gain26:.68,rank13:105,rank26:1,lasting:true,candidates:[k]}
 const phase={known:true,caution:true,market:{weak:true,slope:-.01,gap:-.04},weak:true,
   anchor:'2026-06-26',leaders:[{symbol:k,name:'旧股<script>',draw:-.28,gap:.04,weak:false}],
   median4:.105,count:63,valid:1,collective:null,broken:0,market13:-.09,series:Array(27).fill(.3)}
 const record={origin:first,day,industry:group.name,state:'resumed',age:3,reason:'resume',rebuilt:true}
 const facts={[k]:{name:'新股',above10:true,leader:false,rank:1,industry:group.name}}
 const history=[{day:first,source:'rebuilt',groups:[group],facts,reviews:{[k]:record},cycles:{[group.name]:{...phase,anchor:'2026-06-05'}}},
   {day,recent:true,source:'rebuilt',groups:[],facts}]
 const lines={day,industries:[group],history,facts,cycles:{[group.name]:phase},benchmark:Array(27).fill(0),
   events:{[k]:{kind:'cycleBack',origin:first,industry:group.name}}}
 return {s:{day,stocks:{[k]:{name:'股票甲',l2_name:group.name}},lines},ui:{lineView:true,lineGroup:group.name,lineDay:first},group,phase}
}
test('错位时保留行业与候选，落后提示和前排依据来自同一周',()=>{
 const {s,ui,group,phase}=context()
 const html=wdLineBoard(s,ui)
 assert.match(html,/反弹仍有风险/)
 assert.match(html,/第 105 名/)
 assert.match(html,/半年领先 · 近期走弱/)
 assert.ok(html.includes('linePick:0:'+k))
 assert.doesNotMatch(html,/<script>|NaN|undefined|卖出|建议买入/)
 assert.match(lcStock(s,k),/反弹仍有风险/)
 const both=lcEvidence(s,group,s.lines.history[0])
 assert.match(both,/2026-06-26/)
 assert.match(both,/2026-06-05/)
 assert.match(both,/旧股&lt;script&gt;/)
 phase.known=phase.caution=phase.weak=false
 phase.market=null
 assert.match(lcJudgment(group,phase),/待补/)
 assert.match(lcEvidence(s,group),/资料待补/)
 s.lines.day=first
 assert.equal(lcStock(s,k),'')
})
test('复核按原批定位，只有原批展示恢复日，合并提醒不覆盖持仓风险',()=>{
 const {s,ui}=context()
 assert.match(lcReviewText(lcReview(ui,s,k)),/09-24 恢复观察/)
 assert.match(ltTimeline(ui,s,k),/恢复观察/)
 ui.lineNow=true
 assert.equal(lcReview(ui,s,k),null)
 assert.match(ltChanges(s),/恢复观察/)
 const saved={k,reason:'原有风险',id:'old'}
 ltAddEvents(ui,s,[saved],new Set([k]),()=>assert.fail())
 assert.equal(saved.reason,'原有风险')
 ltAddEvents(ui,s,[saved],new Set(),()=>assert.fail())
 assert.match(saved.reason,/原有风险 · 恢复观察/)
 assert.match(lcReviewText({state:'expired'}),/四周未恢复/)
 assert.match(lcReviewText({state:'pending'}),/资料待补/)
})
test('延迟的指数与个股数据只补当前记录，不替换主图',()=>{
 const {s}=context()
 const root=new JSDOM('<main><div data-lc-stock="601234.SH"></div><div data-lc-indices></div><canvas></canvas></main>').window.document
 const chart=root.querySelector('canvas')
 lcUpdate(root,s)
 assert.match(root.body.textContent,/三指资料待补/)
 s.cycle={day,indices:[{name:'创业板指',state:'mixed',width:.275}]}
 lcUpdate(root,s)
 assert.match(root.body.textContent,/27.5%/)
 assert.equal(root.querySelector('canvas'),chart)
 s.cycle.day=first
 lcUpdate(root,s)
 assert.doesNotMatch(root.body.textContent,/27.5%/)
})
