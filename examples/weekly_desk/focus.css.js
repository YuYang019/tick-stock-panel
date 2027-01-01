// Layout only. The host owns chart colours, fonts, popups and light/dark tokens.
const fcCss=`
.wd5{--fc-pad:15px}
.sc-brief{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:4px 16px;padding:7px var(--fc-pad);background:var(--tint);border-top:var(--sep);font-size:13px}
.sc-brief .flex{gap:5px 12px}
.sc-brief button{color:var(--blue);min-height:30px;font-size:13px;font-weight:500;white-space:normal}
.sc-brief button:hover{text-decoration:underline}
.sc-brief small{color:var(--mut)}
.sc-name{padding:3px 8px;background:var(--bg);border:var(--sep);border-radius:5px}
.sc-check{display:inline-grid;place-items:center;box-sizing:border-box;width:15px;height:15px;border:1px solid currentColor;border-radius:3px;flex:none}
[aria-pressed=true]>.sc-check{color:var(--blue)}
.sc-filter{display:flex;flex-direction:column;gap:6px;padding:9px 15px;border-top:var(--sep)}
.sc-line,.sc-buttons{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.sc-line>span{font-size:12px;margin-right:6px;color:var(--mut)}
.sc-buttons button{font-size:13px;line-height:1.5;padding:6px 12px;min-height:32px;border-radius:6px;border:var(--sep);color:var(--ink)}
.sc-buttons button:hover,.sc-buttons [aria-pressed=true]{color:var(--blue);background:var(--tint);border-color:var(--blue)}
.sc-buttons [aria-pressed=true]{font-weight:600}
.sc-options button{font-size:12px;padding:4px 10px;background:var(--canvas);border-color:transparent}
.sc-options{margin-left:72px}
.sc-note{font-size:12px;line-height:1.65;color:var(--mut);padding:8px 15px;border-top:var(--sep);background:var(--tint)}
.sc-buttons button:focus-visible,.sc-brief button:focus-visible{outline:2px solid var(--blue);outline-offset:1px}
.fc-list .fc-name .sc-transition{color:var(--blue);white-space:normal}
.sc-transition:empty{display:none}
@container(max-width:820px){
 .sc-options{margin-left:0}
 .sc-buttons button{padding-inline:9px}
 .sc-line>span{width:100%}
 .sc-brief .flex{gap:4px 8px}
}
@container(max-width:590px){
 .sc-filter,.sc-note{padding:9px 11px}
 .sc-buttons{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));width:100%;gap:6px}
 .sc-buttons button{white-space:normal;font-size:12px;min-height:37px;padding:6px 2px}
 .sc-options{display:flex;gap:4px 8px}
 .sc-options button{min-height:32px;padding-inline:6px}
 .sc-brief{padding:9px 11px}
 .sc-brief .flex{gap:6px 8px;width:100%}
 .sc-brief b{width:100%}
 .sc-brief .link{font-size:12px}
 .sc-name{padding:5px 6px}
}
.pc-title{padding:10px var(--fc-pad);gap:8px;border-bottom:var(--sep)}
.pc-title b,.pc-tools b{font-size:13px}
.fc-list .pc-switch{color:var(--action);font-weight:600;border:1px solid var(--bd);background:var(--bg)}
.pc-tools .rd-picked:not(:has(button)){display:none}
.pc-empty{line-height:1.85}
.pc-trail{font-size:12px;line-height:1.65;color:var(--mut);padding:7px 12px;border-block:var(--sep)}
.pc-trail summary{color:var(--blue);cursor:pointer;font-weight:500}
.pc-trail[open] summary{margin-bottom:6px}
.pc-trail .row{gap:6px 12px;padding-block:3px}
.pc-trail span{color:var(--ink);font-variant-numeric:tabular-nums}
.pc-trail small{font-size:12px}
.jr-brief+.pc-trail{padding-inline:0;margin-block:8px}
.pc-panel .fc-name small{font-variant-numeric:tabular-nums}
.pc-tools .flex{flex-wrap:wrap;gap:7px}
.pc-tools .select{font-size:12px;min-width:0;padding:4px 6px}
.pc-title .link{font-size:12px}
.fc-overview{margin-bottom:12px;overflow:hidden}
.fc-strip{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1.15fr) minmax(0,1fr)}
.fc-strip>*{min-width:0}
.fc-strip>*+*{border-left:var(--sep)}
.fc-strip .fc-tile{display:flex;flex-direction:column;align-items:stretch;justify-content:center;gap:5px;
 position:relative;width:100%;height:100%;min-height:94px;text-align:left;padding:12px var(--fc-pad);line-height:1.45;
 border-radius:0;white-space:normal;color:var(--ink);overflow-wrap:anywhere}
.fc-tile:hover,.fc-tile[aria-expanded=true]{background:var(--tint)}
.fc-kicker{font-size:12px;display:flex;gap:6px;align-items:center;color:var(--mut)}
.fc-tile>b{font-weight:620;font-size:15px}
.fc-tile small{font-size:12px;line-height:1.5;display:block;color:var(--mut)}
.fc-index{position:absolute;right:16px;width:min(28%,100px);top:15px}
.fc-index svg{width:100%;height:36px}
.fc-tile:has(.fc-index) b{max-width:71%}
.fc-inbox .link,.fc-list-end .link,.fc-figures{font-size:12px}
.fc-home .pt-board{border-top:var(--sep);border-bottom:0}
.fc-overview .fc-status:not(:empty){display:block;border-top:var(--sep);padding:6px var(--fc-pad);color:var(--mut)}
.fc-options[hidden],.fc-status:empty{display:none}
.fc-filter-tools{padding:2px var(--fc-pad) 8px;gap:12px}
.fc-filter-tools .ch,.fc-filter-tools .link{font-size:12px}
.fc-filter{font-size:12px;min-height:29px;padding:4px 9px}
.fc-filter[aria-expanded=true]{background:var(--tint);color:var(--blue)}
.fc-list .rd-tools b{font-size:13px}
.fc-list .rd-tools small b{font-size:12px}
.fc-hold .panel{border-radius:0;border:0;border-top:var(--sep)}
.fc-hold .recap-position{display:grid;grid-template-columns:1fr 1.5fr 160px 20px;align-items:center;text-align:left;gap:12px;width:100%;border-top:var(--sep);padding:12px 0}
.fc-hold .recap-position>span{min-width:0;overflow-wrap:anywhere}
.fc-hold .recap-position small{display:block}
.fc-quiet{padding:18px 16px;text-align:center;color:var(--mut)}
.fc-overview>.panel{border:0;border-top:var(--sep);border-radius:0}
.fc-overview [data-dr-notices]:not(:empty){padding:0 var(--fc-pad) 8px}
.fc-home .pf-audit{display:flex;align-items:center;gap:4px 16px;flex-wrap:wrap;padding:9px var(--fc-pad);margin:0 0 12px;font-size:12px}
.fc-home .pf-audit>.row{flex:1;gap:7px;min-width:min(100%,480px)}
.fc-home .fc-exposure summary{cursor:pointer;color:var(--mut)}
.fc-home .fc-exposure[open]{flex-basis:100%}
.fc-home .pf-audit .link{font-size:12px}
.fc-home .pf-audit p{width:100%}
.fc-home .pf-audit .pf-strip{display:flex;flex-wrap:wrap;gap:8px 18px;justify-content:space-between}
.fc-home .pf-strip{margin-top:7px}
.fc-home .pf-strip span{min-width:0}
.fc-head{padding:12px var(--fc-pad)}
.fc-queue{max-height:340px;overflow:auto;overscroll-behavior:contain}
.fc-event{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:0 var(--fc-pad);border-top:var(--sep)}
.fc-event:last-child{border-bottom:var(--sep)}
.fc-event>.link{flex:none}
.fc-entry{display:grid;grid-template-columns:120px 1fr 1.7fr 18px;gap:12px;min-width:0;flex:1;padding:11px 0;text-align:left;align-items:center;color:var(--ink)}
.fc-event:hover{background:var(--tint)}
.fc-entry{white-space:normal}
.fc-entry span{min-width:0;overflow-wrap:anywhere}
.fc-entry small{display:block;margin-top:3px;color:var(--mut)}
.fc-event-type{color:var(--blue);font-size:12px}
.fc-event.is-risk{background:color-mix(in srgb,var(--amber) 6%,var(--bg));box-shadow:inset 3px 0 var(--amber)}
.fc-event.is-risk .fc-event-type{color:var(--amber)}
.fc-event.is-read .fc-event-type:before{content:'✓ ';color:var(--mut)}
.fc-inbox .fc-head small{font-size:12px}
.fc-explain{font-size:13px;line-height:1.7}
.fc-explain h3{margin:16px 0 5px}
.fc-explain p{margin-block:6px}
.fc-explain small{display:block}
.fc-explain details{margin-block:10px}
.fc-explain summary,.fc-explain .link,.fc-score-card summary{color:var(--blue);cursor:pointer}
.fc-home .wm-card .recap-top{padding-block:6px}
.fc-home .wm-week-tools{padding:5px var(--fc-pad)}
.wd5 .rd-tools{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:5px 10px;padding:6px 14px;border-top:var(--sep)}
.wd5 .rd-tools>.row{margin-top:0}
.rd-picked:empty{display:none}
.wd5 .rd-tools>.flex{gap:4px 9px}
.rd-tools .btn,.rd-tools .link,.wd5 .rd-sort,.fc-score-card .btn{font-size:12px}
.fc-list .wm-row .fc-buttons{display:flex}
.fc-list .wm-row .fc-buttons button{padding:3px}
.fc-list .wm-row .fc-name small{white-space:normal}
.fc-list .fc-label .link{font-size:11.5px;padding:0}
.fc-split{display:grid;grid-template-columns:minmax(422px,42fr) minmax(0,58fr);border-top:var(--sep)}
.fc-split:not(:has(.fc-reader)){grid-template-columns:1fr}
.fc-list{min-width:0}
.fc-list .rd-tools{border-top:0;min-height:42px;padding:5px 12px}
.fc-list .rd-sort{height:30px;max-width:142px;padding-block:3px}
.fc-list-end{display:flex;flex-wrap:wrap;gap:12px;justify-content:flex-start;align-items:center;padding:7px 12px;border-top:var(--sep)}
.fc-label,.wd5 .fc-list .fc-row{
 display:grid;align-items:center;grid-template-columns:minmax(0,1.4fr) minmax(0,1.12fr) minmax(62px,.77fr) 54px 60px;
 width:100%;gap:9px;padding-inline:14px;min-width:0;overflow-wrap:anywhere}
.fc-label{min-height:26px;font-size:11.5px;color:var(--mut);background:var(--lift);padding-block:4px;border-top:var(--sep)}
.fc-list .fc-label>span{white-space:nowrap}
.wd5 .fc-list .fc-row{min-height:60px;padding-block:8px;line-height:1.48;font-size:12px;cursor:pointer}
.wd5 .fc-list .fc-row>*{min-width:0}
.fc-row .fc-name b{font-size:13.5px;color:var(--ink)}
.wd5 .fc-list .fc-row>.fc-score{padding:0;color:var(--blue);text-align:right;font-family:var(--mono)}
.fc-row .fc-score b{font-size:14px;font-weight:600}
.fc-row .fc-score:hover b{text-decoration:underline}
.fc-list .fc-mini .plot.mini{display:block;height:39px;min-width:0;width:100%}
.fc-row .fc-quote{font-family:var(--mono);font-size:13px;white-space:nowrap}
.fc-row small{display:block;font-size:11.5px;margin-top:3px;color:var(--dim);line-height:1.4}
.fc-buttons{display:flex;align-items:center;justify-content:flex-end;gap:3px}
.fc-buttons .star,.fc-buttons .rd-toggle{display:grid;place-items:center;width:27px;min-width:0;height:30px;padding:0;margin:0}
.fc-buttons .rd-toggle,.ws-name .rd-toggle{font-size:16px;font-weight:500;border-color:transparent}
.fc-buttons .rd-toggle:hover,.ws-name .rd-toggle:hover{background:var(--lift)}
.fc-buttons .rd-toggle[aria-pressed=true],.ws-name .rd-toggle[aria-pressed=true]{background:var(--tint);border-color:var(--blue)}
.wd5 .fc-row.fc-selected{background:var(--tint);box-shadow:inset 3px 0 var(--action)}
.wd5 .fc-list .fc-row.jr-away,.fc-reader[hidden],.fc-mobile-info{display:none}
.fc-home .fc-reader{border-left:var(--sep);min-width:0;align-self:start;position:sticky;top:57px}
.fc-reader .fc-head{padding-bottom:8px}
.fc-reader .fc-head h2{font-size:17px;overflow-wrap:anywhere}
.fc-reader .fc-price{font:600 17px var(--mono);color:var(--ink)}
.fc-reader .fc-level,.fc-reader .fc-sub{margin-top:8px;font-size:12px;gap:8px}
.fc-reader .fc-level{border-top:var(--sep);padding-top:7px}
.fc-reader .ch{flex:none;padding:3px 9px;min-height:26px;font-size:12px}
.fc-caution{font-size:12px;color:var(--amber);margin-top:4px;line-height:1.6}
.fc-caution:empty{display:none}
.fc-chart{padding:4px 10px var(--fc-extra,0px);position:relative;min-width:0;min-height:400px;overflow:auto}
.fc-chart>slot{display:block}
/* The native engine has a 400px minimum. The centre panel owns scrolling,
   including the history below it. Never add a second scrollbar to the chart. */
.vw[data-pane] .vw-center>.chartwrap{min-height:400px;flex:1 0 400px;overflow:visible;margin-bottom:var(--fc-extra,0px)}
@container(max-width:805px){
 .vw[data-pane] .vw-center>.chartwrap{flex:none}
}
.fc-facts{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border-block:var(--sep);background:var(--canvas);padding:10px var(--fc-pad);gap:6px}
.fc-facts small,.fc-facts b{display:block}
.fc-facts small{font-size:11.5px;color:var(--mut)}
.fc-facts b{font-size:14px;line-height:1.5;margin-top:3px}
.fc-figures{padding:9px var(--fc-pad);color:var(--mut);line-height:1.65}
.fc-figures small{display:block}
.fc-actions{padding:10px var(--fc-pad);border-top:var(--sep)}
.fc-actions .btn,.fc-actions .link,.fc-head .link{font-size:12px}
.fc-row:focus-visible,.fc-event button:focus-visible{outline-offset:-2px}
.wd5 .ws-market{color:var(--amber);font-size:12px;white-space:normal;text-align:left}
.wd5 .ws-market:hover{text-decoration:underline}
.wd5 .ws-top,.wd5 .wb-filter,.wd5 .ws-why{padding-block:8px}
.wd5 .ws-why{margin-block:0;font-size:12px}
.wd5 .ws-row .ws-next small:empty{display:none}
.wd5 .ws-row .ws-score b{font-weight:600}
@container(max-width:1150px){
 .wd5{--fc-pad:12px}
 .fc-index{display:none}
 .fc-tile:has(.fc-index) b{max-width:100%}
 .fc-tile>b{font-size:14px}
 .fc-label,.wd5 .fc-list .fc-row{padding-inline:10px;gap:7px;grid-template-columns:1.35fr 1fr 65px 49px 58px}
 .fc-split{grid-template-columns:394px minmax(0,1fr)}
 .fc-actions{gap:7px}
}
@container(max-width:960px){
 .fc-split{display:block}
 .fc-home .fc-reader,.wd5 .fc-list-end .fc-desktop{display:none}
 .fc-label,.wd5 .fc-list .fc-row{grid-template-columns:1.35fr 1.2fr .9fr .6fr 74px;padding-inline:13px;gap:10px}
 .fc-mobile-info{display:flex;align-items:center;flex-wrap:wrap;gap:4px 14px;grid-column:1/-1;color:var(--mut);font-size:12px}
 .wd5 .fc-row.fc-selected{background:transparent;box-shadow:none}
 .fc-strip{grid-template-columns:1fr 1fr}
 .fc-strip>*:nth-child(3){border-left:0}
 .fc-strip>*:nth-child(n+3){border-top:var(--sep)}
 .fc-strip .fc-tile{min-height:75px;gap:2px;padding:9px 12px}
 .fc-entry{grid-template-columns:96px 1fr 1.3fr 16px}
}
@container(max-width:700px){
 .wd5{--fc-pad:11px}
 .fc-strip .fc-tile{min-height:65px;padding:9px 10px}
 .fc-tile small{display:none}
 .fc-tile>b{font-size:13px}
 .fc-tile .fc-kicker{font-size:11.5px}
 .fc-filter-tools{gap:6px 12px}.fc-hold .recap-position{grid-template-columns:minmax(0,1fr) minmax(0,1.3fr)}.fc-hold .recap-position>span:nth-child(3){grid-column:1/-1}.fc-hold .recap-position>.ico{display:none}
 .fc-entry{grid-template-columns:auto minmax(0,1fr);gap:5px 9px;line-height:1.6}
 .fc-entry>span:nth-child(3){grid-column:1/-1}
 .fc-event{padding-inline:10px;gap:6px}
 .fc-entry>.ico{display:none}
 .fc-entry>span:nth-child(2)>small{display:none}
 .fc-entry>span:nth-child(2){text-align:right}
 .fc-list .rd-tools,.wd5 .rd-tools{padding:7px 9px}
 .fc-list .rd-tools .ch,.fc-list .rd-sort{padding-inline:6px;font-size:11.5px}
 .fc-list .fc-label,.wd5 .fc-list .fc-row{grid-template-columns:minmax(0,1.4fr) minmax(0,1fr) 59px 44px 54px;gap:5px;padding-inline:9px}
 .fc-buttons .star,.fc-buttons .rd-toggle{width:25px;min-height:34px}
 .fc-row .fc-quote,.fc-row .fc-score b{font-size:12px}
 .fc-label{font-size:11px}
 .fc-row small{font-size:11px}
 .fc-row .fc-name b{font-size:13px}
 .fc-mobile-info{display:none}
 .wd5 .fc-home .fc-list .fc-row{min-height:58px;padding-block:6px}
 .fc-home .wm-card .recap-top{gap:6px 9px;padding:7px 10px}
 .fc-home .wm-card .wm-asof{font-size:11.5px;flex:auto}
 .fc-home .wm-card .jr-check{font-size:11px}
 .wd5 .fc-home .pf-audit{padding:6px 10px;gap:4px}
 .fc-home .pf-audit .row h2,.fc-home .fc-no-funds .fc-account-state{display:none}
 .fc-home .pf-audit .fc-exposure:not([open]){flex:none}
 .fc-home .pf-audit .fc-exposure summary{font-size:11.5px}
 .fc-home .wm-card .recap-top:has(.wm-views) h2{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
 .fc-home .wm-card .wm-views{order:0;width:auto;flex:1}
 .fc-home .wm-views button{font-size:12px;padding-inline:5px}
 .fc-home .wm-card .wm-actions button,.fc-home .wm-card .wm-alerts button{font-size:11.5px;padding-inline:0}
 .fc-home .wm-card .wm-alerts{gap:5px}
 .fc-home .wm-card .wm-actions .ico{display:none}
 .fc-home .recap-top .wm-asof{flex:1 0 auto}
 .fc-home .fc-overview{margin-bottom:8px}
 .fc-home .pf-audit{margin-bottom:8px}
 .fc-home .wm-card .wm-views .wm-auto{white-space:nowrap}
 .fc-home .wm-card .wm-views .wm-auto{font-size:11.5px}
 .fc-home .fc-list .rd-tools{padding:5px 9px}
 .fc-home .fc-list .rd-tools small{font-size:11px}
 .fc-overview .panel{min-width:0}
}
@container(max-width:390px){
 .fc-home .wm-card .wm-views{min-width:170px}
 .fc-home .wm-card .wm-views button{padding-inline:3px}
 .fc-home .wm-card .recap-top{gap:4px 6px}
 .fc-list .fc-label,.wd5 .fc-list .fc-row{grid-template-columns:minmax(0,1.4fr) minmax(0,.92fr) 55px 36px 49px;gap:4px;padding-inline:7px}
 .fc-buttons{gap:0}
 .fc-list .fc-label>span:last-child{white-space:normal;line-height:1.1;text-align:center}
 .fc-buttons .star,.fc-buttons .rd-toggle{min-height:32px;height:32px;width:24px}
 .fc-mobile-info>span:last-child{max-width:100%}
}
.wd5 .wh-list .wh-stats[hidden],.wd5 .wh-list .wh-help[hidden]{display:none}
.fc-review-nav{border:var(--sep);background:var(--bg);padding:10px 14px;border-radius:8px;gap:10px}
.fc-review-nav .flex{gap:7px}
.fc-review-nav .ch{padding:6px 12px;font-size:13px;flex:none}
.fc-review-nav .link{font-size:12px}
.fc-last-header{color:var(--mut);font-size:12px;background:var(--canvas)}
.fc-last-row{display:grid;grid-template-columns:minmax(0,1.4fr) .75fr .9fr 1fr;gap:10px;align-items:center;border-top:var(--sep);padding:10px 16px}
.fc-last-row>div{min-width:0;display:flex;align-items:center;flex-wrap:wrap;gap:10px}
.fc-last-row .link{overflow-wrap:anywhere;white-space:normal;text-align:left}
.fc-last-row span:last-child,.fc-last-row>b{text-align:right}
.fc-last-row b{font-family:var(--mono)}
.fc-last .fc-facts,.fc-study .fc-facts{grid-template-columns:repeat(3,minmax(0,1fr))}
.fc-study small,.fc-last small{display:block;line-height:1.6}
.fc-study summary{cursor:pointer;color:var(--blue)}
.fc-study details{padding-block:10px}
.fc-study .hint p{margin-top:7px}
@container(max-width:700px){
 .fc-last-row{gap:5px;padding-inline:10px;font-size:12px}
 .fc-last-row>div{display:block}
 .fc-last-row .link{padding-inline:0;font-size:12px}
 .fc-review-nav{padding:7px 9px}
 .fc-review-nav .ch{padding:5px}
 .fc-review-nav .flex{gap:3px 8px}
 .fc-last .fc-facts,.fc-study .fc-facts{gap:4px}
}
`
