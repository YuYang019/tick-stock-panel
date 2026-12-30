import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
const req=createRequire(new URL('../../frontend/package.json',import.meta.url))
const {JSDOM}=req('jsdom')
const js=await Promise.all(['weekly_desk','swing','layout','viewer-read','leader-trail'].map(
 k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))
const {leaderTrail,leaderTrailSummary,leaderTrailUpdate}=await import('data:text/javascript;base64,'+
 Buffer.from(js.join('\n')+';export {leaderTrail,leaderTrailSummary,leaderTrailUpdate}').toString('base64'))
const code='600005.SH',first='2026-12-04',other='2026-12-11',day='2026-12-25'
function fixture(){
 const tr={origin:first,last_day:day,peak_day:'2026-12-18',peak_price:110,level:55,rise13:2.339,
   weeks:1,drawdown:.1468,revised:false,reconstructed:false,episodes:[
    {peak_day:first,peak_price:100,start:other,low_day:other,loss:.13,recovered:'2026-12-18'},
    {peak_day:'2026-12-18',peak_price:110,start:day,low_day:day,loss:.1468,recovered:null}]}
 const cohort={day:first,groups:[{name:'原方向<img>',leaders:[code]}],values:{[code]:{price:100,tracking:tr}}}
 const second={day:other,groups:[],values:{[code]:{price:87,tracking:{...tr,origin:other,level:120,episodes:[],gap:day,last_day:'2026-12-18'}}}}
 const recent=Array.from({length:13},(_,i)=>({day:new Date(Date.parse(day)-(12-i)*7*86400000).toISOString().slice(0,10),recent:true}))
 const pulse={archive:[second,cohort],day,stocks:{}}
 return {s:{day,stocks:{[code]:{}},lines:{day,pulse,history:recent}},ui:{stock:code},pulse,cohort,tr}
}
const html=arg=>new JSDOM(arg).window.document
test('原批离榜不换基准，原高折算与此前首次收复可分开核对',()=>{
 const {s,ui,tr}=fixture()
 const node=html(leaderTrail(ui,s,code))
 assert.match(node.querySelector('summary').textContent,/峰前 13 周涨 233\.9%.*1 周回落 14\.68%/)
 assert.match(node.body.textContent,/2026-12-18.*110\.00.*55\.00/)
 assert.match(node.body.textContent,/2026-12-04.*2026-12-18.*首次收复/)
 assert.equal(node.querySelector('img'),null)
 assert.equal(leaderTrailSummary({}), '')
 tr.revised=true
 tr.reconstructed=true
 const text=html(leaderTrail(ui,s,code)).body.textContent
 assert.match(text,/修订/)
 assert.match(text,/重建/)
 assert.doesNotMatch(text,/卖出|确认见顶|买入|NaN|undefined/)
})
test('原批显式选择优先，缺报价不推算收复日，禁止回放及未来批次串入',()=>{
 const {s,ui,pulse}=fixture()
 ui.pdContext={day,origin:other}
 const node=html(leaderTrail(ui,s,code))
 assert.match(node.querySelector('summary').textContent,/待补/)
 assert.match(node.body.textContent,/2026-12-18/)
 assert.doesNotMatch(node.querySelector('summary').textContent,/收复|已创/)
 ui.pdContext.origin='2027-01-01'
 assert.doesNotMatch(leaderTrail(ui,s,code),/233\.9%/)
 delete ui.pdContext
 assert.equal(leaderTrail({...ui,replay:'2026-12-11'},s,code),'')
 pulse.day=other
 assert.equal(leaderTrail(ui,s,code),'')
})
test('无历史原批仅比较 13 周区间，高点不取盘后价格或区间之外的价格',()=>{
 const {s,ui,pulse}=fixture()
 pulse.archive=[]
 const series=Array(26).fill(10)
 series[12]=99
 series[24]=20
 pulse.stocks[code]={series,price:205}
 const body=html(leaderTrail(ui,s,code)).body.textContent
 assert.match(body,/近 13 周/)
 assert.match(body,/1 周回落 50\.00%/)
 assert.doesNotMatch(body,/205|跟踪以来|原批高点/)
 series[24]=null
 assert.doesNotMatch(leaderTrail(ui,s,code),/50\.00%/)
})
test('异步结果仅更新当前股票的原批线索，不替换主图和用户展开状态',()=>{
 const {s,ui}=fixture()
 const node=html('<div data-leader-trail="'+code+'"></div><canvas></canvas>'),chart=node.querySelector('canvas')
 leaderTrailUpdate(node,s,{...ui,stock:'000001.SZ'})
 assert.equal(node.body.textContent,'')
 leaderTrailUpdate(node,s,ui)
 const details=node.querySelector('details')
 details.open=true
 leaderTrailUpdate(node,s,ui)
 assert.equal(node.querySelector('details').open,true)
 assert.equal(node.querySelector('canvas'),chart)
})
