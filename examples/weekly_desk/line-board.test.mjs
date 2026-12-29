import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'

const parts=['weekly_desk','swing','layout','recap','mainlines','line-board']
const src=(await Promise.all(parts.map(file=>readFile(new URL(file+'.js',import.meta.url),'utf8')))).join('\n')
const {wdLineBoard,wdBindLineBoard,wdMainlines}=await import('data:text/javascript;base64,'+
  Buffer.from(src+'\nexport {wdLineBoard,wdBindLineBoard,wdMainlines}').toString('base64'))
const host=createRequire(new URL('../../frontend/package.json',import.meta.url))
const day='2025-06-27'
function sample(){
  const facts={
    '600003.SH':{name:'甲电子',industry:'元件',leader:true,over:true},
    '600002.SH':{name:'乙电子',industry:'元件',leader:false,over:false},
    '000007.SZ':{name:'丙设备',industry:'电池',leader:null,over:null}
  }
  const industries=[
    {name:'电池',early:false,lasting:true,rank13:14,rank26:3,breadth:0,candidates:['000007.SZ']},
    {name:'白酒',early:true,lasting:false,rank13:9,rank26:31,breadth:.21,candidates:[]},
    {name:'元件',early:true,lasting:true,rank13:4,rank26:15,breadth:.735,candidates:['600003.SH','600002.SH']},
    {name:'保险',early:false,lasting:false,rank13:null,rank26:null,breadth:null,candidates:[]}
  ]
  return {day,lines:{day,industries,facts},stocks:{},holdings:{secret:'不应读取账户'}}
}
function mount(s,ui={}){
  const {JSDOM}=host('jsdom')
  const {window}=new JSDOM('<main></main>')
  const node=window.document.querySelector('main')
  node.innerHTML=wdLineBoard(s,ui)
  wdBindLineBoard(node,s,ui)
  const get=selector=>node.querySelector(selector)
  const search=term=>{
    const input=get('input[type=search]')
    input.value=term
    input.dispatchEvent(new window.Event('input',{bubbles:true}))
  }
  return {get,node,search}
}

test('二级榜按对应周期排序，保留行业原下标、原候选顺序和涨幅超限股',()=>{
  const s=sample(),previous=structuredClone(s)
  const {get,node}=mount(s)
  assert.equal(get('[data-lb-row]').dataset.lbRow,'2')
  assert.match(node.textContent,/73\.5%/)
  assert.doesNotMatch(node.textContent,/不应读取账户/)
  assert.deepEqual([...node.querySelectorAll('[data-a^="linePick:"]')].map(x=>x.dataset.a),
    ['linePick:2:600003.SH','linePick:2:600002.SH','linePick:2:'])
  assert.match(get('[data-a="linePick:2:600003.SH"]').textContent,/价格领先.*超限/s)
  assert.match(get('[data-a="linePick:2:600002.SH"]').textContent,/涨幅未超限/)
  get('[data-lb-mode="lasting"]').click()
  assert.equal(get('[data-lb-row]').dataset.lbRow,'0')
  assert.ok(get('[data-lb-row="2"]'))
  get('[data-lb-row="0"]').click()
  assert.match(node.textContent,/0\.0%/)
  assert.match(get('[data-a="linePick:0:000007.SZ"]').textContent,/待补/)
  assert.deepEqual(s,previous)
})

test('仅切换临时行业。空候选不补位，搜索可跨分组查行业、当周股票和代码',()=>{
  const s=sample(),ui={lineGroup:'白酒',lineStock:'原选中'}
  const {node,get,search}=mount(s,ui)
  assert.match(node.textContent,/本周没有突破候选/)
  assert.equal(get('[data-a^="linePick:"]'),null)
  search('丙设')
  assert.ok(get('[data-a="linePick:0:000007.SZ"]'))
  search('600002.sh')
  assert.ok(get('[data-a="linePick:2:600002.SH"]'))
  search('不存在')
  assert.equal(get('[data-a^="linePick:"]'),null)
  search('保险')
  assert.match(node.textContent,/资料不足/)
  search('')
  assert.ok(get('[data-lb-row="1"]'))
  assert.equal(ui.lineGroup,'白酒')
  assert.equal(ui.lineStock,'原选中')
})

