import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const src=await Promise.all(['swing','line-track'].map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))
const {ltSelect,ltList,ltState,ltTrail,ltToggle,ltLoad,ltGroup,ltEvents}=Function(src.join('\n')+
  ';return {ltSelect,ltList,ltState,ltTrail,ltToggle,ltLoad,ltGroup,ltEvents}')()
const a='300502.SZ',b='300308.SZ',x='600001.SH'
function fixture(){
  const first={name:'通信设备',early:true,lasting:true,candidates:[a,b]}
  const later={name:'通信设备',early:false,lasting:true,candidates:[x,b]}
  const row={name:'测试',rank:57,above10:true,leader:false,over:true,industry:first.name,gain13:.82}
  const then={day:'2025-06-27',source:'observed',recent:true,queue_ready:true,groups:[first],facts:{[a]:row,[b]:{...row,over:false}}}
  const now={day:'2025-07-04',source:'rebuilt',recent:true,queue_ready:true,groups:[later],
    facts:{[a]:{...row,leader:true,rank:null},[b]:{...row,over:false},[x]:row}}
  const lines={version:'line-log-1',day:now.day,queue_ready:true,industries:[later],history:[then,now],facts:now.facts,
    events:{[a]:{kind:'leader',origin:then.day,industry:first.name}}}
  const s={day:now.day,source_id:'s',lines,stocks:{[a]:{},[b]:{},[x]:{}}}
  const ui={lineView:true,lineGroup:first.name,lineDay:then.day,fcSymbol:a}
  return {ui,s,then,now}
}
test('提前观察与持续领先共享同一批，离榜不换人，切回恢复选中股',()=>{
  const {ui,s,then}=fixture()
  assert.deepEqual(ltList(ui,s).keys,[a,b])
  assert.equal(ltState(ui,s,a).kind,'leader')
  assert.equal(ltTrail(ui,s,a).length,2)
  ltToggle(ui,s,'current')
  assert.deepEqual(ltList(ui,s).keys,[x,b])
  ui.fcSymbol=x
  ltToggle(ui,s,'base')
  assert.equal(ui.fcSymbol,a)
  ltToggle(ui,s,'cap')
  assert.deepEqual(ltList(ui,s).keys,[b])
  ui.fcSymbol=b
  ltToggle(ui,s,'cap')
  assert.equal(ui.fcSymbol,a)
  assert.equal(ui.lineDay,then.day)
  assert.deepEqual(then.groups[0].candidates,[a,b])
})
test('回看行业后再点老股票不丢起点，新增股按新批次；不读取未来',()=>{
  const {ui,s,then,now}=fixture()
  ltSelect(ui,s,0,b)
  assert.equal(ui.lineDay,then.day)
  ltSelect(ui,s,0,x)
  assert.equal(ui.lineDay,now.day)
  assert.equal(ltGroup(ui,s).name,'通信设备')
  assert.equal(ltSelect(ui,s,0,'000099.SZ'),false)
  assert.equal(ltTrail(ui,s,x)[0].day,now.day)
})
test('风险优先，缺少当前成分仍能看到原记录，不把缺资料当作退出',()=>{
  const {ui,s}=fixture()
  s.lines.facts[a].above10=false
  assert.equal(ltState(ui,s,a).kind,'risk')
  delete s.stocks[a];delete s.lines.facts[a]
  assert.equal(ltState(ui,s,a).kind,'missing')
  assert.deepEqual(ltList(ui,s).keys,[a,b])
  assert.equal(ltEvents(s).length,0)
})
test('同周同版本才接受，较晚的异步请求不得覆盖新周',async()=>{
  const {s}=fixture(),ctx={api:{extensionRequest:async()=>({meta:{day:s.day,source_id:s.source_id},lines:s.lines})}}
  const ask=()=>ltLoad(ctx,s.day,s.source_id,'lines')
  assert.deepEqual(await ask(),s.lines)
  const reply={meta:{day:s.day,source_id:'stale'},lines:s.lines}
  ctx.api.extensionRequest=async()=>reply
  await assert.rejects(ask)
  reply.meta.source_id=s.source_id
  s.lines.history.push({...s.lines.history[0],day:'2025-07-11'})
  await assert.rejects(ask)
})

