import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import {createRequire} from 'node:module'

const src=await Promise.all(['swing','layout','reading','insights','priority','participation','workbench','viewer','journey','viewer-read']
  .map(f=>readFile(new URL(f+'.js',import.meta.url),'utf8')))
const {vwReading,vwLevels,vwSummary,vwRecent,vwHistory,vwCarry,vwDistance,vwLevelsTable,vwJourney,vwAnchors,vwPriceSheet,vwFacts}=Function(
  'esc','weeklyAlert','cwCollect','cwChartKey',src.join('\n')+
  '\nreturn {vwReading,vwLevels,vwSummary,vwRecent,vwHistory,vwCarry,vwDistance,vwLevelsTable,vwJourney,vwAnchors,vwPriceSheet,vwFacts}'
)(s=>String(s).replaceAll('<','&lt;'),()=>false,ui=>ui.records||[],r=>r.day)
const k='600001.SH',day='2026-05-22'
function fixture(){
  const ui={rules:{exitWeeks:10,cycleWeeks:24,maxGain:.5},canFollow:true,watches:new Set()}
  const r={name:'测试',close:10,raw_close:12,r13:.65,plan_ma:8,plan_cycle:7,m10:8,m24:7,
    plan_trend:true,h4:11,plan_adv20:10000,m30:6,twice:false,danger:false}
  const x={weekly:{stage:'主升推进'},daily:{stage:'突破位失守'},signals:[],complete:true,h4:11,
    support:['价格领先'],counter:['13 周涨幅超过默认新增上限 50%'],position:{gap:.25,zone:'偏离较大'}}
  const s={day,market:{state:'side'},planReady:true,stocks:{[k]:r},insights:{rows:{[k]:x}}}
  const round={high:10.5,high_day:'2026-05-11',dip:'2026-05-13',back:'2026-05-21',below:day,number:2}
  const daily={day,close:r.close,state:'跌回线下',rounds:[round]}
  const read=()=>vwReading(ui,s,k)
  return {ui,s,x,r,daily,read}
}
test('诊断与价位表分开标明日收、完整周收和原记录，未触及不能换成新前高',()=>{
  const {ui,s,daily,read}=fixture()
  const original={k,day:'2026-05-08',age:2,level:8.5,kind:1,status:'未触及',low:9}
  ui.cw={};ui.records=[{...original,day:'2026-05-15',level:9.1},original]
  ui.cwChart=original.day
  assert.equal(vwCarry(ui,s,k),original)
  const view=read(),header=vwSummary(view),rows=vwLevels(view,daily)
  assert.match(header,/震荡.*暂停开仓和加仓/)
  assert.match(header,/65.0%.*50%/)
  assert.deepEqual(rows.map(z=>[z.id,z.price]),[['day',10.5],['week',11]])
  assert.equal(vwDistance(10.5,10),'还差 5.00%')
  assert.equal(vwDistance(10,12),'已高出 20.00%')
  const table=vwLevelsTable(view,daily,original)
  for(const word of ['11.00','10.50','10.00','8.50','8.00','7.00','未触及'])assert.ok(table.includes(word),word)
  assert.doesNotMatch(vwLevelsTable(view,daily,{...original,revised:true,status:'待核对'}),/8\.50/)
  ui.cwChart=''
  ui.records[0].muted=true
  assert.equal(vwCarry(ui,s,k),original)
  assert.match(vwRecent(daily,'2026-05-21'),/次日/)
  assert.doesNotMatch(vwRecent({...daily,day:'2026-05-25',rounds:[{...daily.rounds[0],below:'2026-05-25'}]},day),/次日/)
})
test('周期仓优先于大盘限制和日线反弹，退出参考跟随用户周期与已核实的账户计划',()=>{
  const {ui,s,daily,r,read}=fixture()
  ui.rules.cycleWeeks=26
  r.plan_cycle=10.8
  ui.recapHeld=[{symbol:k,cycle:true,action:'退出',reason:'低于退出线',weeks:26,line:10.8}]
  const view=read()
  assert.match(vwSummary(view),/周期仓.*退出/s)
  assert.deepEqual(vwLevels(view,{...daily,close:12}).map(z=>[z.id,z.price]),[['exit',10.8]])
  assert.match(vwLevelsTable(view,daily),/26 周线/)
  assert.doesNotMatch(vwLevelsTable(view,daily),/24 周线/)
  ui.recapHeld=undefined
  ui.summary={held:[{symbol:k,cycle:true,label:'低于26 周线',weak:true,line:10.8,weeks:26,reason:'持仓复核'}]}
  assert.match(vwSummary(read()),/周期仓.*退出/s)
  ui.summary=null
  s.planReady=false
  assert.doesNotMatch(vwLevelsTable(read(),null),/10\.80|7\.00/)
  assert.doesNotMatch(vwSummary(read()),/周期仓/)
})
test('试仓、名额与自定义上限保持约束，缺资料不出现通过提示或虚构价位',()=>{
  const {ui,s,r,x,daily,read}=fixture()
  s.market.state='up'
  ui.rules.maxGain=.8
  r.h4=x.h4=9
  assert.match(vwSummary(read()),/通过趋势初筛/)
  assert.match(vwFacts(read()),/65.0%.*80%/)
  assert.doesNotMatch(vwFacts(read()),/50%/)
  assert.doesNotMatch(vwSummary(read()),/50%/)
  assert.equal(vwLevels(read(),daily)[0].id,'week')
  ui.accountBlock='持仓名额已满'
  assert.match(vwSummary(read()),/持仓名额已满/)
  assert.doesNotMatch(vwSummary(read()),/通过趋势初筛/)
  ui.accountBlock=''
  s.market.state='transition'
  r.reclaim=true;r.reversal_rank=1
  assert.match(vwSummary(read()),/空仓/)
  assert.doesNotMatch(vwSummary(read()),/通过趋势初筛/)
  s.market.state='missing'
  r.h4=x.h4=null
  assert.match(vwSummary(read()),/资料待补|数据不足/)
  assert.doesNotMatch(vwLevelsTable(read(),null),/NaN|undefined|Infinity|null/)
  assert.equal(vwDistance(10,0),'资料不足')
})
test('周中日收使用自身日期，周收未突破仍然等待，失配与缺口都不推断短线方向',()=>{
  const {ui,daily,read,r}=fixture()
  const d={...daily,day:'2026-05-25',close:12}
  ui.live=true
  ui.tape={tracking:{day:d.day,days:[day,d.day],rows:{[k]:{recent:[10,12],ma:[9,10,11],close:12,state:'日线修复'}}}}
  let levels=vwLevels(read(),d)
  assert.equal(levels.find(z=>z.id==='day').base,12)
  assert.equal(levels.find(z=>z.id==='week').base,r.close)
  assert.match(vwLevelsTable(read(),d),/05-25/)
  for(const row of [{...d,close:null},{...d,rounds:[{...d.rounds[0],gap:true}]},daily]){
    assert.ok(!vwLevels(read(),row).some(z=>z.id==='day'))
  }
  ui.live=false
  assert.ok(!vwLevels(read(),d).some(z=>z.id==='day'))
  r.close=r.h4
  assert.match(vwLevels(read(),null).find(z=>z.id==='week').title,/待突破/)
})
test('最近节点按时间倒序，只允许跳到可用日期',()=>{
  const {daily}=fixture()
  const x={days:[{day:'2026-05-21',close:10.6},daily]}
  const html=vwHistory(x,daily)
  assert.ok(html.indexOf('05-22')<html.indexOf('05-21'))
  assert.match(html,/data-jump="2026-05-21"/)
  assert.doesNotMatch(html,/data-jump="2026-05-11"/)
})

