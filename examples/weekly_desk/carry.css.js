// Extend the desk's theme and spacing. No chart, stage or trade colours are redefined.
const cwCss=`
.wd5 .fc-strip .fc-tile>small{overflow-wrap:anywhere}
.wd5 .fc-inbox .cw-counters{display:flex;align-items:center;flex-wrap:wrap;gap:6px 14px}
.wd5 .fc-inbox .cw-counters span{white-space:nowrap}
.wd5 .wm-actions [data-cw-count] .link{padding:0;gap:5px;white-space:nowrap}
@container(max-width:900px){.wd5 .wm-actions .cw-totals{display:none}}
.wd5 .fc-list-end .link{padding:0}
.wd5 .cw-banner{padding:12px 16px}
.wd5 .cw-banner h2{font-size:14px}
.cw-banner small,.cw-item small,.cw-line small{font-size:12px;line-height:1.65}
.wd5 .cw-hint{display:block;white-space:normal;text-align:left;font-size:12px;line-height:1.6;padding:6px 0;color:var(--mut)}
.wd5 .cw-hint:hover{text-decoration:underline}
.wd5 .fc-reader .cw-hint,.wd5 .wb-proof>.cw-hint{width:100%;padding:8px 14px;background:var(--tint);border-radius:0}
.wd5 .wb-proof>.cw-hint{padding-inline:4px}
.wd5 .sheet.cw-sheet{width:min(100%,625px)}
.cw-panel{font-size:13px;line-height:1.65}
.cw-panel p,.cw-cohort p{margin:6px 0}
.cw-panel summary,.cw-link summary{color:var(--blue);cursor:pointer;font-size:12px;padding-block:7px}
.cw-panel .cw-item{padding:13px 9px 13px 0;border-top:var(--sep);overflow-wrap:anywhere}
.cw-panel details>.cw-item{padding-inline:12px;background:var(--canvas)}
.cw-item .row>.flex,.cw-panel .flex{gap:6px}
.cw-item .cw-level,.cw-panel .hint{margin-top:7px}
.cw-item p{line-height:1.65;color:var(--mut);font-size:13px}
.cw-item .link,.cw-storage .link,.cw-panel .ch{font-size:12px}
.cw-storage p,.cw-method p{color:var(--mut);font-size:12px;line-height:1.75}
.cw-storage .link{white-space:normal}
.cw-methods{display:flex;flex-wrap:wrap;justify-content:space-between;gap:0 12px;border-top:var(--sep);padding-right:6px}
.cw-methods details{min-width:0}
.cw-methods details[open]{order:1;flex-basis:100%;margin-bottom:9px}
.cw-target p{color:var(--mut);font-size:12px;line-height:1.65}
.cw-target-form{display:flex;align-items:center;flex-wrap:wrap;gap:7px}
.cw-target-form .select,.cw-target-form .btn,.cw-target-form .link{min-width:0;max-width:100%;font-size:12px}
.cw-target-form input{width:128px}
.cw-target-form .link[hidden]{display:none}
@container(max-width:540px){
 .cw-target-form select{width:100%}
 .cw-target-form input{flex:1 0 92px}
 .cw-target-form .link{padding:4px}
}
.cw-cohort{background:var(--canvas);border:var(--sep);border-radius:8px;padding:13px;margin:10px 0}
.cw-cohort h3{font-size:14px}
.cw-cohort .select{font-size:12px;max-width:100%}
.cw-cohort .cw-line{border-top:var(--sep);margin-block:12px 6px;padding-top:10px}
.cw-gauge{display:grid;grid-template-columns:108px minmax(32px,1fr) 74px;gap:8px;font-size:12px;align-items:center;margin-top:9px}
.cw-gauge>i{height:6px;background:var(--bd);border-radius:4px;overflow:hidden}
.cw-gauge i i{display:block;height:100%;background:var(--action)}
.cw-gauge b{text-align:right;font-family:var(--mono)}
@container(max-width:700px){
 .wd5 .fc-event{position:relative}
 .wd5 .fc-event:has(.cw-event-link){padding-block:4px;flex-wrap:wrap;gap:4px}
 .wd5 .fc-event:has(.cw-event-link) .fc-entry{flex-basis:100%;padding-bottom:3px}
 .wd5 .fc-event .link{min-height:30px}
 .wd5 .fc-label>span:last-child{white-space:normal;text-align:right;line-height:1.35}
 .wd5 .fc-list-end{gap:6px 10px;padding:7px 9px}
 .wd5 .wm-actions [data-cw-count] .link{min-height:30px}
 .wd5 .fc-list-end .link,.wd5 .fc-list-end small{font-size:11px}
 .wd5 .cw-banner{padding:10px}
 .wd5 .cw-banner h2{font-size:13px}
 .cw-cohort{padding:10px}
 .cw-gauge{grid-template-columns:auto minmax(18px,1fr) auto;gap:6px;font-size:11.5px}
 .cw-panel .ch{font-size:12px;padding:6px;min-height:34px}
 .cw-panel .cw-item{padding-right:15px}
 .cw-panel .cw-item .link{min-height:32px}
}
.cr-controls,.cr-meta,.cr-tools,.cr-foot,.cr-spread,.cr-note{padding:12px 16px}
.cr-controls{gap:9px}
.cr-controls .ch,.cr-scan .ch{font-size:12px;padding:5px 10px;min-height:30px}
.cr-controls .flex,.cr-scan .flex{gap:5px}
.cr-controls h2{margin-right:8px}
.cr-meta{padding-top:0}
.cr-meta small,.cr-spread small,.cr-foot small,.cr-scan small{font-size:12px;line-height:1.55}
.cr-meta .select{font-size:12px;max-width:100%}
.cr-note{color:var(--mut);line-height:1.65;font-size:12px;border-top:var(--sep);overflow-wrap:anywhere}
.fc-last .cr-facts{grid-template-columns:repeat(4,minmax(0,1fr))}
.cr-spread{font-size:13px;line-height:1.8}
.cr-spread small{display:inline-block}
.wd5 .fc-last-row.cr-row{grid-template-columns:minmax(0,1.45fr) .6fr .85fr 1fr .55fr;gap:10px;min-height:42px;padding-block:7px}
.cr-row>*{min-width:0;overflow-wrap:anywhere}
.cr-row>.link,.cr-row>.cr-stage{text-align:right;font-size:12px}
.cr-row>.cr-stage{color:var(--mut)}
.cr-row .link,.cr-tools .link,.cr-foot .link,.cr-scan .link{font-size:12px;white-space:normal;line-height:1.55}
.cr-row .link{padding:4px 0}
.cr-row>div>.link{font-size:13px;font-weight:600}
.cr-row>span:nth-child(3){text-align:right}
.cr-row:has([aria-expanded=true]),.cr-pool-line.active{background:var(--tint)}
.cr-foot{border-top:var(--sep)}
.cr-card,.cr-scan{padding:16px;scroll-margin-top:110px}
.cr-card{margin-top:12px;border-radius:8px;border:var(--sep);background:var(--bg)}
.cr-card>div:not(.row){display:grid;grid-template-columns:144px minmax(0,1fr);gap:18px;font-size:13px;border-top:var(--sep);padding:10px 0}
.cr-card p{line-height:1.65;margin:0;overflow-wrap:anywhere}
.cr-card h3{color:var(--blue)}
.cr-card>div>b{color:var(--mut);font-weight:500}
.cr-scan p{margin-block:10px;line-height:1.65;font-size:13px}
.cr-scan .select{max-width:200px;min-width:0}
.cr-pool-line{display:grid;width:100%;align-items:center;grid-template-columns:1.3fr 1.4fr repeat(3,1fr);gap:10px;min-height:45px;text-align:right;color:var(--ink);font-size:13px;white-space:normal;padding:8px;border-radius:0;border-top:var(--sep)}
.cr-pool-line>span{min-width:0;overflow-wrap:anywhere}
.cr-pool-line>span:nth-child(-n+2){text-align:left}
.cr-pool-line small{display:block}
.cr-pool-line:hover{background:var(--tint)}
.cr-pool-line.cr-head{font-size:12px;color:var(--mut);margin-top:12px;background:var(--canvas);min-height:32px}
.cr-page{padding:10px 0;border-top:var(--sep)}
.cr-last,.cr-card{scroll-margin-top:100px}
.cr-lens{padding:0 16px 10px;gap:6px}
.cr-numbers{display:flex;flex-wrap:wrap;gap:4px 24px;color:var(--ink)}
.wd5 .cr-swap,.wd5 .cr-route{grid-template-columns:1.1fr 1.2fr .9fr .75fr;padding-inline:16px;line-height:1.55}
@container(max-width:700px){
 .wd5 .cr-swap,.wd5 .cr-route{padding-inline:9px;gap:5px;font-size:12px}
 .wd5 .cr-route{grid-template-columns:1fr 1.3fr .85fr .85fr}
 .wd5 .cr-swap small,.wd5 .cr-route small{white-space:normal;overflow-wrap:anywhere}
 .cr-lens{padding-inline:9px;gap:4px}
 .wd5 .cr-swap>span:last-child,.wd5 .cr-route>span:nth-last-child(-n+2){white-space:nowrap}
 .wd5 .cr-swap small,.wd5 .cr-route small{font-size:11px}

 .cr-lens .ch{padding:5px 8px;font-size:12px}
}
@container(max-width:460px){
 .wd5 .cr-swap,.wd5 .cr-route{grid-template-columns:minmax(0,1.42fr) minmax(0,1fr) minmax(0,.93fr);padding:10px;gap:3px 6px}
 .wd5 .cr-swap>span:nth-child(2),.wd5 .cr-route>span:nth-child(2){grid-row:2;grid-column:1/-1;display:flex;align-items:center;flex-wrap:wrap;gap:3px 10px;color:var(--mut)}
 .wd5 .cr-swap.cr-head>span:nth-child(2),.wd5 .cr-route.cr-head>span:nth-child(2){display:none}
 .wd5 .cr-swap.cr-head,.wd5 .cr-route.cr-head{padding-block:5px}
 .wd5 .cr-swap>span:first-child small,.wd5 .cr-route>span:first-child small{font-size:10.5px}
 .wd5 .cr-swap>span:nth-child(3) small{font-size:10px}
}
@container(max-width:700px){
 .cr-controls,.cr-tools,.cr-meta,.cr-spread,.cr-note,.cr-foot,.cr-scan,.cr-card{padding:10px}
 .cr-meta{padding-top:0}
 .cr-controls .ch,.cr-scan .ch{font-size:12px;padding:5px 7px}
 .cr-controls .flex{gap:2px}
 .cr-controls h2{font-size:13px;margin-right:3px}
 .wd5 .fc-last .cr-facts{grid-template-columns:repeat(2,1fr);gap:10px}
 .wd5 .fc-last-row.cr-row{grid-template-columns:1.4fr .7fr 1fr .68fr;gap:6px;min-height:36px}
 .cr-row .cr-stage{display:none}
 .cr-row>.link,.cr-row>div>.link,.cr-spread{font-size:12px}
 .cr-row b,.cr-row small{font-size:11px}
 .cr-scan,.cr-last,.cr-card{scroll-margin-top:148px}
 .cr-card>div:not(.row){display:block;font-size:12px}
 .cr-pool-line{grid-template-columns:1.05fr 1.2fr repeat(3,1fr);gap:4px;padding-inline:0;font-size:11px}
 .cr-pool-line.cr-head,.cr-pool-line small{font-size:11px}
 .cr-scan .select{flex:1}
 .cr-scan form{width:100%;min-width:0}
}
.cr-coverage{display:flex;flex-wrap:wrap;align-items:stretch;gap:9px;background:var(--canvas);border-radius:7px;margin:8px 0;padding:10px 13px}
.cr-coverage>div{flex:1 1 115px}
.cr-coverage b{display:block;font-size:15px;line-height:1.7}
.cr-coverage+small{display:block;margin-bottom:15px}
.wd5 .fc-list .fc-label>span:last-child{white-space:normal;line-height:1.4}
@container(max-width:420px){
 .wd5 .fc-list .fc-label>span:last-child{font-size:10px}
}
.cw-chart-note{padding:9px 12px;background:var(--tint);color:var(--ink);line-height:1.55}
.cw-chart-note small{font-size:12px}
.cw-facts{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin-top:6px}
.cw-facts b,.cw-facts small{display:block;overflow-wrap:anywhere}
.cw-facts b{font-family:var(--mono);font-size:14px}
@container(max-width:540px){.cw-facts{grid-template-columns:1fr 1fr}.cw-facts small{font-size:11.5px}}
.cw-find{display:grid;grid-template-columns:auto minmax(0,1fr) auto auto;align-items:center;gap:8px;margin-top:12px}
.cw-find .select,.cw-find .btn,.cw-find .link{min-width:0;max-width:100%;font-size:12px}
.cr-row>.link{justify-content:flex-end}
.cw-panel .cw-item .row{gap:5px 10px}
@container(max-width:550px){
 .cw-find{grid-template-columns:minmax(0,1fr) auto auto;gap:6px}
 .cw-find [data-cw-origin]{grid-column:1/-1}
}
`
