const dgRoutes={breakout:'首次突破',base:'横盘再突破',pullback:'首次回踩确认',staged:'分段观察'}
function dgWatch(dest,d,v,s,ui){
  const {ret}=weeklyUI
  if(!d.ready){dest.innerHTML=dgBlank(d.reason||'资料不足，暂不推断有无形态。');return}
  const raw=d.rows
  v.route=v.route||Object.keys(dgRoutes).find(k=>raw.some(row=>row.paths.includes(k)))||'breakout'
  v.page=v.page||0
  const policy=wdMarketPolicy(s.market.state,ui.rules)
  dest.innerHTML=`<div class="dg-rule"><span>现行条件</span><b class="${policy.paused||policy.trial?'amber':''}">${esc(policy.label)}</b>
    <small>这里列形态，是否达标仍按交易规则核对</small></div>
    <div class="dg-flex dg-spaced">
     <h3>本周哪些股票出现新变化？</h3>
     <small>${esc(d.day)} · 可核 ${d.coverage.valid} / ${d.coverage.total} 只</small></div>
    <div class="dg-filter dg-flex">
      <input class="field" type="search" maxlength="48" aria-label="查找个股或行业" placeholder="搜索名称、代码或行业" data-dg-key value="${esc(v.q||'')}">
      <label class="dg-check"><input type="checkbox" data-dg-leading ${v.leading?'checked':''}> 只看价格领先</label>
      <label class="dg-check"><input type="checkbox" data-dg-all ${v.all?'checked':''}> 包含少看项</label>
    </div><div data-dg-stocklist></div>
    <details><summary>为什么有些股票涨得多，仍然能看到？</summary>
      <p>全市场按同一价格形态筛选，符合多项时会出现在多个分类。超限、持仓和交易限制不影响公开形态识别。表中展示二级行业。“价格领先”要求近 13 周涨幅居一级行业前一成，最近 13 周中至少 8 周的同期涨幅排在全市场前两成。它不代表企业一定有竞争优势。</p>
      <p>“超限”按当前设置核对近 13 周涨幅。资料不足时保留待补。本周形成所选形态，表中日期是首次突破周。“分段观察”记录后续越过首次突破周高价，不推定你已建仓。</p>
    </details>`
  const list=dest.querySelector('[data-dg-stocklist]')
  const copy={
    breakout:'周收突破此前 13 周高点，之前八周没有同类突破。仅列本周新起点。',
    base:'首次突破后，四周整理、守线并出现缩量回落，随后本周放量越过平台。',
    pullback:'首次回踩后，下一周收盘越过回踩周高点。本周才完成确认。',
    staged:'首次突破后守住十周线，本周首次收在起点周最高价之上。不能由此判断值得追加。'}
  function paint(){
    const term=(v.q||'').trim().toUpperCase()
    const rows=raw.filter(x=>(v.all||pdVisible(ui,s,x.symbol))&&(!v.leading||x.leader===true)&&
      (!term||[x.symbol,x.name,x.industry].join(' ').toUpperCase().includes(term)))
    const matches=k=>rows.filter(x=>x.paths.includes(k))
    const visible=matches(v.route),pages=Math.ceil(visible.length/10)
    v.page=Math.min(Math.max(0,v.page),Math.max(0,pages-1))
    const menu=Object.keys(dgRoutes).map(k=>`<button type="button" data-dg-filter="${k}" aria-pressed="${k===v.route}">${dgRoutes[k]} ${matches(k).length}</button>`).join('')
    const one=x=>{
      const over=rdLimit(ui,{r13:x.gain13})
      return `<button type="button" data-dg-open="${x.symbol}" class="dg-watch-row" ${!s.stocks[x.symbol]?'disabled':''}>
      <b>${esc(x.name)}<small>${esc(x.symbol)}</small></b>
      <span>${esc(x.industry||'待补')}<small>${x.leader===true?'价格领先':x.leader==null?'领先待核':'其他成员'}</small></span>
      <span>${esc(x.anchor||'待核')}</span>
      <span>${ret(x.gain13,1)}<small class="${over?'amber':''}">${over?'涨幅超限':over==null?'待补':''}</small></span>
      ${weeklyUI.ic('next',14)}</button>`
    }
    list.innerHTML=`<div class="dg-switch" role="group" aria-label="参与路径">${menu}</div>
      <div class="dg-say">${copy[v.route]}</div>
      ${visible.length?`<div class="dg-matrix">
       <div class="dg-watch-row dg-cols"><span>股票</span><span>行业</span><span>突破起点</span><span>13 周涨幅</span></div>
       ${visible.slice(v.page*10,v.page*10+10).map(one).join('')}</div>`:
        dgBlank('当前范围没有符合条件的股票。可切换形态或放宽阅读筛选。')}
      ${pages>1?`<div class="dg-pager dg-flex">
        <button data-dg-page="-1" ${v.page?'':'disabled'}>上一页</button><small>${v.page+1} / ${pages} 页</small>
        <button data-dg-page="1" ${v.page+1<pages?'':'disabled'}>下一页</button></div>`:''}
      <p class="dg-hint">点击一只查看参与和持有依据。价格领先者优先，其次按 13 周涨幅排序。首页十只不变。</p>`
  }
  dest.querySelector('[data-dg-key]').oninput=e=>{v.q=e.target.value;v.page=0;paint()}
  for(const [sel,key]of [['leading','leading'],['all','all']]){
    dest.querySelector('[data-dg-'+sel+']').onchange=e=>{v[key]=e.target.checked;v.page=0;paint()}
  }
  list.onclick=e=>{
    const b=e.target.closest('button')
    if(b?.dataset.dgFilter){v.route=b.dataset.dgFilter;v.page=0}
    else if(b?.dataset.dgPage)v.page+=Number(b.dataset.dgPage)
    else return
    paint()
    list.querySelector('[data-dg-filter][aria-pressed=true]')?.focus({preventScroll:true})
    if(b.dataset.dgPage)list.scrollIntoView({block:'nearest'})
  }
  paint()
}
