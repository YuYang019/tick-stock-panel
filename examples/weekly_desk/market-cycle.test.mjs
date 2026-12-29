import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const src=(await Promise.all(['swing','layout','market-cycle','market-cycle.css']
  .map(file=>readFile(new URL(file+'.js',import.meta.url),'utf8')))).join('\n')
const {wdCycleEvidence,wdCycleSummary,wdCycleCSS}=Function('esc',src+
  '\nreturn {wdCycleEvidence,wdCycleSummary,wdCycleCSS}')(v=>String(v).replaceAll('<','&lt;'))

function cycle(){
  const indices=['上证综指','创业板指','科创50'].map((name,i)=>({
    name,symbol:['000001.SH','399006.SZ','000688.SH'][i],state:'up',width:[.276,.308,.457][i],
    total:1000,above:[276,308,457][i],close:4000,ma40:3900,prior_ma40:3800
  }))
  return {day:'2026-06-26',state:'up',up:3,wide:0,thin:true,indices}
}
test('同一周三指上行与参与面偏窄可并存，指标与原开关分开',()=>{
  const c=cycle(),prior=JSON.stringify(c)
  const brief=wdCycleSummary(c),html=wdCycleEvidence(c)
  assert.equal(brief.thin,true)
  assert.match(brief.title,/参与面/)
  for(const x of ['2026-06-26','上证综指','创业板指','科创50','27.6%','30.8%','45.7%','000688','40 周','中证全指'])assert.ok(html.includes(x),x)
  assert.doesNotMatch(html,/000680|建议买入|买入信号|允许开仓/)
  assert.equal(JSON.stringify(c),prior)
  assert.match(wdCycleCSS,/var\(--/)
  assert.match(wdCycleCSS,/@media/)
})
test('部分缺数不补票，个别指数仍可核对，宽度为零不等于缺失',()=>{
  const c=cycle()
  Object.assign(c,{up:null,state:'missing',thin:null,wide:null})
  Object.assign(c.indices[2],{state:'missing',width:null,total:0,above:null,reason:'<script>缺数'})
  Object.assign(c.indices[0],{width:0,above:0})
  const html=wdCycleEvidence(c)
  assert.match(html,/0\.0%/)
  assert.match(html,/30\.8%/)
  assert.match(html,/资料不足/)
  assert.doesNotMatch(html,/<script>|NaN|undefined|三指上行|多数上行/)
  assert.equal(wdCycleSummary(c).thin,false)
})
test('板块资料缺失保留方向，接口不可用时不覆盖原开关',()=>{
  const c=cycle()
  Object.assign(c,{wide:null,thin:null})
  c.indices.forEach(x=>Object.assign(x,{width:null,total:null,above:null}))
  assert.match(wdCycleSummary(c).title,/三指上行/)
  assert.doesNotMatch(wdCycleEvidence(c),/0\.0%|参与面收窄/)
  for(const data of [null,undefined,{}]){
    const message=wdCycleSummary(data)
    assert.equal(message.thin,false)
    assert.match(message.title,/待核对|资料不足/)
    assert.doesNotMatch(wdCycleEvidence(data),/允许开仓|暂停开仓|NaN|undefined/)
  }
})
