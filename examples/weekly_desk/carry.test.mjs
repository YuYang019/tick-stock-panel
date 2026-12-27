import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const js=(await Promise.all(['swing','layout','carry'].map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
const {assess,store,capture,collect,summary,target}=Function('esc',js+';return {assess:cwAssess,store:cwStore,capture:cwCapture,collect:cwCollect,summary:cwSummary,target:cwTargetResult}')(String)
const days=['2026-11-20','2026-11-27','2026-12-04','2026-12-11','2026-12-18']
const k='600001.SH',b='600002.SH'
test('离榜不重置原前高，未回踩、失守、收复与缺价分开',()=>{
  const trail=[[13.14,9.20,11.49,1],[13.76,12.41,15.07,2],[14.21,12.69,15.07,2]]
  const view=()=>assess(days.slice(2),trail)
  assert.equal(view().status,'未触及')
  assert.equal(view().level,11.49)
  trail[2][1]=11
  assert.equal(view().status,'触及后守住')
  assert.equal(view().hit,days[4])
  trail[1]=[10,9,15,2]
  assert.equal(view().status,'重新收复')
  assert.equal(view().hit,days[3])
  assert.equal(view().event,true)
  trail[2]=[9,8,15,2]
  assert.equal(view().event,false)
  assert.equal(view().status,'周收失守')
  trail[1][1]=null
  assert.equal(view().status,'资料待补')
  assert.equal(view().event,false)
})
test('周中触及不确认，收复类和突破类只比较原始价位',()=>{
  const d=assess([days[4]],[[10,9,9.5,1]],{day:'2026-12-21',low:9.45,close:9.59})
  assert.equal(d.status,'日内触及，待周收')
  assert.equal(d.hit,null)
  assert.equal(assess(days.slice(3),[[8,7,9,2],[9,8,12,2]]).event,false)
  assert.equal(assess(days.slice(3),[[8,7,9,3],[9,8,12,2]]).status,'周收收复')
  assert.equal(assess(days.slice(3),[[8,7,9,2],[10,8,12,2]]).status,'周收突破')
})
test('公开候选不依赖个人存储，本机记录只在真实展示时写入，历史周不读取',()=>{
  const win={localStorage:new Map()}
  const db=win.localStorage
  db.setItem=db.set.bind(db);db.getItem=db.get.bind(db)
  const ui={canFollow:true,cw:store(win),observed:new Set(),rules:{maxGain:.5},watches:new Set()}
  const s={day:days[4],market:{state:'dry'},shortlist:{revision:'r',selected:[b],rows:new Map([[b,{rank:6}]]),recent_picks:[{day:days[2],selected:[k],version:'priority-3'}]},
    stocks:{[k]:{name:'甲'},[b]:{name:'乙',close:11,r13:.2,m10:9,m30:8}},
    insights:{rows:{[b]:{h4:10}}},waves:{ends:days,rows:{[k]:{trail:[null,null,[10,9,8,1],[11,9,12,2],[8.5,7.9,14,2]]}}}}
  assert.ok(collect(ui,s).some(r=>r.k===k&&r.hit===s.day))
  assert.equal(db.size,0)
  capture(ui,s,[b])
  capture(ui,s,[b])
  assert.equal(store(win).week(s.day).shots.length,1)
  ui.original=true;capture(ui,s,[k])
  assert.deepEqual(store(win).week(s.day).shots[0].codes,[b])
  ui.canFollow=false
  assert.deepEqual(collect(ui,s).find(r=>r.k===b).sources,['公开'])
  assert.deepEqual(summary([{gain:.4},{gain:-.2},{gain:null}]),{mean:.1,median:.1,up:1,flat:0,down:1,missing:1})
})

test('同周重复日收不重报，反转和周收独立核对，满四周不再预告',()=>{
  const first=[10,9,9.5,1]
  const a={day:'2026-12-21',low:9.5,close:9.75}
  const b={day:'2026-12-22',low:9.55,close:9.8}
  const c={day:'2026-12-23',low:9,close:9.3}
  const state=(bars)=>assess([days.at(-1)],[first],{...bars.at(-1),bars})
  assert.equal(state([a,b]).daily.changed,a.day)
  assert.equal(state([a,b,c]).daily.changed,c.day)
  assert.equal(state([a,b,c]).weekStatus,'未触及')
  assert.equal(state([a,b,c]).hit,null)
  const end=assess(days,[first,...Array(4).fill([10.2,9.6])],a)
  assert.equal(end.status,'未触及')
  assert.equal(end.event,false)
  assert.equal(assess([...days.slice(-1),'2026-12-25'],[first,[9.5,9]]).status,'触及后守住')
})
test('多标签页合并本机记录，关闭后不被旧标签页回写，损坏数据不覆盖',()=>{
  let raw=null
  const win={localStorage:{setItem(key,s){raw=s},getItem(){return raw}}}
  const a=store(win),other=store(win)
  a.change(days[0],r=>({...r,opened:[k]}))
  other.change(days[1],r=>({...r,opened:[b]}))
  assert.deepEqual(other.week(days[0]).opened,[k])
  assert.ok(a.refresh())
  assert.deepEqual(a.week(days[1]).opened,[b])
  assert.equal(a.switch(false),true)
  assert.equal(other.change(days[2],r=>r),false)
  assert.deepEqual(JSON.parse(raw),{weeks:{},off:true})
  raw='{"weeks":{"bogus":{}}}'
  assert.equal(other.change(days[2],r=>r),false)
  assert.ok(other.failed)
  assert.equal(raw,'{"weeks":{"bogus":{}}}')
  assert.ok(other.switch(false))
  assert.ok(other.switch(true))
  assert.ok(!other.failed)
  const fail=store({get localStorage(){throw Error('storage unavailable')}})
  assert.equal(fail.failed,true)
  assert.equal(fail.change(days[0],r=>r),false)
})
test('同股多周分开，保留等比例复权，原始数据修订停止报触及，静默仅影响一期',()=>{
  const storeMap=new Map()
  const cw=store({localStorage:{getItem:k=>storeMap.get(k),setItem:(k,v)=>storeMap.set(k,v)}})
  const ui={canFollow:true,cw,observed:new Set([k]),watches:new Set()}
  const s={day:days.at(-1),stocks:{},waves:{ends:days,rows:{[k]:{trail:[[5,4,4,1],[5,4.3,4,1],[5,4.4,4,1],[5,4.2,4,1],[4.2,3,5,2]]}}}}
  cw.change(days[0],r=>({...r,long:{[k]:[10,8,1]},muted:[days[0]+'|'+k]}))
  cw.change(days[1],r=>({...r,long:{[k]:[10,9,1]}}))
  const items=collect(ui,s)
  assert.equal(items.length,2)
  assert.equal(items[1].rebased,true)
  assert.equal(items[1].muted,true)
  assert.equal(items[0].revised,true)
  assert.equal(items[0].event,false)
  ui.observed.clear()
  assert.deepEqual(collect(ui,s),[])
})
test('自定周收价只检查设置后的收盘，未到、到达、口径修订和缺价不同',()=>{
  const point={day:days[0],price:11,close:10}
  const bars=[[10,8],[10.5,9],[11,8],[11.9,9],[9,8]]
  const tick=n=>target(point,days.slice(0,n),bars.slice(0,n))
  assert.equal(tick(1).event,false)
  assert.equal(tick(2).hit,null)
  assert.equal(tick(3).event,true)
  assert.equal(tick(4).event,false)
  assert.equal(tick(5).hit,days[2])
  assert.equal(target({...point,price:9},days,bars).hit,days[4])
  assert.equal(target({...point,close:9.95},days,bars).revised,true)
  bars[1]=[null,null]
  assert.equal(tick(5).status,'资料待补')
  assert.equal(tick(5).event,false)
})
test('可选个人价与自动原位分别保留，改价、取消与满四周退出均不修改公共记录',()=>{
  let raw
  const win={localStorage:{getItem:()=>raw,setItem:(k,v)=>{raw=v}}}
  const cw=store(win)
  const ui={canFollow:true,cw,observed:new Set(),watches:new Set()}
  const s={day:days.at(-1),stocks:{},shortlist:{recent_picks:[{day:days[0],selected:[k],version:'priority-3'}],selected:[]},
    waves:{ends:days,rows:{[k]:{trail:[[10,9,8,1],[11,9],[12,9],[13,10],[15,10]]}}}}
  const first={day:days[0],close:10,price:15}
  assert.equal(cw.target(k,{...first,price:NaN}),false)
  assert.ok(cw.target(k,first))
  assert.deepEqual(store(win).targets[k],first)
  assert.equal(collect(ui,s).length,2)
  assert.equal(collect(ui,s).find(v=>v.custom).event,true)
  assert.equal(collect(ui,s).find(v=>!v.custom).level,8)
  assert.ok(cw.target(k,{...first,price:16}))
  assert.equal(collect(ui,s).find(v=>v.custom).event,false)
  ui.canFollow=false
  assert.equal(collect(ui,s).length,1)
  ui.canFollow=true
  assert.ok(cw.target(k,null))
  assert.deepEqual(cw.targets,{})
  assert.ok(cw.target(k,first))
  cw.expire(days[0])
  assert.ok(cw.targets[k])
  cw.expire(days[1])
  assert.equal(collect(ui,s).length,1)
  assert.deepEqual(cw.targets,{})
})

test('相邻收盘按实际日期核对日收，未来、滞后、低价缺档和不同口径不触发',async()=>{
  const extra=(await Promise.all(['insights','midweek'].map(name=>readFile(new URL(name+'.js',import.meta.url),'utf8')))).join('\n')
  const daily=Function('cutoff',js+'\n'+extra+';return cwDaily')(()=>'2026-12-22')
  const s={day:days[4],stocks:{[k]:{close:10}}}
  const row={recent:[10,10.2,10.1],lows:[7,9.8,10.01],close:10.1,ma:[10,9,8]}
  const feed={day:'2026-12-22',days:[s.day,'2026-12-21','2026-12-22'],rows:{[k]:row}}
  const ui={canFollow:true,tape:{tracking:feed}}
  assert.equal(daily(ui,s,k).low,9.8)
  assert.equal(daily(ui,s,k).bars.length,2)
  assert.equal(assess([s.day],[[10,7,9.9,1]],daily(ui,s,k)).daily.changed,'2026-12-21')
  feed.stale=true
  assert.equal(daily(ui,s,k),null)
  feed.stale=false
  row.recent[0]=10.02
  assert.equal(daily(ui,s,k),null)
  row.recent[0]=10
  row.lows[1]=null
  assert.equal(daily(ui,s,k),null)
  row.lows[1]=9.8
  feed.day=feed.days[2]='2026-12-23'
  assert.equal(daily(ui,s,k),null)
  feed.day=feed.days[2]='2026-12-22'
  ui.canFollow=false
  assert.equal(daily(ui,s,k),null)
})
