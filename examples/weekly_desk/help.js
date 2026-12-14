// Keep the explanation beside its trigger so it follows the current week and stock.
function deskHelp(id,label,...lines){
  return `<button type="button" class="help" data-help="${id}" aria-label="${esc(label)}说明" data-lines="${esc(JSON.stringify(lines.filter(Boolean)))}"><svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="10" cy="10" r="8"/><path d="M7.6 7.5a2.4 2.4 0 1 1 3.5 2.1Q10 10.2 10 11.5M10 14h.01"/></svg></button>`
}

function deskIndustryHelp(event,title='行业机会'){
  const route=event?.route==='reclaim'?'收复':'突破'
  const count=event?.stocks.length,total=event?.then.n
  return deskHelp('industry',title,
    event?.age?'复核往期信号，看原名单里还有谁站得稳。':'找出同一周内集体走强的行业。',
    event&&`${event.industry}（${event.day}）共 ${total} 只，${count} 只${route}，占 ${(100*count/total).toFixed(1)}%。`,
    '同一申万三级行业至少 3 只且占比达到 25%，前 4 周都没达到这一门槛，才算新机会。突破和收复分开统计。',
    event?.age?'上面是触发当周的数字。点行业看原名单截至所选周的表现，'+(event.route==='trend'?'突破看十周线。':'收复看二十四周线。'):
      '同周先看占比，再看只数。点行业对比同行，点同行标题旁的问号看触发条件。')
}
function deskPeerHelp(event){
  const trend=event.route==='trend'
  return deskHelp('peers','同行比较',
    trend?'对比突破前高的同行，谁强得更久？':'哪些股票放量收回了二十四周线？',
    trend?'近 13 周涨幅排在市场前 10% 左右，十周线高于上行的二十周线，周收盘站上十周线并超过此前 4 周最高价。':
      '此前连续 12 周收在二十四周线下，本周收回，日均量至少为前 10 周均值的 1.5 倍。剔除 13 周前已触发的股票。',
    event.age?`按触发时的原名单跟踪，涨跌从当时周收盘算起。${trend?'连续两周收在十周线下':'周收盘跌破二十四周线'}记为失守，重新站上记为修复。`:
      trend?'红格越多，近 13 周里涨幅排名进入市场前 20% 的次数越多。名次是全市场趋势池排名。':
        '量比越高，成交量放大越多。收复单独观察，不直接进入精选。',
    '点股票看大图，用 ↑ ↓ 对比这组同行。')
}

function bindDeskHelp(root,box){
  const doc=box.ownerDocument,win=doc.defaultView
  const tip=doc.createElement('div')
  tip.id='desk-tip'
  tip.setAttribute('role','tooltip')
  tip.setAttribute('popover','manual')
  tip.hidden=true
  root.querySelector('.page').append(tip)
  let active,pinned,timer
  function close(){
    win.clearTimeout(timer)
    if(!active)return
    if(tip.isConnected)tip.hidePopover?.()
    tip.hidden=true
    active.classList.remove('showing')
    active.removeAttribute('aria-describedby')
    active=null
    pinned=false
  }
  function open(button){
    win.clearTimeout(timer)
    if(active===button)return
    close()
    active=button
    active.classList.add('showing')
    tip.replaceChildren(...JSON.parse(button.dataset.lines).map(text=>{
      const line=doc.createElement('p')
      line.textContent=text
      return line
    }))
    active.setAttribute('aria-describedby',tip.id)
    tip.hidden=false
    tip.showPopover?.()
    const rect=button.getBoundingClientRect()
    const left=Math.max(8,Math.min(rect.left-12,win.innerWidth-tip.offsetWidth-8))
    const below=win.innerHeight-rect.bottom
    const top=below>=tip.offsetHeight+14||below>rect.top?rect.bottom+6:rect.top-tip.offsetHeight-6
    tip.style.left=left+'px'
    tip.style.top=Math.max(8,Math.min(top,win.innerHeight-tip.offsetHeight-8))+'px'
  }
  const listeners=new win.AbortController()
  function on(el,type,fn,capture=false){
    el.addEventListener(type,fn,{capture,signal:listeners.signal})
  }
  on(root,'pointerover',e=>{
    if(e.pointerType==='touch')return
    const button=e.target.closest('[data-help]')
    if(button)open(button)
    else if(tip.contains(e.target))win.clearTimeout(timer)
  })
  on(root,'pointerout',e=>{
    if(!active||pinned||e.pointerType==='touch')return
    if(active.contains(e.target)||tip.contains(e.target)){
      win.clearTimeout(timer)
      timer=win.setTimeout(close,150)
    }
  })
  on(root,'focusin',e=>{if(e.target.matches('[data-help]'))open(e.target)})
  on(root,'focusout',e=>{if(e.target===active)close()})
  on(root,'click',e=>{
    const button=e.target.closest('[data-help]')
    if(!button)return
    if(active===button&&pinned)close()
    else{open(button);pinned=true}
  })
  on(doc,'pointerdown',e=>{
    if(active&&!e.composedPath().includes(active)&&!e.composedPath().includes(tip))close()
  },true)
  on(doc,'keydown',e=>{
    if(e.key==='Escape'&&active?.isConnected){
      close()
      e.preventDefault()
      e.stopPropagation()
    }
  },true)
  on(box,'scroll',close)
  on(win,'resize',close)
  return {close,dispose(){close();listeners.abort()}}
}