test('缺数据、跨周、失败和加载中的结果不出现过期候选，仍能切换原三级周榜',()=>{
  for(const s of [{day},{day,linesLoading:true},{day,linesError:'暂无法更新'},
    {...sample(),day:'2025-07-04'},{day,lines:{day,industries:[],facts:{}}}]){
    const {node,get}=mount(s)
    assert.ok(get('[data-a="mainOrder:weekly"]'))
    assert.equal(get('[data-a^="linePick:"]'),null)
    assert.doesNotMatch(node.textContent,/乙电子/)
    assert.match(node.textContent,/加载|读取|资料|缺少|更新|暂无|核对/)
  }
})

test('成交排序和相对行情缺口分别提示，不能把缺资料的候选队列写成零只',()=>{
  const s=sample()
  s.lines.queue_ready=false
  for(const row of s.lines.industries){
    row.early=false
    row.early_known=false
    row.lasting=false
    row.lasting_known=false
    row.candidates=[]
  }
  const {get,node,search}=mount(s)
  assert.match(node.textContent,/指数/)
  assert.match(node.textContent,/市值/)
  assert.doesNotMatch(node.textContent,/提前观察 0|持续领先 0/)
  search('元件')
  assert.match(node.textContent,/候选资料待补/)
  assert.doesNotMatch(node.textContent,/没有突破候选|暂无突破候选|候选 0 只/)
  assert.equal(get('[data-a^="linePick:"]'),null)
})

test('同一行业同时满足两项，切换指标保留选中项及两种依据',()=>{
  const ui={lineBoardGroup:'元件',lineMode:'early'}
  const {get}=mount(sample(),ui)
  assert.match(get('[data-lb-detail]').textContent,/提前观察.*持续领先/s)
  get('[data-lb-mode="lasting"]').click()
  assert.match(get('[data-lb-detail]').textContent,/元件/)
  assert.equal(get('[data-lb-row="2"]').getAttribute('aria-pressed'),'true')
  assert.equal(get('[data-lb-mode="lasting"]').getAttribute('aria-pressed'),'true')
})

test('重建、留存和修订的标记来自当周记录，不把样本缺失写成零只领先',()=>{
  const s=sample()
  s.lines.scheduled=false
  s.lines.recorded=false
  const {node}=mount(s,{lineMode:'lasting'})
  assert.match(node.textContent,/重建/)
  assert.match(node.textContent,/自动留存未启用/)
  assert.doesNotMatch(node.textContent,/0 只价格领先/)
  s.lines.recorded=true
  s.lines.scheduled=true
  s.lines.history=[{day:'2025-06-20',source:'revised'},{day,source:'observed'}]
  assert.match(wdLineBoard(s,{}),/当周留存/)
  assert.doesNotMatch(wdLineBoard(s,{}),/已修订/)
  s.lines.history[1].source='revised'
  assert.match(wdLineBoard(s,{}),/已修订/)
})

test('输入与返回值转义，非法代码、错配行业不产生可点击的候选',()=>{
  const s=sample(),bad='"><img src=x onerror=alert(1)>'
  const row=s.lines.industries[2]
  row.name+=bad
  row.candidates.push(bad,'000007.SZ')
  s.lines.facts['600003.SH'].industry=row.name
  s.lines.facts['600003.SH'].name=bad
  const {node,get}=mount(s,{lineBoardQuery:bad})
  assert.equal(get('img'),null)
  assert.match(node.textContent,/onerror/)
  assert.equal(get('input').value,bad)
  assert.ok(get('[data-a="linePick:2:600003.SH"]'))
  assert.equal(get('[data-a="linePick:2:000007.SZ"]'),null)
  assert.equal(get('[data-a="linePick:2:600002.SH"]'),null)
  assert.doesNotMatch(wdLineBoard({day,linesError:bad},{}),/<img/)
})

test('原三级行业入口不依赖二级数据，保留搜索、周涨幅全榜和下载，支持返回',()=>{
  const s=sample()
  s.quality={directions:[{name:'细分元件',week_rank:1,weekly_up:3,valid:5,total:5,
    gain1:.01,gain4:.03,gain13:.08,leaders:[],excess:[],fresh_known:true}]}
  const html=wdMainlines(s,{mainOrder:'weekly'})
  for(const a of ['mainOrder:weekly','mainOrder:strength','mainDownload','lineBoard'])assert.ok(html.includes('data-a="'+a+'"'))
  assert.match(html,/data-main-search/)
  assert.match(html,/细分元件/)
  delete s.lines
  assert.doesNotMatch(wdMainlines(s,{}),/data-a="lineBoard"/)
})
