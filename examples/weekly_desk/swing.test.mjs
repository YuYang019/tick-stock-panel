import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'

const source=(await Promise.all(['weekly_desk','phase','swing'].map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
const {swingModel,swingList,swingMarket,swingDetail,swingTask,swingJournal,swingBreadth,swingReview}=
  await import('data:text/javascript;base64,'+Buffer.from(source+'\nexport {swingModel,swingList,swingMarket,swingDetail,swingTask,swingJournal,swingBreadth,swingReview}').toString('base64'))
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
  assert.match(swingMarket(market),/0\.77×/)
  assert.match(swingMarket(market),/暂不开新仓，不加仓/)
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
  const detail=swingDetail(model,{...model.rows.find(r=>r.symbol===a),reason:'<img src=x>',name:'<b>甲</b>'})
  for(const x of ['2026-06-12','65.00','95.00','98.00','&lt;img'])assert.ok(detail.includes(x),x)
  assert.doesNotMatch(detail,/<img|<b>甲|undefined|NaN/)
})

test('entry check leaves the research list intact and applies the gain cap only to strong-market entries',()=>{
  const check=(state,r13,adv20=12000000)=>swingReview({market:{state}},{stock:{r13},adv20,trend_rank:1,reversal_rank:1})
  assert.match(check('dry',.25),/暂不开新仓/)
  assert.match(check('transition',.7),/仅空仓.*试仓/)
  assert.doesNotMatch(check('transition',.7),/模拟|10%|目标/)
  assert.match(swingReview({market:{state:'transition'}},{trend_rank:1}),/暂不开新仓/)
  assert.match(check('up',.5),/持仓名额、现金和回撤/)
  assert.match(check('up',.501),/跳过/)
  assert.match(check('up',.12,null),/暂不开新仓/)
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

test('independent display budgets preserve their historical memberships',()=>{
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
  assert.ok(m.tracks.has(prior))
})
