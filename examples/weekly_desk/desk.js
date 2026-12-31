// One workspace per host mount. Public data and private records have separate
// lifetimes. Only explicit comparison may request registered symbols here.
function mountDesk(el,ctx){
  const {ic,btn,link,tag,kv,nav,idIcons,tabs,marketNames}=weeklyUI
  const doc=el.ownerDocument,box=doc.createElement('div')
  el.append(box)
  const root=box.attachShadow({mode:'open'})
  const $=selector=>root.querySelector(selector)
  const latest=()=>reviewFriday(cutoff())
  const series=deskSeries(ctx.api)
  const journal=createWeeklyJournal()
  const longTerm=wdLongStore(ctx.api)
  const research=createResearch(ctx,getSnapshot)
  const holdingLocks=new Set(),session={}
  const ui={view:0,sub:0,mode:0,sec:0,source:[],stock:'',more:false,period:52,
    preferences:wdReadPreferences(),rules:wdLoadRules(),industry:'',keyword:'',filter:'all',ord:'rank',page:0,watches:new Set(),dynamic:false,
    category:'first',size:typeof wdRankSize==='function'?wdRankSize():10,plans:[],planNote:'',preset:'',allow:null,canPreview:!!ctx.ui?.openStockPreview}
  const workbench=typeof wdWatchState==='function'
  const viewer=workbench&&typeof vwDetail==='function'
  const portal={}
  if(viewer&&typeof cwStore==='function'){
    ui.cw=cwStore(doc.defaultView)
    ui.cwNote=(key,day)=>{
      const entry=journal.decision(day,key)
      if(entry)return entry
      try{
        const v=JSON.parse(doc.defaultView.localStorage.getItem('weekly-desk.thesis.v1.'+key))
        if(v?.day===day&&typeof v.reason==='string'&&typeof v.invalidation==='string')return v
      }catch{/* Reading local research is optional. */}
      return null
    }
  }
  if(viewer)Object.assign(ui,{fcBars:26,fcSymbol:'',fcRead:new Set(),obsPref:wmMode(),midScope:'pick',midKind:'',midPage:0,midSort:'',midDir:-1,midSearch:'',pane:0})
  if(typeof drStore==='function')ui.library=drStore(doc.defaultView)
  if(viewer&&typeof dgBook==='function')ui.dgBook=dgBook(doc.defaultView)
  let researchDirty=false
  if(workbench)ui.rounds=wdWatchState()
  function saveRounds(next){
    try{win.localStorage.setItem(wdWatchKey,JSON.stringify(next))}catch{return false}
    if(!next.imported.length)ui.fills=[]
    ui.rounds=next
    return true
  }
  let insights,tape,evidenceToken=0
  let asOf=latest(),snapshot,board,report,observations,data,weekError,disposed=false
  let generation=0,reportToken=0,planToken=0,returnY=0,timer
  let lineData={},lineRefresh=0
  let releasePage,releaseCharts,releaseSheet,restoreFocus,focusDesk
  const target=doc.createElement('div')
  target.slot='native-chart'
  target.style.height='640px'
  box.append(target)
  // The host replaces the focused period button after changing chart period.
  // Restore shortcuts without capturing arrows in menus or editable controls.
  target.addEventListener('click',event=>{
    if(!ui.stock||ui.replay||!event.target.closest('[aria-label="图表周期"] button'))return
    queueMicrotask(()=>{
      if(!disposed&&ui.stock&&!ui.replay&&!$('.sheet')&&
        (doc.activeElement===doc.body||target.contains(doc.activeElement)))main.focus({preventScroll:true})
    })
  },true)
  root.innerHTML=`<style>${deskStyle}${phaseStyles()}${typeof wdShortStyle==='string'?wdShortStyle:''}${typeof wdPortfolioCss==='function'?wdPortfolioCss():''}${typeof wdValidationCss==='string'?wdValidationCss:''}${workbench?wdWorkbenchCss+wdLifeCss:''}${ui.library?drCss:''}${typeof mrStyle==='string'?mrStyle:''}${viewer?vwCss:''}${typeof fcCss==='string'?fcCss:''}${typeof cwCss==='string'?cwCss:''}${typeof wdCycleCSS==='string'?wdCycleCSS:''}${typeof wdLineBoardStyle==='string'?wdLineBoardStyle:''}${typeof wdLineStyle==='string'?wdLineStyle:''}${typeof lcStyle==='string'?lcStyle:''}${typeof pdStyle==='string'?pdStyle:''}${typeof wfStyle==='string'?wfStyle:''}${typeof dgStyle==='string'?dgStyle+dgWatchStyle:''}</style><div class="wd5">
    <header class="head"><div class="inside">
     <h1 class="brand">周线观察台</h1>
     <nav class="nav" aria-label="周线工作区">${nav.map((n,i)=>btn('v:'+i,n,idIcons[i],'')).join('')}</nav>
     <div class="dx-bar">
       <form class="dx-search" role="search">
         ${ic('search',15)}
         <input id="dx-input" type="search" aria-label="股票名称或代码" role="combobox" aria-autocomplete="list" aria-controls="dx-options" aria-expanded="false" autocomplete="off" placeholder="股票名称或代码" maxlength="40" disabled>
         <button type="submit" disabled>个股诊断</button>
         <div id="dx-options" role="listbox" aria-label="股票匹配结果" hidden></div>
       </form>
       ${btn('longList','长期观察','book','btn dx-list')}
     </div>
     <div class="tools">
      ${btn('rules','','filter','btn square recap-shortcut','交易规则')}
      ${btn('fcStars','','star','btn square recap-shortcut','本页星标')}
      ${btn('prev','','prev','btn square prev','上一周')}
      <label class="wk btn"><input id="week" type="date" aria-label="回看至"></label>
      ${btn('next','','next','btn square next','下一周')}
      ${btn('latest','最新','','link latest')}
      ${btn('refresh','','history','btn square refresh','重新扫描')}
      ${btn('guide','','help','btn square guide','使用说明')}
     </div>
    </div></header>
    <main tabindex="-1"><div class="hint amber mb" hidden id="pref-note"></div><div id="message"></div><div id="body"></div><footer class="row foot"></footer></main>
    <div id="drawer"></div><div id="toast" role="status"></div>
  </div>`
  const body=$('#body'),main=$('main'),input=$('#week')
  const search=wdDiagnosisSearch($('.dx-search'),k=>diagnose(k))
  function controls(){
    search.bind(ui.replay?undefined:data?.stocks)
    $('.dx-list').disabled=!data||!currentWeek()||!!ui.replay
    $('.dx-list').title=currentWeek()?'查看跟踪与批量导入':'历史周不读取当前观察名单'
    input.max=latest()
    input.value=snapshot?.day||asOf
    $('[data-a="latest"]').hidden=asOf>=input.max
    $('[data-a="next"]').disabled=asOf>=input.max
    root.querySelectorAll('nav button').forEach((n,i)=>{
      n.classList.toggle('on',ui.view===i)
      n.setAttribute('aria-pressed',String(ui.view===i))
    })
    $('.wd5>main>.foot').innerHTML=`<span>${esc(snapshot?.day||asOf)} · 完成周 · 前复权 · 仅供研究</span>${btn('guide','使用说明','help','link')}`
  }
  function toast(message){
    clearTimeout(timer)
    $('#toast').innerHTML='<div class="snack">'+esc(message)+'</div>'
    timer=setTimeout(()=>$('#toast').replaceChildren(),2500)
  }
  function close(){
    releaseSheet?.()
    releaseSheet=null
    $('#drawer').replaceChildren()
    main.inert=false
    $('header').inert=false
    restoreFocus?.focus({preventScroll:true})
    restoreFocus=null
  }
  function drawer(title,content){
    close()
    restoreFocus=root.activeElement
    main.inert=true
    $('header').inert=true
    $('#drawer').innerHTML=`<div class="overlay"><section class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="row cut mb" style="padding-bottom:16px"><h2>${esc(title)}</h2>${btn('close','','close','btn square','关闭')}</div>
      <div id="sheet-content">${content}</div></section></div>`
    $('[data-a="close"]').focus()
    return $('#sheet-content')
  }
  function edit(symbol){
    const dest=drawer('记录研究判断','')
    const key='weekly-desk.thesis.v1.'+symbol
    releaseSheet=journal.edit(dest,{symbol,model:data.model,stock:data.stocks[symbol],close,saved(entry){
      let message='已加入本页判断记录，完整记录请在离开前导出'
      if(dest.querySelector('[data-save-note]')?.checked){
        try{
          win.localStorage.setItem(key,JSON.stringify({day:data.day,action:entry.action,at:entry.at,reason:entry.reason,invalidation:entry.invalidation}))
          message='已在本机保留最新依据和失效条件，完整记录仍需导出'
        }catch{message='仅保存到本页，本机存储不可用，请导出判断记录'}
      }
      close();toast(message)
      updateCounts()
      paintNote()
    }})
    const footer=dest.querySelector('footer')
    if(currentWeek()&&footer){
      footer.insertAdjacentHTML('beforebegin','<label class="mt"><input type="checkbox" data-save-note> 在本浏览器保留最新判断、时间、依据和失效条件</label><small>仅自己使用的设备建议开启。与系统自选备注分开，保存会替换本机旧摘要。</small>')
    }
  }
  function paintNote(){
    const node=$('[data-dx-note]')
    if(!node||!ui.stock||!currentWeek())return
    const key='weekly-desk.thesis.v1.'+ui.stock
    try{
      const note=JSON.parse(win.localStorage.getItem(key))
      if(!note||!swingValidDay(note.day)||note.day>data.day||typeof note.reason!=='string'||typeof note.invalidation!=='string')return
      node.innerHTML='<details class="dx-note"><summary>我的判断 · '+note.day+'</summary><p>'+esc(note.reason)+'</p><p>改变判断的条件　'+esc(note.invalidation)+'</p><button class="link">清除本机摘要</button></details>'
      node.querySelector('button').onclick=e=>{
        if(!e.target.hasAttribute('data-confirm')){e.target.setAttribute('data-confirm','');e.target.textContent='确认清除本机摘要';return}
        try{win.localStorage.removeItem(key);node.replaceChildren()}catch{toast('清除失败，请检查浏览器存储权限')}
      }
    }catch{/* No persistent summary on this device. */}
  }
  function guide(){
    drawer('周线观察台',`<div class="hint">先看持仓和大盘，再看本周变化与推荐。研究提示不会自动下单。</div>
     <h3 class="gap">每周先判断，再看股票</h3>
     <p>「突破反馈」查近期信号隔周表现，「行业迁移」看扩散和热后收窄。点「等回调」固定一批股票，区分回落和真正比起点便宜。点击图旁「参与与持有」可查四种路径、持有反证及相似行情。复核结论不改变原交易条件。</p>
     <p>最新周可在「逻辑跟踪」复核个股与主线。手写判断只保存在本浏览器，点击个股的「投资逻辑」可更新或删除版本。没有档案也能查看量价证据。</p>
     <h3 class="gap">看推荐和风险</h3>
     <p class="mt">在「投资工作台」点大盘，查看开仓和加仓条件。点「本周变化」，先查持仓风险和关注股，再展开市场个股。已看状态在本机按周保留，随时可撤销。新变化会重新提示。</p>
     <p class="mt">宽屏点股票切换右图，再点一次或按回车打开诊断。上下键换股，Esc 返回。窄屏点股票直接看图。优先十只按推荐顺序展示，点「分类筛选」查来源、偏好和原始名单。</p>
     <p class="mt">周中有新的有效日收时自动显示周中异动，周五北京时间 16 点后核对完整交易周。周中变化不改写上周综合分。</p>
     <p class="mt">跨周跟踪自动复核公开优先十只、本机首页和长期观察。离榜后仍跟到记录后的第 4 个完整交易周。点「跨周跟踪」查看原价、静默或恢复某次记录，也可清除本机记录。</p>
     <h3 class="gap">筛选和比较</h3>
     <p class="mt">在「机会发现」选择名单，先全表排序再分页。点分数看依据，勾选两到三只做同周对比。「恢复排序」保留已有筛选。「清除筛选」保留对比对象。</p>
     <p class="mt">「本周达标」按当前交易参数核对全市场，首页「趋势候选」沿用默认模拟条件。两者都要再核对成交和资金。点「超限观察」仍可研究涨得多的股票。</p>
     <p class="mt">「靠近十周线」保留线上和线下。只看回踩时，选「回踩机会」里的「回踩守住」，核对周低是否触及上周十周线、周收是否守在本周上行线上。</p>
     <h3 class="gap">星标、观察和持仓</h3>
     <p class="mt">星标只在本页参与试算。长期观察保存到系统自选，移出只取消分组。「我的投资」可登记持仓或查看模拟盘。清仓跟踪和市场自动观察在「我的关注」里设置。</p>
     <h3 class="gap">复核效果</h3>
     <p class="mt">「投资复盘」分别列出上期名单表现、我的成交、策略模拟和固定样本的评分回测。回看历史周不读取当前持仓。</p>
     <details class="gap"><summary>专业筛选和趋势榜口径</summary>
     <h3 class="gap">机会发现 → 趋势突破 → 精选三只与扩展</h3>
     <p class="mt">过去 13 周里，滚动 13 周涨幅排在市场前 20% 的周数越多越靠前。同分按总市值、代码排序。同一三级行业取一只，前四周已提醒者跳过。</p>
     <p class="mt">先固定原三只。再从独立八只中排除重复股票和相同三级行业，补充至多五只。在「机会发现」查全部候选，输入完整股票名或代码可跨名单查看本周证据并查往期趋势。概念按当时可用的东财快照展示。行业共振不限制个股入选。</p>
     <h3 class="gap">查找精选之外的趋势股</h3>
     <p class="mt">「只看前三之外」排除原精选三只，保留趋势全榜名次。转强前入池只在大盘刚转强时显示，回看此前连续非强阶段最多 13 周。破位后重入指近 26 周上次入池后跌破十周线，本周重新入池。</p>
     <p class="mt">RS 领先指此前四周内相对中证全指创 26 周新高、股价周收尚未新高。同行较强指站上十周线的同行占比超过全市场，两边均排除本股。线索可重叠，不改变买卖建议。</p>
     </details><details class="gap"><summary>登记、修改与仓位试算</summary>
     <p class="mt">在「我的投资」登记后即可看盈亏和走势。点「算仓位」填写总资产即可看仓位，再填账户最高金额可算回撤和参考股数。系统先看已有持仓，再按星标顺序分配可用现金。可逐只切换趋势和周期反转的退出条件。</p>
     <p class="mt">每行右侧可修改或删除。多次买入时先展开登记，选中要改的那笔。确认删除会清除这一笔和它的关联提醒，不会卖出股票。</p>
     <p class="mt">模拟盘只读。切换到往期时不会使用当前持仓。</p>
     </details>
     <details class="gap"><summary>历史与外部研究</summary>
     <p class="mt">短周按最后交易日标注。行情修订可能影响历史重建。个人判断和行业清单可单独导出，离开前请保存。</p>
     <p class="mt">「整理研究问题」可预览和复制公开事实，交由外部金融 Agent 核实。不会携带持仓、私人判断和事后收益。</p></details>
     <div class="morelinks gap">${btn('refresh','重新扫描','history')}${btn('latest','返回最新周','date')}</div>`)
  }
  function qualityReview(symbol){
    const node=drawer(symbol?(data.stocks[symbol]?.name||symbol)+' · 往期走势':'周线盲测','')
    node.closest('.sheet').classList.add('wq-wide')
    wdQualityReview(node,ctx,asOf,data.day,symbol,(day,k)=>{
      if(!node.isConnected)return
      reset(1,6)
      load(friday(day),k)
    })
  }
  function exportPublic(single){
    if(!single&&!ui.stock&&ui.mode===7&&ui.canFollow&&['ready','risk'].includes(ui.purpose))
      return toast('此名单按个人情况筛选。请从单股详情导出公开证据')
    const e=!single&&!ui.stock&&ui.mode===4&&!ui.qSector?data.sec[ui.sec]?.event:null
    const keys=single?[single]:ui.stock?[ui.stock]:e?data.sec[ui.sec].stocks:weeklyScreens(ui,data).listed()
    if(!keys.length)return toast('当前没有可导出的候选')
    if(!single&&!ui.stock&&ui.mode===7&&(ui.category==='stars'||ui.shortView==='mine'||ui.waveFilter==='old'||ui.shortView==='picks'))return toast('请从单股详情导出公开证据，星标顺序仅供自己查看')
    if(ui.library&&ui.stock&&data.insights){
      releaseSheet=drCompose(drawer('金融 Agent · 深度研究',''),ctx,ui,data,ui.stock,false,toast,close)
      return
    }
    const task=deskPublicTask(data,keys,e)
    const title=single?data.stocks[single].name:ui.stock?data.stocks[ui.stock]?.name:e?.industry||(ui.mode===7?wdLabels[ui.category]:weeklyUI.routes[ui.mode])
    const dest=drawer('交给金融 Agent',`<div class="hint teal">只下载公开研究证据，不自动发送。</div>
      <section class="gap">${kv('研究范围',esc(title))}${kv('截止日期',data.day)}${kv('标的数量',keys.length+' 只')}
      ${kv('市场环境',marketNames[data.market.state][0])}</section>
      <h3 class="gap">文件内容</h3>
      <p class="mt">日期与行情版本、信号来源、名次、量价证据、风险与反证问题。</p>
      <div class="hint gap">不含账户、持仓、成本、私人判断与凭据。</div>
      <h3 class="gap">研究问题</h3>${task.questions.map(q=>'<p class="mt">'+esc(q)+'</p>').join('')}
      <footer>${btn('close','取消')}<button class="btn primary" id="download">${ic('download')}下载研究文件</button></footer>`)
    const selected=keys.length===1&&keys[0],capture=data
    dest.querySelector('#download').onclick=async()=>{
      if(selected&&workbench&&capture.insights){
        const b=dest.querySelector('#download')
        b.disabled=true
        try{
          task.lifecycle=await lifeRead(capture,selected,ctx)
        }catch{
          if(!dest.isConnected)return
          task.lifecycle_status='资料不足，未包含历史节点'
        }
        if(!dest.isConnected||data?.day!==capture.day)return
        b.disabled=false
      }
      const url=URL.createObjectURL(new Blob([JSON.stringify(task,null,2)],{type:'application/json'}))
      const a=doc.createElement('a')
      a.href=url;a.download='weekly-research-'+data.day+'.json';a.click()
      setTimeout(()=>URL.revokeObjectURL(url),1000)
      close()
    }
  }
  function updateCounts(){
    const count=$('[data-a="booktab:2"] .num')
    if(count)count.textContent=journal.size()
  }
  const currentWeek=()=>snapshot&&!(snapshot.lag>=7)&&asOf===latest()&&friday(snapshot.day)===asOf
  const recapAccount=()=>currentWeek()?session.account?.recap:null
  function portfolio(){
    const latestWeek=currentWeek()
    body.innerHTML=`<div class="row wrap wh-tabs">
      ${tabs(['我的持仓','我的关注','判断记录'],ui.sub,'booktab',[null,workbench?wdFollowKeys(ui,data).length:ui.watches.size,journal.size()])}
      ${ui.library?btn('archive','研究档案','book','link'):''}${latestWeek?'':tag('历史回看','blue')}${btn('rules','交易规则','filter','link')}</div>
      <div id="personal"></div>
      ${workbench&&latestWeek&&!ui.sub&&wdFollowKeys(ui,data).length?'<div class="gap" id="wb-below">'+wdWatchGrid(ui,data)+'</div>':''}`
    const dest=$('#personal')
    if(ui.sub===2)return journal.mount(dest,updateCounts)
    if(ui.sub===0){
      if(!latestWeek){
        dest.innerHTML=`<div class="hint">历史周不引用当前账户。${btn('latest','切换至最新周','','link')}</div>`
        return
      }
      if($('#wb-below'))miniCharts()
      return mountHoldings(dest,ctx,{getSnapshot,holdingLocks,session,data,tape:ui.tape,rules:ui.rules,watch:ui.watches,
        onSource:paper=>{
          if(session.cwSource!==undefined&&session.cwSource!==paper)ui.cwLedger=null
          session.cwSource=paper
          // Store only the request to show registered lots in this tab, never quantities or cash.
          try{
            if(paper)win.sessionStorage.removeItem('weekly-desk.show-lots')
            else win.sessionStorage.setItem('weekly-desk.show-lots','1')
          }catch{}
        },
        onSummary:summary=>{
          if(!disposed&&session.summary===summary&&currentWeek()&&ui.view===0&&!ui.stock&&!ui.replay&&data){
            const current=$('[data-portfolio-home]')
            if(current)current.outerHTML=wdPortfolioHome(ui,data)
          }
        },
        onReview:plan=>{if(currentWeek()&&session.account)session.account.recap=wdRecapAccount(plan)},
        current:()=>latest()===asOf,tracks:data.model.tracks,
        mountPlan:(symbol,visibleBars,expectedClose)=>{
          const portal=doc.createElement('div')
          portal.style.height='100%'
          target.append(portal)
          const week={mode:'detail',symbol,asOf:data.day,visibleBars,expectedClose,period:'weekly'}
          const daily=currentWeek()&&typeof wdTracking==='function'?(wdTracking(ui.tape,data,symbol)||
            (expectedClose>0?{day:data.day,close:expectedClose,weeklyOnly:true}:null)):null
          const day=daily?{...week,asOf:daily.day,period:'daily',visibleBars:95,expectedClose:daily.close}:null
          const chart=ctx.ui?.mountStockChart?.(portal,day||week)
          if(chart?.update&&daily){
            const switcher=doc.createElement('div')
            switcher.className='flex wrap pf-cutoff'
            const slot=dest.querySelector('slot[name=native-chart]')
            slot?.before(switcher)
            switcher.innerHTML='<button class="btn" data-cutoff="week" aria-pressed="false">周线 '+data.day.slice(5)+'</button><button class="btn" data-cutoff="day" aria-pressed="true">'+(daily.weeklyOnly?'日线截至 ':daily.stale?'上次日收 ':'最新日 ')+daily.day.slice(5)+'</button><small>周线判断截至 '+data.day+'</small>'
            switcher.onclick=e=>{
              const button=e.target.closest('[data-cutoff]')
              if(!button||!portal.isConnected)return
              for(const b of switcher.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b===button))
              chart.update(button.dataset.cutoff==='week'?week:day)
            }
          }
          if(!chart)portal.textContent='请更新主程序以启用内嵌行情图'
          return ()=>{chart?.unmount();portal.remove()}
        },
        attachCharts:(el,rows)=>deskCharts(el,data.model,series,ctx.ui?.mountStockChart,rows),inspect:openStock,decide:edit})
    }
    const list=[...ui.watches].filter(k=>data.stocks[k])
    dest.innerHTML=(workbench?wdWatchGrid(ui,data):`<section class="panel">${weeklyUI.block('本页星标',link('rt:0','添加研究标的'))}
      <div class="notes">星标不改变系统自选。切换日期时只展示当周有资料的股票，刷新前请将长期判断导出。</div>
      ${list.map(k=>`<div class="row pad cut wrap">${btn('stk:'+k,esc(data.stocks[k].name)+'　'+k,'','link')}
        <div class="flex">${btn('edit:'+k,'记录判断','edit')}${btn('watch:'+k,'移除')}</div></div>`).join('')}
    </section>`)+`<div id="events"></div>
    ${latestWeek?'<details id="mywatch" class="panel notes gap"><summary>复核系统自选股</summary><div></div></details>':''}`
    if(workbench)miniCharts()
    const {box:nested,wrap}=container($('#events'))
    const stop=research.mount(wrap)
    let stopWatch
    if(latestWeek)$('#mywatch').ontoggle=()=>{
      if($('#mywatch')?.open&&!stopWatch)stopWatch=mount($('#mywatch div'),ctx,{getSnapshot})
    }
    return ()=>{stop();stopWatch?.();nested.remove()}
  }
  function clearPage(keepChart=false){
    focusDesk?.destroy()
    focusDesk=null
    releaseCharts?.()
    releasePage?.()
    releaseCharts=releasePage=null
    if(!keepChart&&portal.chart){
      portal.chart.unmount()
      portal.host=portal.chart=portal.period=null
    }
    target.replaceChildren()
  }
  function miniCharts(){
    if(ui.cw&&data)cwCaptureVisible(body,ui,data)
    releaseCharts?.()
    focusDesk?.destroy()
    const pending=!!(viewer&&ui.view===0&&ui.pcMode&&body.querySelector('[data-pc-list]'))
    focusDesk=viewer&&ui.view===0?fcMount(body,ctx,ui,data,target,pending):null
    const load=()=>{
      if(pending)focusDesk?.activate()
      return loadPageCharts()
    }
    releaseCharts=pending?pcVisiblePage(doc.defaultView,load):load()
  }
  function loadPageCharts(){
    if(viewer&&!ui.lineView&&ui.view===0&&!ui.stock&&!ui.replay){
      journeyList(body,ctx,ui,data)
      repairBoard(body,ctx,ui,data,(k,anchor)=>{
        if(disposed||ui.stock||ui.replay||ui.view!==0||!data?.stocks[k])return
        ui.replayAt=anchor
        go('wpReplay:'+k)
      })
    }
    if(viewer&&!ui.lineView&&ui.view<=1&&!ui.stock&&!ui.replay&&data?.insights&&data.priority){
      const origin=ui.view
      ptMount(body.querySelector('[data-pt-board]'),ctx,data,wmFresh(ui,data)?ui.tape.tracking.day:data.day,null,(k,anchor)=>{
        if(disposed||ui.stock||ui.replay||ui.view!==origin||!data?.stocks[k])return
        ui.replayAt=anchor
        go('wpReplay:'+k)
      },origin===1?'机会发现':'本周观察')
    }
    const rows=Array.from(body.querySelectorAll('[data-plot]'),el=>{
      const symbol=el.dataset.plot
      const t=data.model.tracks.get(symbol)
      if(t)return t
      return {symbol,path:[],entry:{h4:data.stocks[symbol]?.phase_v1?.h4}}
    })
    return deskCharts(body,data.model,series,ctx.ui?.mountStockChart,rows)
  }
  function bigChart(){
    const k=ui.stock,r=data.stocks[k]
    const original=data.model.tracks.get(k)?.entry
    const move=ui.moveGroup?.get(k)
    const entry=weeklyAlert(data,r)?{day:data.day,h4:r.h4,label:'预警'}:r.trend_rank||r.reversal_rank?{day:data.day,h4:r.trend_rank?r.phase_v1?.h4:null,label:'触发'}:r.lead?null:original
    const record=ui.cwChart?cwChartEntry(ui,data,k):null
    const watchLevel=record&&!record.revised&&record.kind<=2&&record.level>0?record.level:null
    const relativeHost=$('[data-vw-rs]')
    return mountWeeklyChart(target,ctx,{symbol:k,stock:r,day:data.day,market:data.market,
      relativeHost,session:relativeHost?portal:null,live:ui.live,
      annotate:ui.dg&&$('[data-sq-chart]')?update=>sqAnnotate(ui.dg,k,$('[data-sq-chart]'),update):undefined,
      watchLevel,breakoutLevel:ui.live&&move?.kind==='突破'?move.level:null,
      attachEvents:workbench&&data.insights&&$('[data-life]')?update=>journeyAttach(body,ctx,data,k,ui,update,anchor=>{
        ui.replayAt=anchor
        go('wpReplay:'+k)
      }):undefined,
      revision:data.model.revision,series,entry,period:ui.period,lead:r.lead,latest:ui.live?wdTracking(ui.tape,data,k):null})
  }
  function controlsForWeek(){
    controls()
    const warnings=[]
    const notice=wdRulesNotice()
    $('#pref-note').textContent=notice
    $('#pref-note').hidden=!notice
    if(data&&snapshot?.evidence_version&&!insights)warnings.push('结构与评分不可用，仍可查原榜。')
    if(data&&!data.planReady)warnings.push('启动预警与买卖建议待核对，请重新加载本周数据。')
    if(snapshot?.lag>=7)warnings.push('行情滞后，暂不使用当前账户。')
    if(ui.reportError)warnings.push('行业变化和背离榜暂未核对，已有周线数据仍可查看。')
    $('#message').innerHTML=warnings.length?`<div class="hint amber mb">${warnings.join(' ')}${btn('retry','重新加载','','link')}</div>`:''
  }
  function refreshRounds(){
    ui.activeRounds=new Map(wdRounds(ui,data).filter(a=>!a.archived&&data.stocks[a.symbol]).reverse().map(a=>[a.symbol,a]))
  }
  function render(y=0){
    clearPage(!!(viewer&&ui.stock&&data?.insights&&!ui.replay))
    main.classList.toggle('vw-active',!!(viewer&&ui.stock&&data?.insights&&!ui.replay))
    controlsForWeek()
    const account=recapAccount()
    ui.summary=currentWeek()?session.summary:null
    ui.recapHeld=account?.held
    ui.pcChecks=account?.checks
    ui.heldKeys=currentWeek()?session.heldKeys:null
    ui.accountBlock=account?.blocked||(account?.held.length>=ui.rules.slots?'持仓名额已满':'')
    ui.tape=currentWeek()&&tape
    ui.canFollow=!!currentWeek()
    if(viewer&&typeof wmFuse==='function'){
      if(ui.midTape!==ui.tape){ui.midHistory=ui.midRecords=ui.midActive=null;ui.midTape=ui.tape}
      if(data)data.sessionStrength=null
      if(data&&ui.canFollow&&ui.tape?.momentum?.length){
        const frames=wmFrames(ui,data)
        if(frames.length)data.sessionStrength=wmPublicFacts(frames)
        if(data.shortlist&&wmFresh(ui,data))wmBoard(ui,data)
        else wmFuse(ui,data,null)
      }
    }
    ui.observed=ui.canFollow?longTerm.members:new Set()
    syncFollow()
    if(workbench&&data){
      ui.judgments=ui.canFollow?journal.symbols(data.day):new Set()
      refreshRounds()
    }
    const screens=data&&weeklyScreens(ui,data)
    body.setAttribute('aria-busy',String(!data&&!weekError))
    if(ui.replay&&data&&ui.replayAt?.journey){
      releasePage=journeyReplay(body,target,ctx,ui.replay,ui.replayAt,ui.hideLifeMarkers)
    }else if(ui.replay&&data){
      body.innerHTML='<section class="panel pad"><div id="wp-replay">正在读取历史行情…</div><div class="chartwrap mt"><slot name="native-chart"></slot></div></section>'
      releasePage=(ui.weeklyReplay?lifeReplay:wdTimeline)($('#wp-replay'),target,ctx,data,ui.replay,ui.replayAt)
    }else if(ui.stock&&data){
      body.innerHTML=screens.detail()
      const unmount=bigChart()
      if(viewer)journeyList(body,ctx,ui,data,true)
      const unfit=viewer?vwFit(box,root,portal.host):null
      releasePage=()=>{unfit?.();unmount()}
      paintNote()
      syncFollow()
      if(ui.canFollow&&!longTerm.known)longTerm.refresh().then(syncFollow,()=>{})
    }else if(ui.view===3&&snapshot&&(data||weekError)){
      let dest=body
      if(data?.insights){
        const overview=workbench&&!ui.study&&!ui.historyList&&!ui.ledger&&!ui.validation&&!ui.trendSymbol&&!ui.dynamic
        body.innerHTML=typeof rdReviewNav==='function'?rdReviewNav(ui,overview,workbench):
          '<div class="row wrap mb">'+btn('wpLedger:0','往期名单','history')+btn('wpValidation','策略模拟','trend')+btn('wpLedger:1','我的成交','wallet')+btn('wpReplay','主升回放','trend','link')+'</div><section id="wp-history"></section>'
        dest=$('#wp-history')
        if(ui.study){rdStudy(dest);box.scrollTop=y;return}
        if(overview){
          dest.innerHTML='<div data-last-week></div>'+(ui.library?drReview(ui.library,data,ui.canFollow?ui.fills:[]):'')
          const last=dest.querySelector('[data-last-week]')
          if(ui.cw)releasePage=crMount(last,ctx,data,ui,()=>{
            // The placeholder may be shorter than the list, card and search
            // we are returning to. Restore after the first matching response.
            if(y>0)box.scrollTop=y
          })
          else rdLastWeek(last,ctx,data)
          box.scrollTop=y
          return
        }
        if(ui.validation){
          if(ui.library)dest.insertAdjacentHTML('beforebegin','<div class="row wrap mb"><small>使用独立模拟账户。实际盈亏请看“我的成交”。</small><div class="flex wrap">'+btn('drCost','减仓得失对照','list','link')+btn('drLab','模拟名额与入选原因','search','link')+'</div></div>')
          ui.simulation ||= {kind:'historical',slots:2,group:'C',metric:'net'}
          releasePage=wdValidation(dest,ctx,ui.simulation,currentWeek()?null:snapshot.day,()=>{
            box.scrollTop=y
          },(symbol,day)=>{
            ui.replayAt=day
            go('wpReplay:'+symbol)
          },symbol=>!!data.stocks[symbol],{day:data.day,source_id:data.source_id})
          return
        }
        if(ui.ledger){
          const sync=workbench?(rounds,fills)=>{
            const ok=saveRounds({...ui.rounds,imported:rounds})
            if(ok)ui.fills=fills
            return ok
          }:null
          releasePage=wdLedger(dest,ctx,data,currentWeek(),sync,ui.cw&&currentWeek()?book=>{ui.cwLedger=book}:null)
          box.scrollTop=y
          return
        }
      }
      let restored=false
      releasePage=mountWeeklyReview(dest,ctx,{day:snapshot.day,model:data?.model,dynamic:ui.dynamic,trendSymbol:ui.trendSymbol,
        state:ui.reviewState,onState:state=>{ui.reviewState=state},
        onDraw:()=>{
          if(restored)return
          restored=true
          if(ui.lastRead&&swingCode(ui.lastRead))dest.querySelector('[data-wr-code="'+ui.lastRead+'"]')?.closest('tr')?.classList.add('wp-read')
          box.scrollTop=y
        },
        onDay:(d,k)=>{
          ui.lastRead=k
          const parent=remember()
          load(friday(d),k,parent)
        }})
    }else if(!data&&!weekError){
      const label=snapshot?'正在核对候选与历史排名':'正在加载本周行情'
      const status=body.querySelector('[data-load-view="'+ui.view+'"] [role=status]')
      if(status)status.textContent=label
      else body.innerHTML=wdLoading(ui.view,nav[ui.view],label)
    }else if(!data){
      const market=snapshot?.swing?.market
      const prior=snapshot?.swing?.available_week
      const jump=prior&&swingValidDay(prior)&&prior<asOf?btn('coveredWeek','查看 '+prior+' 周榜','','link'):''
      const hint=esc(weekError)+' '+jump+' '+btn('refresh','重试','','link')
      body.innerHTML=(market?swingMarket(market):'')+`<div class="hint gap" role="status">${hint}</div>`
      if(snapshot&&ui.view<2)basicList()
    }else if(ui.view===2){
      releasePage=portfolio()
    }else{
      ui.savedEvent=!!data.sec[ui.sec]&&research.has(data.sec[ui.sec].event.id)
      body.innerHTML=ui.view===0?screens.home(recapAccount(),currentWeek()):screens.find()
      miniCharts()
      if(ui.lastRead&&swingCode(ui.lastRead))body.querySelectorAll('[data-a="stk:'+ui.lastRead+'"]').forEach(row=>row.classList.add('wp-read'))
      if(ui.view===1&&ui.mode===3&&data.leadReady){
        body.insertAdjacentHTML('beforeend','<details id="validation" class="panel pad gap"><summary>核对行业轮动与背离 · 历史名单和突破结果</summary><div id="leadBoard"></div></details>')
        const panel=$('#validation')
        panel.ontoggle=()=>{
          if(panel.isConnected&&panel.open&&!releasePage)releasePage=mountLead($('#leadBoard'),ctx,report)
        }
      }
    }
    bindShortlist()
    box.scrollTop=y
    if($('#wm-find'))$('#wm-find').value=ui.midSearch
    const selected=$('.vw-codes [aria-pressed=true]')
    if(selected)selected.parentNode.scrollTop=Math.max(0,selected.getBoundingClientRect().top-selected.parentNode.getBoundingClientRect().top-selected.parentNode.clientHeight/2)
  }
  function bindShortlist(){
    if(!data?.priority||ui.replay||typeof wdShortLoad!=='function')return
    const needsRank=ui.stock
      ?!data.shortlist&&body.querySelector('[data-rank-for]')
      :ui.view<=1||(ui.cw&&ui.view===2&&ui.sub===1&&!data.shortlist)
    if(!needsRank)return
    const captured=data
    wdShortLoad(ctx,ui,captured,()=>!disposed&&captured===data,body,miniCharts,boardReady)
  }
  function basicList(){
    const rows=snapshot.stocks.filter(r=>r.trend||r.reclaim&&!r.repeated)
    body.insertAdjacentHTML('beforeend',`<div class="panel gap pad"><h2>基础形态 · ${rows.length} 只</h2>
      <p class="sm mt">未叠加三十周线与历史筛选，最终候选以复核后的名单为准。</p>
      <div class="morelinks gap">${rows.filter(r=>swingCode(r.symbol)).map(r=>btn('preview:'+r.symbol,esc(r.name)+' · '+(r.trend?'突破':'收复'))).join('')}</div></div>`)
  }
  function reset(view,mode=0,sub=0){
    close()
    ++planToken
    Object.assign(ui,{view,mode,sub,pdContext:null,lineView:false,lineNotice:'',lineGroup:'',lineDay:'',lineBack:null,lineNow:false,lineCap:false,lineFocus:null,lineBeforeCap:null,linePage:0,lineSort:'',lineStock:'',pcMode:false,pcPage:0,pcOnly:false,pcFrom:null,cwChart:'',fcPanel:'',fcUnread:false,fcPublic:false,fcOptions:false,fcOriginal:null,fcSymbol:'',fcBars:26,study:false,jrFilter:null,pane:0,moveGroup:null,midScope:'pick',midPage:0,midKind:'',midSort:'',midDir:-1,midSearch:'',weeklyReplay:false,historyList:false,purpose:'',scKind:'',waveFilter:'',sortBy:'',rdMode:'base',rdCap:false,proOpen:false,reviewState:null,replay:'',replayAt:null,live:false,origin:'',sectors:false,sector:'',lastRead:'',original:false,allIndustries:false,ledger:false,validation:false,simulation:null,shortView:'picks',shortPage:0,shortKeyword:'',shortScore:'',fromHome:false,category:'first',skipHot:false,scoreKey:'',moreCats:false,stock:'',sec:0,page:0,more:false,dynamic:false,trendSymbol:'',
      recap:workbench?'ten':'focus',showPicks:false,filter:mode===6?'intact':'all',qSector:false,group:0,wick:'',qWatch:false,clue:'',outside:false,keyword:'',industry:'',ord:'rank',preset:'',allow:null,advanced:false,planNote:''})
  }
  function syncFollow(){
    if(disposed)return
    const current=currentWeek()
    ui.observed=current?longTerm.members:new Set()
    if(ui.cw&&current&&data)cwRememberLong(ui,data)
    if(typeof wdShortFollow==='function')wdShortFollow(body,ui)
    if(viewer&&data&&ui.view===0&&!ui.stock&&!ui.replay)fcSyncHome(body,ui,data)
    const count=current&&!ui.replay&&longTerm.known?longTerm.members.size:null
    $('.dx-list').innerHTML=ic('book')+'长期观察'+(count?'<span>'+count+'</span>':'')
    const button=$('[data-follow]')
    if(!button)return
    const added=current&&longTerm.members.has(ui.stock)
    button.setAttribute('aria-pressed',String(added))
    button.disabled=longTerm.busy||!current
    button.innerHTML=ic(added?'check':'plus')+(added?'已长期观察':'加入长期观察')
    button.title=added?'移出该分组，保留系统自选':'同步到系统自选的周线长期观察分组'
  }
  async function changeLong(keys,remove){
    if(!currentWeek()||!data||!remove&&keys.some(k=>!Object.hasOwn(data.stocks,k)))throw Error('请在最新周重新选择股票')
    const work=longTerm.change(keys,remove)
    syncFollow()
    try{await work}finally{syncFollow()}
  }
  function showLong(scroll=0){
    if(!data||!currentWeek()||ui.replay)return
    search.hide()
    const node=drawer('长期观察',''),ticket=generation
    node.closest('.sheet').classList.add('dx-wide')
    wdLongPanel(node,{s:data,ui,api:ctx.api,store:longTerm,search,scroll,
      open:diagnose,change:changeLong,refresh:async()=>{
        const [after]=await Promise.all([readTape(),longTerm.refresh()])
        if(ticket!==generation||disposed||!currentWeek())return
        if(after)tape=ui.tape=after
        syncFollow()
      }})
  }
  function diagnose(k,keys,scroll){
    if(!data?.stocks[k])return
    close()
    search.hide()
    if(!ui.stock&&!ui.replay){
      ui.lastRead=k
      const parent=remember()
      if(keys)parent.longScroll=scroll
      returnY=parent.y
    }
    const replace=!!ui.stock
    ui.pdContext=null
    if(ui.cw)cwOpened(ui,data,k)
    ui.cwChart=''
    ui.moveGroup=null;ui.pane=ui.inspectGap?2:0
    ui.replay=''
    ui.stock=k
    ui.source=keys||[k]
    ui.live=!!currentWeek()
    ui.period=52
    ui.origin=keys?'长期观察':nav[ui.view]
    if(replace){
      const record=pages.get(active)
      if(record){
        if(keys)record.page.longScroll=scroll
        ui.origin=record.page.longScroll!=null?'长期观察':record.origin
        Object.assign(record,{stock:k,source:ui.source,origin:ui.origin,live:ui.live,period:ui.period,moveGroup:null,pane:ui.pane,pdContext:null})
      }
    }else pushDetail()
    render()
    main.focus({preventScroll:true})
  }
  function openStock(k,parent,midweek,mainline){
    if(!data?.stocks[k])return toast('当周没有该股票的可用资料')
    returnY=box.scrollTop
    ui.lastRead=k
    ui.moveGroup=null;ui.pane=ui.inspectGap?2:0
    if(parent)tabState.set(ui.view,parent)
    else {
      const page=remember()
      if(mainline?.pulse)page.pulse=mainline.pulse
      else if(mainline)page[mainline.reading?'readingY':'mainlineY']=mainline.y
    }
    ui.origin=ui.view===1&&ui.mode===7?wdLabels[ui.category]+(ui.sector?' · '+ui.sector:'')+' · 第 '+(ui.page+1)+' 页':
      ui.view===0?((ui.recapHeld||ui.summary?.held)?.some(i=>i.symbol===k)?'本周复盘 · 我的持仓':'本周复盘 · 本周观察'):nav[ui.view]
    if(ui.view===1&&ui.mode===7&&ui.shortView!=='all'&&typeof wdShortOrigin==='function')ui.origin=wdShortOrigin(ui)
    if(ui.view===0&&ui.lineView)ui.origin='主线跟踪 · '+ui.lineGroup
    if(ui.view===0&&ui.pcMode)ui.origin='本周观察 · 趋势候选 · 第 '+(ui.pcPage+1)+' 页'
    if(ui.view===0&&ui.openedShort)ui.origin='本周复盘 · 优先研究'
    if(parent)ui.origin=parent.cwInspect?'本周变化':parent.cwReturn?'跨周跟踪':parent.lastWeek?'投资复盘 · 名单表现':'往期追踪 · 第 '+(parent.state.reviewState?.page||1)+' 页'
    const keys=ui.view===1?(ui.mode===4&&!ui.qSector?data.sec[ui.sec]?.stocks:weeklyScreens(ui,data).listed()):
      Array.from(body.querySelectorAll('[data-a^="stk:"],[data-holding],.tp-stock[data-symbol]'),e=>e.dataset.holding||e.dataset.symbol||e.dataset.a.split(':')[1])
    const held=(ui.recapHeld||ui.summary?.held||[]).map(i=>i.symbol)
    ui.cwChart=parent?.cwInspect||parent?.cwReturn?.chart||''
    const group=ui.view===2&&ui.followRows?.includes(k)&&(ui.sub===1||$('#wb-below'))?ui.followRows:ui.view===0&&ui.openedShort?ui.openedShort:ui.view===0&&held.includes(k)?held:
      ui.view===0&&body.querySelector('.recap-row[data-a="stk:'+k+'"]')?
        Array.from(body.querySelectorAll('.recap-row[data-a^="stk:"]'),row=>row.dataset.a.split(':')[1]):keys
    ui.source=group?.includes(k)?[...new Set(group.filter(x=>data.stocks[x]))]:[k]
    if(midweek){
      ui.origin='本周观察 · 周中异动'
      ui.moveGroup=midweek.byKey
      ui.source=wmRows(ui,data,midweek).map(r=>r.k)
      if(!ui.source.includes(k))ui.source=[k]
    }
    if(ui.view===0&&body.querySelector('.wm-card .jr-away')&&body.querySelector('.wm-card [data-a$=":'+k+'"].jr-priority')){
      ui.source=Array.from(body.querySelectorAll('.wm-card .jr-priority'),row=>row.dataset.a.split(':')[1])
    }
    if(ui.cwChart){
      const options=cwGroup(cwCollect(ui,data).filter(r=>!r.muted&&data.stocks[r.k]&&cwChartKey(r)===ui.cwChart)).map(a=>a[0].k)
      ui.source=options.includes(k)?options:[k]
    }
    ui.pdContext=mainline?.pulse?{day:data.day,origin:mainline.pulse.day}:null
    if(mainline){ui.source=mainline.codes;ui.origin=mainline.reading?'同周对比':'产业主线 · '+mainline.name}
    ui.openedShort=null
    if(ui.cw&&!parent)cwOpened(ui,data,k)
    ui.stock=k
    ui.live=!!currentWeek()&&(!!midweek||ui.view===2||ui.view===0&&!!(ui.tape?.tracking?.day>data.day||ui.watches.has(k)||held.includes(k)))
    ui.period=data.stocks[k].lead?26:52
    pushDetail()
    render()
    main.focus({preventScroll:true})
  }
  function preview(k){
    const list=ui.stock?ui.source:[k]
    const names=new Map(snapshot.stocks.map(r=>[r.symbol,r.name]))
    if(!ctx.ui?.openStockPreview?.({symbol:k,name:names.get(k),navList:list.map(symbol=>({symbol,name:names.get(symbol)}))}))
      toast('当前主程序不支持打开最新行情')
  }
  async function apply(){
    const id=ui.preset
    if(!id)return go('clear')
    const token=++planToken,day=data.day
    ui.planNote='正在复核 '+day
    render()
    try{
      const result=await ctx.api.screenerRunPreset(id,undefined,day,undefined,'stock','1d',true)
      if(token!==planToken)return
      if(result.as_of!==day||result.strategy&&result.strategy!==id||!Array.isArray(result.rows)||
         result.rows.some(r=>!swingCode(r.symbol)||r.date&&r.date!==day))throw Error('策略结果的日期或代码不一致')
      ui.allow=new Set(result.rows.map(r=>r.symbol))
      ui.planNote='已叠加 '+day+' 的日线筛选。'+(result.total>result.rows.length?'宿主只返回部分结果。':'')+(result.warnings||[]).join(' ')
    }catch(e){
      if(token!==planToken)return
      ui.allow=null
      ui.planNote='未叠加策略。'+e.message
    }
    ui.page=0
    if(!ui.stock)render()
  }
  // Keep private filters and symbols in memory. Only an opaque index goes into
  // the host router's history. A new week invalidates the entire stack.
  const win=doc.defaultView,history=win.history,tabState=new Map(),pages=new Map()
  const fields='pdContext lineView lineNotice lineGroup lineDay lineBack lineNow lineCap linePage lineSort lineStock lineFocus lineBeforeCap pcMode pcPage pcOnly pcFrom cwReview fcPanel fcUnread fcPublic fcOptions fcOriginal fcSymbol fcBars study jrFilter midScope midPage midSearch midKind midSort midDir view sub historyList purpose scKind waveFilter sortBy rdMode rdCap proOpen mode validation simulation shortView shortPage shortKeyword shortScore sec fromHome category moreCats skipHot scoreKey page more dynamic trendSymbol ledger recap showPicks filter qSector group wick qWatch clue outside keyword industry ord preset allow advanced planNote sectors sector original allIndustries lastRead reviewState'.split(' ')
  let serial=0,active=0
  function remember(){
    const page={asOf,state:Object.fromEntries(fields.map(key=>[key,ui[key]])),y:box.scrollTop,
      offset:$('.wp-sectors')?.scrollTop||0,sectorY:$('.sectorBox>section')?.scrollTop||0}
    if(!ui.stock&&!ui.replay)tabState.set(ui.view,page)
    return page
  }
  function restorePage(page){
    reset(page.state.view)
    if(page.asOf!==asOf)return load(page.asOf,null,null,page)
    Object.assign(ui,page.state)
    render(page.y)
    if(page.cwReturn){Object.assign(ui,page.cwReturn.filters);showCarry(page.cwReturn.key,page.cwReturn.y)}
    if(page.group!=null)go('industryPeek:'+page.group)
    if(page.readingY!=null&&ui.rdCodes?.length>=2){go('rdCompare');$('#sheet-content').closest('.sheet').scrollTop=page.readingY}
    if(page.pulse&&data?.lines?.pulse)pdRestore(page,data,ui,drawer,root,go)
    if(page.mainlineY!=null){go('mainlines');$('#sheet-content').closest('.sheet').scrollTop=page.mainlineY}
    if(page.longScroll!=null&&currentWeek())showLong(page.longScroll)
    if($('.wp-sectors'))$('.wp-sectors').scrollTop=page.offset
    if($('.sectorBox>section'))$('.sectorBox>section').scrollTop=page.sectorY
  }
  function enter(view){
    if(view===ui.view&&ui.replay)return go('endReplay')
    if(view===ui.view&&ui.stock)return go('back')
    if(view===ui.view)return
    remember()
    const page=tabState.get(view)
    if(page)return restorePage(page)
    reset(view,view===1&&data?.priority?7:0)
    render()
  }
  function pushDetail(){
    if(!history||!win.location.protocol.startsWith('http'))return
    const id=++serial
    pages.set(id,{page:tabState.get(ui.view),pdContext:ui.pdContext,cwChart:ui.cwChart,moveGroup:ui.moveGroup,pane:ui.pane,stock:ui.stock,source:ui.source,origin:ui.origin,live:ui.live,period:ui.period})
    history.replaceState({...history.state,desk:-id},'')
    history.pushState({...history.state,desk:id,idx:(history.state?.idx??0)+1},'')
    active=id
  }
  function pop(e){
    const id=e.state?.desk,record=pages.get(Math.abs(id))
    if(disposed||!record||!data)return
    active=id>0?id:0
    if(id<0)return restorePage(record.page)
    reset(record.page.state.view)
    Object.assign(ui,record.page.state,{pdContext:record.pdContext,cwChart:record.cwChart,moveGroup:record.moveGroup,pane:record.pane,stock:record.stock,source:record.source,origin:record.origin,live:record.live,period:record.period})
    render()
  }
  const markVisible=()=>{if(ui.cw&&data&&!disposed)cwCaptureVisible(body,ui,data)}
  function syncCarry(event){
    if(!ui.cw||(event.key!=null&&event.key!==cwKey)||!ui.cw.refresh()||!data||!currentWeek())return
    ui.fcRead=new Set(ui.cw.week(data.day).read)
    if(!ui.stock&&ui.view===0)fcSyncHome(body,ui,data)
    if(!ui.stock&&ui.view===3&&body.querySelector('.cr-last'))render(box.scrollTop)
    if($('[data-cw-key]'))refreshCarry()
  }
  win.addEventListener('storage',syncCarry)
  doc.addEventListener('visibilitychange',markVisible)
  win.addEventListener('popstate',pop)
  function savePreferences(prefs){
    try{localStorage.setItem(wdPreferenceKey,JSON.stringify(prefs))}
    catch{return toast('未能保存研究偏好，请检查浏览器存储')}
    ui.preferences=prefs
    ui.original=false
    close()
    render(box.scrollTop)
    toast('已更新本周方向和观察名单')
  }
  root.addEventListener?.('change',e=>{
    const key=e.target.dataset?.wb
    if(!['followScope','followOrder','waveFilter','sortBy'].includes(key))return
    if(key==='sortBy')rdChooseOrder(ui,e.target.value)
    else ui[key]=e.target.value
    if(key==='waveFilter'&&ui.waveFilter==='shift'){
      ui.shortView='market';rdChooseOrder(ui,'')
    }
    ui.followPage=ui.shortPage=0
    render(box.scrollTop)
  })
  function showCarry(k='',scroll=0){
    const node=drawer('跨周自动跟踪',cwWatchPanel(ui,data,k))
    const sheet=node.closest('.sheet')
    const form=node.querySelector('[data-cw-find]')
    if(form){
      form.onsubmit=e=>{
        e.preventDefault()
        ui.cwQuery=form.querySelector('input').value.trim()
        showCarry()
      }
      form.querySelector('[data-cw-origin]').onchange=e=>{
        ui.cwDay=e.target.value
        showCarry()
      }
    }
    if(ui.canFollow&&ui.cw&&!ui.cw.off)cwBindTarget(node,ui,data,(symbol,added)=>{
      if(!added&&ui.cwChart==='personal'&&ui.stock===symbol)ui.cwChart=''
      if(ui.view===0&&!ui.stock){fcSyncHome(body,ui,data);focusDesk?.sync()}
      if(ui.stock||ui.view===2&&ui.sub===1)render(box.scrollTop)
      showCarry(added?symbol:k)
      toast(added?'已保存，原位仍自动跟踪':'已取消自定提醒，原位继续跟踪')
    })
    sheet.classList.add('cw-sheet')
    sheet.scrollTop=scroll
    if(scroll>sheet.scrollTop+1&&(!data.shortlist||!data.waves))sheet.dataset.cwScroll=String(scroll)
  }
  function boardReady(){
    if(!ui.cw||!data?.shortlist)return
    const board=data.shortlist
    // A late industry response replaces the view object but retains this
    // board. Switch weeks, rules or revisions and it is a different board.
    const current=()=>!disposed&&data?.shortlist===board&&currentWeek()
    if(current())cwWarm(ctx,data,current,()=>{
      if(ui.replay)return
      refreshCarry()
      if(ui.view===0&&!ui.stock){fcSyncHome(body,ui,data);focusDesk?.sync()}
      if(ui.view===2&&ui.sub===1&&!ui.stock)render(box.scrollTop)
      if(ui.view===3&&!ui.stock&&ui.cwReview?.n===1&&body.querySelector('[data-cr-rebuild]')&&board.previous_picks)render(box.scrollTop)
    })
    refreshCarry()
    if(ui.view===2&&ui.sub===1&&!ui.stock)render(box.scrollTop)
  }
  function refreshCarry(){
    if(!ui.cw||!data)return
    if(viewer&&ui.stock&&!ui.replay)vwRefreshRecord(body,ui,data)
    const panel=$('[data-cw-key]')
    if(panel&&!panel.contains(root.activeElement)){
      const sheet=panel.closest('.sheet')
      showCarry(panel.dataset.cwKey,Number(sheet.dataset.cwScroll)||sheet.scrollTop)
    }
  }
  function go(action,origin){
    const [a,v]=action.split(':')
    let y=0
    const sectorY=$('.wp-sectors')?.scrollTop
    if(a==='dg'&&ui.dg&&data?.priority&&!ui.replay){
      const symbol=action.split(':')[2]
      const tab=v==='original'?'batch':v
      const initial={tab,k:symbol}
      if(symbol&&(!swingCode(symbol)||!data.stocks[symbol]||!Object.hasOwn(dgTabs,tab)))return
      if(!symbol&&!Object.hasOwn(dgMenu,tab))return
      if(v==='original'&&ui.lineView)initial.batch={origin:ui.lineNow?data.day:ui.lineDay,industry:ui.lineGroup,pick:ui.fcSymbol}
      const parent=$('#sheet-content')
      const pulse=parent?.querySelector('[data-pulse]')&&pdPosition(parent)
      const node=drawer(symbol?'个股复核':'本周研判','')
      if(pulse)node.pdParent=pulse
      releaseSheet=dgPanel(node,{ctx,s:data,ui,initial,open:k=>diagnose(k),changed:()=>dgRefresh(body,ui,data)})
      return
    }
    if(a==='wfInfo'&&data?.shortlist){
      const plan=wfPlan(ui,data)
      if(!plan)return toast('当前使用原名单')
      const sheet=drawer('本周重点 · 入选与让位',wfExplain(ui,data,plan))
      sheet.closest('.sheet').classList.add('recap-wide')
      return
    }
    if(data&&viewer&&['mrTask','mrArchive','mrRecords'].includes(a)&&typeof mrOpen==='function'){
      const group=a==='mrTask'?pdSelected(ui,data).g:null
      const old=$('#sheet-content')
      if(a==='mrTask'&&(!group||old?.pdSnapshot!==data.lines?.pulse||!mrAllowed(data.lines.pulse,group)))
        return toast('方向或资料已变化，请回到主线重新核对')
      const pos=old&&pdPosition(old)
      const node=drawer(group?'主线深研':'主线档案','')
      node.pdParent=pos
      releaseSheet=mrOpen(node,ctx,data,group,go,toast,a==='mrRecords'?'stock':'board')
      return
    }
    if(data&&viewer&&a.startsWith('pd')&&typeof pdAction==='function')return pdAction(action,{ui,s:data,drawer,close,openStock,root,toast,go})
    if(data&&viewer&&a.startsWith('line')&&typeof ltAction==='function'){
      return ltAction(action,{ui,s:data,go,drawer,close,load,render,box,body,toast,
        home(){if(!ui.stock&&!ui.replay)remember();reset(0)}})
    }
    if(viewer&&a==='jrEvidence')return drawer('为什么优先复核？',journeyEvidence())
    if(viewer&&ui.stock&&!ui.replay&&a==='jrPeer'&&data?.stocks[v]){
      if(ui.source.includes(v))return go('vwPick:'+v)
      return diagnose(v)
    }
    if(viewer&&ui.stock&&!ui.replay&&(a==='vwPrices'||a==='vwSource')){
      return vwPriceSheet(body,ui,data,v,drawer)
    }
    if(viewer&&ui.stock&&a==='vwHistory'){
      go('vwPane:2')
      const pane=body.querySelector('[data-vw-pane="2"]')
      pane.scrollTop=0
      body.querySelector('[data-a="vwPane:2"]').focus({preventScroll:true})
      if(win.getComputedStyle(pane).overflowY==='visible')pane.scrollIntoView({block:'start'})
      return
    }
    if(viewer&&ui.stock&&a==='vwPane'){
      ui.pane=Number(v)
      $('.vw').dataset.pane=v
      for(const pane of body.querySelectorAll('[data-vw-pane]'))pane.hidden=pane.dataset.vwPane!==v
      for(const b of body.querySelectorAll('.vw-tabs button'))b.setAttribute('aria-pressed',String(b.dataset.a===action))
      if(pages.has(active))pages.get(active).pane=ui.pane
      return
    }
    if(viewer&&ui.stock&&a==='vwRail'){
      ui.hideRail=!ui.hideRail
      $('.vw-shell').classList.toggle('vw-wide',ui.hideRail)
      $('.vw-fold').innerHTML=ic('list')+(ui.hideRail?'展开名单':'收起名单')
      return
    }
    if(viewer&&data&&a==='pcExplain')return drawer('趋势候选怎么选',pcExplanation(ui,data))
    if(viewer&&data&&ui.view===1&&['scPick','scKind'].includes(a)){
      if(a==='scPick')scApply(ui,v)
      else if(Object.hasOwn(scKinds[ui.purpose]||{},v))Object.assign(ui,{scKind:v,shortPage:0,shortScore:''})
      render(box.scrollTop)
      Array.from(body.querySelectorAll('.sc-buttons button')).find(b=>b.dataset.a===action)?.focus({preventScroll:true})
      return
    }
    if(viewer&&data&&['pcEnter','pcSpot','pcLeave','pcPage','pcOnly'].includes(a)){
      if(a==='pcSpot'){
        if(ui.pcMode||!scSpot(ui,data,v))return
      }else pcNavigate(ui,a,v)
      const y=box.scrollTop
      render(y)
      if(a==='pcSpot'&&!focusDesk?.select(v))return openStock(v)
      const control=(a==='pcSpot'?body.querySelector('[data-fc-stock="'+v+'"]'):a==='pcPage'?body.querySelector('[data-pc-page]'):a==='pcOnly'?body.querySelector('[data-a=pcOnly]'):null)||
        body.querySelector(ui.pcMode?'[data-a=pcLeave]':'[data-a=pcEnter]')
      control?.focus({preventScroll:true})
      if(a==='pcSpot')control?.scrollIntoView({block:'nearest'})
      return
    }
    if(viewer&&data&&a.startsWith('wm')){
      if(a==='wmFollow')return drawer('近期跟踪',wmFollow(ui,data))
      if(a==='wmLog')return drawer('周中名单',wmLog(ui,data))
      if(a==='wmOpen'&&data.stocks[v]){close();return openStock(v)}
      if(a==='wmHelp')return drawer('周中异动',wmExplain())
      if(a==='wmView'){
        if(ui.pcMode)pcNavigate(ui,'pcLeave')
        ui.obsPref=v
        ui.original=false
        ui.recap='ten'
        try{win.localStorage.setItem(wmPref,v)}catch{toast('切换已生效，本次未能记住偏好')}
      }else if(a==='wmOriginal'){
        ui.midOriginal=!ui.midOriginal;ui.midByScore=false
        ui.midScope='pick';ui.midSort=ui.midKind=ui.midSearch=''
      }else if(a==='wmCompare'){
        ui.midOriginal=false
        ui.midByScore=!ui.midByScore
        ui.midScope='pick';ui.midSort=ui.midKind=ui.midSearch=''
      }else if(a==='wmScope'){
        ui.midScope=v;ui.midSearch=ui.midKind=ui.midSort=''
      }else if(a==='wmSort'){
        if(ui.midSort===v&&ui.midDir===1)ui.midSort=''
        else{ui.midDir=ui.midSort===v?1:-1;ui.midSort=v}
      }
      ui.midPage=a==='wmPage'?+v:0
      return render(box.scrollTop)
    }
    if(a==='longList')return showLong()
    if(ui.library&&data){
      if(a==='drCost'){
        const node=drawer('研究中心 · 减仓得失对照','')
        node.closest('.sheet').classList.add('dr-wide')
        releaseSheet=wdReviewSummary(node,ctx,data,currentWeek()?null:snapshot.day)
        return
      }
      if(a==='drLab'){drLab(drawer('研究中心 · 模拟入选复核',''),ctx,data,ui);return}
      if(a==='archive'){
        releaseSheet=drArchive(drawer('研究档案',''),ctx,ui,data,swingCode(v)?v:null,()=>{researchDirty=true})
        return
      }
      if(a==='contrast'||a==='refreshStudy'){
        const code=a==='contrast'?ui.stock:v
        if(!data.stocks[code]||!data.insights)return toast('当前周缺少该公司研究数据')
        releaseSheet=drCompose(drawer('金融 Agent · 深度研究',''),ctx,ui,data,code,a==='contrast',toast,close)
        return
      }
    }
    if(a==='rounds'&&workbench&&currentWeek()){
      const node=drawer('清仓跟踪与自动观察','')
      wdRoundPanel(node,ui,data,saveRounds)
      return
    }
    if(a==='followPg'){ui.followPage=+v;return render(box.scrollTop)}
    if(a==='lifeLookup'){
      const node=drawer('查这只股票的筛选依据','<form data-life-find><label>股票名称或代码 <input class="select" name="code" required></label> <button class="btn primary">看逐周依据</button></form><p class="sm mt" role="status">只看当时已知的信号、排名和条件。模拟账本在研究中心。</p>')
      const form=node.querySelector('form')
      form.onsubmit=e=>{
        e.preventDefault()
        const codes=wdSymbolIndex(data.stocks).match(form.elements.code.value)
        if(codes.length!==1){node.querySelector('[role=status]').textContent='请填写当周有效的完整名称或代码';return}
        ui.inspectGap=true
        close();openStock(codes[0])
      }
      form.elements.code.focus()
      return
    }
    if(a==='lifeChanges'){
      remember();reset(1,7);ui.shortView='market';ui.waveFilter='changes'
      render();return
    }
    if(a==='reviewSignal'){ui.replayAt=action.split(':')[2];return go('wpReplay:'+v)}
    if(a==='reviewHome'){reset(3);return render()}
    if(a==='pro'){ui.proOpen=!ui.proOpen;return render(box.scrollTop)}
    if(a==='follow'&&currentWeek()&&v===ui.stock){
      changeLong([v],longTerm.members.has(v)).then(()=>{
        if(!disposed&&ui.stock===v)toast(longTerm.members.has(v)?'已加入系统自选 · 周线长期观察':'已移出长期观察，原自选保留')
      },e=>{if(!disposed)toast(e.message)})
      return
    }
    if(a==='v'){
      if(+v===2&&ui.view!==2)session.portfolioTab='hold'
      return enter(+v)
    }
    if(a==='lifeAt'&&ui.stock&&swingValidDay(v)&&v<=data.day){
      ui.weeklyReplay=true;ui.replayAt=v;ui.replay=ui.stock;ui.replayScroll=box.scrollTop
      render();main.focus({preventScroll:true});return
    }
    if(a==='freshInfo'&&data?.shortlist?.rotation_ready)return drawer('少看重复',lifeRotationNote(data))
    if(a==='freshList'){
      ui.fresh=!ui.fresh;ui.shortPage=0;ui.shortScore=''
      render(box.scrollTop)
      $('[data-a="freshList"]')?.focus({preventScroll:true})
      return
    }
    if(a==='homeTen'){ui.recap='ten';ui.original=false;ui.fcOptions=false;return render(box.scrollTop)}
    if(data&&ui.cw&&a.startsWith('cw')){
      const panel=$('[data-cw-key]'),key=panel?.dataset.cwKey||''
      const pos=panel?.closest('.sheet').scrollTop||0
      if(a==='cwSettings'&&currentWeek())return drawer('本机记录设置',cwStorage(ui))
      if(a==='cwOpen'){
        ui.cwFilter='all';ui.cwQuery='';ui.cwDay=''
        return showCarry(swingCode(v)?v:'')
      }
      if(a==='cwFilter'&&['change','all','muted'].includes(v)){
        ui.cwFilter=v
        return showCarry()
      }
      if(a==='cwEdit'&&currentWeek()&&panel&&swingCode(v)){
        const select=panel.querySelector('[data-cw-target] select')
        if(!select||!ui.cw.targets[v])return
        select.closest('details').open=true
        select.value=v
        select.onchange()
        select.form.querySelector('input').focus()
        return
      }
      if(a==='cwMute'&&currentWeek()&&swingCode(v)&&panel){
        const day=action.split(':')[2],id=day+'|'+v
        if(!cwCollect(ui,data).some(r=>r.id===id))return
        if(!ui.cw.change(day,r=>({...r,muted:r.muted.includes(id)?r.muted.filter(x=>x!==id):r.muted.concat(id)})))toast('浏览器未能保存，刷新后请复核')
        if(ui.view===0&&!ui.stock){fcSyncHome(body,ui,data);focusDesk?.sync()}
        if(ui.view===2&&ui.sub===1&&!ui.stock)render(box.scrollTop)
        return showCarry(key,pos)
      }
      if(a==='cwPrivacy'&&currentWeek()){
        const button=$('[data-a=cwPrivacy]')
        if(!ui.cw.off&&!button.hasAttribute('data-confirm')){
          button.setAttribute('data-confirm','')
          button.textContent='确认清除全部跨周记录并关闭'
          return
        }
        if(!ui.cw.switch(ui.cw.off))return toast('本机保存失败，原有记录未改变')
        ui.fcRead.clear()
        close()
        render(box.scrollTop)
        return toast(ui.cw.off?'本机跨周记录已清除，留存已关闭':'已开启本机留存')
      }
      if(a==='cwInspect'&&swingCode(v)&&data.stocks[v]){
        const chart=action.split(':')[2]
        if(!cwCollect(ui,data).some(x=>x.k===v&&cwChartKey(x)===chart&&!x.muted))return
        const parent=remember()
        parent.cwInspect=chart
        cwOpened(ui,data,v)
        return openStock(v,parent)
      }
      if((a==='cwAt'||a==='cwStock')&&panel&&swingCode(v)){
        const day=action.split(':')[2]
        if(a==='cwStock'&&!cwCollect(ui,data).some(x=>x.k===v&&cwChartKey(x)===day))return
        if(a==='cwAt'&&(!swingValidDay(day)||!cwCollect(ui,data).some(x=>x.day===day&&x.k===v)))return
        close()
        if(ui.stock&&a==='cwStock'){
          if(ui.stock!==v)return diagnose(v)
          ui.cwChart=day
          return render(box.scrollTop)
        }
        const parent=remember()
        parent.cwReturn={key,y:pos,chart:a==='cwStock'?day:'',filters:{cwFilter:ui.cwFilter,cwQuery:ui.cwQuery,cwDay:ui.cwDay}}
        if(a==='cwAt')return load(friday(day),v,parent)
        cwOpened(ui,data,v)
        return openStock(v,parent)
      }
    }
    if(data&&a.startsWith('fc')){
      if(a==='fcScore'&&data.stocks[v])return drawer('为什么是这个分数？',fcScoreCard(ui,data,v))
      if(a==='fcBars'&&[26,52].includes(+v)){ui.fcBars=+v;focusDesk?.sync();return}
      if(a==='fcSector'){
        const g=data.quality?.directions?.[+v]
        if(!g)return
        Object.assign(ui,{mainDay:data.day,mainOrder:'weekly',mainPage:0,mainRow:0,mainQuery:g.name,mainAge:0,mainAll:false})
        return go('mainlines')
      }
      if(a==='fcStars'||a==='fcHold'){
        if(ui.view!==2)remember()
        reset(2,0,a==='fcStars'?1:0)
        if(a==='fcStars'){ui.followScope='stars';ui.followPage=0}
        else session.portfolioTab='hold'
        return render()
      }
      if(a==='fcPrior'&&swingCode(v)){
        const day=action.split(':')[2]
        if(!swingValidDay(day)||day>=data.day||!(day===data.quality?.days?.at(-2)||ui.view===3&&day===ui.cwReview?.day))return
        ui.lastRead=v
        const parent=remember()
        parent.lastWeek=true
        return load(friday(day),v,parent)
      }
      if(a==='fcResults'){
        if(ui.view!==3)remember()
        reset(3)
        return render()
      }
      if(a==='fcOptions'){
        ui.fcOptions=!ui.fcOptions
        const options=body.querySelector('.fc-options'),button=body.querySelector('[data-a="fcOptions"]')
        if(!options||!button)return render(box.scrollTop)
        options.hidden=!ui.fcOptions
        button.setAttribute('aria-expanded',String(ui.fcOptions))
        button.querySelector('span').textContent=ui.fcOptions?'收起筛选':'分类筛选'
        button.focus({preventScroll:true})
        return
      }
      if(a==='fcPanel'){
        const prior=ui.fcPanel
        ui.fcPanel=prior===v?'':v
        if(v==='changes'){
          ui.fcUnread=false;ui.fcPublic=false
          if(!prior||prior==='changes')return fcSyncHome(body,ui,data)
        }
        return render(box.scrollTop)
      }
      if(a==='fcRead'||a==='fcUnread'||a==='fcPublic'){
        if(a==='fcPublic')ui.fcPublic=!ui.fcPublic
        else if(a==='fcUnread')ui.fcUnread=!ui.fcUnread
        else{
          const id=decodeURIComponent(v)
          if(ui.fcRead.has(id))ui.fcRead.delete(id)
          else ui.fcRead.add(id)
          if(ui.cw&&currentWeek()&&!ui.cw.off&&!ui.cw.change(data.day,r=>({...r,read:[...ui.fcRead].slice(-1000)})))toast('已看状态仅本页有效，浏览器未能保存')
        }
        fcSyncHome(body,ui,data)
        return
      }
    }
    if(data&&a.startsWith('rd')){
      const codes=ui.rdCodes||[]
      if(a==='rdStudy'){
        if(ui.view!==3){remember();reset(3)}
        ui.study=true;ui.ledger=ui.validation=false
        return render()
      }
      if(a==='rdReview'){
        const selected=v==='compare'?codes:ui.view===0?rdRows(ui,data,wdWeekPicks(ui,data)).map(r=>r.symbol):wdShortRows(ui,data).map(r=>r.symbol)
        if(!selected.length)return toast('当前没有可复核的股票')
        return rdReview(drawer('名单入选后表现',''),ctx,data,selected,v==='compare')
      }
      if(a==='rdCompare'){
        if(codes.length<2)return toast('勾选两到三家公司后即可对比')
        const node=drawer('同周对比',rdCompare(ui,data))
        node.closest('.sheet').classList.add('wp-wide')
        releaseSheet=deskCharts(node,data.model,series,ctx.ui?.mountStockChart,codes.map(symbol=>({symbol,path:[]})))
        return
      }
      if(a==='rdStock'&&codes.includes(v)){
        const y=$('#sheet-content').closest('.sheet').scrollTop
        close();openStock(v,null,null,{codes,reading:true,y});return
      }
      if(a==='rdBrief')return rdBrief(drawer('公开行情与核实问题',''),data,codes)
      if(a==='rdPick'&&data.stocks[v]){
        if(codes.length===3&&!codes.includes(v))return toast('最多对比三家，先移除一家')
        ui.rdCodes=codes.includes(v)?codes.filter(k=>k!==v):codes.concat(v)
      }else if(a==='rdClear')ui.rdCodes=[]
      else{
        if(a==='rdReset')rdChooseOrder(ui,'')
        else if(a==='rdClearFilters')Object.assign(ui,{rdCap:false,purpose:'',scKind:'',waveFilter:'',shortKeyword:''})
        else if(a==='rdCap')ui.rdCap=!ui.rdCap
        else return
        ui.shortPage=0;ui.shortScore=''
      }
      render(box.scrollTop)
      return
    }
    if(data&&typeof wdShortAction==='function'&&wdShortAction(a,v,{ui,s:data,go,render,box,body,changeLong,currentWeek,toast,remember,reset}))return
    else if(a==='prev'||a==='next')return load(reviewFriday(asOf,a==='prev'?-1:1))
    else if(a==='latest')return load(latest())
    else if(a==='coveredWeek'&&snapshot?.swing?.available_week)return load(snapshot.swing.available_week)
    else if(a==='retry'&&data?.planReady&&ui.reportError)return fetchReport(generation)
    else if(a==='retry'||a==='refresh')return load(asOf)
    else if(a==='close'){const dirty=!!$('#drawer [data-add]')||researchDirty;researchDirty=false;close();if(dirty)render(box.scrollTop);return}
    else if(a==='guide')return guide()
    else if(a==='preview')return preview(v)
    else if(!data)return
    else if(a==='category'){ui.mode=7;ui.category=v;ui.page=0;ui.scoreKey=''}
    else if(a==='parts'){ui.scoreKey=ui.scoreKey===v?'':v;y=box.scrollTop}
    else if(a==='moreCats'){ui.moreCats=!ui.moreCats;y=box.scrollTop}
    else if(a==='wpValidation'){
      if(ui.view!==3){remember();reset(3)}
      ui.ledger=ui.study=false;ui.validation=true
    }
    else if(a==='portfolio'&&currentWeek()){
      remember();reset(2);session.portfolioTab='risk'
    }
    else if(a==='wpLedger'){
      if(ui.view!==3){remember();reset(3)}
      ui.historyList=true;ui.study=ui.validation=false;ui.ledger=v==='1';ui.dynamic=false;ui.trendSymbol=''
    }
    else if(a==='wpStudy')return drawer('研究依据与反证',wdStudies())
    else if(a==='midStock'&&currentWeek()&&data.stocks[v]){
      close()
      return openStock(v,null,wmBoard(ui,data))
    }
    else if(a==='midRefresh'&&currentWeek()){
      const ticket=generation,b=body.querySelector('[data-a=midRefresh]')
      if(b){b.disabled=true;b.textContent='核对中…'}
      readTape(true).then(value=>{
        if(ticket!==generation||disposed)return
        if(b){b.disabled=false;b.textContent='核对日收'}
        if(!value?.tracking?.day)return toast('未取得新日线，已保留原行情')
        tape=ui.tape=value
        readLines(ticket,true)
        if(!ui.stock&&!ui.replay&&ui.view===0&&!$('#drawer').firstChild)render(box.scrollTop)
        toast(value.tracking.stale?'本地日线截至 '+value.tracking.day+'，请在数据页补齐行情':'日线已核对至 '+value.tracking.day)
      })
      return
    }
    else if(a==='wpTape')return drawer('盘后预警',wdTape(ui,data))
    else if(a==='wpSync'){
      const ticket=generation,node=drawer('盘后预警','正在检查收盘数据…')
      readTape(true).then(value=>{
        if(ticket!==generation||disposed)return
        if(value){tape=value;ui.tape=value;readLines(ticket,true)}
        if(node.isConnected)node.innerHTML=value?wdTape(ui,data):'本次核对失败，保留上次成功数据。'
        if(!ui.stock&&ui.view===0)render(box.scrollTop)
      })
      return
    }
    else if(a==='wpReplay'){
      const k=v||ui.stock
      if(!k){
        const node=drawer('按股票逐日复盘','<input class="select" id="wp-search" placeholder="股票代码或名称" aria-label="回放股票"><div id="wp-choices"></div>')
        const show=()=>{const q=node.querySelector('input').value.trim()
          const keys=q?Object.keys(data.stocks).filter(k=>k.includes(q)||data.stocks[k].name?.includes(q)).slice(0,20):[...new Set([...data.top,...data.priority.lists.run.slice(0,6)])]
          node.querySelector('#wp-choices').innerHTML=keys.map(key=>'<div class="mt">'+btn('wpReplay:'+key,esc(data.stocks[key].name)+' '+key,'','link')+'</div>').join('')||'暂无匹配股票'
        }
        node.querySelector('input').oninput=show;show();return
      }
      if(!data.stocks[k])return
      close()
      ui.replay=k
      ui.replayScroll=box.scrollTop
      render()
      main.focus({preventScroll:true})
      return
    }
    else if(a==='endReplay'){
      if(ui.replayAt?.fromList)ui.returnRepair=ui.replay
      ui.weeklyReplay=false;ui.replay='';ui.replayAt=null;y=ui.replayScroll||0
    }
    else if(a==='rules'){
      const old=ui.rules
      releaseSheet=wdEditRules(drawer('交易规则',''),old,next=>{
        close()
        ui.rules=next
        if(session.account)delete session.account.recap
        if(session.summary){
          session.summary.task=(session.summary.task||0)+1
          session.summary=null
          session.heldKeys=null
        }
        if(JSON.stringify(wdWindows(old))!==JSON.stringify(wdWindows(next))||JSON.stringify(old.advanced)!==JSON.stringify(next.advanced))recalculate()
        else render(box.scrollTop)
        toast(wdRulesNotice()||'交易规则已保存')
      })
      return
    }
    else if(a==='recap'){ui.recap=v;ui.original=false;y=box.scrollTop}
    else if(a==='recapHelp')return drawer('本周观察怎么选',wdRecapHelp())
    else if(a==='boards')return drawer('全部榜单',wdRecapBoards(data))
    else if(a==='picks'){reset(1,1);ui.showPicks=true}
    else if(a==='togglePicks'){ui.showPicks=!ui.showPicks;y=box.scrollTop}
    else if(a==='lookup'){
      if(ui.view!==1)remember()
      if(data.priority){
        if(ui.view!==1||ui.mode!==7)reset(1,7)
        ui.shortView='all';ui.purpose=ui.scKind='';ui.category='all';ui.sector='';ui.page=0;ui.keyword='';ui.allow=null;ui.preset='';ui.planNote='';ui.skipHot=false
      }else reset(1)
      render();$('#query')?.focus();return
    }
    else if(a==='mainDownload'){
      const pack=mlResearch(data,'all')
      drSaveFile(root.ownerDocument,'行业全榜-'+data.day,pack)
      return
    }
    else if(a==='mainPack'){
      const payload=mlResearch(data,v==null?null:Number(v),ui.mainStart)
      if(!payload.items.length)return toast('暂无可分享的行业线索')
      mlShare(drawer('交给外部研究', ''),payload)
      return
    }
    else if(['mainlines','mainOrder','mainAll','mainAge','mainPage','mainRow'].includes(a)){
      if(ui.mainDay!==data.day)Object.assign(ui,{mainDay:data.day,mainStart:'',mainQuery:'',mainPage:0,mainAge:0,mainRow:0,mainAll:false})
      if(a==='mainOrder')Object.assign(ui,{mainOrder:v,mainPage:0,mainAge:0,mainRow:0,mainQuery:'',mainAll:false})
      if(a==='mainPage')Object.assign(ui,{mainPage:+v,mainRow:0})
      if(a==='mainAge')Object.assign(ui,{mainAge:+v,mainPage:0,mainRow:0})
      if(a==='mainRow')ui.mainRow=+v
      if(a==='mainAll')ui.mainAll=!ui.mainAll
      const node=drawer('产业主线 · 哪些行业在走强？',wdMainlines(data,ui))
      node.closest('.sheet').classList.add('wp-wide','ml-wide')
      if(a==='mainRow'&&node.clientWidth<880)node.querySelector('[data-ml-detail]')?.scrollIntoView({block:'start'})
      const form=node.querySelector('[data-main-search]')
      if(form)form.onsubmit=e=>{e.preventDefault();ui.mainQuery=form.querySelector('input').value.trim();ui.mainPage=ui.mainRow=0;go('mainlines')}
      return
    }
    else if(['mainStock','mainStudy','mainCompare'].includes(a)){
      const g=data.quality?.directions?.[+v]
      if(!g)return
      const codes=(a==='mainCompare'||action.endsWith(':compare')?g.comparison:g.leaders).filter(k=>data.stocks[k])
      if(a!=='mainStock'){
        if(!ui.library||!data.insights||codes.length<2)return toast('同周研究资料不足')
        releaseSheet=drCompose(drawer('产业主线 · 同行深研',''),ctx,ui,data,codes[0],true,toast,close,codes.slice(1))
        return
      }
      const code=action.split(':')[2]
      if(!codes.includes(code))return
      const pos=$('#sheet-content').closest('.sheet').scrollTop
      close();openStock(code,null,null,{codes,name:g.name,y:pos});return
    }
    else if(a==='industryPeek'){
      const g=data.quality?.industries[+v]
      if(!g)return
      const groupY=Number($('#sheet-content')?.dataset.groupY)||0
      const node=drawer('行业共振',weeklyScreens(ui,data).groupDetail(g,true))
      node.closest('.sheet').classList.add('recap-wide')
      node.dataset.group=v
      node.closest('.sheet').scrollTop=groupY
      return
    }
    else if(a==='allIndustries'){ui.allIndustries=!ui.allIndustries;y=box.scrollTop}
    else if(a==='prefs')return wdPreferences(drawer('首页研究偏好',''),ui.preferences,data.stocks,savePreferences,data.shortlist?.picks)
    else if(a==='original'){
      ui.original=!ui.original
      if(ui.original){
        ui.fcOriginal={sortBy:ui.sortBy,rdMode:ui.rdMode,rdCap:ui.rdCap,fcSymbol:ui.fcSymbol}
        Object.assign(ui,{sortBy:'',rdMode:'base',rdCap:false,fcSymbol:''})
      }else if(ui.fcOriginal)Object.assign(ui,ui.fcOriginal)
      y=box.scrollTop
    }
    else if(a==='omit'&&data.stocks[v])return savePreferences({...ui.preferences,exclude:[...new Set([...ui.preferences.exclude,v])]})
    else if(a==='board'){remember();reset(1,7);ui.shortView='all';ui.category=v;ui.ord='score';ui.fromHome=true}
    else if(a==='sectors'){ui.sectors=!ui.sectors;y=box.scrollTop}
    else if(a==='sector'){ui.sector=decodeURIComponent(v);ui.page=0;ui.scoreKey=''}
    else if(a==='clearRank'){ui.sector='';ui.keyword='';ui.skipHot=false;ui.allow=null;ui.page=0;ui.planNote='';ui.preset=''}
    else if(a==='position'){session.selected=v;reset(2)}
    else if(a==='rt'){
      if(ui.view!==1)remember()
      if(+v===7&&data.priority&&tabState.get(1)?.state.mode===7)return restorePage(tabState.get(1))
      reset(1,+v===7&&!data.priority?0:+v)
    }
    else if(a==='qsHome'){reset(1,4);ui.qSector=true}
    else if(a==='quality'){reset(1,6);ui.filter=v;if(v==='near')ui.ord='gap'}
    else if(a==='qwatch'){ui.qWatch=!ui.qWatch;ui.page=0}
    else if(a==='qhelp')return drawer('综合研究分与趋势指标',wdQualityRules())
    else if(a==='qtrail'||a==='blind')return qualityReview(a==='qtrail'?v:null)
    else if(a==='qs'){ui.qSector=v==='quality';ui.group=0}
    else if(a==='qgroup'){
      const pos=$('.wq-industries').scrollTop
      ui.group=+v
      render(box.scrollTop)
      $('.wq-industries').scrollTop=pos
      return
    }
    else if(a==='qclear'){ui.industry='';ui.page=0}
    else if(a==='qindustry'){
      const group=data.quality.industries[ui.group]
      reset(1,6);ui.industry=group.name;ui.filter='all'
    }
    else if(a==='beyond'||a==='clue'){
      if(a==='beyond'){reset(1,1);ui.outside=true}
      ui.clue=v==='all'||v===ui.clue?'':v
      ui.page=0
    }
    else if(a==='outside'){ui.outside=!ui.outside;ui.page=0}
    else if(a==='ind'){reset(1,4);ui.sec=+v}
    else if(a==='booktab'){
      if(+v===0)session.portfolioTab='hold'
      if(+v===1){ui.followScope='all';ui.followPage=0}
      reset(2,0,+v)
    }
    else if(a==='past'&&swingCode(v)){reset(3);ui.trendSymbol=v}
    else if(a==='mov'){reset(3);ui.dynamic=true}
    else if(a==='more'){ui.more=!ui.more;y=box.scrollTop}
    else if(a==='market')return drawer('大盘与开仓条件',
      (typeof ltMarket==='function'?'<div data-lt-market>'+ltMarket(data)+'</div>'+btn('lineBoard','查看产业主线','grid','link'):'')+
      swingMarket(data.market,ui.rules)+
      (typeof fcMarketExplanation==='function'?fcMarketExplanation(ui,data):'<p class="hint gap">'+esc(data.market.reason||'指数资料不足。')+'</p>'))
    else if(a==='stk'||a==='peek'){
      const fromGroup=$('#sheet-content')?.dataset.group
      close()
      openStock(v)
      if(fromGroup!=null&&ui.stock){
        tabState.get(ui.view).group=fromGroup
        ui.origin='本周方向 · '+data.quality.industries[+fromGroup].name
        render()
      }
      return
    }
    else if(a==='quote')return preview(ui.stock)
    else if(a==='export'){
      if(!ui.stock&&ui.mode===4&&!ui.qSector&&!data.sec[ui.sec])return toast('当前没有可导出的行业')
      return exportPublic()
    }
    else if(a==='edit')return edit(v)
    else if(a==='watch'){
      if(ui.watches.has(v))ui.watches.delete(v)
      else ui.watches.add(v)
      if(session.account?.recap)delete session.account.recap.checks
      y=box.scrollTop
      toast(ui.watches.has(v)?'已加入本页研究清单':'已移出研究清单')
    }
    else if(a==='event'){
      if(research.add(data.sec[ui.sec].event))toast('已保存到持仓与决策 → 研究清单')
      else toast('该事件已在研究清单中')
    }
    else if(a==='apply')return apply()
    else if(a==='clear'||a==='reset'){
      ++planToken
      Object.assign(ui,{allow:null,preset:'',planNote:'',page:0})
      if(a==='reset'){ui.keyword='';ui.filter='all';ui.industry='';ui.clue='';ui.outside=false}
    }
    else if(a==='filter'){
      ui.filter=v;ui.page=0
      if(ui.mode===6&&v==='near')ui.ord='gap'
      if(v==='personal'){ui.clue='';ui.outside=false}
    }
    else if(a==='pg'){ui.page=+v;y=box.scrollTop}
    else if(a==='track'){ui.live=!ui.live;y=box.scrollTop}
    else if(a==='period'){ui.period=+v;y=box.scrollTop}
    else if(a==='switch'||a==='vwPick'){
      if(ui.source.length<2)return
      const {source,stock}=ui
      const index=a==='vwPick'?source.indexOf(v):(source.indexOf(stock)+source.length+Number(v))%source.length
      if(index<0)return
      ui.stock=source[index]
      if(ui.cw)cwOpened(ui,data,ui.stock)
      const parent=tabState.get(ui.view)
      if(ui.view===0&&parent&&source.includes(parent.state.fcSymbol))parent.state.fcSymbol=ui.stock
      if(ui.moveGroup){
        const page=parent
        if(page){
          // A filtered review list is scoped to the originating page.
          if(source.length>10)page.state.midPage=Math.floor(index/10)
          page.state.lastRead=ui.stock
        }
      }
      if(pages.has(active))pages.get(active).stock=ui.stock
      y=box.scrollTop
    }
    else if(a==='back'){
      if(active&&history.state?.desk===active){history.back();return}
      if(tabState.has(ui.view))return restorePage(tabState.get(ui.view))
      ui.stock='';y=returnY
    }
    else return
    render(y)
    // Replay and switching replace the focused control. Keep keyboard events in this shadow root.
    if(a==='endReplay'||a==='switch'||a==='vwPick')main.focus({preventScroll:true})
    if(sectorY&&$('.wp-sectors'))$('.wp-sectors').scrollTop=sectorY
  }
  const request=(key,date)=>ctx.api.extensionRequest('research.weekly-desk',key+'?as_of='+date+(key==='swing'?'&include_context=true':''),{timeoutMs:120000})
  async function getSnapshot(date){
    const d=reviewFriday(date||cutoff())
    if(snapshot&&asOf===d)return snapshot
    const value=decodeSnapshot(await request('discover',d),d)
    if(!swingValidDay(value.day))throw Error('缺少行情日期')
    return value
  }
  async function fetchReport(week){
    const token=++reportToken
    const current=()=>week===generation&&token===reportToken
    try{
      const candidate=await request('changes',asOf)
      if(!current())return
      checkReport(candidate,snapshot.day)
      const prices=new Map(snapshot.stocks.map(r=>[r.symbol,r.close]))
      if(candidate.previous_market?.day>=snapshot.day||candidate.events.some(e=>!e.then?.n||e.stocks.length>e.then.n||
        (!e.age&&e.stocks.some(r=>!prices.has(r.symbol)||Math.abs(prices.get(r.symbol)-r.close)>.005))))
        throw Error('行业统计不一致')
      report=candidate
      ui.reportError=false
    }catch{
      if(!current())return
      report=null
      ui.reportError=true
    }
    if(!data)return
    const previous=data
    data=researchData()
    // A late sector report enriches the next route but must not detach visible
    // recap rows, native charts, open forms or their scroll anchors.
    if(previous.shortlist)data.shortlist=previous.shortlist
    data.lifeRequests=previous.lifeRequests
    data.waves=previous.waves;data.waveError=previous.waveError;data.drCalendar=previous.drCalendar
    ui.reportError=!data.leadReady
    // Reuse the pending ranking request on the new view object. Its previous
    // callback is stale even when the same stock and chart are still visible.
    if((ui.view===0&&data.priority)||ui.view>=2||ui.stock||ui.replay||$('#drawer').firstChild){
      bindShortlist()
      return controlsForWeek()
    }
    const field=root.activeElement
    const typing=['query','ws-query'].includes(field?.id)
    const cursor=typing?field.selectionStart:0
    render(box.scrollTop)
    const activeField=typing&&$('#'+field.id)
    if(activeField){
      activeField.focus({preventScroll:true})
      activeField.setSelectionRange(cursor,cursor)
    }
  }
  function researchData(){
    const result=wdPlanSnapshot(deskSnapshot(snapshot,board,report,ui.reportError),
      observations,wdWindows(ui.rules),snapshot.swing.source_id)
    result.source_id=snapshot.swing.source_id
    Object.assign(result,lineData)
    if(insights&&result.quality){
      result.insights=insights
      result.priority=wdPools(result)
    }else if(ui.mode===7)ui.mode=0
    return result
  }
  async function readInsights(){
    if(!snapshot?.evidence_version)return null
    const {weights,volume,daily_move,weekly_move}=wdOptions(ui.rules)
    const base=snapshot
    try{
      const reply=await ctx.api.extensionRequest('research.weekly-desk','insights?as_of='+asOf,{
        method:'POST',timeoutMs:120000,quiet:true,body:JSON.stringify({weights,volume,daily_move,weekly_move})})
      return wdCheckInsights(reply,base)
    }catch{return null}
  }
  function readTape(sync=false){
    if(!snapshot?.evidence_version||!currentWeek())return Promise.resolve(null)
    return ctx.api.extensionRequest('research.weekly-desk','after-close',{method:sync?'POST':'GET',quiet:true,timeoutMs:120000}).catch(()=>({error:'状态读取失败',stale:true}))
  }
  function readPlans(){
    const params=Object.entries(wdWindows(ui.rules)).map(([k,v])=>'&'+k+'='+v).join('')
    return request('plans',asOf+params).catch(()=>null)
  }
  async function recalculate(){
    const waves=data?.waves,calendar=data?.drCalendar,priorSource=data?.source_id
    // No new price or industry scan for a preference change. Hide previous
    // suggestions until the server has confirmed the new windows and source.
    const token=generation
    data=null
    clearPage()
    body.innerHTML='<div class="hint" role="status">正在按新规则复核周线…</div>'
    const settings=++evidenceToken
    const [reply,study]=await Promise.all([readPlans(),readInsights()])
    if(token!==generation||settings!==evidenceToken)return
    insights=study
    observations=reply
    data=researchData()
    if(waves)data.waves=waves
    if(data?.source_id===priorSource&&calendar)data.drCalendar=calendar
    render()
  }
  function readLines(token,refresh=false){
    if(typeof ltLoad!=='function'||!viewer||!data?.priority)return
    const sink=lineData,source=data.source_id,day=data.day,requestId=++lineRefresh
    for(const field of refresh?['lines']:['cycle','lines']){
      const superseded=()=>field==='lines'&&requestId!==lineRefresh
      const busy=field+'Loading',error=field+'Error'
      sink[busy]=data[busy]=true
      ltLoad(ctx,asOf,source,field,field==='lines'&&!!currentWeek()).then(value=>{
        if(superseded())return
        if(value.day!==day)throw Error('周收已变化')
        if(refresh&&sink.lines?.pulse?.follow&&(!value.pulse?.follow||value.pulse.follow<sink.lines.pulse.follow))
          throw Error('盘后行情待补')
        sink[error]=''
        sink[field]=value
      }).catch(()=>{
        if(superseded())return
        sink[error]=(field==='cycle'?'大周期':'产业主线')+'资料未取得，请重新扫描'
      }).finally(()=>{
        if(superseded())return
        sink[busy]=false
        if(disposed||token!==generation||sink!==lineData||data?.source_id!==source||data.day!==day)return
        Object.assign(data,sink)
        if(ui.replay)return
        if(typeof lcUpdate==='function')lcUpdate(root,data,ui)
        if(field==='lines'&&typeof leaderTrailUpdate==='function')leaderTrailUpdate(root,data,ui)
        if(ui.stock)return
        ltPartial(root,ui,data,field)
        if(field==='lines'&&ui.view===0){
          if(ui.lineView){
            ltRestore(ui,data)
            if(body.querySelector('[data-line-wait]'))render(box.scrollTop)
          }else{
            const home=body.querySelector('[data-wf-wait]')||
              (refresh&&!ui.pcMode&&!wmShowing(ui,data)&&body.querySelector('[data-short-home]:not(.wm-board)'))
            if(home&&data.shortlist){
              home.outerHTML=wdHomeTable(ui,data)
              miniCharts()
            }
            fcSyncHome(body,ui,data)
          }
        }
      })
    }
  }
  async function load(date,symbol,parent,resume){
    const tracked=ui.lineView&&ui.view===0&&!symbol&&!resume&&!ui.replay?
      {lineView:true,lineGroup:ui.lineGroup,lineDay:ui.lineDay,lineNow:ui.lineNow,fcSymbol:ui.fcSymbol,fcBars:ui.fcBars}:null
    lineData={}
    ui.dg=null
    ui.rdCodes=[]
    ui.fcMid=null
    ui.fcRead?.clear()
    ui.cwFilter='all';ui.cwQuery='';ui.cwDay='';ui.cwLots=false;ui.cwLedger=null;ui.cwReview=null
    session.account=null
    session.heldKeys=session.summary=null
    session.portfolioTab='hold'
    const token=++generation
    tabState.clear();pages.clear();active=0
    reset(ui.view,ui.mode,ui.sub)
    if(tracked)Object.assign(ui,tracked)
    asOf=date&&date<=latest()?reviewFriday(date):latest()
    tape=insights=snapshot=board=report=observations=data=weekError=null
    ui.reportError=false
    series.clear()
    render()
    try{
      const snap=await getSnapshot(asOf)
      if(token!==generation)return
      snapshot=snap
      if(!snap.swing?.ready)throw Error(snap.swing?.reason||'历史成分、市值或行情不足')
      render()
      fetchReport(token)
      const [ranked,extra,study,after,library]=await Promise.all([request('swing',asOf),readPlans(),readInsights(),readTape(),
        ui.library?drReadServer(ctx,snap,asOf,()=>!disposed&&token===generation).catch(()=>null):null])
      if(token!==generation)return
      if(ui.library)try{ui.library.sync(library)}catch{ui.library.sync(null)}
      insights=study;tape=after
      if(ui.view===1&&ui.mode===0&&insights)ui.mode=7
      board=ranked
      observations=extra
      if(!board.ready)throw Error(board.reason||'历史名次不可用')
      if(!snap.swing.source_id||board.source_id!==snap.swing.source_id||board.day!==snap.day)
        throw Error('行情已更新，请重新扫描')
      data=researchData()
      if(viewer&&data.priority&&typeof dgSession==='function'){
        const live=()=>!disposed&&token===generation&&data?.source_id===snap.swing.source_id&&data.day===snap.day
        ui.dg=dgSession(ctx,data,asOf,live)
      }
      readLines(token)
      if(ui.cw&&currentWeek())ui.fcRead=new Set(ui.cw.week(data.day).read)
      if(currentWeek()&&data.priority&&(ui.library?.state.records.length||ui.dgBook?.latest(data.day).length)){
        request('research-calendar',asOf).then(r=>{
          if(disposed||token!==generation||!data||r.meta?.day!==data.day||r.meta?.source_id!==data.source_id)return
          data.drCalendar=r
          if(ui.dg)dgRefresh(body,ui,data)
          const node=body.querySelector('[data-dr-notices]')
          if(node)node.innerHTML=drNotices(ui.library,data)
        }).catch(()=>{if(token===generation&&data)data.drCalendar={coverage:{reports:'missing'}}})
      }
      if(workbench&&data.priority){
        request('waves',asOf).then(w=>{
          if(token!==generation||disposed||!data)return
          if(w?.meta?.source_id!==data.source_id||w.meta.day!==data.day||!w.rows||!w.ends?.length)throw Error()
          data.waves=w
          if(ui.cw&&currentWeek()&&w.ends.length>=5&&w.ends.at(-1)===data.day)ui.cw.expire(w.ends.at(-5))
        }).catch(()=>{if(token===generation&&data)data.waveError=true}).finally(()=>{
          if(token!==generation||disposed||!data||ui.replay)return
          refreshRounds()
          refreshCarry()
          if(ui.view===0&&!ui.stock){
            fcSyncHome(body,ui,data)
            focusDesk?.sync()
            return
          }
          if(ui.stock){
            const shift=body.querySelector('[data-shift-for]')
            if(shift?.dataset.shiftFor===ui.stock)shift.innerHTML=wdShiftDetail(data,ui.stock)
            const node=body.querySelector('.wb-proof')
            if(node){
              const section=doc.createElement('div')
              section.innerHTML=wdWaveDetail(ui,data,ui.stock,viewer)
              node.replaceWith(section.querySelector('.wb-proof'))
            }
            return
          }
          if(ui.purpose&&ui.view===1&&ui.mode===7&&root.activeElement?.id==='ws-query'&&$('#ws-results')){
            $('#ws-results').innerHTML=weeklyScreens(ui,data).results()
            wdShortFollow(body,ui)
            miniCharts()
          }else if(!$('.sheet')&&(ui.view===1&&ui.mode===7&&ui.shortView!=='all'&&root.activeElement?.id!=='ws-query'||ui.view===2&&ui.sub===1))render(box.scrollTop)
        })
      }
      if(ui.dg)dgWarm(ui.dg,()=>{
        dgRefresh(body,ui,data)
        if(ui.dg.peek('radar')&&ui.view===0&&!ui.stock&&!ui.replay)fcSyncHome(body,ui,data)
      })
      if(currentWeek()&&ctx.api.watchlistGroups){
        longTerm.refresh().then(()=>{if(token===generation)syncFollow()},()=>{})
      }
      if(currentWeek()&&ui.view===0&&!symbol&&!resume&&ctx.api.lotsList){
        let show=false
        try{show=win.sessionStorage.getItem('weekly-desk.show-lots')==='1'}catch{}
        if(show){
          ui.cwLots=true
          const original=data
          ctx.api.lotsList().then(({lots})=>{
            if(token!==generation||ui.view!==0||ui.stock||session.account||!currentWeek()||original.day!==data?.day)return
            const {rows,later,undated,empty}=wdCombineLots(snapshot,lots,false)
            session.summary=wdBookSummary(rows,false,!!(later||undated||empty))
            session.heldKeys=rows.map(r=>r.symbol)
            if(typeof wdPortfolioRefresh==='function'){
              const before=session.summary
              wdPortfolioRefresh(ctx.api,session,data,ui.rules,tape).then(ok=>{
                if(ok&&!disposed&&before===session.summary&&token===generation&&ui.view===0&&!ui.stock&&!ui.replay&&!$('.sheet'))render(box.scrollTop)
              }).catch(()=>{})
            }
            if(!$('.sheet'))render(box.scrollTop)
          }).catch(()=>{if(token===generation)toast('暂时无法读取登记持仓，请到持仓页刷新')}).finally(()=>{
            if(token!==generation)return
            ui.cwLots=false
            if(ui.cw&&data)cwCaptureVisible(body,ui,data)
          })
        }
      }
      if(report&&!data.leadReady)ui.reportError=true
      if(resume)return restorePage(resume)
      render()
      if(symbol){
        if(data.stocks[symbol])openStock(symbol,parent)
        else toast('该股不在当周可用成分中')
      }
    }catch(e){
      if(token!==generation)return
      weekError=e?.message||'加载失败，请核对行情'
      render()
    }
  }
  root.addEventListener('input',e=>{
    if(e.target.id!=='wm-find'||!data||!$('#wm-results'))return
    ui.midSearch=e.target.value;ui.midPage=0
    $('#wm-results').innerHTML=wmTable(ui,data,wmBoard(ui,data),weeklyScreens(ui,data).spark)
    if(viewer)miniCharts()
  })
  root.addEventListener('click',e=>{
    if(e.target.classList.contains('overlay'))return go('close')
    const el=e.target.closest('[data-a]')
    if(el?.dataset.fcIndustry!=null&&data){
      const index=+el.dataset.fcIndustry
      Object.assign(ui,{mainDay:data.day,mainOrder:'weekly',mainPage:Math.floor(index/8),mainRow:index%8,mainQuery:'',mainAge:0,mainAll:false,mainStart:''})
    }
    if(el?.dataset.fcStock&&focusDesk&&ui.fcSymbol!==el.dataset.fcStock&&focusDesk.select(el.dataset.fcStock)){
      if(ui.cw)cwOpened(ui,data,el.dataset.fcStock)
      el.focus({preventScroll:true})
      return
    }
    if(el)go(el.dataset.a,el.dataset.source)
  })
  root.addEventListener('keydown',e=>{
    if(e.target.closest('dialog,.dx-search'))return
    if(e.key==='Escape'&&$('.sheet')){go('close');return}
    if(e.defaultPrevented||e.altKey||e.metaKey||e.ctrlKey||e.target.closest('input,select,textarea,.sheet,[contenteditable],slot'))return
    if(focusDesk&&['ArrowUp','ArrowDown'].includes(e.key)&&focusDesk.move(e.key==='ArrowUp'?-1:1)){
      if(ui.cw)cwOpened(ui,data,ui.fcSymbol)
      e.preventDefault()
      e.stopPropagation()
      return
    }
    if(e.key==='Enter'&&e.target.matches('article[data-a],tr[data-a],.wq-row[data-a],.wb-row[data-a],.ws-row[data-a],.recap-row[data-a]'))go(e.target.dataset.a,e.target.dataset.source)
    else if(ui.replay){if(e.key==='Escape')go('endReplay');else return}
    else if(!ui.stock)return
    else if(e.key==='Escape')go('back')
    else if(['ArrowDown','ArrowUp','ArrowLeft','ArrowRight'].includes(e.key))go('switch:'+(['ArrowDown','ArrowRight'].includes(e.key)?1:-1))
    else return
    e.preventDefault()
    e.stopPropagation()
  })
  root.addEventListener('change',e=>{
    if(e.target.hasAttribute('data-line-day'))return go('lineDate:'+e.target.value)
    if(e.target.hasAttribute('data-line-sort'))return go('lineSort:'+e.target.value)
    if(e.target.hasAttribute('data-pc-page')&&ui.pcMode)return go('pcPage:'+e.target.value)
    if(e.target.hasAttribute('data-ml-start')){
      const i=Number(e.target.dataset.mlStart),g=data?.quality?.directions?.[i]
      if(!g?.cohorts?.some(x=>x.day===e.target.value))return
      ui.mainStart=e.target.value
      e.target.closest('[data-ml-cohort]').outerHTML=mlCohort(g,i,ui.mainStart)
      $('[data-ml-start]')?.focus({preventScroll:true})
      return
    }
    if(e.target.id==='wm-kind'){
      ui.midKind=e.target.value;ui.midPage=0
      return render(box.scrollTop)
    }
    if(e.target===input){
      if(input.value&&input.value!==asOf)return load(input.value)
      return controls()
    }
    if(e.target.id==='wp-size'){
      const n=e.target.valueAsNumber
      if(!Number.isSafeInteger(n)||n<=0){e.target.value=ui.size;return}
      ui.size=n;ui.page=0
      try{localStorage.setItem('weekly-desk.rank-size',String(n))}catch{}
      render();return
    }
    if(e.target.id==='wp-skip'){ui.skipHot=e.target.checked;ui.page=0;render();return}
    if(e.target.id==='industry'){ui.industry=e.target.value;ui.page=0;render()}
    if(e.target.id==='wick'){ui.wick=e.target.value;ui.page=0;render()}
    if(e.target.id==='sort'){ui.ord=e.target.value;ui.page=0;render()}
    if(e.target.id==='preset'){
      ++planToken
      ui.advanced=true;ui.preset=e.target.value;ui.allow=null;ui.page=0;ui.planNote=''
      render()
    }
  })
  root.addEventListener('input',e=>{
    if(e.target.id!=='query')return
    ui.keyword=e.target.value.trim()
    ui.page=0
    $('#results').innerHTML=weeklyScreens(ui,data).results()
    miniCharts()
  })
  if(ctx.api.screenerStrategies)ctx.api.screenerStrategies('stock','1d').then(r=>{
    if(disposed)return
    ui.plans=r.presets.filter(p=>!p.research_only&&!p.library?.archived&&p.asset_types?.includes('stock')&&p.timeframes?.includes('1d'))
    if($('#preset'))for(const p of ui.plans){
      const option=doc.createElement('option');option.value=p.id;option.textContent=p.name;$('#preset').append(option)
    }
  }).catch(()=>{ui.planNote='策略库不可用，仍可查看周线原名单。'})
  load(asOf)
  return ()=>{
    session.account=null
    disposed=true
    win.removeEventListener('popstate',pop)
    win.removeEventListener('storage',syncCarry)
    doc.removeEventListener('visibilitychange',markVisible)
    ++generation
    ++planToken
    clearTimeout(timer)
    clearPage()
    close()
    research.dispose()
    journal.dispose()
    series.clear()
    box.remove()
  }
}
weeklyDeskPack.routes[0].mount=mountDesk

// Old bookmarks have no page or navigation entry of their own.
weeklyDeskPack.routes.push({
  id:'weekly-desk-classic',path:'/weekly-desk-classic',
  mount(el){el.ownerDocument.defaultView.location.replace('/weekly-desk')}
})
