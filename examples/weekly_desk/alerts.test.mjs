import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const parts=['weekly_desk','phase','swing','changes','hub','layout','alerts','quality','recap','diagnosis','research']
const js=(await Promise.all(parts.map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
const {deskSnapshot,weeklyScreens,deskPublicTask}=await import('data:text/javascript;base64,'+
  Buffer.from(js+'\nexport {deskSnapshot,weeklyScreens,deskPublicTask}').toString('base64'))

const day='2025-05-09', codes=['600000.SH','000001.SZ','300001.SZ','688001.SH']
const [trend,a,b,c]=codes
function data(){
  const stocks=codes.map((symbol,i)=>({symbol,name:['甲','乙','丙','丁'][i],close:12,m10:10,
    l1_name:i===1?'通信':'其他',l3_name:i===1?'光模块':'其他',vol:i===1?3:2,alert:i!==0,alert_rps:[99,92,98,95][i],
    alert_fresh:[true,false,true,null][i],alert_return:.17,h4:11,r13:.31,
    notes:'私人判断',cost:727.34,account:'私人账户'}))
  const board={day,ready:true,picks:[trend],candidates:[{symbol:trend,trend_rank:1}]}
  const s=deskSnapshot({day,stocks},board,null)
  s.planReady=true
  s.settings={alert_weeks:2}
  return s
}
function screen(s,options={}){
  return weeklyScreens({view:1,mode:5,filter:'all',ord:'rank',page:0,plans:[],
    source:[a],watches:new Set([b]),...options},s)
}
test('early alerts are a separate view, searchable by industry with independent filters',()=>{
  const s=data()
  assert.deepEqual(screen(s).listed(),[b,c,a])
  assert.deepEqual(screen(s,{mode:0}).listed(),[trend])
  assert.deepEqual(screen(s,{mode:1}).listed(),[trend])
  assert.deepEqual(s.top,[trend])
  assert.deepEqual(screen(s,{filter:'fresh'}).listed(),[b])
  assert.deepEqual(screen(s,{filter:'watch'}).listed(),[b])
  assert.deepEqual(screen(s,{industry:'通信'}).listed(),[a])
  assert.deepEqual(screen(s,{keyword:'光模块'}).listed(),[a])
  assert.deepEqual(screen(s,{keyword:'300001'}).listed(),[b])
  assert.deepEqual(screen(s,{allow:new Set([a,c])}).listed(),[c,a])
  assert.equal(screen(s,{ord:'vol'}).listed()[0],a)
  const html=screen(s).find()
  assert.match(html,/启动预警/)
  assert.match(html,/新出现/)
  assert.match(html,/再次出现/)
  assert.match(html,/历史不足/)
  assert.match(html,/data-plot="300001.SZ"/)
  assert.doesNotMatch(html,/私人|727\.34/)
})
test('the detail and research file explain the signal without exposing account data or adding picks',()=>{
  const s=data()
  const detail=screen(s,{stock:a}).detail()
  assert.match(detail,/仅观察/)
  assert.match(detail,/11\.00/)
  assert.match(detail,/92\.0/)
  assert.match(detail,/2 周 RPS/)
  assert.doesNotMatch(detail,/私人|727\.34/)
  const task=deskPublicTask(s,[a])
  assert.deepEqual(task.picks,[])
  assert.deepEqual(task.candidates.map(r=>r.symbol),[a])
  assert.deepEqual(task.candidates[0].routes,[])
  assert.equal(task.candidates[0].alert.rps,92)
  assert.equal(task.candidates[0].alert.weeks,2)
  assert.equal(task.candidates[0].h4,11)
  assert.doesNotMatch(JSON.stringify(task),/私人|727\.34|account|cost|notes|600000\.SH/)
})
test('a missing plan or incomplete alert fails closed without affecting the official routes',()=>{
  const s=data()
  s.settings.alert_weeks=4
  s.stocks[c].alert_rps=null
  assert.match(screen(s).find(),/4 周 RPS/)
  assert.deepEqual(screen(s).listed(),[b,a])
  assert.equal(deskPublicTask(s,[a]).candidates[0].alert.weeks,4)
  s.planReady=false
  assert.deepEqual(screen(s).listed(),[])
  assert.match(screen(s).find(),/预警数据暂不可用/)
  assert.deepEqual(screen(s,{mode:0}).listed(),[trend])
  assert.equal(deskPublicTask(s,[a]).candidates[0].alert,undefined)
})
test('personal 13-week gain cap affects the risk hint but not the formal list or public payload',()=>{
  const s=data()
  s.settings.trend_weeks=8
  s.stocks[trend].plan_return=.10
  const ui={mode:1,stock:trend,source:[trend],rules:{maxGain:.25}}
  assert.match(screen(s,ui).detail(),/近 13 周涨幅超过个人上限 25%/)
  assert.deepEqual(screen(s,{...ui,filter:'risk'}).listed(),[trend])
  assert.deepEqual(screen(s,{...ui,rules:{maxGain:.5},filter:'risk'}).listed(),[])
  assert.deepEqual(screen(s,ui).listed(),[trend])
  assert.doesNotMatch(JSON.stringify(deskPublicTask(s,[trend])),/maxGain|个人上限|alert_weeks/)
})
test('industry names are treated as plain text and alert details can send a starred stock for review',()=>{
  const s=data()
  s.stocks[b].l1_name=s.stocks[b].l3_name='<img onerror="alert(1)">'
  const html=screen(s).find()
  assert.doesNotMatch(html,/<img/)
  assert.match(html,/&lt;img/)
  assert.match(screen(s,{stock:b,source:[b]}).detail(),/data-a="v:2"/)
})
test('conflicting plan data cannot create a duplicate formal or personal trigger',()=>{
  const s=data()
  s.stocks[trend].alert=true
  s.stocks[trend].h4=11
  s.stocks[b].plan_trend=true
  assert.deepEqual(screen(s).listed(),[c,a])
  assert.deepEqual(screen(s,{mode:1}).listed(),[trend])
  assert.equal(deskPublicTask(s,[trend]).candidates[0].alert,undefined)
})
