import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
const {JSDOM}=createRequire(new URL('../../frontend/package.json',import.meta.url))('jsdom')
const names=['weekly_desk','swing','layout','deep_research','alerts','pulse','reading','participation','priority','viewer-read','supply','supply-details','guide-context','guide-batch','guide-market','guide-stock','guide-watch','guide-tracks','guide-panel']
const src=(await Promise.all(names.map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
const api=Function(src.replace('export default weeklyDeskPack','')+';return {sqList,sqResponse,sqChanges,sqIndustry,dgSession,dgWait,dgPlay,dgBook,dgReview,dgPanel,dgSectorSets,dgBrief,dgCaseBody,dgImpact,dgRefresh,dgWatch,dgHold,dgQueue,dgTracked}')()
const k='300001.SZ',other='000002.SZ',day='2026-12-25',asOf=day,source='m1'
const s={day,source_id:source,stocks:{[k]:{name:'甲',close:100,m10:96,l2_name:'示例',l3_name:'测试'},[other]:{name:'乙',close:20,m10:19}}}
function dom(){return new JSDOM('<div class="sheet"><div id="target"></div></div>',{url:'https://example.test'})}
const ctx=fn=>({api:{extensionRequest:fn}})
function reply(topic,guide){return {meta:{day,as_of:asOf,source_id:source},topic,guide:{day,source_id:source,...guide}}}
test('同周同键只请求一次，错期、错股、源变化不渲染，失败可重试',async()=>{
  let calls=0,ok=true,body=reply('paths',{symbol:k})
  const service=api.dgSession(ctx(async()=>{calls++;return body}),s,asOf,()=>ok)
  await Promise.all([service.read('paths',{symbol:k}),service.read('paths',{symbol:k})])
  assert.equal(calls,1)
  await assert.rejects(service.read('paths',{symbol:other}))
  body=reply('paths',{symbol:other,day:'2027-01-01'})
  await assert.rejects(service.read('paths',{symbol:other}))
  body=reply('paths',{symbol:other})
  await service.read('paths',{symbol:other})
  assert.equal(calls,4)
  ok=false
  await assert.rejects(service.read('paths',{symbol:k}))
})
test('等便宜和等高点回撤两个基准，日期截断和无报价不算未触发',()=>{
  const a=[100,120,110,108,118,90]
  assert.equal(api.dgWait(a,2,'peak',10).first,null)
  assert.equal(api.dgWait(a,3,'peak',10).first,3)
  assert.equal(api.dgWait(a,3,'base',10).first,null)
  assert.equal(api.dgWait(a,5,'base',10).first,5)
  assert.equal(api.dgWait([100,null,80],2,'peak',10).known,false)
  assert.equal(api.dgWait([100,89,null],2,'base',10).first,1)
})
test('回放不泄漏后续价格，窄屏原名可点，切换模式保留日期',()=>{
  const doc=dom().window.document
  const dest=doc.querySelector('#target')
  const d={day,origin:'2026-12-18',origin_type:'rebuilt',through:day,industry:'示例',periods:1,
    days:['2026-12-18','2026-12-21','2026-12-22',day],week_ends:['2026-12-18',day],
    members:[{name:'<script>',symbol:k,values:[100,200,175,488]},{name:'乙',symbol:other,values:[100,null,88,78]}]}
  api.dgPlay(dest,d,{i:0,method:'base',depth:10})
  assert(!dest.querySelector('script'))
  assert(!dest.innerHTML.includes('488'))
  dest.querySelector('[data-dg-step="1"]').click()
  dest.querySelector('[data-dg-step="1"]').click()
  dest.querySelector('[data-dg-method=peak]').click()
  assert.equal(dest.querySelector('input[type=range]').value,'2')
  assert(dest.textContent.includes('75.0%'))
  assert(!dest.innerHTML.includes('488'))
})
test('本机逻辑只凭手动证据改变状态，保存修订、撤销、损坏保护、跨周',()=>{
  const win=dom().window,book=api.dgBook(win)
  const fields={why:'保密的判断',fail:'订单取消',check:'查原文',due:'2027-01-01',state:'待核实',evidence:''}
  assert.throws(()=>book.append(s,k,{...fields,state:'出现反证'}))
  const one=book.append(s,k,fields)
  assert.equal(api.dgBook(win).list(k,day).length,1)
  assert.equal(book.list(k,'2026-12-18').length,0)
  assert.throws(()=>book.append(s,k,fields))
  const two=book.append(s,k,{...fields,state:'出现反证',evidence:'已核实公告'})
  assert.equal(book.list(k,day)[0].id,two.id)
  book.remove(two.id)
  const latest={...s,day:'2027-01-08',stocks:{[k]:{...s.stocks[k],close:86}}}
  const reasons=api.dgReview(one,latest)
  assert(reasons.some(r=>r.includes('复核日')))
  assert(reasons.some(r=>r.includes('十周线')))
  assert.equal(book.list(k,day)[0].state,'待核实')
  book.remove(one.id)
  assert.equal(book.list(k,day).length,0)
  win.localStorage.setItem(book.key,'bad')
  assert.throws(()=>api.dgBook(win).append(s,k,fields))
  assert.equal(win.localStorage.getItem(book.key),'bad')
})
test('行业拥挤仍可上升，热后收窄、整体升温、份额增加等口径分开',()=>{
  const rows=[
    {name:'强',delta:.02,stage:'扩散',crowded:true,caution:false},
    {name:'挤',delta:.01,stage:'分化',crowded:true,caution:true},
    {name:'退',delta:-.02,stage:'收缩',crowded:false,caution:false}]
  const sets=api.dgSectorSets(rows)
  assert.deepEqual(sets.growing.map(r=>r.name),['强'])
  assert.deepEqual(sets.caution.map(r=>r.name),['挤'])
  assert.equal(sets.all.length,3)
  assert.equal(sets.fading[0].name,'退')
})
test('同股仍需复核每个历史日期，原批和相似案例拒绝越界与串期',async()=>{
  const a='2026-11-06',b='2026-11-13'
  let body
  const service=api.dgSession(ctx(async()=>body),s,asOf,()=>true)
  const batch={origin:a,days:[a,b],through:b,members:[{symbol:k,values:[100,150]}]}
  body=reply('batch',batch)
  await assert.rejects(service.read('batch',{origin:'2026-10-01'}))
  body=reply('batch',{...batch,days:[a,a,b]})
  await assert.rejects(service.read('batch',{origin:a}))
  body=reply('batch',batch)
  await service.read('batch',{origin:a})
  const path=[{day:a,gain:0},{day:b,gain:.2517},{day,gain:.838}]
  const shape={name:'股票甲',symbol:other,day:a,end:day,path}
  const response=cases=>reply('similar',{symbol:k,ready:true,horizon:2,cases})
  body=response([{...shape,end:'2027-01-01'}])
  await assert.rejects(service.read('similar',{symbol:k}))
  body=response([{...shape,path:path.slice(1)}])
  await assert.rejects(service.read('similar',{symbol:k}))
  body=response([{...shape,path:[path[0],path[0],path[2]]}])
  await assert.rejects(service.read('similar',{symbol:k}))
  body=response([shape])
  const data=await service.read('similar',{symbol:k})
  const early=api.dgCaseBody(data,1)
  assert(early.includes(b)&&!early.includes(day)&&!early.includes('83.8%'))
  assert(api.dgCaseBody(data,2).includes('83.8%'))
})
test('切换周收后拒绝迟到的结果，失效页面不可读取缓存',async()=>{
  let finish,active=true
  const response=new Promise(resolve=>{finish=resolve})
  const service=api.dgSession(ctx(()=>response),s,asOf,()=>active)
  const old=service.read('paths',{symbol:k})
  active=false
  finish(reply('paths',{symbol:k}))
  await assert.rejects(old)
  assert.equal(service.peek('paths',{symbol:k}),undefined)
  await assert.rejects(service.read('paths',{symbol:k}))
})
test('减仓试算同时给出少亏和少赚，输入超出范围时无结论',()=>{
  for(const w of [0,.1,.2,.8,1])for(const m of [.1,.2,.3])for(const remain of [0,1/3,.5,2/3,1]){
    const impact=api.dgImpact(w,m,remain)
    assert(Math.abs(impact.retained+impact.difference-w*m)<1e-12)
  }
  for(const invalid of [-.2,null,NaN,Infinity,1.2])assert.equal(api.dgImpact(invalid,.2,.5),null)
})
test('同周的跨标签编辑冲突不覆盖，过期不能倒填，历史页不显示个人提醒',()=>{
  const win=dom().window,one=api.dgBook(win),two=api.dgBook(win)
  const fields={why:'原判断',fail:'增速放缓',check:'查公告',due:'',state:'待核实',evidence:''}
  const start=one.append(s,k,fields)
  two.append(s,k,{...fields,why:'异页更新'},start.id)
  assert.throws(()=>one.append(s,k,{...fields,why:'晚保存'},start.id),/其他页面/)
  assert.equal(one.list(k,day)[0].why,'异页更新')
  assert.throws(()=>two.append({...s,day:'2026-12-18'},k,fields),/倒填/)
  assert(!api.dgBrief({canFollow:false,dg:{peek:()=>null},dgBook:one},s).includes('逻辑跟踪'))
  assert(!api.dgBrief({canFollow:true,dg:{peek:()=>null},dgBook:one},s).includes('异页更新'))
})
test('首页复核数也包括自动跟踪的持仓与观察，按股票去重',()=>{
  const dg={peek:()=>null}
  const ui={canFollow:true,dg,dgBook:api.dgBook(dom().window),observed:[k,other],recapHeld:[{symbol:k}]}
  const current={...s,stocks:{...s.stocks,[k]:{...s.stocks[k],close:86}}}
  assert(api.dgBrief(ui,current).includes('1 只需复核'))
  assert(api.dgBrief(ui,s).includes('2 只在跟踪'))
})
test('已核对的周期仓跌破个人线，个人判断与十周形态都不能覆盖退出复核',()=>{
  const win=dom().window,node=win.document.querySelector('#target')
  const current={...s,market:{state:'up'},insights:{rows:{[k]:{signals:[]}}}}
  const position={symbol:k,cycle:true,weeks:24,line:105,action:'退出',reason:'周期仓跌破二十四周线'}
  const ui={canFollow:true,dg:{peek:()=>null},dgBook:api.dgBook(win),recapHeld:[position],rules:{exitWeeks:10,cycleWeeks:24,maxGain:.3}}
  const sample={symbol:k,day,ready:true,close:100,peers:{},drawdown:0,hold:{stage:'十周线仍守住',support:['周收守住十周线'],risks:[],summary:'单看十周形态',next:'周收再看'}}
  for(const saved of [false,true]){
    if(saved)ui.dgBook.append(s,k,{why:'仍看好',fail:'订单消失',check:'',due:'',state:'待核实',evidence:''})
    api.dgQueue(node,{ui,s:current,service:ui.dg})
    assert(node.textContent.includes('1 只需要复核'))
    assert(node.querySelector('.dg-tracked .amber').textContent.includes('二十四周线'))
    node.innerHTML=api.dgHold(sample,current,ui)
    assert(node.querySelector('.dg-hero h2').textContent.includes('退出'))
    assert(node.querySelector('.dg-warn').textContent.includes('二十四周线'))
    assert(node.querySelector('.dg-next').textContent.includes('持仓'))
  }
  position.action='减仓'
  node.innerHTML=api.dgHold(sample,current,ui)
  assert(node.querySelector('.dg-hero h2').textContent.includes('减仓'))
  position.action='待核对'
  assert(api.dgTracked(ui,current,ui.dg).due===1)
  position.action='持有'
  assert(api.dgTracked(ui,current,ui.dg).due===1)
  position.line=90
  assert.equal(api.dgTracked(ui,current,ui.dg).due,0)
  ui.canFollow=false
  node.innerHTML=api.dgHold(sample,current,ui)
  assert(!node.textContent.includes('二十四周线'))
  assert(!node.textContent.includes('持仓规则'))
})
test('参与观察的涨幅上限与主榜保持相同浮点容差',()=>{
  const node=dom().window.document.querySelector('#target')
  const ui={canFollow:true,rules:{maxGain:.30}}
  const set={...s,market:{state:'up'}}
  const render=x=>api.dgWatch(node,{ready:true,day,rows:[{symbol:k,name:'甲',gain13:x,paths:['breakout']}],coverage:{valid:1,total:1}},{all:true},set,ui)
  render(13/10-1)
  assert(!node.querySelector('[data-dg-open]').textContent.includes('超限'))
  render(.301)
  assert(node.querySelector('[data-dg-open]').textContent.includes('超限'))
})
test('逻辑清单打开期间抵达的行业和公告要展示，个人草稿不重置',async()=>{
  const win=dom().window,node=win.document.querySelector('#target')
  const home=win.document.createElement('section')
  const snap={...s},book=api.dgBook(win)
  book.append({...s,day:'2026-12-18'},k,{why:'跟踪',fail:'订单取消',check:'',due:'',state:'待核实',evidence:''})
  let rotation
  const dg={peek:()=>rotation,active:()=>true,asOf:day,read:async()=>({ready:false,missing:['待查']})}
  const ui={canFollow:true,dg,dgBook:book}
  const service=ctx(async()=>({meta:{day,source_id:source},total:0,items:[]}))
  const change=()=>api.dgRefresh(home,ui,snap)
  const close=api.dgPanel(node,{ctx:service,s:snap,ui,initial:{tab:'queue'},changed:change})
  assert(node.textContent.includes('0 只需要复核'))
  snap.drCalendar={reports:{[k]:'2026-12-21'}}
  rotation={rows:[{name:'示例',caution:true}]}
  change()
  assert(node.textContent.includes('1 只需要复核'))
  assert(node.textContent.includes('2026-12-21')&&node.textContent.includes('热后收窄'))
  node.querySelector('[data-dg-note]').click()
  node.querySelector('[data-dg-edit]').click()
  node.querySelector('[data-dg-field=why]').value='用户正在输入'
  snap.drCalendar={reports:{[k]:'2026-12-23'}}
  change()
  assert.equal(node.querySelector('[data-dg-field=why]').value,'用户正在输入')
  close()
  assert(!ui.dgRefreshPanel)
})

test('切换突破前观察筛选时不补位，历史入选依据不随当周改写',()=>{
  const ui={rules:{maxGain:.5}},v={section:'pre'},snap={...s,insights:{rows:{[k]:{},[other]:{}}}}
  const d={source:'saved',picks:{pre:[k],dual:[other],impact:[k],both:[]},candidates:[
    {symbol:k,gap:-.045,dual:false,impact:true,gain:.51},{symbol:other,gap:-.025,dual:true,impact:false,gain:.12}],
    facts:{[k]:{gap:-.01,dual:true,impact:true,gain:.501}},weeks:['2026-12-18',day]}
  const text=()=>api.sqList(d,v,snap,ui)
  assert(text().includes('涨幅超限')&&text().includes('涨跌都强'))
  v.dual=true
  assert(!text().includes(k)&&text().includes(other))
  v.impact=true
  assert(!text().includes(k)&&!text().includes(other))
  v.section='tracked'
  d.tracked=[{symbol:k,day:d.weeks[0],views:['both'],source:'saved',status:'missing',age:1,original:d.facts[k]}]
  assert(text().includes('资料中断')&&text().includes('当时距高点'))
})
test('持仓退出与分歧合并，原始持仓动作仍优先，观察确认只在本周出现',()=>{
  const a={k,group:'held',reason:'退出',next:'正式复核',id:'a',action:'stk:'+k},result=[a]
  const x={ready:true,day,risks:{[k]:{day:'2026-12-18',status:'broken',low:90,high:113}},
    tracked:[{symbol:other,views:['pre'],confirmed:'2026-12-18',day:'2026-12-11',age:1}]}
  const ui={canFollow:true,dg:{peek:()=>x}}
  const sync=()=>api.sqChanges(ui,{...s,insights:{rows:{[k]:{},[other]:{}}}},result,new Set([k]),(g,code)=>result.push({group:g,k:code}))
  sync()
  assert.equal(a.action,'stk:'+k)
  assert.equal(a.reason,'退出')
  assert(a.next.includes('跌破'))
  assert.equal(result.length,1)
  x.tracked[0].confirmed=day
  sync()
  assert.equal(result[1].k,other)
})
test('不能向历史周注入后续确认、分歧行情或未来披露',async()=>{
  const wrong=async(topic,fields)=>{
    const r=reply(topic,{ready:true,symbol:k,tracked:[],...fields})
    const svc=api.dgSession(ctx(async()=>r),s,asOf,()=>true)
    await assert.rejects(svc.read(topic,{symbol:k}))
  }
  await wrong('response',{tracked:[{symbol:k,day,confirmed:'2027-01-08'}]})
  await wrong('response',{dispute:{timeline:[{day:'2027-01-08'}]}})
  await wrong('reports',{reaction:{published:day,rows:[]}})
})
