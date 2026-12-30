import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
const req=createRequire(new URL('../../frontend/package.json',import.meta.url))
const {JSDOM}=req('jsdom')
const files=['weekly_desk','swing','layout','recap','line-track','line-board','line-evidence','pulse','pulse-evidence','pulse-panel','pulse-nav','workbench','lifecycle']
const code=(await Promise.all(files.map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
const setup=Function(code.replace('export default weeklyDeskPack','')+';return {pdAdd,pdFeed,pdExport,wdOmit,wdPreferences,wdLineBoard,wdBindLineBoard,pdPanel,pdKeys,wdWeekPicks}')
const {pdAdd,pdFeed,pdExport,wdOmit,wdPreferences,wdLineBoard,wdBindLineBoard,pdKeys}=setup()
const day='2026-12-25',bank='600000.SH',port='600001.SH',tech='600002.SH'
const prefs={bank:true,insurance:true,exclude:[]}
function context(){
 const stocks={[bank]:{name:'甲',l1_name:'银行'},[port]:{name:'乙',l3_name:'港口'},[tech]:{name:'测试股',l3_name:'航运'}}
 const keys=Object.keys(stocks),stats={week:3,total:3,up:2,live:2,valid:3,priced:3,high:1,comparable:3,active:2,volumes:3}
 const g={kind:'概念',name:'测试方向<script>',stage:'扩散',change:'首次扩散',keys,leaders:keys,trail:[[day,2,3]],stats,gain:.1}
 const pulse={day,follow:'2026-12-29',bundles:[[g],[{...g,name:'乙方向'}]],archive:[],stocks:Object.fromEntries(keys.map(k=>[k,{price:10,change:.1,level:9,high:true}]))}
 const lines={day,pulse,facts:{},history:[],industries:[{name:'原行业',early:true,rank13:1,rank26:20,candidates:[]}]}
 return {ui:{preferences:prefs},g,s:{day,stocks,lines,account:'secret'}}
}
test('旧研究偏好排除港口但不排航运，自定义一级二级三级均可恢复',()=>{
 const {s}=context()
 assert(wdOmit(prefs,port,s.stocks[port]))
 assert(!wdOmit({...prefs,port:false},port,s.stocks[port]))
 assert(!wdOmit(prefs,tech,s.stocks[tech]))
 const el=new JSDOM('<main></main>').window.document.querySelector('main')
 let save
 wdPreferences(el,prefs,s.stocks,v=>{save=v})
 const sel=el.querySelector('[data-sector-choice]')
 sel.value=[...sel.options].find(x=>x.textContent.includes('航运')).value
 el.querySelector('[data-sector-add]').click()
 el.querySelector('[name=port]').click()
 el.querySelector('[type=submit]').click()
 assert(!wdOmit(save,port,s.stocks[port]))
 assert(wdOmit(save,tech,s.stocks[tech]))
 el.querySelector('[data-restore-sector]').click()
 el.querySelector('[type=submit]').click()
 assert(!wdOmit(save,tech,s.stocks[tech]))
 for(let i=1;i<=3;i++)assert(wdOmit({...save,sectors:[i+'|其他']},tech,{['l'+i+'_name']:'其他'}))
})
test('同一方向按代码过滤，不改变全组统计、公开导出和持仓优先级',()=>{
 const {ui,s,g}=context()
 const feed=pdFeed(ui,s)
 assert.deepEqual(feed[0].leaders,[tech])
 assert.deepEqual(pdKeys(ui,s,g),[tech])
 assert.deepEqual(pdKeys({...ui,pdAll:true},s,g),[tech])
 const original=pdExport(s,g,feed[0])
 assert.equal(original.sample.length,3)
 assert(!/secret|account|preferences|exclude/.test(JSON.stringify(original)))
 const items=[]
 const push=(group,k)=>items.push({group,k})
 pdAdd(ui,s,items,new Set([tech]),push)
 assert.equal(items.length,0)
 pdAdd(ui,s,items,new Set(),push)
 assert.deepEqual(items,[{group:'auto',k:tech}])
 assert.deepEqual(pdExport(s,g,feed[0]),original)
})
test('主线变化与原行业榜同入口切换，查找不会改变原候选',()=>{
 const {ui,s}=context()
 const el=new JSDOM('<main></main>').window.document.querySelector('main')
 el.innerHTML=wdLineBoard(s,ui)
 wdBindLineBoard(el,s,ui)
 assert.equal(el.querySelectorAll('script').length,0)
 assert.equal(el.querySelectorAll('[data-a^="pdStock:"]').length,1)
 assert(el.querySelector('[data-pulse]').textContent.includes('测试股'))
 el.querySelector('[data-lb-mode=early]').click()
 assert(el.querySelector('[data-lb-results]').textContent.includes('原行业'))
 ui.pdAll=true
 el.querySelector('[data-lb-mode=pulse]').click()
 const field=el.querySelector('[data-pd-find]')
 field.value='无此股'
 field.oninput()
 assert.equal(el.querySelectorAll('[data-a^="pdStock:"]').length,0)
 field.value='600002'
 field.oninput()
 assert.equal(el.querySelectorAll('[data-a^="pdStock:"]').length,1)
})

test('同类递补不能补进另一个港口，原始十只不变',()=>{
 const {wdWeekPicks}=setup()
 const pool=Array.from({length:15},(_,i)=>({symbol:'6000'+(20+i)+'.SH'}))
 const stocks=Object.fromEntries(pool.map(({symbol:k},i)=>[k,{l3_name:[0,1,10].includes(i)?'港口':'航运'}]))
 const picks=pool.slice(0,10)
 const shortlist={selected:picks.map(x=>x.symbol),picks,scan:pool,rows:new Map(pool.map(x=>[x.symbol,x]))}
 const s={stocks,shortlist}
 assert.deepEqual(wdWeekPicks({preferences:prefs},s),[...picks.slice(2),pool[11],pool[12]])
 assert.deepEqual(wdWeekPicks({preferences:prefs,original:true},s),picks)
 assert.deepEqual(wdWeekPicks({preferences:{...prefs,port:false}},s),picks)
})