test('周线低于必要均线时保留修复条件，未确认的周期线不能用四周高点替代',()=>{
  const {read,r,ui,s}=fixture()
  r.plan_ma=10.8
  assert.deepEqual(vwLevels(read(),null).map(z=>z.id),['trend'])
  r.plan_ma=9
  r.m30=10
  assert.equal(vwLevels(read(),null)[0].id,'base')
  s.market.state='transition'
  ui.rules.cycleWeeks=26
  r.plan_cycle=null
  assert.deepEqual(vwLevels(read(),null),[])
  r.plan_cycle=9.6
  assert.equal(vwLevels(read(),null)[0].id,'cycle')
})
test('当前仓位还在核对时不猜类别，历史周不带当前账户限制',()=>{
  const {read,ui,s,r}=fixture()
  ui.heldKeys=[k]
  assert.deepEqual(vwLevels(read(),null),[])
  ui.recapHeld=[{symbol:k,cycle:true,weeks:24,line:18,action:'退出',reason:'本机持仓'}]
  ui.canFollow=false
  s.market.state='up'
  r.h4=9;r.r13=.12
  const text=vwSummary(read())
  assert.doesNotMatch(text,/本机持仓|持有 ·|退出线/)
  assert.match(text,/未核对个人账户/)
})

test('价位表打开时日线晚到，补齐当周信息而不替换焦点或引入其他股票的前高',()=>{
  const host=createRequire(new URL('../../frontend/package.json',import.meta.url))
  const {JSDOM}=host('jsdom')
  const dom=new JSDOM('<main></main><aside id="sheet-content"></aside>')
  const doc=dom.window.document,root=doc.querySelector('main'),sheet=doc.querySelector('aside')
  const {ui,s,read,daily}=fixture()
  ui.stock=k
  root.innerHTML='<section data-vw-diagnosis="'+k+'">'+vwAnchors(read())+
    '<div data-vw-signals></div><span data-vw-recent></span></section>'+
    '<div data-vw-peers></div><div data-journey-facts></div>'
  vwJourney(root,ui,s,k,null,'正在核对…')
  const week=root.querySelector('[data-a="vwSource:week"]')
  week.focus()
  vwPriceSheet(root,ui,s,null,(_,html)=>{sheet.innerHTML=html})
  assert.match(sheet.textContent,/正在核对/)
  assert.doesNotMatch(sheet.textContent,/10\.50/)
  const x={days:[{day:'2026-05-21'},daily],weeks:{}}
  vwJourney(root,ui,s,'600002.SH',x)
  assert.doesNotMatch(sheet.textContent,/10\.50/)
  vwJourney(root,ui,s,k,x)
  assert.equal(doc.activeElement,week)
  assert.equal(root.querySelectorAll('.vw-watch').length,2)
  assert.match(root.querySelector('[data-vw-recent]').textContent,/次日失守/)
  assert.match(sheet.textContent,/10\.50/)
  assert.doesNotMatch(sheet.textContent,/正在核对|undefined|NaN/)
  dom.window.close()
})

test('价位表沿用首次分歧价位，过期、串股或跨周不再展示',()=>{
  const {ui,s,read}=fixture()
  const origin={status:'open',day:'2026-05-08',low:8.45,high:12.28}
  const html=(symbol=k,through=day,dispute=origin)=>{
    ui.dg={peek:(topic,q)=>{
      assert.equal(topic,'response')
      assert.equal(q.symbol,k)
      return {symbol,day:through,ready:true,dispute}
    }}
    return vwLevelsTable(read())
  }
  assert.match(html(),/12\.28.*分歧上沿.*05-08 首次分歧.*8\.45.*分歧下沿/s)
  assert.match(html(k,day,{...origin,status:'broken'}),/分歧下沿/)
  for(const text of [html('600003.SH'),html(k,'2026-05-15'),html(k,day,{...origin,status:'expired'}),html(k,day,{...origin,status:'cancel'})]){
    assert.doesNotMatch(text,/分歧上沿|分歧下沿/)
  }
  assert.equal(s.stocks[k].close,10)
})
