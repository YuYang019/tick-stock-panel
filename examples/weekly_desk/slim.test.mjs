import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const load=k=>readFile(new URL(k+'.js',import.meta.url),'utf8')
const sources=await Promise.all(['swing','layout','study','comparison','guide-context','pulse','focus','line-board','pulse-panel','guide-market','supply-details','book'].map(load))
const ui=Function('esc',sources.join('\n')+';return {weeklyUI,wdLotCycles,rdReviewNav,crLens,pdPhaseGroups,fcMarketExplanation}')(x=>x??'')

test('三个工作区保留复盘能力，模拟和固定研究不混入个人成交',()=>{
  assert.deepEqual(ui.weeklyUI.nav,['投资工作台','机会发现','我的投资'])
  const html=ui.rdReviewNav({canFollow:true,cw:{}},true,true)
  for(const word of ['推荐表现','大牛股遗漏','我的成交','往期名单'])assert.ok(html.includes(word))
  assert.doesNotMatch(html,/策略模拟|评分回测|模拟盘|wpValidation|rdStudy/)
  assert.doesNotMatch(ui.crLens({lens:'base'}),/compare|对比名单/)
})
test('弱势时保留正式限制，主线只在有反证时标为高位分化',()=>{
  const leader={stage:'分化',weak:false,gain:.1,trail:[['2026-01-02',2,10],['2026-01-09',7,10],['2026-01-16',5,10]],stats:{total:10,week:5,live:4,priced:10}}
  const rows=[leader,{...leader,stage:'扩散',trail:[['2026-01-16',7,10]],stats:{total:10,live:8,priced:10}},{...leader,stage:'反弹',weak:true},{...leader,stage:'观察',first_in_4w:true,stats:{total:10,live:6,priced:10}},{...leader,stage:'分化',trail:[]}].map((g,index)=>({g,index}))
  const parts=ui.pdPhaseGroups(rows,true)
  assert.deepEqual(parts.fading.map(a=>a.index),[0])
  assert.deepEqual(parts.rising.map(a=>a.index),[3])
  assert.deepEqual(parts.wide.map(a=>a.index),[1])
  assert.deepEqual(parts.weak.map(a=>a.index),[2])
  for(const priced of [0,1,7]){
    const g={...rows[1].g,stats:{total:10,live:priced,priced}}
    assert.equal(ui.pdPhaseGroups([{g}],true).wide.length,0)
  }
  const cooling={...rows[1].g,stage:'分化',trail:[['2026-01-09',3,10],['2026-01-16',8,10]],stats:{total:10,live:7,priced:10}}
  assert.equal(ui.pdPhaseGroups([{g:cooling}],true).rising.length,0)
  assert.equal(rows[0].g.stage,'分化')
  assert.equal(ui.pdPhaseGroups(rows.slice(-1),true).fading.length,0)
})
test('日常流程不请求模拟账本或纸面交易，不再挂接已移除的入口',async()=>{
  const page=(await Promise.all(['desk','study','workbench','cohort','holdings','book','guide-stock','portfolio','ledger','focus','lifecycle','deep_research'].map(load))).join('\n')
  assert.doesNotMatch(page,/策略模拟|评分回测|模拟基线|假如分成核心仓|星标试算|模拟盘列表|纸面交易|validation\/(review|events)|validation\?kind=|\.paper(Accounts|Trades|Positions)/)
})

test('刷新按仍存在的登记批次恢复个人退出依据，清仓再入不继承',()=>{
  const symbol='600001.SH'
  const session={cycleLots:new Map([[symbol,[8,9]]])}
  assert.equal(ui.wdLotCycles(session,[{symbol,id:9},{symbol,id:11}]).has(symbol),true)
  assert.equal(ui.wdLotCycles(session,[{symbol,id:12}]).has(symbol),false)
  assert.equal(session.cycleLots.size,0)
  assert.equal(ui.wdLotCycles({},[{symbol,id:9}]).size,0)
})
