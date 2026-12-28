import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'

const source=(await Promise.all(['weekly_desk','phase','swing','discovery','changes','hub','candles','decisions','watch-research','lead','risk','book','holdings','relative','review','layout','quality','recap','participation','priority','insights','ledger','diagnosis','research','desk-style','rules','advice','trade-panel','alerts','desk'].map(
  k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
const harness=source+`
let document
export function boot(doc,api,ui){
  document=doc
  return weeklyDeskPack.routes[0].mount(doc.querySelector('main'),{api,ui})
}
export {deskBars,deskSeries,reviewFriday,cutoff,deskSnapshot,weeklyScreens,deskPublicTask,decodeSnapshot,weeklyUI,wdPullback,wdRecapGroups,wdRecapRows,wdRecapAccount,wdTracking,wdTimeline}`
const {default:pack,boot,deskBars,deskSeries,reviewFriday,cutoff,deskSnapshot,weeklyScreens,deskPublicTask,decodeSnapshot,weeklyUI,wdPullback,wdRecapGroups,wdRecapRows,wdRecapAccount,wdTracking,wdTimeline}=
  await import('data:text/javascript;base64,'+Buffer.from(harness).toString('base64'))
const tick=()=>new Promise(resolve=>setImmediate(resolve))
const end=reviewFriday(cutoff())
const dateAt=(i,day=end)=>new Date(Date.parse(day)+i*7*86400000).toISOString().slice(0,10)
const codes=['300760.SZ','688617.SH','300787.SZ','002768.SZ','001201.SZ']
const names=['迈瑞医疗','惠泰医疗','海能实业','国恩股份','东瑞股份']
function track(i,day=end){
  const events=[['entry'],['entry'],['strong','breakout'],['lost'],['held']]
  const path=Array.from({length:26},(_,j)=>({day:dateAt(j-25,day),close:10+j,ma10:9+j,events:j===25?events[i]:[]}))
  return {symbol:codes[i],entries:[{day:dateAt(i<2?0:-2,day),close:i<2?35:33,h4:32}],path,changed:true}
}
const bar=(day,price)=>({date:day,open:price-1,high:price+1,low:price-2,close:price,volume:120,ma10:price-1})
const history=day=>Array.from({length:80},(_,i)=>bar(dateAt(i-79,day),Math.max(6,i-44)))
function apiFixture(){
  const calls=[]
  return {
    calls,
    async extensionRequest(id,path){
      assert.equal(id,pack.id)
      calls.push(path)
      const [key,day]=path.replace('&include_context=true','').split('?as_of=')
      const base={day,ready:true,source_id:day}
      if(key==='plans'){
        const [week,...parts]=day.split('&')
        const settings=Object.fromEntries(parts.map(x=>x.split('=')).map(([k,v])=>[k,+v]))
        const columns='symbol alert alert_fresh alert_return alert_rps plan_trend plan_return plan_rps plan_ma plan_prev_ma plan_cycle plan_prev_cycle h4 plan_adv20'.split(' ')
        return {day:week,source_id:week,settings,columns,rows:codes.map(k=>[k,false,false,.1,50,false,.2,60,30,29,22,21,34,null])}
      }
      if(key==='discover')return {day,swing:base,columns:['symbol','name','close'],rows:codes.map((s,i)=>[s,names[i],35])}
      if(key==='changes')return {day,events:[],market:{day},previous_market:{day:dateAt(-1,day)}}
      assert.equal(key,'swing')
      return {...base,picks:codes.slice(0,1),focus_picks:codes.slice(0,2),candidates:codes.slice(0,2).map((symbol,j)=>({symbol,trend_rank:j+1})),
        tracking:codes.map((_,i)=>track(i,day)),revision:day}
    },
    async klinePeriod(symbol,period,{end:day}){
      assert.equal(period,'1w')
      calls.push(symbol+'/'+day)
      return {symbol,rows:history(day)}
    }
  }
}
function fixture(t){
  const host=createRequire(new URL('../../frontend/package.json',import.meta.url))
  try{host.resolve('jsdom')}catch{t.skip('DOM test needs the frontend dev dependencies');return}
  const {JSDOM}=host('jsdom')
  const {window}=new JSDOM('<main></main>',{pretendToBeVisual:true})
  t.after(()=>window.close())
  const api=apiFixture()
  const mounted=new Map()
  function mount(ui){
    const stop=boot(window.document,api,{mountStockChart(el,options){
      mounted.set(el,options)
      el.dataset.chart=options.mode
      return {update(next){mounted.set(el,next)},unmount(){mounted.delete(el);delete el.dataset.chart}}
    },...ui})
    t.after(stop)
    const box=window.document.querySelector('main>div')
    const root=box.shadowRoot
    return {root,box,mounted,detail:()=>[...mounted.values()].find(o=>o.mode==='detail'),find:s=>root.querySelector(s),click:s=>root.querySelector(s).click(),
      press:key=>root.querySelector('main').dispatchEvent(new window.KeyboardEvent('keydown',{key,bubbles:true}))}
  }
  return {window,api,mount}
}

test('an older research cutoff offers explicit replay and keeps the current index',async t=>{
  const {api,mount}=fixture(t)
  const request=api.extensionRequest
  api.extensionRequest=async(id,path)=>{
    const result=await request(id,path)
    if(path==='discover?as_of='+end) result.swing={...result.swing,ready:false,reason:'市值缺失',available_week:dateAt(-1),market:{day:end,state:'up',close:4567.89,return4:.02,volume_ratio:1.1}}
    return result
  }
  const {root,click}=mount()
  await tick()
  assert.match(root.textContent,/市值缺失/)
  assert.match(root.textContent,/4567\.89/)
  assert.ok(!api.calls.some(k=>k.startsWith('swing?')))
  click('[data-a="coveredWeek"]')
  await tick()
  assert.ok(api.calls.some(k=>k.startsWith('swing?as_of='+dateAt(-1))))
})

test('one navigation entry, one workspace and no changes to side panel',()=>{
  assert.deepEqual(pack.routes.map(r=>r.path),['/weekly-desk','/weekly-desk-classic'])
  const redirects=[]
  pack.routes[1].mount({ownerDocument:{defaultView:{location:{replace:path=>redirects.push(path)}}}})
  assert.deepEqual(redirects,['/weekly-desk'])
  assert.deepEqual(pack.navigation.map(n=>n.routeId),['weekly-desk'])
  assert.equal(pack.routes[0].mount.name,'mountDesk')
  assert.equal(pack.slots[0].name,'stock-preview.side-panels')
})

test('historical weekly bars exclude the future, wrong symbols and incomplete prices without inventing candles',()=>{
  const t=track(2)
  const rows=history(end)
  rows.push(bar(dateAt(1),36))
  rows.at(-3).symbol=codes[0]
  rows.at(-4).open=null
  rows.at(-5).volume=0
  t.path.at(-5).close=null
  const bars=deskBars(rows,t,end)
  assert.equal(bars.length,80)
  assert.equal(bars.at(-1).date,end)
  assert.equal(bars.at(-1).close,35)
  for(const gap of bars.slice(-5,-1))assert.deepEqual(Object.keys(gap),['date'])
  assert.throws(()=>deskBars([],t,end),/暂无周 K/)
  assert.throws(()=>deskBars([bar(end,37)],t,end),/版本不一致/)
})

test('no more than four reads, coalesced by symbol, cutoff and version. Dropped subscribers never repaint',async()=>{
  const pending=[],results=[]
  const series=deskSeries({klinePeriod:(symbol,tf,{end:day})=>new Promise(resolve=>{
    pending.push(()=>resolve({symbol,rows:history(day)}))
  })})
  const read=(i,revision=1,day=end)=>series.read({day,revision},track(i,day),r=>results.push(r?.at(-1).date))
  const cancel=read(0)
  read(0)
  cancel()
  for(let i=1;i<5;i++)read(i)
  read(3,2)()
  await tick()
  assert.equal(pending.length,4)
  pending[0]()
  await tick()
  assert.equal(pending.length,5)
  read(0)
  assert.deepEqual(results,[end,end])
  read(0,2)
  read(0,1,dateAt(-1))
  for(const finish of pending.slice(1))finish()
  await tick()
  assert.equal(pending.length,7)
  series.clear()
  pending.slice(5).forEach(f=>f())
  await tick()
  assert.equal(results.length,6)
  read(0,2)
  await tick()
  assert.equal(pending.length,8)
  pending.at(-1)()
  await tick()
  assert.equal(results.length,7)
})

test('focus is always the original three even when the independent eight omit one',()=>{
 const names=['甲','乙','丙','丁','戊']
 const stocks=codes.map((symbol,i)=>({symbol,name:names[i],l3_name:i===3?'甲':names[i]}))
 const swing={day:end,ready:true,picks:codes.slice(0,3),focus_picks:codes.slice(1),candidates:codes.map((symbol,j)=>({symbol,trend_rank:j+1}))}
 const board=deskSnapshot({day:end,stocks},swing,null)
 assert.deepEqual(board.top,codes.slice(0,3))
 assert.deepEqual(board.extra,[codes[4]])
 assert.equal(board.pool.length,5)
 assert.equal(board.model.leadStatus,'pending')
})
test('focus, search, nested charts and tab navigation stay in one mount',async t=>{
 const f=fixture(t);if(!f)return
 const {root,mounted,find,click,press}=f.mount()
 await tick()
 click('[data-a="boards"]')
 click('[data-a="picks"]')
 assert.equal(root.querySelectorAll('article[data-a]').length,1)
 click('[data-a="more"]')
 assert.equal(root.querySelectorAll('article[data-a]').length,2)
 click('[data-a="rt:1"]')
 const q=find('#query');q.value='惠泰';q.dispatchEvent(new f.window.Event('input',{bubbles:true}))
 assert.equal(root.querySelectorAll('tbody tr').length,1)
 click('tbody tr')
 assert.match(find('main').textContent,/惠泰医疗/)
 press('Escape')
 assert.equal(find('#query').value,'惠泰')
 assert.equal(f.api.calls.filter(k=>k.startsWith('discover')).length,1)
})
test('late results do not replace a newer week or re-open private views',async t=>{
 const f=fixture(t);if(!f)return
 const orig=f.api.extensionRequest
 let resume
 f.api.extensionRequest=async(id,path)=>{
   if(path==='swing?as_of='+end+'&include_context=true')await new Promise(r=>resume=r)
   return orig(id,path)
 }
 const {find,click}=f.mount()
 await tick()
 assert.match(find('main').textContent,/核对|加载/)
 click('[data-a="prev"]')
 await tick()
 resume()
 await tick()
 assert.equal(find('#week').value,dateAt(-1))
 assert.equal(f.api.calls.some(c=>c.includes('holding')),false)
})

test('holds, quote and risk controls in shell',async t=>{
  const f=fixture(t);if(!f)return
  let n=0
  f.api.paperAccounts=async()=>({accounts:[{id:'test'}]})
  f.api.lotsList=async()=>{++n;return {lots:[{symbol:codes[0],buy_date:end,qty:300,cost_price:22}]}}
  f.api.paperOverview=async id=>({account_id:id,initialized:true,total:15000,holdings:[{symbol:codes[0],qty:300,avg_cost:22,market_value:10600}]})
  const {root,mounted,click,find}=f.mount()
  await tick()
  assert.equal(n,0)
  click('[data-a="v:2"]')
  await tick()
  assert.equal(n,1)
  assert.equal(find('[data-book]').options.length,2)
  assert.deepEqual([...mounted.values()].map(p=>p.mode).sort(),['detail','mini'])
  assert.equal(find('[data-plot]').dataset.plot,codes[0])
  click('[data-decide]')
  assert.ok(find('[role="dialog"]'))
  click('[data-a="close"]')
  const book=find('[data-book]')
  book.value='test'
  await book.onchange()
  assert.equal(find('[data-budget-assets]'),null)
  assert.match(root.querySelector('main').textContent,/10,600/)
  click('[data-inspect]')
  await tick()
  assert.equal(find('[data-book]'),null)
  assert.equal(mounted.size,1)
  click('[data-a="back"]')
  await tick()
  assert.equal(find('[data-book]').value,'test')
  click('[data-a="booktab:2"]')
  assert.equal(mounted.size,0)
  click('[data-a="prev"]')
  await tick()
  click('[data-a="booktab:0"]')
  await tick()
  assert.equal(find('[data-book]'),null)
  assert.equal(n,1) // Restoring the selected paper account does not read private lots.
})

test('a late industry report preserves active search and can be retried independently',async t=>{
  const f=fixture(t);if(!f)return
  const orig=f.api.extensionRequest
  let deliver,attempt=0
  f.api.extensionRequest=async(id,path)=>{
    if(!path.startsWith('changes'))return orig(id,path)
    if(!attempt++)return new Promise(r=>deliver=()=>r({day:dateAt(-1)}))
    const report=await orig(id,path)
    report.lead={day:end,stocks:{day:end,items:[]}}
    return report
  }
  const {find,click}=f.mount()
  await tick()
  click('[data-a="v:1"]')
  click('[data-a="rt:1"]')
  const q=find('#query')
  q.focus();q.value='惠泰';q.dispatchEvent(new f.window.Event('input',{bubbles:true}))
  deliver();await tick()
  assert.equal(find('#query').value,'惠泰')
  assert.match(find('#message').textContent,/行业变化和背离榜暂未核对，已有周线数据仍可查看/)
  click('[data-a="retry"]')
  await tick()
  assert.equal(find('#message').textContent,'')
  assert.equal(find('#query').value,'惠泰')
  assert.equal(f.api.calls.filter(k=>k.startsWith('discover')).length,1)
})

test('all routes remain searchable with original ranks and public export ignores private fields',()=>{
  const stocks=codes.map((symbol,i)=>({symbol,name:names[i],close:35,cost:123,notes:'私人判断'}))
  const board={ready:true,day:end,picks:[codes[0]],focus_picks:[codes[1]],candidates:[
    {symbol:codes[0],trend_rank:1},{symbol:codes[1],reversal_rank:29},
    {symbol:codes[2],trend_rank:56},{symbol:codes[3],reversal_rank:2}
  ]}
  const item={symbol:codes[4],low1_day:dateAt(-9),low2_day:dateAt(-2),close:35,rank:5,account:'私人账户'}
  const snapshot={day:end,stocks}
  const withLead=items=>deskSnapshot(snapshot,board,{day:end,lead:{stocks:{day:end,items}}})
  const s=withLead([item])
  assert.equal(s.leadReady,true)
  for(const bad of [[item,item],[{...item,close:36}],[{...item,low2_day:end}]]){
    const safe=withLead(bad)
    assert.equal(safe.leadReady,false)
    assert.equal(safe.pool.length,4)
  }
  for(const [i,k] of codes.entries()){
    const ui={view:1,mode:0,keyword:k,filter:'all',ord:'rank',page:0,watches:new Set()}
    const screen=weeklyScreens(ui,s)
    assert.deepEqual(screen.listed(),[k])
    assert.ok(screen.results().includes('stk:'+k))
    const mode=[1,2,1,2,3][i]
    const rank=[1,29,56,2,5][i]
    assert.ok(weeklyScreens({...ui,mode},s).results().includes('# '+rank+'<'))
    const task=deskPublicTask(s,[k])
    assert.deepEqual(task.candidates.map(r=>r.symbol),[k])
    assert.doesNotMatch(JSON.stringify(task),/私人|account|cost|notes/)
    assert.equal(codes.some(code=>code!==k&&JSON.stringify(task).includes(code)),false)
  }
  assert.deepEqual(s.top,[codes[0]])
})

test('one retry on a host timeout, never on a mismatched or abandoned series',async()=>{
  let calls=0
  const api={async klinePeriod(symbol){
    calls++
    if(calls===1||calls===4)throw Object.assign(new Error('请求超时'),{status:0})
    return {symbol:calls===3?codes[0]:symbol,rows:history(end)}
  }}
  const series=deskSeries(api)
  const read=i=>new Promise(resolve=>series.read({day:end,revision:1},track(i),resolve))
  assert.ok(await read(0))
  assert.equal(calls,2)
  assert.equal(await read(1),null)
  series.read({day:end,revision:1},track(2),()=>assert.fail('stale callback'))()
  await tick()
  assert.equal(calls,4)
})

test('alert tab shares filters, stars and the host chart without promoting a warning or opening an account',async t=>{
  const f=fixture(t);if(!f)return
  const request=f.api.extensionRequest
  let accounts=0
  f.api.lotsList=async()=>{accounts++;return {lots:[]}}
  f.api.extensionRequest=async(id,path)=>{
    const reply=await request(id,path)
    if(path.startsWith('discover?')){
      reply.columns.push('m10','vol','l1_name')
      reply.rows.forEach((r,i)=>r.push(30,2,i===2?'通信':'其他'))
    }else if(path.startsWith('plans?')){
      for(const i of [2,3])reply.rows[i].splice(1,4,true,i===2,.12,99-i)
    }
    return reply
  }
  const {root,click,find,detail,press}=f.mount()
  await tick()
  click('[data-a="v:1"]')
  assert.equal(find('[data-a="rt:0"] .num').textContent,'2')
  assert.equal(find('[data-a="rt:5"] .num').textContent,'2')
  click('[data-a="rt:5"]')
  const industry=find('#industry')
  industry.value='通信'
  industry.dispatchEvent(new f.window.Event('change',{bubbles:true}))
  assert.equal(root.querySelectorAll('tbody tr').length,1)
  click('[data-a="watch:'+codes[2]+'"]')
  click('[data-a="filter:watch"]')
  click('tbody tr')
  assert.match(find('main').textContent,/仅观察/)
  assert.deepEqual(detail().marker,{date:end,label:'预警'})
  assert.equal(detail().level,34)
  click('[data-a="export"]')
  assert.match(find('[role=dialog]').textContent,/否定这次启动预警/)
  click('[data-a="close"]')
  press('Escape')
  assert.equal(find('#industry').value,'通信')
  assert.equal(find('tbody tr').dataset.a,'stk:'+codes[2])
  click('[data-a="rt:1"]')
  assert.equal(root.querySelectorAll('tbody tr').length,2)
  assert.equal(accounts,0)
})

test('an account is verified once for the current ledger, cash is shared, and a new window cannot change formal picks',async t=>{
  const f=fixture(t);if(!f)return
  const request=f.api.extensionRequest
  const lots=[]
  f.api.lotsList=async()=>({lots})
  f.api.paperAccounts=async()=>({accounts:[]})
  f.api.extensionRequest=async(id,path,init)=>{
    if(path.startsWith('advice?')){
      const {assets,cash,watch,rules,positions,source_id}=JSON.parse(init.body)
      assert.deepEqual(positions,[])
      assert.deepEqual(watch,[codes[0]])
      assert.equal(init.method,'POST')
      const target=rules.entry===.2?500:400
      return {meta:{day:end,source_id},assets,cash,rules,ready:true,budget:{marketLabel:'强市'},invested:0,reference:target*40,
        items:[{symbol:codes[0],name:names[0],value:0,qty:0,target,delta:target,price:40,
          action:'买入',weeks:10,reason:'趋势确认',limit:target*40,line:30,prev:29}]}
    }
    const r=await request(id,path)
    const market={day:end,state:'up',close:105,ma10:102,ma20:100,ma20_prev:98,return4:.03,volume_ratio:1}
    if(path.startsWith('discover?')){
      r.swing.market=market
      r.columns.push('m10','m30','raw_close','r13','twice','danger','prev_close','prev_m10','accelerated','return_watch')
      for(const row of r.rows)row.push(30,28,40,.4,false,false,29,28,false,false)
    }else if(path.startsWith('swing?'))r.market=market
    else if(path.startsWith('plans?')){
      for(const i of [0,2])r.rows[i].splice(5,9,true,.4,94,30,29,22,21,34,100000000)
    }
    return r
  }
  const {find,click,mounted}=f.mount()
  await tick()
  click('[data-a="v:1"]')
  click('[data-a="rt:1"]')
  click('[data-a="watch:'+codes[0]+'"]')
  click('[data-a="v:2"]')
  await tick()
  assert.equal(find('.tp-table'),null)
  find('[data-budget-assets]').value='100000'
  find('[data-budget-peak]').value='100000'
  click('[data-budget-verified]')
  await tick()
  assert.equal(find('.tp-size').textContent,'买入 500 股')
  click('[data-a="v:0"]')
  assert.match(find('.recap-pair').textContent,/当前空仓/)
  assert.equal(find('.recap-position'),null)
  click('[data-a="v:2"]')
  await tick()
  click('[data-span="40"]')
  assert.equal(find('[data-mode="plan"]').dataset.bars,'40')
  click('[data-a="rules"]')
  find('[name="entry"]').value='16'
  find('[name="trendWeeks"]').value='6'
  click('.wd-rules [type="submit"]')
  await tick()
  assert.equal(find('.tp-size').textContent,'买入 400 股')
  assert.ok(f.api.calls.find(c=>c.includes('trend_weeks=6')))
  assert.equal(f.api.calls.filter(c=>c.startsWith('swing?')).length,1)
  click('[data-a="v:1"]')
  click('[data-a="rt:1"]')
  assert.equal(find('[data-a="rt:1"] .num').textContent,'2')
  assert.equal(find('[data-a="stk:'+codes[2]+'"]'),null)
  click('[data-a="filter:personal"]')
  assert.ok(find('[data-a="stk:'+codes[2]+'"]'))
  lots.push({symbol:codes[0],buy_date:end,qty:100,cost_price:33})
  click('[data-a="v:2"]')
  await tick()
  assert.equal(find('[data-funds]').hidden,true)
  assert.equal(find('.tp-table'),null)
  click('[data-a="v:0"]')
  assert.match(find('.recap-pair').textContent,/100 股/)
  assert.doesNotMatch(find('.recap-pair').textContent,/总仓位/)
  click('[data-a="v:2"]')
  await tick()
  click('[data-a="booktab:2"]')
  assert.equal(mounted.size,0)
})

test('dated concepts are searchable and exact lookup opens trend history without adding a candidate',async t=>{
  const f=fixture(t)
  if(!f)return
  const base=f.api.extensionRequest
  f.api.extensionRequest=async(id,path)=>{
    const data=await base(id,path)
    if(path.startsWith('discover?'))data.concepts={
      day:dateAt(-1),names:['存储芯片','<img src=x>'],members:{[codes[1]]:[0,1],[codes[3]]:[0]}
    }
    return data
  }
  const {find,click}=f.mount()
  await tick()
  click('[data-a="lookup"]')
  const search=value=>{
    const input=find('#query')
    input.value=value
    input.dispatchEvent(new f.window.Event('input',{bubbles:true}))
  }
  search('存储芯片')
  assert.match(find('tbody').textContent,/惠泰医疗/)
  assert.doesNotMatch(find('tbody').textContent,/迈瑞医疗|国恩股份/)
  assert.equal(find('tbody img'),null)
  search('国恩股份')
  assert.equal(find('tbody'),null)
  click('[data-a="stk:002768.SZ"]')
  assert.match(find('.wd-topics').textContent,/存储芯片/)
  click('[data-a="past:002768.SZ"]')
  assert.equal(find('[data-wr-bucket]').value,'trend')
  assert.equal(find('[aria-label="搜索往期记录"]').value,codes[3])
})

test('future theme snapshots are rejected and exports carry dated public concepts only',()=>{
  const raw={columns:['symbol','name','close'],rows:[[codes[0],names[0],35]],day:end}
  const board={day:end,ready:true,picks:[codes[0]],candidates:[{symbol:codes[0],trend_rank:1}]}
  const snap=day=>deskSnapshot(decodeSnapshot({...raw,concepts:{day,names:['芯片'],members:{[codes[0]]:[0,8]}}}),board,null)
  assert.equal(deskPublicTask(snap(dateAt(1)),[codes[0]]).candidates[0].concepts,undefined)
  assert.deepEqual(deskPublicTask(snap(end),[codes[0]]).candidates[0].concepts,
    {day:end,names:['芯片'],source:'东财概念板块'})
})

function contextBoard(board) {
  const facts = {
    reentry: {seen:true, prior_day:dateAt(-8,board.day), first_observed_break:dateAt(-5,board.day),
      current_day:board.day, break_close:21, break_ma10:24, complete:true, private:'私有字段'},
    early: {on_turn:true, recorded:true, day:dateAt(-1,board.day), state:'side'},
    rs_lead: {seen:false}, industry:{stronger:true, valid_peers:13, above_ma10:9, market_share:0.51}
  }
  const rows=Object.fromEntries(board.candidates.map(r=>[r.symbol,facts]))
  return {...board,context:{day:board.day,ready:true,version:'trend-context-v1', watch_only:true,
    revision:'context-1',selection_revision:board.revision,source_id:board.source_id,rows}}
}

test('outside picks retains global ranks and combines with clues and search in one request', async t=>{
  const f=fixture(t);if(!f)return
  const orig=f.api.extensionRequest
  f.api.extensionRequest=async(id,path)=>{
    const data=await orig(id,path)
    if(!path.startsWith('swing?'))return data
    assert.ok(path.endsWith('&include_context=true'))
    return contextBoard(data)
  }
  const {find,root,click}=f.mount()
  await tick()
  click('[data-a="boards"]')
  click('[data-a="picks"]')
  click('[data-a="beyond:reentry"]')
  assert.equal(find('[data-a="outside"]').getAttribute('aria-pressed'),'true')
  assert.equal(root.querySelectorAll('#results tbody tr').length,1)
  assert.match(find('tbody').textContent,/# 2/)
  click('[data-a="outside"]')
  assert.equal(root.querySelectorAll('#results tbody tr').length,2)
  click('[data-a="clue:rs_lead"]')
  assert.match(find('#results').textContent,/暂无候选/)
  click('[data-a="reset"]')
  click('[data-a="clue:early"]')
  const input=find('#query')
  input.value='惠泰'
  input.dispatchEvent(new f.window.Event('input',{bubbles:true}))
  assert.equal(root.querySelectorAll('#results tbody tr').length,1)
  click('tbody tr')
  assert.match(find('main').textContent,/破位后重入/)
  assert.match(find('main').textContent,/9 \/ 13 家/)
  click('[data-a="back"]')
  assert.equal(find('#query').value,'惠泰')
  assert.equal(f.api.calls.filter(c=>c.startsWith('swing?')).length,1)
})

test('only matching public trend evidence is exported and it cannot affect the original pool',()=>{
  const stocks=codes.map((symbol,i)=>({symbol,name:names[i],close:35}))
  const board=contextBoard({day:end,source_id:'snap',revision:'rank',ready:true,picks:[codes[0]],
    focus_picks:[codes[1]],candidates:codes.slice(0,2).map((symbol,i)=>({symbol,trend_rank:i+1}))})
  const read = ctx => deskSnapshot({day:end,stocks},{...board,context:ctx},null)
  const full=read(board.context)
  const t=deskPublicTask(full,[codes[1]])
  assert.equal(t.context.watch_only,true)
  assert.equal(t.candidates[0].context.reentry.prior_day,dateAt(-8))
  assert.ok(!JSON.stringify(t).includes('私有字段'))
  for(const bad of [{day:dateAt(1)},{selection_revision:'other'},{source_id:'old'},{ready:false},
    {rows:{...board.context.rows,[codes[0]]:{...board.context.rows[codes[0]],rs_lead:{seen:true,day:end}}}}]){
    const fallback=read({...board.context,...bad})
    assert.equal(fallback.context,null)
    assert.deepEqual(fallback.pool,full.pool)
    assert.deepEqual(fallback.top,full.top)
    assert.ok(!deskPublicTask(fallback,[codes[1]]).candidates[0].context)
  }
})

test('quality is independent of weekly picks, keeps ranks and rejects stale snapshot evidence',()=>{
  const stocks=codes.slice(0,3).map((symbol,i)=>({symbol,name:names[i],close:35,l3_name:'行业',rps:98}))
  const board={ready:true,day:end,picks:[codes[0]],focus_picks:[],candidates:[{symbol:codes[0],trend_rank:1}]}
  const rows=Object.fromEntries(stocks.map(({symbol},i)=>[symbol,{rank:i+1,total:3,score:95-i,intact:i!==2,
    top:true,broken:i===2,path:[12,22,35],candle:{long_upper:true,heavy:true,rejection:true}}]))
  const quality_v1={day:end,version:'quality-v2',watch_only:true,total:3,rows,industries:[],days:[end]}
  const build=q=>deskSnapshot({day:end,stocks,quality_v1:q},board,null)
  const model=build(quality_v1)
  const ui={view:1,mode:6,filter:'off',ord:'rank',page:0,keyword:'',plans:[],watches:new Set()}
  const screen=weeklyScreens(ui,model)
  assert.deepEqual(screen.listed(),[codes[1]])
  assert.match(screen.find(),/放量长上影/)
  assert.deepEqual(model.pool,[codes[0]])
  assert.deepEqual(weeklyScreens({...ui,filter:'broken'},model).listed(),[codes[2]])
  assert.equal(deskPublicTask(model,[codes[1]]).candidates[0].quality.rank,2)
  assert.equal(build({...quality_v1,day:dateAt(-1)}).quality,null)
})

test('recap deduplicates slots and verified holdings without changing the original order',()=>{
  const keys=[...'ABCDEFG']
  const stocks=Object.fromEntries(keys.map(k=>[k,{close:99,prev_close:100}]))
  const rows=Object.fromEntries(keys.map(k=>[k,{top:true,intact:true,gap:.05}]))
  rows.E.gap=.029
  rows.F.gap=.01
  stocks.A.trend_rank=1
  stocks.C.trend_rank=2
  stocks.G.reversal_rank=1
  const s={stocks,pool:[...'GCA'],quality:{rows,ranked:keys}}
  const original=JSON.stringify(s)
  assert.deepEqual(wdRecapRows(s,'focus',['B']).map(x=>x.key),[...'ACDFG'])
  assert.deepEqual(wdRecapRows(s,'near',[]).map(x=>x.key),['F','E'])
  assert.deepEqual(wdRecapRows({...s,quality:null},'focus',[]),[
    {key:'A',source:'trend'},{key:'G',source:'cycle'}])
  assert.equal(JSON.stringify(s),original)
})

test('pullbacks require positive distance, intact structure, a lower close and no official breakout',()=>{
  const q={gap:.03,top:true,intact:true},r={close:101,prev_close:102}
  assert.equal(wdPullback(q,r),true)
  for(const patch of [{gap:0},{gap:.03001},{top:false},{intact:false},{gap:null}])
    assert.equal(wdPullback({...q,...patch},r),false)
  for(const patch of [{trend_rank:1},{prev_close:null},{prev_close:101},{close:0}])
    assert.equal(wdPullback(q,{...r,...patch}),false)
})

test('directions need a comparable base for growth, preserve ties and skip thin groups',()=>{
  const item=(count,valid,prior)=>({count,valid,counts:[prior,1,1,1,count]})
  const groups=[item(8,31,null),item(5,32,2),item(5,8,2),item(4,4,0)]
  assert.deepEqual(wdRecapGroups(groups).map(x=>x.i),[1,0,2])
  assert.deepEqual(wdRecapGroups([item(3,5,4)]).map(x=>x.label),['入围家数'])
})

test('exit review precedes holds, and a proposed purchase never occupies a holding slot',()=>{
  const items=['持有','买入','退出','减仓'].map((action,symbol)=>({
    symbol,action,qty:symbol===1?0:100,value:2000,cost:1800}))
  const view=wdRecapAccount({assets:10000,invested:6000,items,budget:{lock:true}})
  assert.deepEqual(view.held.map(i=>i.symbol),[2,3,0])
  assert.ok(view.lock)
  assert.equal(view.weight,.6)
  assert.ok(view.held.every(i=>i.weight===.2&&!('cost' in i)&&!('qty' in i)))
})

test('the recap keeps market, sector and price evidence alongside the decision',async t=>{
  const f=fixture(t);if(!f)return
  const request=f.api.extensionRequest
  const market={day:end,state:'up',close:105,ma10:102,ma20:100,ma20_prev:98,return4:.03,
    volume_ratio:1.2,weekly:Array.from({length:24},(_,i)=>[dateAt(i-23),82+i])}
  f.api.extensionRequest=async(id,path)=>{
    const r=await request(id,path)
    if(path.startsWith('discover?')){
      r.swing.market=market
      r.columns.push('l3_name','vol','r13','prev_close')
      for(const row of r.rows)row.push('医疗设备',1.8,.4,34)
      r.quality_v1={day:end,version:'quality-v2',watch_only:true,total:codes.length,
        days:[-4,-3,-2,-1,0].map(i=>dateAt(i)),
        industries:[{name:'医疗设备',valid:5,count:2,counts:[0,1,1,1,2]}],
        rows:Object.fromEntries(codes.map((k,i)=>[k,{rank:i+1,total:codes.length,score:99-i,
          top:i<2,intact:true,hold:20,path:track(i).path.slice(-26).map(p=>p.close)}]))}
    }else if(path.startsWith('swing?'))r.market=market
    return r
  }
  const {find,root}=f.mount()
  await tick()
  assert.match(find('.recap-hero').textContent,/强市/)
  assert.match(find('.recap-metrics').textContent,/1\.20×/)
  assert.ok(find('.recap-index svg'))
  assert.match(find('.recap-direction').textContent,/医疗设备/)
  assert.match(find('.recap-row[data-source="trend"]').textContent,/突破第 2 名/)
  assert.match(find('.recap-row[data-source="trend"]').textContent,/日均量比 1\.80×/)
  assert.ok(find('.recap-row[data-source="quality"] .pick-quality svg'))
  assert.match(find('.recap-row[data-source="trend"] .pick-trend').textContent,/趋势突破/)
  assert.equal(root.querySelectorAll('.recap-tabs button').length,5)
  assert.ok(find('[data-a="boards"]'))
})

test('opening the recap, browsing a thin market and returning from boards never queries an account',async t=>{
  const f=fixture(t);if(!f)return
  const reads=[]
  f.api.lotsList=f.api.paperAccounts=async()=>reads.push(1)
  const {find,click}=f.mount()
  await tick()
  assert.match(find('.recap-hero').textContent,/先核对市场行情/)
  assert.match(find('.recap-pair').textContent,/查看或添加持仓/)
  click('[data-a="recap:near"]')
  assert.match(find('.recap').textContent,/质量资料暂不可用/)
  click('[data-a="boards"]')
  click('.sheet [data-a="picks"]')
  assert.ok(find('article.card'))
  click('[data-a="v:0"]')
  assert.equal(find('.sheet'),null)
  assert.deepEqual(reads,[])
})

test('weekly price labels distinguish a tiny change from a flat close',()=>{
  assert.match(weeklyUI.ret(-.000023,2),/>-0\.002%/)
  assert.match(weeklyUI.ret(-1e-15,2),/quiet">0\.000%/)
  assert.match(weeklyUI.ret(0,2),/quiet">0\.00%/)
  assert.match(weeklyUI.ret(null,2),/>—</)
})

// Exercise the mounted page, including the path from a late original rank to page one.
test('score the whole pool before paging, keep the original order and do not convert rank to permission',async t=>{
  const f=fixture(t);if(!f)return
  const {api}=f,request=api.extensionRequest
  const keys=Array.from({length:12},(_,i)=>'6000'+String(i+1).padStart(2,'0')+'.SH')
  const last=keys.at(-1)
  const market={day:end,state:'up',close:105,ma10:102,ma20:100,ma20_prev:98,
    return4:.03,volume_ratio:1.2,weekly:Array.from({length:24},(_,i)=>[dateAt(i-23),82+i])}
  const rows=fn=>Object.fromEntries(keys.map((k,i)=>[k,fn(k,i)]))
  api.extensionRequest=async(id,path,init)=>{
    if(path==='after-close')return null
    if(path.startsWith('insights?')){
      const {weights}=JSON.parse(init.body)
      return {version:'structure-1',day:end,source_id:end,weights,labels:{},breadth:{days:[{day:end,count:1,total:12}],weeks:[{day:end,count:0,total:12}]},
        rows:rows((k,i)=>({
          path:track(i).path.map(p=>p.close),daily:{stage:'主升推进',as_of:end},
          weekly:{stage:'主升推进',as_of:end},events:[],signals:['leader'],power:9,
          scores:Object.fromEntries(Object.keys(weights).map(model=>[model,
            {total:44+5*i,coverage:100,parts:weights[model].map(w=>w*(44+5*i)/100)}]))
        }))}
    }
    const r=await request(id,path,init)
    if(path.startsWith('discover?')){
      r.evidence_version='structure-1'
      r.swing.market=market
      r.columns.push('vol','r13','prev_close','m10','l3_name','rps','l1_name')
      r.rows=keys.map((k,i)=>[k,'样本'+(i+1),35,1.2,k===last ? .8 : .2,34,30,'电子',98,'电子'])
      r.quality_v1={day:end,version:'quality-v2',watch_only:true,total:keys.length,days:[end],industries:[],
        rows:rows((k,i)=>({rank:i+1,total:keys.length,score:95-i,top:i===0,intact:true,hold:20}))}
    }else if(path.startsWith('plans?')){
      r.rows=keys.map(k=>[k,...r.rows[0].slice(1)])
      for(const row of r.rows)row[r.columns.indexOf('plan_trend')]=true
    }else if(path.startsWith('swing?')){
      Object.assign(r,{market,picks:[keys[0]],focus_picks:keys.slice(0,2),tracking:[],
        candidates:keys.map((symbol,i)=>({symbol,trend_rank:i+1}))})
    }
    return r
  }
  const {click,find,root}=f.mount()
  await tick()
  click('[data-a="v:1"]')
  const visible=()=>[...root.querySelectorAll('article.wp-row')].map(r=>r.dataset.a.slice(4))
  const change=(el,event='change')=>el.dispatchEvent(new f.window.Event(event,{bubbles:true}))
  assert.deepEqual(visible(),keys.slice(-10).reverse())
  assert.match(find('article.wp-row').textContent,/突破原榜 #12/)
  assert.match(find('article.wp-row').textContent,/暂不追高/)
  assert.equal(find('article.wp-row .wp-score b').textContent,'99.0')
  click('[data-a="parts:'+last+'"]')
  assert.equal(root.querySelectorAll('.wp-factors .bar').length,5)
  click('[data-a="pg:1"]')
  assert.deepEqual(visible(),[keys[1],keys[0]])
  click('[data-a="parts:'+keys[1]+'"]')
  click('[data-a="v:0"]')
  click('[data-a="v:1"]')
  assert.deepEqual(visible(),[keys[1],keys[0]])
  assert.ok(find('.wp-factors'))
  click('[data-a="sectors"]')
  click('[data-a="sector:'+encodeURIComponent('电子')+'"]')
  assert.match(find('#results').textContent,/本周先看 · 电子 · 第 1 页/)
  assert.deepEqual(visible(),keys.slice(-10).reverse())
  find('#query').value=last
  change(find('#query'),'input')
  assert.deepEqual(visible(),[last])
  assert.equal(find('.wp-score b').textContent,'99.0')
  find('#query').value=''
  change(find('#query'),'input')
  click('[data-a="category:trend"]')
  find('#sort').value='original'
  change(find('#sort'))
  assert.deepEqual(visible(),keys.slice(0,10))
})

test('public evidence carries confirmation dates but not private context or later outcomes',()=>{
  const k=codes[0]
  const board={day:end,ready:true,picks:[k],candidates:[{symbol:k,trend_rank:1}]}
  const data=deskSnapshot({day:end,stocks:[{symbol:k,name:names[0],close:35,m10:40}]},board,null)
  const event={type:'bottom',observed_on:dateAt(-1),confirmed_on:end}
  const extra={cost:41,notes:'SENTINEL',future_return:.77,star_order:3}
  data.insights={...extra,day:end,version:'structure-1',labels:{},rows:{
    [k]:{...extra,events:[event],signals:[],daily:{stage:'反弹上攻'},weekly:{stage:'震荡回落'}}
  }}
  const record=deskPublicTask(data,[k]).candidates[0].evidence_v2
  assert.deepEqual(record.events,[event])
  assert.ok(record.counter.includes('十周线失守'))
  assert.doesNotMatch(JSON.stringify(record),/SENTINEL|future_return|star_order|"cost"/)
})

test('research preferences replace positions within each source and never remove the original pool',()=>{
  const bank='601988.SH',ins='601318.SH',utility='600900.SH',other='600905.SH',broker='600030.SH'
  const ranked=[bank,ins,utility,other,broker]
  const stocks=Object.fromEntries(ranked.map((k,i)=>[k,{l1_name:['银行','非银金融','公用事业','公用事业','非银金融'][i],
    l2_name:['银行','保险Ⅱ','电力','电力','证券Ⅱ'][i],close:11,prev_close:12}]))
  const s={pool:ranked,stocks,quality:{ranked,rows:Object.fromEntries(ranked.map(k=>[k,{top:true,intact:true,gap:.02}]))}}
  const prefs={bank:true,insurance:true,exclude:[utility]}
  assert.deepEqual(wdRecapRows(s,'near',[],prefs).map(r=>r.key),[other,broker])
  assert.deepEqual(wdRecapRows(s,'near',[broker],prefs).map(r=>r.key),[other])
  assert.deepEqual(wdRecapRows(s,'near',[]).map(r=>r.key),ranked)
})

test('recap stock goes straight into exactly one native detail chart, then returns to the original row',async t=>{
  const f=fixture(t);if(!f)return
  const {root,find,click,detail,box}=f.mount()
  await tick()
  const row=find('.recap-row[data-source]'),key=row.dataset.a.split(':')[1]
  box.scrollTop=153
  row.click()
  assert.equal(detail().symbol,key)
  assert.equal(detail().asOf,end)
  assert.equal(root.querySelectorAll('slot[name=native-chart]').length,1)
  assert.equal(find('.sheet, .wp-chart, .recap-plot'),null)
  click('[data-a="back"]')
  assert.equal(box.scrollTop,153)
  assert.ok(find('.recap-row.wp-read'))
  assert.equal(detail(),undefined)
})

test('daily observations reject stale bases and weekly decisions stay in the original window',()=>{
  const tracking=wdTracking
  const s={day:'2026-12-11',stocks:{a:{close:76.81}}}
  const q={close:85.88,ma:[80,83,83],recent:[76.81,81.94,85.88],state:'日线修复'}
  const data={day:'2026-12-15',days:[s.day,'2026-12-14','2026-12-15'],rows:{a:q}}
  assert.equal(tracking({tracking:data},s,'a').state,'日线修复')
  assert.equal(tracking({tracking:data},{...s,day:'2026-12-04'},'a'),null)
  assert.equal(tracking({tracking:data},{...s,stocks:{a:{close:66}}},'a'),null)
  assert.equal(tracking({tracking:data},s,'b'),null)
})

test('replay updates one native chart, hides later labels and leaves portal disposal to the host',async t=>{
  const f=fixture(t);if(!f)return
  const doc=f.window.document,area=doc.createElement('section'),target=doc.createElement('div')
  doc.body.append(area,target)
  const daily=[{as_of:'2026-09-01',stage:'起点'},{as_of:end,stage:'后续变化'}]
  const state={day:end,stocks:{a:{name:'样本'}},insights:{source_id:'s'}}
  const calls=[]
  let cleanup
  const ctx={api:{extensionRequest:async()=>({meta:{day:end,source_id:'s'},symbol:'a',daily,weekly:daily})},
    ui:{mountStockChart:(node,opts)=>{
      calls.push(opts)
      const canvas=doc.createElement('canvas')
      node.append(canvas)
      return {update:o=>calls.push(o),unmount(){cleanup=()=>node.removeChild(canvas)}}
    }}}
  const stop=wdTimeline(area,target,ctx,state,'a')
  await tick()
  area.querySelector('[data-move="1"]').click()
  area.querySelector('[data-move="-1"]').click()
  assert.deepEqual(calls.map(o=>o.asOf),['2026-09-01',end,'2026-09-01'])
  assert.equal(calls.at(-1).mode,'detail')
  assert.equal(target.querySelectorAll('canvas').length,1)
  assert.doesNotMatch(area.textContent,/后续变化/)
  stop()
  target.replaceChildren()
  assert.doesNotThrow(cleanup)
})

function mockBook(t){
  const f=fixture(t)
  if(!f)return
  const {api,window}=f,request=api.extensionRequest
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  window.HTMLDialogElement.prototype.close=function(){this.open=false}
  const lots=[{id:'lot_a',symbol:codes[0],qty:100,cost_price:28,buy_date:end,target_pct:10},
    {id:'lot_b',symbol:codes[0],qty:300,cost_price:32,buy_date:dateAt(-1)}]
  const calls=[]
  api.lotsList=async()=>({lots:structuredClone(lots)})
  api.lotSave=async l=>({ok:true,lot:l})
  api.lotDelete=async id=>{
    calls.push(id)
    lots.splice(lots.findIndex(x=>x.id===id),1)
    return {ok:true}
  }
  api.paperAccounts=async()=>({accounts:[{id:'demo'}]})
  api.paperOverview=async()=>({account_id:'demo',total:10000,holdings:[{symbol:codes[0],qty:100,avg_cost:30,market_value:4000}]})
  api.extensionRequest=async(id,path,options)=>{
    if(path.startsWith('advice?')){calls.push('advice');throw Error('no funds')}
    const r=await request(id,path,options)
    if(path.startsWith('discover?')){
      r.columns.push('raw_close','m10','prev_close','prev_m10','twice','danger','accelerated','return_watch','m30')
      for(const row of r.rows)row.push(40,30,34,29,false,false,false,false,26)
    }
    return r
  }
  return {...f,...f.mount(),lots,calls}
}

test('funds optional, grouped cost uses raw prices, a single deletion cannot remove the other lot',async t=>{
  const h=mockBook(t);if(!h)return
  const {click,find,calls}=h
  await tick()
  click('[data-a="v:2"]')
  await tick()
  assert.match(find('.wh-stats').textContent,/16,000.00/)
  assert.match(find('.wh-stats').textContent,/3,600.00/)
  assert.match(find('.wh-row[data-idx]').textContent,/成本 31.00/)
  assert.equal(h.detail().symbol,codes[0])
  click('[data-open-calc]')
  find('[data-budget-assets]').value='80000'
  click('[data-budget-verified]')
  assert.match(find('[data-funds]').textContent,/20.0%/)
  assert.equal(find('.tp-table'),null)
  click('[data-batches]')
  click('[data-delete-lot="0"]')
  assert.match(find('[data-lot-form]').textContent,/关联的提醒/)
  click('[data-lot-form] [data-cancel]')
  assert.deepEqual(calls,[])
  click('[data-delete-lot="0"]')
  click('[data-confirm-delete]')
  click('[data-confirm-delete]')
  await tick()
  assert.deepEqual(calls,['lot_a'])
  assert.equal(h.lots.length,1)
  assert.match(find('.wh-row[data-idx]').textContent,/300 股/)
  assert.equal(find('[data-funds]').hidden,true)
  click('[data-a="v:0"]')
  assert.match(find('.recap-position').textContent,/300 股/)
  click('[data-a="v:2"]')
  await tick()
  click('[data-delete-lot]')
  click('[data-confirm-delete]')
  await tick()
  assert.deepEqual(calls,['lot_a','lot_b'])
  assert.equal(h.detail(),undefined)
  assert.equal(find('.wh-row[data-idx]'),null)
  click('[data-a="v:0"]')
  assert.equal(find('.recap-position'),null)
})

test('changed lots require a refresh, failed deletes never remove visible rows, paper stays read only',async t=>{
  const h=mockBook(t);if(!h)return
  const {click,find,calls}=h
  await tick()
  click('[data-a="v:2"]')
  await tick()
  click('[data-batches]')
  click('[data-delete-lot="0"]')
  h.lots[0].qty=200
  click('[data-confirm-delete]')
  await tick()
  assert.deepEqual(calls,[])
  assert.match(find('[data-lot-form] [role=alert]').textContent,/刷新/)
  click('[data-lot-form] [data-cancel]')
  h.api.lotDelete=async()=>{throw Error('unavailable')}
  click('[data-delete-lot="1"]')
  click('[data-confirm-delete]')
  await tick()
  assert.match(find('[data-lot-form] [role=alert]').textContent,/未确认删除/)
  assert.match(find('.wh-row[data-idx]').textContent,/400 股/)
  click('[data-lot-form] [data-cancel]')
  const book=find('[data-book]');book.value='demo';await book.onchange()
  assert.equal(find('[data-delete-lot],[data-change-lot],[data-add-lot]'),null)
})
