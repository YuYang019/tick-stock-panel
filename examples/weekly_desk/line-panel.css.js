const wdLineStyle=`
.lt-nav{gap:6px}
.lt-nav button{min-height:28px;font-size:12px;white-space:normal}
.lt-nav button[aria-pressed=true]{background:var(--tint);color:var(--blue)}
.fc-strip [data-lt-board]>b{white-space:normal}
.fc-tile [data-lt-cycle]:not(:empty){display:block;color:var(--blue);font-size:12px}
.fc-tile [data-lt-cycle]:empty{display:none}
.lt-banner,.lt-strip,.lt-tools,.lt-end,.lt-absent{padding:9px var(--fc-pad);gap:7px 12px;font-size:13px}
.lt-banner{background:var(--tint);border-top:var(--sep);color:var(--mut)}
.lt-banner .link,.lt-tools .link,.lt-strip .link,.lt-end .link{font-size:12px}
.lt-banner [data-a=lineArchiveList]{font-weight:600;color:var(--blue);font-size:14px}
.lt-banner select,.lt-tools select{min-width:0;max-width:100%;padding:4px 6px;font-size:12px;height:31px}
.lt-banner>div,.lt-tools>div{max-width:100%;min-width:0;gap:5px}
.lt-absent,.lt-strip{border-top:var(--sep)}
.lt-strip>span{min-width:0;display:inline-flex;gap:6px;align-items:center;flex-wrap:wrap}
.lt-tools{padding:7px 10px}
.lt-tools .ch{min-height:30px;font-size:12px}
.wd5 .fc-list .lt-row,[data-line-list] .fc-label{grid-template-columns:minmax(83px,1.15fr) minmax(66px,1.1fr) minmax(63px,0.8fr) 74px 58px;gap:7px;padding-inline:10px}
.lt-head .lt-note{font-size:13px;gap:8px;color:var(--mut);margin-top:9px}
.lt-head .lt-note>span{flex:1 1 170px}
.lt-condition{font-size:12px}
.lt-end{border-top:var(--sep)}
.lt-group{width:100%;min-height:43px;border-bottom:var(--sep);padding:9px;gap:8px;text-align:left;white-space:normal}
.lt-group b{min-width:0;overflow-wrap:anywhere}
.lt-group small{margin-left:auto}
.lt-steps{padding:13px 0 12px 7px}
.lt-step{padding:0 0 17px 19px;border-left:1px solid var(--bd);position:relative}
.lt-step>.row{gap:5px;min-height:25px;margin-bottom:5px}
.lt-step:before{content:"";position:absolute;top:9px;left:-5px;border-radius:50%;width:9px;height:9px;background:var(--dim);outline:4px solid var(--bg)}
.lt-step:first-child:before{background:var(--action)}
.lt-step time{font:12px var(--mono);color:var(--mut)}
.lt-step b{font-size:14px}
.lt-step p{line-height:1.65;margin-top:4px}
.lt-step .link{font-size:12px}
@container(max-width:980px){
 .lt-tools{gap:5px}.lt-tools .ch{padding:4px 7px}
 .lt-head .lt-note>span{flex-basis:100%}
}
@container(max-width:530px){
 .lt-banner{padding:9px 11px;font-size:12px}
 .lt-banner>div{width:100%;justify-content:space-between}
 .lt-banner>div>span{flex:1 1 122px}
 .lt-tools>div{flex:1 1 190px}
 .wd5 .fc-list .lt-row,[data-line-list] .fc-label{grid-template-columns:minmax(72px,1fr) minmax(54px,1fr) 62px 66px 54px;gap:4px;padding-inline:8px}
 .wd5 .fc-list .lt-row>.fc-mini,[data-line-list] .fc-label>span:nth-child(2){display:block}
 .lt-row .fc-mobile-info{display:flex;color:var(--mut);line-height:1.65}
 .lt-nav{width:100%}
}
@container(max-width:370px){
 .wd5 .fc-list .lt-row>.fc-mini,[data-line-list] .fc-label>span:nth-child(2){display:none}
 .wd5 .fc-list .lt-row,[data-line-list] .fc-label{grid-template-columns:minmax(62px,1fr) 57px 62px 52px;gap:3px;padding-inline:6px}
 .lt-row .fc-quote{font-size:12px}
 .lt-row .fc-buttons{gap:1px}
}
`
