import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const code=(await Promise.all(['midweek','momentum','recap','insights'].map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
const {wmChoose,wmAdvance,wmBoard,wmFrames,wmPrior}=Function('cutoff','swingValidDay','wdWeekPicks',code+';return {wmChoose,wmAdvance,wmBoard,wmFrames,wmPrior}')(
  ()=>'2026-12-10',s=>typeof s==='string'&&s.length===10,()=>[])
const make=()=>Array.from({length:10},(_,i)=>({k:String(i),score:90-i,industry:'g'+i,slot:i<6?'综合':i<8?'修复':'异动'}))
test('one repeated name may yield; protect both repairs, first two, sector limit, existing and hot names',()=>{
 const picks=make(),leader={k:'x',score:71.3,industry:'g1'}
 const pick=(recent,hot=[],a=leader)=>wmChoose({picks},[a],new Set(hot),new Set(recent))
 assert.deepEqual(pick(['0','1','6','7']).picks,picks)
 assert.equal(pick(['3','9'],['3']).drop.k,'3')
 assert.equal(pick(['3','9']).drop.k,'9')
 assert.deepEqual(pick(['9'],['x']).picks,picks)
 for(const r of [{held:true},{weekly:true},{score:null}])assert.deepEqual(pick(['9'],[],{...leader,...r}).picks,picks)
 assert.deepEqual(pick(['9'],[],picks[8]).picks,picks)
 picks[0].industry='g1'
 assert.deepEqual(pick(['9']).picks,picks)
 assert.equal(picks.at(-1).k,'9')
})
test('twenty quoted sessions since last qualified day; no age on a halt; re-entry uses a new price',()=>{
 const active=new Map(),step=(i,yes=false,missing=false)=>wmAdvance(active,{day:i,missing:missing?['x']:[],leaders:yes?[{symbol:'x',close:i}]:[],hot:i===3?['x']:[]},yes?['x']:[])
 step(1,true);step(2,false,true);step(3);step(4,true)
 assert.equal(active.get('x').first.close,1);assert.equal(active.get('x').warning,3)
 for(let i=5;i<=23;i++)step(i)
 assert.equal(active.get('x').age,19)
 step(24);assert.equal(active.size,0)
 step(25,true);assert.equal(active.get('x').first.close,25)
})
test('outside event pool can join; a stale or mismatched source stays on the old ten',()=>{
 const week='2026-11-27',day='2026-12-03',k='603009.SH',stocks={},rows={},ins={},events=[]
 const leaders=[{symbol:k,close:56.6,gap:.1887}]
 let labels={},inputs=[]
 for(let j=0;j<11;j++){
  let key=j===10?k:'60000'+j+'.SH'
  stocks[key]={close:45.16,m10:44,l3_name:key}
  labels[key]=[null,null,key]
  rows[key]={recent:[45.16,54.65,56.6],close:56.6,ratio5:1.6,ma:[43,42,41]}
  ins[key]={h4:60,scores:{general:{total:90-j,coverage:100}}}
  if(key!==k){events.push({symbol:key,type:'break',confirmed_on:day});inputs.push([key,90-j,false,3,1.6,.2,'日线',true])}
 }
 const prev={day:'2026-12-02',previous:[],week,labels,weekly:[],rows:inputs,leaders:[],hot:[]}
 const frame={day,source:'ok',week,previous:[prev.day],leaders,hot:[]}
 const ui={view:1,preferences:{bank:true,insurance:true,exclude:['600900.SH']},canFollow:true,tape:{day,events,tracking:{day,rows,days:[week,prev.day,day]},momentum:[prev,frame]}}
 const s={day:week,source_id:'ok',stocks,insights:{rows:ins}}
 assert.equal(wmPrior(prev).picks.length,10);assert.equal(wmPrior(prev).picks[0].parts[2],15);assert.equal(wmPrior(prev).picks[6].slot,"异动")
 const result=wmBoard(ui,s)
 assert.equal(result.picks.length,10);assert.equal(result.picks[9].k,k)
 assert.equal(result.all.length,11);assert.equal(result.byKey.get(k).rank,null)
 ui.midOriginal=true;assert.deepEqual(wmBoard(ui,s).picks.map(x=>x.k),result.original.map(x=>x.k))
 ui.midOriginal=false;frame.source='wrong'
 assert.equal(wmFrames(ui,s).length,0);assert(!wmBoard(ui,s).byKey.has(k))
 frame.source='ok';ui.tape.stale=true;assert(!wmBoard(ui,s).byKey.has(k))
})
