import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const source=(await Promise.all(['swing','layout','priority','recap','shortlist'].map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
const {check,view,home,events,load,act}=Function('esc','friday',source+';return {check:wdShortCheck,view:wdShortView,home:wdShortHome,events:wdShortEvents,load:wdShortLoad,act:wdShortAction}')(s=>s??'',s=>s)
const key=i=>String(i).padStart(6,'0')+'.SZ'
function fixture(){
  const stocks={},day='2026-12-11',source_id='week'
  const selected=[1,2,3,4,5,36,107,111,115,129].map(key)
  const items=[...Array.from({length:100},(_,i)=>i+1),107,111,115,129].map(rank=>{
    const symbol=key(rank),alert=selected.includes(symbol)&&rank>5
    stocks[symbol]={name:'股票'+rank,close:20,prev_close:18,m10:15,prev_m10:15,r13:.49,rps:95,vol:1.5}
    return {symbol,rank,ranks:{trend:rank},reason:rank<=5?'top':alert?'alert':null,alert_rps:92,alert,
      score:{total:99.9,coverage:100,parts:[25,25,20,15,14.9]},stage:'突破启动',previous:rank+2,h4:19}
  })
  const s={day,stocks,insights:{source_id,labels:{}},market:{state:'up'},priority:{}}
  const raw={version:'priority-3',day,source_id,selected,items,full:3010,total:104,revision:'abc',previous_day:'2026-12-04',dropped:[],history_complete:true}
  const ui={watches:new Set(),canFollow:true,rules:{maxGain:.5},preferences:{exclude:[key(2)]}}
  return {s,raw,ui}
}
test('shortlist uses the frozen ranks even outside the first hundred, home omissions never rerank',()=>{
  const {s,raw,ui}=fixture()
  s.shortlist=check(s,raw)
  const x=view(ui,s,k=>'<i>'+k+'</i>')
  assert.deepEqual(x.listed(),raw.selected)
  assert.match(x.find(),/#107/)
  assert.doesNotMatch(home(ui,s),/shortStock:000002.SZ/)
  assert.match(home(ui,s),/隐藏 1 只/)
  ui.shortView='scan';ui.shortPage=1;ui.shortScore=key(14)
  const result=view(ui,s,()=>'<i/>').results()
  assert.match(result,/stk:000014.SZ/)
  assert.doesNotMatch(result,/stk:000010.SZ/)
  assert.match(result,/行业广度/)
  assert.equal((result.match(/article class=/g)||[]).length,10)
  ui.shortView='extra'
  assert.deepEqual(view(ui,s,()=>{}).listed(),raw.selected.slice(5))
  ui.shortKeyword='111'
  assert.deepEqual(view(ui,s,()=>{}).listed(),[key(111)])
})
test('wrong date, source, missing rank and invalid rotation cannot be used',()=>{
  const {s,raw}=fixture()
  for(const f of [v=>v.source_id='other',v=>v.day='2026-12-04',v=>v.items[3].rank=77,
    v=>v.items[22].score.coverage=50,v=>v.selected[6]=v.selected[5],v=>v.items[35].last_shown='2026-12-04']){
    const x=structuredClone(raw)
    f(x)
    assert.throws(()=>check(s,x))
  }
})
test('daily changes deduplicate by date, code and type, never cross into history',()=>{
  const {s,raw,ui}=fixture()
  const v=check(s,raw),symbol=key(999)
  s.stocks[symbol]={}
  ui.observed=new Set([symbol])
  const event={type:'blade',confirmed_on:'2026-12-14',symbol}
  ui.tape={day:event.confirmed_on,events:[event,event,{...event,type:'break'},{...event,confirmed_on:'2026-12-15'}]}
  assert.equal(events(ui,s,v).length,2)
  ui.canFollow=false
  assert.equal(events(ui,s,v).length,0)
})
test('one request per public snapshot, old request cannot redraw another week',async()=>{
  const {s,raw,ui}=fixture()
  let calls=0,writes=0
  const ctx={api:{extensionRequest:async()=>{calls++;return raw}}}
  const body={querySelector(){writes++}}
  ui.view=0
  for(let i=0;i<3;i++)load(ctx,ui,s,()=>false,body,()=>{})
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(calls,1)
  assert.equal(writes,0)
  assert.equal(s.shortlist.full,3010)
})
test('bookmark only updates the observation group on the latest week',async()=>{
  const {s,ui}=fixture(),changes=[]
  ui.observed=new Set([key(1)])
  const ctx={ui,s,changeLong:async(k,r)=>changes.push([k,r]),currentWeek:()=>true,toast:()=>{},box:{scrollTop:100}}
  for(const k of [key(1),key(2)])act('shortFollow',k,ctx)
  act('shortFollow',key(3),{...ctx,currentWeek:()=>false})
  assert.deepEqual(changes,[[[key(1)],true],[[key(2)],false]])
  assert.equal(ui.watches.size,0)
})

test('诊断按本周默认榜解释变化，补足行业数据，未入榜和缺周不编造升降',()=>{
  const story=Function('esc',source+';return wdRankStory')(s=>s??'')
  const {s,raw}=fixture(),k=key(1)
  const row=raw.items[0]
  row.previous=81
  row.previous_stage='区间整理'
  row.stage='主升推进'
  row.score={total:85,coverage:100,parts:[24.4,21.7,20,12.1,6.8]}
  row.previous_score={total:68.6,coverage:100,parts:[24,20.7,8,12.9,3]}
  s.stocks[k].l3_name='洗护用品'
  s.stocks[k].l2_name='个护用品'
  s.insights.rows={[k]:{above:2,peers:4,breadth_source:'l2',industry_breadth:.45,
    breadth_fill:{weight:.2,above:2,peers:8}}}
  s.shortlist=check(s,raw)
  const html=story(s,k)
  for(const phrase of ['上升80 名','当前结构 +12.0 分','区间整理 → 主升推进','洗护用品 2/4','个护用品其余 2/8','45.0%'])assert.ok(html.includes(phrase),phrase)
  assert.match(story(s,key(201)),/未进入本周综合榜/)
  row.previous=null
  row.previous_score=null
  row.previous_stage=null
  s.shortlist.previous_day=null
  const none=story(s,k)
  assert.match(none,/暂无上周排名/)
  assert.doesNotMatch(none,/上升|下降|NaN|undefined/)
  row.previous_score={total:82,coverage:85,parts:[25,25,22,10,null]}
  assert.match(story(s,k),/可用分项变化/)
})

test('旧周榜不可作为新评分版本载入',()=>{
  const {s,raw}=fixture()
  assert.throws(()=>check(s,{...raw,version:'priority-1'}),/不一致/)
})
test('归档构建冲突只重试一次，切周、来源冲突和其他失败不重试',async()=>{
  const busy=Object.assign(Error('本周归档仍在构建，可稍后重试'),{status:503,retryAfterMs:1})
  const conflict=Object.assign(Error('行情已更新'),{status:409})
  for(const mode of ['ready','busy','changed','conflict','malformed','other']){
    const {s,ui,raw}=fixture()
    const urls=[],note={}
    let current=true
    const body={querySelector(){},querySelectorAll(){
      if(mode==='changed')current=false
      return [note]
    }}
    const ctx={api:{extensionRequest:async(id,path)=>{
      urls.push(path)
      if(mode==='malformed')return {...raw,source_id:'unrelated'}
      if(mode==='conflict')throw conflict
      if(mode==='other')throw Object.assign(Error('服务暂不可用'),{status:503})
      if(urls.length===1||mode==='busy')throw busy
      return raw
    }}}
    for(let i=0;i<3;i++)load(ctx,ui,s,()=>current,body,()=>{})
    await new Promise(resolve=>setImmediate(resolve))
    await new Promise(resolve=>setTimeout(resolve,10))
    assert.equal(urls.length,['ready','busy'].includes(mode)?2:1,mode)
    assert.equal(new Set(urls).size,1)
    if(mode==='ready'){
      assert.match(note.textContent,/自动重试一次/)
      assert.equal(s.shortlist.full,raw.full)
    }else assert.equal(s.shortError,true,mode)
  }
})

test('当周排名未到仍保留唯一研究分，权重自设时不生成虚假的名次变化',()=>{
  const story=Function('esc',source+';return wdRankStory')(String)
  const {s,raw}=fixture(),k=key(1)
  const score={total:72.8,coverage:100,parts:[20,22,15,10,5.8]}
  s.insights.rows={[k]:{scores:{general:score}}}
  s.insights.weights={general:[20,25,20,20,15]}
  const loading=story(s,k)
  assert.match(loading,/72.8 分.*名次待核对/)
  assert.doesNotMatch(loading,/本周榜外|上升|下降/)
  s.shortError=true
  assert.match(story(s,k),/重试/)
  s.shortlist=check(s,raw)
  const ranked=story(s,k)
  assert.match(ranked,/公开榜 #1/)
  assert.match(ranked,/自设权重/)
  assert.match(ranked,/行业广度/)
  assert.equal(ranked.split('72.8 分').length,2)
  assert.doesNotMatch(ranked,/上升|下降|undefined|NaN/)
})
