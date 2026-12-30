import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'

const {JSDOM}=createRequire(new URL('../../frontend/package.json',import.meta.url))('jsdom')
const files=['weekly_desk','swing','layout','recap','pulse','pulse-evidence','pulse-panel']
const source=(await Promise.all(files.map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
const api=Function(source.replace('export default weeklyDeskPack','')+
  ';return {pdPanel,pdCompare,pdBranchCompare,pdOverlap,pdDupes,pdArchive}')()
const html=s=>JSDOM.fragment(s)
const code=n=>String(600000+n)+'.SH'
const day='2026-12-25',follow='2026-12-29'
function fixture(){
  const keys=Array.from({length:10},(_,i)=>code(i)),names=['甲银行','乙股','丙股','丁股','戊股','己股','庚股','辛股','壬股','癸股']
  const stocks=Object.fromEntries(keys.map((k,i)=>[k,{name:names[i],l1_name:i?'电子':'银行'}]))
  const facts=Object.fromEntries(keys.map((k,i)=>[k,{price:10,level:9,average:8,high:i<6,ratio:i<5?1.25:.8,change:.1,recent:30-i}]))
  const group=(kind,name,hits,leaders=[0,1])=>({
    scope_id:name,kind,name,stage:'扩散',leaders:leaders.map(code),keys,gain:.1,
    trail:[[day,7,10]],stats:{total:10,valid:10,priced:10,week:7,live:8,up:8,volumes:10,active:8,high:6,comparable:10,share:true},
    joint:{comparable:keys,hits:hits.map(code),outside:hits.filter(i=>!leaders.includes(i)).map(code),
      previous:'2026-12-28',paired:keys,added:hits.filter(i=>i!==2).map(code),exited:[code(5)],
      exit_reasons:{[code(5)]:'volume'},previous_hits:[code(2),code(5)]},
    past:{weeks_above:3,down_weeks:5,beat_weeks:4}
  })
  const g=group('交集','共同成分',[0,1,2])
  const a=group('概念','甲<script>',[0,1,2,3]),b=group('概念','乙概念',[0,1,2,4])
  const industry={...group('三级行业','同行业',[1,2,4],[4]),first_in_4w:true}
  const weak={...group('三级行业','反弹方向',[1],[]),weak:true,stage:'反弹'}
  const p={day,follow,sessions:20,concept_day:day,coverage:{status:'complete',expected:40,covered:40,missing:0,as_of:day},
    stocks:facts,bundles:[[g,a,b],[industry],[weak]],archive:[]}
  return {s:{day,stocks,lines:{day,pulse:p}},p,g,a,b,industry,ui:{preferences:{bank:true,exclude:[]}}}
}
const tab=(el,k)=>el.querySelector('[data-a="pdTab:'+k+'"]')
test('同一只同时放量突破、周收原领先之外及较前日新增分别显示，偏好只影响可查名单',()=>{
  const {s,ui,g}=fixture()
  const el=html(api.pdPanel(ui,s))
  assert.match(el.textContent,/放量突破从 2 只增至 3 只/)
  assert.match(el.textContent,/隐藏 1 只/)
  assert.equal(el.querySelectorAll('script').length,0)
  assert.doesNotMatch(el.textContent,/甲银行/)
  assert.match(el.querySelector('.pd-content details').textContent,/5 个.*下跌周.*4 周/)
  assert.equal(el.querySelector('button.pd-row').dataset.a,'pdStock:'+code(1))
  assert.match(tab(el,'hits').textContent,/2/)
  assert.match(tab(el,'added').textContent,/1/)
  assert.match(tab(el,'outside').textContent,/1/)
  const exit=html(api.pdPanel({...ui,pdTab:'exited',pdAll:true},s))
  assert.match(exit.querySelector('[data-pd-list]').textContent,/不再放量/)
  assert.deepEqual(g.joint.hits,[code(0),code(1),code(2)])
})
test('交集分支、跨行业和重点重复核对使用完整代码集合，屏蔽股与反弹卡不进入默认名单',()=>{
  const {s,ui}=fixture()
  const list=html(api.pdBranchCompare(ui,s))
  assert.match(list.textContent,/共同 3 只.*去重后合计 5 只/)
  assert.doesNotMatch(list.textContent,/甲银行/)
  assert.equal(list.querySelectorAll('script').length,0)
  assert.equal(list.querySelectorAll('[data-a^="pdEvidenceStock:"]').length,4)
  assert.match(list.querySelector('[data-a="pdJumpPart:2"]').textContent,/查看原组/)
  const other=html(api.pdOverlap(ui,s,1))
  assert.match(other.textContent,/共同 2 只.*去重后合计 4 只/)
  const duplicates=html(api.pdDupes(ui,s))
  assert.match(duplicates.textContent,/6 次.*4 只/)
  assert.equal(duplicates.querySelectorAll('[data-a^="pdEvidenceStock:"]').length,2)
  assert.doesNotMatch(duplicates.textContent,/反弹方向/)
})
test('周收和首个盘后都不会把无前日记录当成新增，缺行情不推断为零',()=>{
  const {s,ui,g}=fixture()
  for(const key of ['previous','paired','added','exited','exit_reasons','previous_hits'])g.joint[key]=null
  let el=html(api.pdPanel(ui,s))
  assert(!tab(el,'added')&&!tab(el,'exited'))
  g.joint={...g.joint,comparable:[],hits:[],outside:[]}
  el=html(api.pdPanel(ui,s))
  assert.match(el.querySelector('.pd-content').textContent,/资料待补|待补齐/)
  assert(!tab(el,'hits'))
  s.lines.pulse.follow=null
  el=html(api.pdPanel(ui,s))
  assert(!tab(el,'hits')&&!el.querySelector('[data-a="pdBranchCompare"]'))
  assert.match(el.textContent,/仅完整周|仅周收/)
})
test('当日原表缺组和前四周资料不足能单独读出，暂无前排的行业仍可查询',()=>{
  const {s,ui,p,industry}=fixture()
  p.coverage={status:'partial',expected:40,covered:36,missing:4,as_of:day}
  industry.leaders=[]
  const el=html(api.pdPanel({...ui,pdSection:'first'},s))
  assert.match(el.textContent,/40 组.*4 组/)
  assert.match(el.textContent,/暂无.*领先股/)
  assert(el.querySelector('[data-a="pdSection:history"]'))
  assert(!tab(el,'leaders'))
  assert(el.querySelector('.pd-row[data-a]'))
  industry.first_in_4w=null
  const unavailable=html(api.pdPanel({...ui,pdSection:'first'},s))
  assert.match(unavailable.textContent,/不能判断|资料不足/)
  assert(unavailable.querySelector('[data-a="pdSection:all"]'))
})
test('另一组缺报价时保留未核对状态，不能把已有突破算成该方向独有',()=>{
  const {s,ui,b}=fixture()
  b.joint.comparable=b.keys.filter(k=>k!==code(3))
  const list=html(api.pdBranchCompare(ui,s))
  assert.match(list.textContent,/待核对.*1/)
  assert.match(list.textContent,/仅见于甲<script>.*0/)
  assert.doesNotMatch(list.textContent,/甲银行/)
})

test('周收领先的增减与盘后突破分开核对，无留存不报新增',()=>{
  const {s,p,ui,g,a}=fixture()
  const chosen=()=>html(api.pdPanel({...ui,pdPart:1},s)).querySelector('[data-pd-prior]')
  assert.match(html(api.pdPanel(ui,s)).querySelector('[data-pd-prior]').textContent,/原组/)
  assert.match(chosen().textContent,/未留存|未核对|资料不足/)
  assert.doesNotMatch(chosen().textContent,/新增|新进/)
  a.prior=[]
  assert.match(chosen().textContent,/本周新进 2 只/)
  const prev='2026-12-18'
  a.trail=[[prev,8,10],[day,7,10]]
  a.leaders=[code(0),code(1),code(2)]
  a.prior=[code(0),code(1),code(3),code(4)]
  a.prior_unknown=[code(4)]
  p.archive=[{day:prev,values:{[code(3)]:{level:9}},groups:[{name:a.name,leaders:a.prior}]}]
  const view=chosen()
  assert.match(view.textContent,/仍在 2 只.*乙股/)
  assert.match(view.textContent,/新进 1 只.*丙股/)
  assert.match(view.textContent,/离开领先名单 1 只.*丁股/)
  assert.match(view.textContent,/待核 1 只.*戊股/)
  assert.doesNotMatch(view.textContent,/甲银行/)
  assert(view.querySelector('[data-a="pdArchive:'+prev+'"]'))
  assert(!html(api.pdArchive(ui,s,'2026-12-11')).querySelector('[data-a^="pdOrigin:"]'))
})
test('查看历史概念后即使左栏折叠，也在当前分支和原组对照保留成分日期',()=>{
  const {s,p,ui}=fixture()
  p.concept_day='2026-10-30'
  p.coverage={status:'stale',as_of:p.concept_day}
  const hist={...ui,pdSection:'history'}
  const panel=html(api.pdPanel(hist,s))
  assert.match(panel.querySelector('.pd-content').textContent,/历史概念.*2026-10-30/)
  assert.match(html(api.pdBranchCompare(hist,s)).textContent,/历史概念.*2026-10-30/)
  assert(!panel.querySelector('[data-a^="pdOverlap:"]'))
  assert.doesNotMatch(html(api.pdPanel(ui,s)).querySelector('.pd-content').textContent,/历史概念/)
})

test('离开现有股票池的原代表只读保留，不再打开当前行情',()=>{
 const {s,p,ui}=fixture()
 const old='600499.SH',hidden=code(0),visible=code(1)
 const values=Object.fromEntries([visible,old,hidden].map(k=>[k,{level:12,tracking:{last_day:'2026-12-18',gap:day}}]))
 p.archive=[{day:'2026-12-11',values,groups:[{name:'历史方向',leaders:Object.keys(values)}]}]
 const section=html(api.pdArchive(ui,s,'2026-12-11'))
 assert.equal(section.querySelectorAll('[data-a^="pdOrigin:"]').length,1)
 assert.match(section.textContent,/当前股票池/)
 assert.match(section.textContent,/600499.SH/)
 assert.match(section.textContent,/2026-12-18/)
 assert(!section.textContent.includes(hidden))
 assert(!section.querySelector('[data-a="pdOrigin:'+old+'"]'))
})

test('从首页机动位定位到原分支，复核价位对应选中的原组领先股',()=>{
 const {s,ui,b}=fixture()
 b.leaders=[code(1),code(4)]
 s.lines.pulse.stocks[code(4)].level=12.38
 const page=html(api.pdPanel({...ui,pdIndex:0,pdPart:2,pdTab:'all',pdAll:true,pdTarget:code(4)},s))
 const next=page.querySelector('.pd-content .hint')
 assert.match(next.textContent,/戊股.*12\.38/)
 assert.doesNotMatch(next.textContent,/乙股/)
})
