import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'

const scripts=await Promise.all(['rules','swing','priority','participation'].map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))
const {pcView,pcSwitch,pcReadiness,pcNavigate,pcCounter,wdConclusion,wdLoadRules}=Function('weeklyUI','esc',scripts.join('\n')+
  '; return {pcView,pcSwitch,pcReadiness,pcNavigate,pcCounter,wdConclusion,wdLoadRules}')({pct:x=>100*x+'%',num:n=>n.toFixed(2)},String)
const keys=Array.from({length:25},(_,i)=>String(600000+i)+'.SH')
function input(){
  const stocks=Object.fromEntries(keys.map((k,i)=>[k,{name:'测试'+i,close:11,m10:10,m30:8,raw_close:11,trend_rank:i+1,r13:.3,plan_ma:10,
    twice:false,danger:false,plan_trend:true,h4:10.5,plan_adv20:3e7}]))
  const rows=new Map(keys.slice(0,-1).map((k,i)=>[k,{symbol:k,rank:25-i}]))
  const ui={rules:wdLoadRules(),pcPage:0,sortBy:'score',fcSymbol:keys[1],canFollow:true,heldKeys:[],rdCap:true,recap:'ten'}
  return {ui,s:{stocks,shortlist:{selected:[keys[0],keys[6]],rows},market:{state:'up'},planReady:true,
    trendCheck:{state:'up',raw:25,eligible:keys,missing:[]}}}
}
test('保留原次序和榜外股票，只看十只外按整池过滤。切回不动原排序和焦点',()=>{
  const {ui,s}=input()
  const before=JSON.stringify([...s.shortlist.rows])
  assert.match(pcSwitch(ui,s),/25/)
  pcNavigate(ui,'pcEnter')
  assert.deepEqual(pcView(ui,s).rows.map(r=>r.symbol),keys.slice(0,10))
  pcNavigate(ui,'pcOnly')
  assert.equal(pcView(ui,s).rows[0].symbol,keys[1])
  assert.equal(pcView(ui,s).rows[0].pcRank,2)
  assert.equal(pcView(ui,s).rows[0].pcSeat,0)
  pcNavigate(ui,'pcPage','2')
  const v=pcView(ui,s)
  assert.equal(v.rows.length,3)
  assert.equal(v.rows[2].symbol,keys[24])
  assert.equal(v.rows[2].rank,undefined)
  ui.fcSymbol=keys[24]
  pcNavigate(ui,'pcLeave')
  assert.equal(ui.fcSymbol,keys[1]);assert.equal(ui.sortBy,'score');assert.equal(ui.rdCap,true)
  assert.equal(JSON.stringify([...s.shortlist.rows]),before)
})
test('缺市场、错版本、缺少公开名单与当周没有趋势股呈现不同状态',()=>{
  const {ui,s}=input()
  s.shortlist=null
  const v=pcView(ui,s)
  assert.equal(v.outside,null)
  assert.equal(v.rows[0].pcSeat,null)
  assert.equal(v.rows.length,10)
  s.market.state='missing'
  assert.match(pcSwitch(ui,s),/待核对/)
  s.market.state='down'
  s.trendCheck={state:'down',eligible:[],missing:[],raw:0}
  assert.match(pcSwitch(ui,s),/暂停/)
  s.market.state=s.trendCheck.state='up'
  assert.match(pcSwitch(ui,s),/0 只/)
  s.trendCheck.eligible=[keys[1],keys[1]]
  assert.match(pcSwitch(ui,s),/待核对/)
  s.trendCheck.eligible=[keys[2],keys[1]]
  assert.match(pcSwitch(ui,s),/待核对/)
})
test('默认条件与个人试算分开，持有退出优先。自设涨幅、资金和行情缺失都能阻止放行',()=>{
  const {ui,s}=input(),k=keys[0]
  assert.equal(pcReadiness(ui,s,k)[0],'条件符合')
  ui.rules.maxGain=.2
  assert.equal(pcReadiness(ui,s,k)[0],'规则限制')
  assert.equal(pcView(ui,s).rows.length,10)
  ui.rules.maxGain=.5
  ui.accountBlock='名额已满'
  assert.match(pcReadiness(ui,s,k)[1],/名额已满/)
  ui.recapHeld=[{symbol:k,action:'退出',reason:'持仓已跌破'}]
  assert.equal(wdConclusion(ui,s,k)[0],'考虑退出')
  ui.accountBlock='';ui.recapHeld=[]
  s.stocks[k].plan_adv20=null
  assert.equal(pcReadiness(ui,s,k)[0],'资料待补')
  s.stocks[k].plan_adv20=2e7
  s.stocks[k].plan_trend=false
  assert.equal(pcReadiness(ui,s,k)[0],'等待确认')
  s.market.state='transition';ui.heldKeys=[keys[2]]
  assert.match(pcReadiness(ui,s,k)[1],/空仓/)
  s.market.state='missing'
  assert.equal(pcReadiness(ui,s,k)[0],'资料待补')
})

test('账户的试算约束只在当前星标有效，切到历史或换掉星标后不能沿用',()=>{
  const {ui,s}=input(),k=keys[0]
  ui.watches=new Set([k])
  ui.pcChecks=new Map([[k,{action:'等待',reason:'同行业上限限制，额度不足 100 股'}]])
  assert.match(pcReadiness(ui,s,k)[1],/同行业上限/)
  ui.watches.clear()
  assert.doesNotMatch(pcReadiness(ui,s,k)[1],/同行业上限/)
  ui.watches.add(k)
  ui.canFollow=false
  assert.doesNotMatch(pcReadiness(ui,s,k)[1],/同行业上限/)
  assert.match(pcReadiness(ui,s,k)[1],/未核对个人账户/)
})

test('只有一条涨幅限制，个人阈值不被默认反证覆盖',()=>{
  const {ui}=input()
  const alerts=['13 周涨幅超过默认新增上限 50%','量能走弱']
  assert.equal(pcCounter('13 周涨幅超过 30% 上限',true,ui.rules,alerts),'')
  assert.equal(pcCounter('条件符合',false,ui.rules,alerts),'量能走弱')
  assert.match(pcCounter('暂不开新仓',true,ui.rules,alerts),/超过 50%/)
})

test('连续快速翻页只为最后停留的一页加载图表，离开后释放绘图句柄',()=>{
  const defer=Function(scripts.at(-1)+';return pcVisiblePage')()
  const tasks=new Map(),events=[]
  let token=0,stop
  const window={setTimeout(fn){tasks.set(++token,fn);return token},clearTimeout(id){tasks.delete(id)}}
  for(let i=1;i<=16;i++){
    stop?.()
    stop=defer(window,()=>{events.push('读取'+i);return ()=>events.push('释放'+i)})
  }
  assert.equal(tasks.size,1)
  for(const f of tasks.values())f()
  assert.deepEqual(events,['读取16'])
  stop()
  stop()
  assert.deepEqual(events,['读取16','释放16'])
})
