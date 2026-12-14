import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'

const source=(await Promise.all(['weekly_desk','phase','swing','discovery','changes','hub','candles','help','research','desk-style','desk'].map(
  k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
const harness=source+`
let document
export function boot(doc,api,ui){
  document=doc
  return weeklyDeskPack.routes[0].mount(doc.querySelector('main'),{api,ui})
}
export {deskBars,deskMatches,deskSeries,deskChange,reviewFriday,cutoff,deskVerdict,deskResearch}`
const {default:pack,boot,deskBars,deskMatches,deskSeries,deskChange,reviewFriday,cutoff,deskVerdict,deskResearch}=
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
      const [key,day]=path.split('?as_of=')
      const base={day,ready:true,source_id:day}
      if(key==='discover')return {day,swing:base,columns:['symbol','name','close'],rows:codes.map((s,i)=>[s,names[i],35])}
      if(key==='changes')return {day,events:[],market:{day},previous_market:{day:dateAt(-1,day)}}
      assert.equal(key,'swing')
      return {...base,picks:[],focus_picks:codes.slice(0,2),candidates:codes.slice(0,2).map(symbol=>({symbol})),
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

test('one navigation entry, distinct new and classic routes and no changes to side panel',()=>{
  assert.deepEqual(pack.routes.map(r=>r.path),['/weekly-desk','/weekly-desk-classic'])
  assert.deepEqual(pack.navigation.map(n=>n.routeId),['weekly-desk'])
  assert.equal(pack.routes[1].mount.name,'mountHub')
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

test('weekly and entry returns have distinct bases, unavailable weeks never become zero',()=>{
  const t=track(2)
  const item={...t,entry:t.entries[0],last:t.path.at(-1),name:names[2]}
  assert.match(deskChange(item,true),/\+2.94%/)
  assert.match(deskChange(item),/\+6.1%/)
  item.path.at(-2).close=null
  assert.match(deskChange(item,true),/—/)
  assert.equal(deskMatches([item],'strong','海能').length,1)
  assert.equal(deskMatches([item],'weak','300787').length,0)
  item.last.events=['lost','breakout']
  assert.equal(deskMatches([item],'weak','300787.sz').length,1)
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

test('home to detail and back, keyboard switching, host navigation, filtered history and scroll restoration',async t=>{
  const f=fixture(t)
  if(!f)return
  let preview
  const {find,root,box,click,press,detail,mounted}=f.mount({openStockPreview:p=>(preview=p,true)})
  await tick()
  assert.equal(root.querySelectorAll('.tile [data-chart=mini]').length,2)
  assert.equal(f.api.calls.length,5)
  assert.doesNotMatch(find('main').textContent,/更多工具|我的决策|记录判断/)
  assert.equal(find('details'),null)
  click('.tile .plot')
  await tick()
  assert.equal(find('.price h2').textContent,names[0])
  assert.equal(detail().visibleBars,52)
  assert.equal(detail().period,'weekly')
  assert.equal(detail().asOf,end)
  assert.equal(detail().marker.date,end)
  assert.equal(mounted.size,1)
  press('ArrowDown')
  assert.equal(find('.price h2').textContent,names[1])
  assert.equal(detail().symbol,codes[1])
  assert.equal(mounted.size,1)
  click('[data-go=host]')
  assert.deepEqual(preview.navList.map(r=>r.symbol),codes.slice(0,2))
  press('Escape')
  assert.ok(find('.stock-grid'))
  assert.equal(f.api.calls.length,5)
  click('[data-go=prior]')
  await tick()
  assert.equal(root.querySelectorAll('.comparison').length,2)
  click('[data-filter=strong]')
  const input=find('.filters input')
  input.value='海能'
  input.dispatchEvent(new f.window.Event('input'))
  assert.equal(root.querySelectorAll('#table [data-stock]').length,1)
  box.scrollTop=90
  click('.history-row .stock-name')
  press('ArrowUp')
  assert.equal(find('.price h2').textContent,names[2])
  assert.equal(root.querySelectorAll('#stocks button').length,1)
  click('[data-go=back]')
  assert.equal(find('.filters input').value,'海能')
  assert.equal(find('[data-filter=strong]').getAttribute('aria-pressed'),'true')
  assert.equal(box.scrollTop,90)
})

test('late snapshot, bad version, empty selection and single stock errors remain isolated and retryable',async t=>{
  const f=fixture(t)
  if(!f)return
  const original=f.api.extensionRequest
  let resume,mode='late'
  f.api.extensionRequest=async(...args)=>{
    const r=await original.apply(f.api,args)
    if(mode==='late'&&args[1].startsWith('swing'))await new Promise(resolve=>{resume=resolve})
    else if(mode==='mismatch'&&r.revision)r.source_id='other'
    else if(mode==='empty'&&r.revision){r.focus_picks=[];r.tracking=[]}
    return r
  }
  const period=f.api.klinePeriod
  f.api.klinePeriod=(...args)=>{
    if(mode==='fail'&&args[0]===codes[0])throw Error('failed')
    return period.apply(f.api,args)
  }
  const {find,click}=f.mount()
  await tick()
  mode='fail'
  click('[data-go=prev]')
  await tick()
  resume()
  await tick()
  assert.equal(find('input[type=date]').value,dateAt(-1))
  assert.ok(f.api.calls.includes(codes[1]+'/'+dateAt(-1)))
  assert.ok(find('[data-retry]'))
  assert.ok(find('.tile [data-chart=mini]'))
  mode='ok'
  click('[data-retry]')
  await tick()
  assert.equal(find('[data-retry]'),null)
  assert.ok(find('.stock-grid'))
  mode='mismatch'
  click('[data-go=latest]')
  await tick()
  assert.match(find('[role=alert]').textContent,/行情已更新/)
  mode='empty'
  click('[data-go=refresh]')
  await tick()
  assert.match(find('main').textContent,/没有新入选/)
})

test('offscreen plots wait for visibility and a disposed observer cannot start a read',async t=>{
  const f=fixture(t)
  if(!f)return
  let visible
  f.window.IntersectionObserver=class{
    constructor(callback){visible=el=>callback([{isIntersecting:true,target:el}])}
    observe(){}
    disconnect(){}
  }
  const {find,click}=f.mount()
  await tick()
  assert.equal(f.api.calls.length,3)
  const first=find('.tile .plot'),notify=visible
  visible(first)
  await tick()
  assert.equal(f.api.calls.length,4)
  click('[data-go=prior]')
  notify(first)
  await tick()
  assert.equal(f.api.calls.length,4)
  visible(find('.history-row .plot'))
  await tick()
  assert.equal(f.api.calls.length,5)
  assert.ok(find('.history-row [data-chart=mini]'))
})

function industryData(day){
  const event=(age,route,code)=>({age,day:dateAt(-age,day),industry:code,code,route,then:{n:8},above:3,lost:0,
    stocks:[0,1,2].map(i=>({name:names[i],symbol:codes[i],close:35,latest:{close:35},rps:95-i,
      phase_v1:{day:dateAt(-age,day),h4:32}}))})
  return {day,market:{day,above:.258},previous_market:{day:dateAt(-1,day),above:.166},
    events:[event(0,'trend','设备'),event(0,'reclaim','医药'),event(2,'trend','零售')]}
}
test('industry source is independent of the eight, selected event persists, late reports cannot repaint',async t=>{
  const f=fixture(t)
  if(!f)return
  const original=f.api.extensionRequest
  let resume
  f.api.extensionRequest=async(...args)=>{
    const data=await original(...args)
    if(args[1].startsWith('changes')){
      if(data.day===end)await new Promise(resolve=>{resume=resolve})
      return industryData(data.day)
    }
    return data
  }
  const {find,root,click,detail,press}=f.mount()
  await tick()
  assert.equal(root.querySelectorAll('.tile').length,2)
  click('[data-go=prev]')
  await tick()
  assert.match(find('.market').textContent,/16.6% → 25.8%/)
  assert.equal(root.querySelectorAll('.peer').length,3)
  assert.equal(root.querySelectorAll('.tile').length,2)
  click('[data-industry="1"]')
  click('.peer .stock-name')
  assert.equal(detail().level,null)
  assert.equal(detail().asOf,dateAt(-1))
  assert.match(find('#research').textContent,/二十四周线/)
  assert.equal(root.querySelectorAll('#stocks button').length,3)
  press('ArrowUp')
  assert.equal(detail().symbol,codes[2])
  press('Escape')
  assert.equal(find('[data-industry="1"]').getAttribute('aria-pressed'),'true')
  click('[data-go=industries]')
  click('[data-industry="2"]')
  resume()
  await tick()
  assert.match(find('.peer-head').textContent,/零售/)
  click('.peer')
  assert.equal(detail().marker.date,dateAt(-3))
  assert.equal(detail().level,32)
})
test('industry unavailable or wrong week leaves picks usable and retries locally',async t=>{
  const f=fixture(t)
  if(!f)return
  const original=f.api.extensionRequest
  let fail=true
  f.api.extensionRequest=async(...args)=>args[1].startsWith('changes')?industryData(fail?dateAt(1):end):original(...args)
  const {find,click}=f.mount()
  await tick()
  assert.ok(find('.tile'))
  assert.ok(find('[data-go=retry-industry]'))
  fail=false
  click('[data-go=retry-industry]')
  await tick()
  assert.ok(find('.peer'))
  assert.equal(f.api.calls.filter(path=>path.startsWith('discover')).length,1)
})
test('research distinguishes a rebound below the locked level, and never backfills prior strength',()=>{
  const model={day:end,index:new Map([[codes[2],{strong_weeks:13}]]),market:{state:'dry'},focus:[codes[2]]}
  const row={symbol:codes[2],entry:{day:dateAt(-2),close:33,h4:32},stock:{r13:1.8},last:{close:31,ma10:29,events:['lost','strong']}}
  assert.match(deskVerdict(row),/反弹，仍未收回 32.00/)
  const result=deskResearch(row,model)
  assert.match(result,/入选时高于前高/)
  assert.doesNotMatch(result,/13 周都|跳过模拟/)
  row.entry.day=end
  assert.match(deskResearch(row,model),/跳过模拟趋势开仓/)
})
test('older hosts retain a quote action without starting a second chart implementation',async t=>{
  const f=fixture(t)
  if(!f)return
  const {find,click}=f.mount({mountStockChart:undefined,openStockPreview:()=>true})
  await tick()
  click('.tile')
  assert.match(find('#message').textContent,/更新主程序/)
  assert.ok(find('[data-go=host]'))
})

test('help follows the selected signal, uses the original industry size and never opens a stock',async t=>{
  const f=fixture(t)
  if(!f)return
  const request=f.api.extensionRequest
  f.api.extensionRequest=async(...args)=>args[1].startsWith('changes')?industryData(end):request(...args)
  const {find,root,click,detail}=f.mount()
  await tick()
  const tip=find('[role=tooltip]')
  assert.equal(tip.hidden,true)
  assert.deepEqual([...root.querySelectorAll('[data-help]')].map(b=>b.dataset.help),['market','industry','peers','focus','changes'])
  const trigger=find('[data-help=industry]')
  trigger.dispatchEvent(new f.window.Event('pointerover',{bubbles:true}))
  assert.equal(tip.hidden,false)
  assert.equal(trigger.getAttribute('aria-describedby'),tip.id)
  assert.match(tip.textContent,/设备.*8 只，3 只突破，占 37.5%/)
  assert.match(tip.textContent,/3 只.*25%.*4 周/)
  click('[data-industry="1"]')
  assert.ok(tip.hidden)
  click('[data-help=industry]')
  assert.match(tip.textContent,/医药.*3 只收复/)
  click('[data-help=peers]')
  assert.match(tip.textContent,/二十四周线.*1.5 倍/)
  click('[data-help=peers]')
  assert.ok(tip.hidden)
  click('[data-go=industries]')
  click('[data-industry="2"]')
  click('[data-help=industry]')
  assert.match(tip.textContent,/触发当周.*所选周/)
  assert.ok(tip.textContent.includes(dateAt(-2)))
  click('[data-help=peers]')
  assert.match(tip.textContent,/原名单.*失守/)
  assert.equal(detail(),undefined)
})

test('keyboard help closes before leaving detail, outside taps dismiss it and filters survive',async t=>{
  const f=fixture(t)
  if(!f)return
  const {find,click,detail}=f.mount()
  await tick()
  const tip=find('#desk-tip')
  const escape=()=>find('main').dispatchEvent(new f.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true,composed:true,cancelable:true}))
  click('.tile')
  find('[data-help=chart]').focus()
  assert.match(tip.textContent,/指标设置/)
  assert.ok(!tip.hidden)
  escape()
  assert.ok(tip.hidden)
  assert.equal(detail().symbol,codes[0])
  for(let i=0;i<3;i++){
    click('[data-help=research-'+i+']')
    assert.ok(!tip.hidden)
    f.window.document.body.dispatchEvent(new f.window.Event('pointerdown',{bubbles:true}))
    assert.ok(tip.hidden)
  }
  escape()
  click('nav [data-go=prior]')
  click('[data-filter=weak]')
  click('[data-help=tracking]')
  assert.match(tip.textContent,/13 周/)
  assert.equal(find('[data-filter=weak]').getAttribute('aria-pressed'),'true')
  click('[data-help=changes]')
  assert.match(tip.textContent,/走强和走弱/)
})
