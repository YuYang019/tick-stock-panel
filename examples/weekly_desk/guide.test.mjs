import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
const {JSDOM}=createRequire(new URL('../../frontend/package.json',import.meta.url))('jsdom')
const names=['weekly_desk','swing','layout','deep_research','alerts','pulse','reading','participation','priority','viewer-read','viewer','supply','supply-details','guide-context','guide-market','guide-stock','guide-watch','guide-tracks','guide-panel']
const src=(await Promise.all(names.map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
const api=Function(src.replace('export default weeklyDeskPack','')+';return {vwInspect,vwJump,sqList,sqResponse,sqChanges,sqIndustry,dgSession,dgBook,dgReview,dgPanel,dgSectorSets,dgBrief,dgTabs,dgRefresh,dgWatch,dgHold,dgQueue,dgTracked}')()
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

test('快速复核只保留三个判断入口，已有持仓退出优先于量价与历史形态',()=>{
  assert.deepEqual(Object.values(api.dgTabs),['当前判断','趋势演变','投资逻辑'])
  const current={...s,market:{state:'up'},insights:{rows:{[k]:{signals:[]}}}}
  const ui={canFollow:true,recapHeld:[{symbol:k,cycle:false,weeks:10,line:102,action:'退出',reason:'已低于十周线'}],rules:{exitWeeks:10,cycleWeeks:24,maxGain:.5}}
  const markup=api.dgHold({symbol:k,day,ready:true,close:100,peers:{},drawdown:-.1,hold:{
    stage:'守线',support:[],risks:[],summary:'假设有支撑',next:'看日线',core:'试算',tactical:'假设'}
  },current,ui)
  assert.match(markup,/退出/)
  assert.doesNotMatch(markup,/试算|核心仓|机动仓|相似|假设有支撑|看日线/)
})
test('个股详情同周切换标签按需核对原位与公告，旧股票的响应不会渲染到新股',async()=>{
  const win=dom().window, node=win.document.querySelector('#target')
  node.innerHTML=`<section class="vw-reader">
    <div data-vw-diagnosis="${k}"><div data-sq-response="${k}"></div></div>
    <div data-vw-paths></div><div data-vw-thesis></div>
  </section>`
  const calls=[]
  let resolveResponse
  const service={active:()=>true,peek:()=>null,read:async (topic,q)=>{
    calls.push(topic)
    assert.equal(q.symbol,k)
    if(topic==='response')return new Promise(done=>resolveResponse=done)
    if(topic==='paths')return {ready:false,reason:'周收资料不足'}
    if(topic==='reports')return {ready:false,missing:['无原始公告']}
    throw Error(topic)
  }}
  const ui={stock:k,pane:0,canFollow:false,dg:service}
  const stop=api.vwInspect(node,ctx(async()=>{}),ui,s,()=>{})
  const panel=node.querySelector('.vw-reader')
  const tick=()=>new Promise(done=>setImmediate(done))
  await tick()
  assert.deepEqual(calls,['response'])
  ui.pane=2;panel.vwChanged();await tick()
  assert.match(node.querySelector('[data-vw-paths]').textContent,/周收资料不足/)
  ui.pane=3;panel.vwChanged();await tick()
  assert.match(node.querySelector('[data-vw-thesis]').textContent,/无原始公告/)
  assert.equal(node.querySelector('[data-dg-edit]'),null)
  ui.pane=2;panel.vwChanged();await tick()
  assert.deepEqual(calls,['response','paths','reports'])
  ui.stock=other
  resolveResponse({ready:false,reason:'过期数据'})
  await tick()
  assert(!node.textContent.includes('过期数据'))
  stop()
  assert(!ui.dgRefreshStock)
  win.close()
})
test('首次分歧固定高低点，缺样本不推断方向，模板转义观察内容',()=>{
  const z={status:'open',day:'2026-12-18',age:1,high:123,low:97,repeat:true,
    timeline:[{day:'2026-12-18',close:112,failed:true},{day,close:100,failed:true}]}
  const r={ready:true,tracked:[],dispute:z,gain:.33,response:{dual:null,impact:null,up:2,down:4,won_up:1,won_down:1}}
  const current=api.sqResponse(r,{rules:{maxGain:.5}},'hold')
  assert.match(current,/97[.]00.*123[.]00/)
  assert.match(current,/再冲未稳/)
  assert.doesNotMatch(current,/跌破下沿.*跌破下沿|上涨更容易|涨跌都强<\/span>|undefined|NaN/)
})

test('点原图上的分歧标记直达本股依据，不打开第二层复核页',()=>{
  const win=dom().window,root=win.document.querySelector('#target'),actions=[]
  win.HTMLElement.prototype.scrollIntoView=function(){}
  root.innerHTML=`<div class="vw-reader"><button data-a="vwPane:0">当前判断</button>
    <section data-vw-pane="0"><details data-vw-range><summary>原分歧</summary>固定参考</details></section>
    <button data-a="vwPane:2">趋势演变</button><section data-vw-pane="2"></section>
    <button data-a="vwPane:3">投资逻辑</button><section data-vw-pane="3"></section></div>`
  for(const tab of ['entry','thesis','hold'])api.vwJump(root,tab,x=>actions.push(x))
  assert.deepEqual(actions,['vwPane:2','vwPane:3','vwPane:0'])
  assert(root.querySelector('[data-vw-range]').open)
  assert.equal(win.document.activeElement,root.querySelector('[data-vw-range] summary'))
  win.close()
})
test('个股证据请求失败可以重试，原位重读且卸载后不污染下一只',async()=>{
  const win=dom().window,main=win.document.querySelector('#target')
  main.innerHTML=`<section class="vw-reader">
    <div data-vw-diagnosis="${k}"><div data-sq-response="${k}"></div></div>
    <div data-vw-paths></div><div data-vw-thesis></div>
  </section>`
  const tick=()=>new Promise(done=>setImmediate(done))
  const calls=[]
  let finish
  const svc={active:()=>true,peek:()=>null,read:async (topic,q,refresh)=>{
    calls.push([topic,q.symbol,!!refresh])
    if(!refresh)throw Error('暂不可用')
    return new Promise(resolve=>finish=resolve)
  }}
  const ui={stock:k,pane:0,dg:svc,canFollow:false}
  const dispose=api.vwInspect(main,ctx(async()=>{}),ui,s,()=>{})
  await tick()
  assert.match(main.textContent,/重试/)
  main.querySelector('button').click()
  await tick()
  assert.deepEqual(calls,[['response',k,false],['response',k,true]])
  dispose()
  finish({ready:false,reason:'不能看到我'})
  await tick()
  assert(!main.textContent.includes('不能看到我'))
  win.close()
})

test('只加星的失守标的进入关注提醒，不改公开名单或历史页',()=>{
  const x={ready:true,day,risks:{[k]:{day:'2026-12-18',status:'broken',low:90,high:113}},tracked:[]}
  const ui={canFollow:true,dgBook:api.dgBook(dom().window),watches:new Set([k]),dg:{peek:name=>name==='radar'?x:null}}
  const snap={...s,insights:{rows:{[k]:{}}}}
  const seen=[]
  const changes=()=>api.sqChanges(ui,snap,[],new Set(),(group,code)=>seen.push([group,code]))
  changes()
  assert.deepEqual(seen,[['watch',k]])
  assert.equal(api.dgTracked(ui,snap,ui.dg).due,1)
  ui.canFollow=false
  changes()
  assert.equal(seen.length,1)
  assert.equal(api.dgTracked(ui,snap,ui.dg).due,0)
})
