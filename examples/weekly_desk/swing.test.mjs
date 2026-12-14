import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'

const source=(await Promise.all(['weekly_desk','phase','swing'].map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
const {swingModel,swingList,swingMarket,swingView,swingDetail,swingTask,swingJournal,swingBreadth,swingReview}=
  await import('data:text/javascript;base64,'+Buffer.from(source+'\nexport {swingModel,swingList,swingMarket,swingView,swingDetail,swingTask,swingJournal,swingBreadth,swingReview}').toString('base64'))
const day='2026-12-11'
const a='300760.SZ',b='688617.SH',c='603939.SH',d='605499.SH',e='000811.SZ'
const names=['迈瑞医疗','惠泰医疗','益丰药房','东鹏饮料','冰轮环境']
const stocks=[a,b,c,d,e].map((symbol,i)=>({symbol,name:names[i],l1_name:i<3?'医药生物':'其他',l3_name:'行业'+i,
  close:100,m10:80,rps:91,r13:.22,vol:1.2,pull:i===1,danger:i===2,account:'private',qty:400,
  phase_v1:{day,c4:95,h4:98,prior_runup:.4,secret:'private'}}))
const market={day,state:'dry',close:4974.14,ma10:5200,ma20:5462.08,ma20_prev:5680.17,return4:-.0166,volume_ratio:.7724,balance:'private'}
const trend={symbol:a,strong_weeks:12,trend_rank:5,cap_rank:2,first_trend:'2026-06-12',last_trend:day,first_trend_close:65,initial_close:65,reason:'入选',future13:.45}
const reversal={symbol:d,reversal_rank:1,strong_weeks:2,first_reversal:day,last_reversal:day,first_reversal_close:100,reason:'非趋势候选'}
const swing={version:'swing-v1',day,revision:'abc',since:'2017-12-29',ready:true,market,
  picks:[a,b,c],cap_picks:[c,a,b],shortlist:[b,c,a],reversal:[d],
  groups:[{name:'医药',code:'x',symbols:[a,b],count:2,total:4,secret:'private'}],
  candidates:[trend,{...trend,symbol:b,trend_rank:8,cap_rank:3},{...trend,symbol:c,trend_rank:1,cap_rank:1,first_trend:day},reversal]}
const report={day,stocks,swing}
const lead=[{symbol:e,name:'冰轮环境',rank:1,pnl:'private'},{symbol:d,rank:2}]
const model=swingModel(report,lead)
test('merge routes by symbol without losing order or confusing an unknown lead list with zero',()=>{
  assert.equal(model.rows.length,5)
  assert.deepEqual(swingList(model,'lead').map(x=>x.symbol),[e,d])
  assert.deepEqual(swingList(model,'trend').map(x=>x.symbol),[c,a,b])
  assert.deepEqual(swingList(model,'reversal').map(x=>x.symbol),[d])
  assert.deepEqual(swingList(model,'shortlist').map(x=>x.symbol),[b,c,a])
  assert.equal(swingBreadth(model,'trend').fresh,1)
  assert.equal(swingBreadth(model,'lead').fresh,null)
  assert.equal(swingBreadth(swingModel(report,null),'lead').total,null)
  assert.equal(swingBreadth(swingModel(report,[]),'lead').total,0)
})
test('filters preserve the original ranking and primary journal comparison',()=>{
  assert.equal(swingList(model,'all','new').length,2)
  assert.deepEqual(swingList(model,'all','repeat').map(x=>x.symbol).sort(),[a,b])
  assert.equal(swingList(model,'all','risk')[0].symbol,c)
  assert.equal(swingList(model,'all','pull')[0].symbol,b)
  assert.equal(swingList(model,'all','all','迈瑞')[0].trend_rank,5)
  assert.equal(swingList(model,'all','all','605499')[0].reversal_rank,1)
  const j=swingJournal(model)
  assert.deepEqual(j.picks.map(r=>r.symbol),[a,b,c])
  assert.equal(j.picks[0].rank,5)
  assert.deepEqual(j.candidates.find(r=>r.symbol===d).routes,['放量收复','背离与轮动'])
  assert.doesNotMatch(JSON.stringify(j),/private|future13/)
})
test('five regimes and missing index have distinct wording, no actions when data is missing',()=>{
  for(const [state,name] of Object.entries({dry:'缩量下跌',up:'强市',transition:'过渡',down:'下跌',side:'震荡',missing:'数据不足'})){
    assert.match(swingMarket({...market,state}),new RegExp(name))
  }
  assert.match(swingMarket(market),/77.24%/)
  assert.match(swingMarket(market),/仅观察/)
  assert.match(swingMarket({...market,state:'missing'}),/仅观察/)
  assert.match(swingMarket({...market,state:'transition'}),/放量收复/)
})
test('full public task contains the two intact lists, no account, later outcome, or personal decision',()=>{
  const t=swingTask({...model,manual:'private',qty:80,rows:model.rows.map(r=>({...r,cost:'private',pnl:9}))})
  assert.deepEqual(t.picks,[a,b,c])
  assert.deepEqual(t.cap_picks,[c,a,b])
  assert.equal(t.candidates.length,5)
  assert.equal(t.candidates.find(r=>r.symbol===d).first_reversal_close,100)
  assert.doesNotMatch(JSON.stringify(t),/private|manual|qty|future13|account|pnl|balance|secret/)
  assert.match(JSON.stringify(t),/反证/)
})
test('legacy, incomplete and mismatched snapshots cannot present a current machine list',()=>{
  assert.equal(swingModel({day,stocks}),null)
  for(const fields of [{ready:false},{day:'2026-12-18'},{candidates:[{...trend,last_trend:'2026-12-18'}]}])
    assert.equal(swingModel({...report,swing:{...swing,...fields}}),null)
  assert.equal(swingModel({...report,swing:{...swing,market:{...market,day:'2026-12-18'}}}).market.state,'missing')
})
test('render market and concentration, retain both original barriers and escape display values',()=>{
  const s=swingView(model,'picks')
  for(const x of ['迈瑞医疗','医药生物','缩量下跌','持续强度','市值对照','本周研究'])assert.ok(s.includes(x),x)
  assert.ok(s.indexOf('迈瑞医疗')<s.indexOf('惠泰医疗'))
  const detail=swingDetail(model,{...model.rows.find(r=>r.symbol===a),reason:'<img src=x>',name:'<b>甲</b>'})
  for(const x of ['2026-06-12','65.00','95.00','98.00','&lt;img'])assert.ok(detail.includes(x),x)
  assert.doesNotMatch(detail,/<img|<b>甲|undefined|NaN/)
})

test('mounted panel merges only its own week, leaves the journal on original picks and disposes cleanly',async t=>{
  // The standalone public bundle has no dependencies. Exercise DOM events when the host frontend is installed.
  const {createRequire}=await import('node:module')
  const fromFrontend=createRequire(new URL('../../frontend/package.json',import.meta.url))
  try{fromFrontend.resolve('jsdom')}catch{return t.skip('DOM test needs the frontend dev dependencies')}
  const {JSDOM}=fromFrontend('jsdom')
  const extras=(await Promise.all(['changes','decisions'].map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
  const {mountSwing}=await import('data:text/javascript;base64,'+Buffer.from(source+'\n'+extras+'\nexport {mountSwing}').toString('base64'))
  const dom=new JSDOM('<section></section>')
  dom.window.HTMLElement.prototype.scrollIntoView=()=>{}
  const host=dom.window.document.querySelector('section')
  const get=key=>host.querySelector('[data-sw-'+key+']')
  const slot=()=>host.querySelector('[data-wdj-slot]')
  let details,opened=0
  const pane=mountSwing(host,{ui:{openStockPreview:x=>{details=x.symbol}}},{openHoldings:()=>opened++})
  pane.load(report)
  assert.equal(get('export').disabled,true)
  const pick=i=>get('cards').querySelectorAll('button')[i]
  pick(1).click()
  assert.equal(get('decide').disabled,true)
  pane.lead('2026-12-04',lead)
  assert.equal(slot(),null)
  await Promise.resolve()
  pane.lead(day,lead)
  assert.equal(slot().options.length,3)
  get('decide').click()
  assert.equal(slot().value,b)
  assert.equal(host.querySelector('[data-wdj-panel]').open,true)
  assert.equal(host.querySelector('[data-wdj-export]').disabled,true)
  const reason=host.querySelector('[data-wdj-why]')
  reason.value='手动选择的理由'
  reason.dispatchEvent(new dom.window.Event('input'))
  pick(0).click()
  get('decide').click()
  assert.equal(slot().value,a)
  assert.equal(reason.value,'')
  pick(1).click()
  get('decide').click()
  assert.equal(reason.value,'手动选择的理由')
  get('close').dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}))
  assert.equal(get('evidence').hidden,true)
  assert.equal(pick(1).getAttribute('aria-expanded'),'false')
  pick(2).click()
  get('order="cap_picks"').click()
  assert.equal(get('evidence').hidden,true)
  assert.equal(get('cards').querySelector('button').dataset.swStock,c)
  assert.match(slot().options[0].textContent,/迈瑞医疗/)
  get('route="lead"').click()
  assert.equal(get('results').querySelectorAll('button').length,2)
  get('query').value='东鹏'
  get('query').dispatchEvent(new dom.window.Event('input'))
  assert.equal(get('results').querySelectorAll('button').length,1)
  get('results').querySelector('button').click()
  assert.equal(get('decide'),null)
  get('chart').click()
  assert.equal(details,d)
  get('book').click()
  assert.equal(opened,1)
  get('export').click()
  const markdown=get('handoff').querySelector('textarea').value
  assert.match(markdown,/迈瑞医疗/)
  assert.doesNotMatch(markdown,/private|future13/)
  pane.clear()
  pane.lead(day,lead)
  assert.equal(host.childElementCount,0)
  pane.load(report)
  pane.lead(day,null)
  assert.match(get('counts').textContent,/缺数/)
  pane.dispose()
  pane.load(report)
  assert.equal(host.childElementCount,0)
  dom.window.close()
})

test('entry check leaves the research list intact and applies the gain cap only to strong-market entries',()=>{
  const check=(state,r13,adv20=12000000)=>swingReview({market:{state}},{stock:{r13},adv20,trend_rank:1,reversal_rank:1})
  assert.match(check('dry',.25),/暂停新增/)
  assert.match(check('transition',.7),/10%/)
  assert.match(check('up',.5),/空位/)
  assert.match(check('up',.501),/跳过/)
  assert.match(check('up',.12,null),/暂停新增/)
})

test('index chart only plots complete, ordered public weeks matching the current close',()=>{
  const weekly=Array.from({length:24},(_,i)=>[
    new Date(Date.parse(day)-(23-i)*7*86400000).toISOString().slice(0,10),market.close])
  const html=swingMarket({...market,weekly})
  assert.match(html,/近 24 周收盘/)
  assert.doesNotMatch(html,/NaN|Infinity/)
  for(const bad of [weekly.slice(1),[...weekly].reverse(),weekly.map((v,i)=>i===4?[day,0]:v),
    [...weekly.slice(0,-1),[day,1]],[...weekly.slice(0,-1),['2026-12-18',market.close]]]){
    assert.doesNotMatch(swingMarket({...market,weekly:bad}),/<svg/)
  }
  assert.doesNotMatch(JSON.stringify(swingTask({...model,market:{...market,weekly}})),/weekly":/)
})

test('eight independent slots, switching by keyboard, prior follow-ups and private decisions',async t=>{
  const {createRequire}=await import('node:module')
  const fromHost=createRequire(new URL('../../frontend/package.json',import.meta.url))
  try{fromHost.resolve('jsdom')}catch{return t.skip('DOM test needs the frontend dev dependencies')}
  const {JSDOM}=fromHost('jsdom')
  const extras=await readFile(new URL('decisions.js',import.meta.url),'utf8')
  const {mountSwing}=await import('data:text/javascript;base64,'+Buffer.from(source+'\n'+extras+'\nexport {mountSwing}').toString('base64'))
  const dom=new JSDOM('<main></main>')
  t.after(()=>dom.window.close())
  dom.window.HTMLElement.prototype.scrollIntoView=()=>{}
  const host=dom.window.document.querySelector('main')
  const query=s=>host.querySelector(s)
  const focus=Array.from({length:8},(_,i)=>'60000'+i+'.SH')
  const prior='300787.SZ'
  const syms=[...focus,prior]
  const extended={day,stocks:syms.map(symbol=>({symbol,close:13.36,name:symbol===prior?'海能实业':symbol})),
    swing:{...swing,picks:focus.slice(0,3),cap_picks:focus.slice(-3),focus_picks:focus,
      candidates:focus.map((symbol,i)=>({...trend,symbol,trend_rank:i+1})),
      tracking:syms.map(symbol=>({symbol,
        entries:[{day:symbol===prior?'2026-11-27':day,close:symbol===prior?11.68:13.36,h4:11.66}],
        path:Array.from({length:26},(_,i)=>({
          day:new Date(Date.parse(day)-(25-i)*604800000).toISOString().slice(0,10),
          close:i===25?13.36:i===24?12.2:i===23?11.68:i===15?null:10,
          ma10:11,events:i===25?(symbol===prior?['strong','breakout']:['entry']):[]
        }))}))}}
  const m=swingModel(extended)
  assert.deepEqual(swingTask(m).focus_picks,focus)
  assert.deepEqual(swingTask(m).picks,focus.slice(0,3))
  assert.equal(swingJournal(m).picks.length,8)
  assert.equal(swingModel({...extended,swing:{...extended.swing,focus_picks:syms}}),null)
  const pane=mountSwing(host,{},{})
  pane.load(extended)
  pane.lead(day,null)
  const picks=host.querySelectorAll('.sw-pick')
  assert.equal(picks.length,8)
  assert.equal(picks[0].getAttribute('aria-expanded'),'true')
  picks[0].dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true}))
  assert.equal(picks[7].getAttribute('aria-expanded'),'true')
  query('[data-sw-decide]').click()
  assert.equal(query('[data-wdj-slot]').value,focus[7])
  query('.sw-highlights button').click()
  assert.match(query('[data-sw-evidence]').textContent,/海能实业/)
  assert.match(query('.sw-reading').textContent,/持续走强.*14.4%/)
  assert.equal(query('[data-sw-decide]'),null)
  assert.doesNotMatch(query('.sw-visual').innerHTML,/NaN|Infinity/)
  query('[data-sw-track-state]').value='weak'
  query('[data-sw-track-state]').dispatchEvent(new dom.window.Event('change'))
  assert.equal(query('[data-sw-no-track]').hidden,false)
  query('[data-sw-return]').click()
  assert.equal(query('.sw-pick').getAttribute('aria-expanded'),'true')
  pane.dispose()
  extended.swing.tracking[0].path.at(-1).day='2026-12-18'
  assert.equal(swingModel(extended).tracks.has(focus[0]),false)
})