const more=await Promise.all(['line-panel','line-navigation'].map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))
const {ltAction,ltStage,ltTimeline,ltReason,ltWhy,ltAddEvents}=Function('weeklyUI','esc','friday',src.concat(more).join('\n')+
  ';return {ltAction,ltStage,ltTimeline,ltReason,ltWhy,ltAddEvents}')({
    tag:String,btn:key=>key,ic:()=>'',pct:v=>v==null?'—':String(v)
  },String,t=>t)

test('缺少前周或排序时不误报再次突破和离榜',()=>{
  const {ui,s}=fixture()
  assert.notEqual(ltStage({rank:1,leader:false,above10:true},{rank:null,leader:null,above10:null},false).kind,'again')
  s.lines.queue_ready=false;s.market={state:'up'}
  for(const t of [ltReason(ui,s,a),ltWhy(ui,s,a)]){
    assert.doesNotMatch(t,/未进突破|未再突破/)
    assert.match(t,/排序资料/)
  }
})
test('从趋势第二页看主线，返回保留候选顺序和页码',()=>{
  const {ui,s}=fixture()
  Object.assign(ui,{view:0,pcMode:true,pcPage:1,pcOnly:true,lineView:false,lineDay:'',fcSymbol:x})
  const opts={ui,s,close(){},render(){},box:{scrollTop:4},body:{querySelector(){return null}}}
  ltAction('linePick:0:'+b,opts)
  assert.equal(ui.fcSymbol,b)
  assert.equal(ui.pcMode,false)
  ltAction('lineLeave',opts)
  assert.equal(ui.pcMode,true);assert.equal(ui.pcPage,1);assert.equal(ui.pcOnly,true);assert.equal(ui.fcSymbol,x)
})
test('完整诊断换股，回到轨迹起点跟随打开的股票',()=>{
  const {ui,s,then}=fixture()
  const action='lineJump:'+then.day+':'+b
  assert.ok(ltTimeline(ui,s,b).includes(action))
  let calls=0
  ltAction(action,{ui,s,load(){calls++}})
  assert.equal(calls,1);assert.equal(ui.fcSymbol,b)
  ltAction('lineJump:'+then.day+':'+x,{ui,s,load(){calls++}})
  assert.equal(calls,1)
})
test('原有提醒合并同股变化后要重新可读，持仓风险不被覆盖',()=>{
  const {ui,s}=fixture()
  const prior={k:a,reason:'原提醒',id:'old',read:true}
  ui.fcRead=new Set(['old'])
  ltAddEvents(ui,s,[prior],new Set(),()=>{})
  assert.equal(prior.read,false);assert.match(prior.reason,/进入领先/)
  const risk={k:a,reason:'先复核持仓',id:'risk'}
  ltAddEvents(ui,s,[risk],new Set([a]),()=>{})
  assert.deepEqual(risk,{k:a,reason:'先复核持仓',id:'risk'})
})

test('历史强势周次不足不编造行业落后理由',()=>{
  const {ui,s,then}=fixture()
  delete then.facts[a].power
  const output=()=>ltTimeline(ui,s,a)
  assert.doesNotMatch(output(),/涨幅未进入一级行业/)
  then.facts[a].power=5
  assert.match(output(),/5 周.*8 周/)
})
test('从大盘抽屉跨页看主线，先回工作台再使用原生图表',()=>{
  const {ui,s}=fixture()
  Object.assign(ui,{view:1,lineView:false})
  let calls=0
  ltAction('linePick:0:'+b,{ui,s,home(){ui.view=0;calls++},render(){},close(){},box:{},body:{querySelector(){}}})
  assert.equal(calls,1)
  assert.equal(ui.fcSymbol,b)
  assert.equal(ui.view,0)
})
