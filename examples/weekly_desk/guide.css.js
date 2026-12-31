const dgStyle=`
.dg-brief{display:flex;align-items:center;gap:0;border-top:var(--sep);padding:0 5px;flex-wrap:wrap}
.dg-brief button{display:flex;flex:1 1 auto;justify-content:center;align-items:center;gap:7px;color:var(--mut);font-size:12px;line-height:1.6;min-height:37px;padding:5px 9px}
.dg-brief button b{font-weight:550;color:var(--blue);font-size:13px}
.dg-brief button+button{position:relative}
.dg-brief button+button:before{position:absolute;content:'';left:0;height:14px;border-left:var(--sep)}
.dg-brief button:hover{background:var(--tint)}
.dg-tools{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:8px var(--inset,12px);border-bottom:var(--sep);justify-content:space-between}
.dg-tools .link,.fc-head .dg-jump,.lt-head .dg-jump{font-size:13px;display:inline-flex;align-items:center;gap:6px}
.fc-head .dg-jump,.lt-head .dg-jump{font-weight:550;min-height:26px;margin-right:4px}
.wd5 .sheet.dg-sheet{width:min(858px,100%);padding-bottom:44px}
.dg-sheet #sheet-content{container:dg / inline-size;line-height:1.6}
.dg-page{color:var(--ink);font-size:14px;line-height:1.65;overflow-wrap:anywhere;min-width:0;padding-right:5px;font-variant-numeric:tabular-nums}
.dg-page h3,.dg-page h2{font-weight:620;letter-spacing:0;line-height:1.56}
.dg-page h3{font-size:15px}
.dg-page h2{font-size:18px}
.dg-page small{font-size:12px;line-height:1.6;color:var(--mut)}
.dg-page p{font-size:13px;line-height:1.78;margin:4px 0}
.dg-page .dg-point{font-weight:510;color:var(--ink);font-size:14px}
.dg-page .dg-hint{font-size:12px;color:var(--mut);margin:7px 0}
.dg-page :is(button,select,summary,input,textarea):focus-visible{outline:2px solid var(--blue);outline-offset:2px}
.dg-page .link{font-size:13px}
.dg-flex,.dg-heading,.dg-meta,.dg-foot,.dg-rule,.dg-ident,.dg-ax,.dg-price,.dg-legend,.dg-steps,.dg-tags,.dg-switch{display:flex;align-items:center;flex-wrap:wrap;gap:6px 12px}
.dg-heading,.dg-spaced,.dg-ax{justify-content:space-between}
.dg-meta{min-height:26px}
.dg-ident{align-items:baseline}
.dg-meta .dg-link{max-width:200px}
.dg-tabs{display:flex;border-bottom:var(--sep);gap:19px;margin:9px 0 16px}
.dg-tabs button{padding:8px 6px;min-height:42px;font-weight:530;color:var(--mut);border-bottom:2px solid transparent}
.dg-tabs button[aria-pressed=true]{font-weight:640;color:var(--blue);border-color:var(--blue)}
.dg-tabs button:not(:disabled):hover,.dg-link:hover{color:var(--blue);background:var(--tint)}
.dg-page .dg-hero{background:var(--tint);border-radius:9px;padding:14px 17px;margin:10px 0}
.dg-hero>span{font-size:13px;color:var(--blue);font-weight:520}
.dg-hero h2{margin:3px 0 2px;font-size:19px}
.dg-hero p{color:var(--mut);margin:0}
.dg-hero.dg-alert{background:color-mix(in srgb,var(--amber) 7%,var(--bg))}
.dg-hero.dg-alert>span{color:var(--amber)}
.dg-heading{margin:17px 0 8px}
.dg-rule{padding:4px 0 7px;margin:4px 0}
.dg-rule>span{font-size:12px;color:var(--mut)}
.dg-rule>b{font-size:14px}
.dg-rule small{min-width:180px;flex:1}
.dg-empty{padding:38px 18px;line-height:1.7;text-align:center;font-size:14px;color:var(--mut)}
.dg-page details{padding:10px 0;margin:9px 0;border-top:var(--sep)}
.dg-page summary{font-weight:510;cursor:pointer;color:var(--blue);font-size:13px;line-height:1.7;white-space:normal}
.dg-page summary:hover{text-decoration:underline}
.dg-foot{margin:9px 0;padding:8px 0;gap:8px 18px}
.dg-link{display:inline-flex;align-items:center;gap:3px;min-height:24px;max-width:100%;white-space:normal}
.dg-pill{color:var(--blue);font-size:12px;padding:2px 7px;line-height:1.65;background:var(--tint);font-weight:500;border-radius:4px;display:inline-block;white-space:normal}
.dg-pill.warn{color:var(--amber);background:color-mix(in srgb,var(--amber) 10%,transparent)}
.dg-tags{gap:5px 7px;margin-top:12px}
.dg-grid3,.dg-grid4,.dg-row-sector,.dg-case,.dg-route,.dg-formrow{display:grid;gap:6px 14px;align-items:center}
.dg-matrix{overflow:hidden;border:var(--sep);border-radius:8px}
.dg-grid3,.dg-grid4,.dg-row-sector{width:100%;padding:8px 14px;text-align:right;font-size:13px;line-height:1.7;white-space:normal;min-width:0}
.dg-grid3{grid-template-columns:1.18fr 1fr 1fr}
.dg-grid4{grid-template-columns:1.32fr repeat(3,1fr)}
.dg-row-sector{grid-template-columns:1.4fr 2fr .83fr .75fr}
.dg-matrix>*+*{border-top:var(--sep)}
.dg-matrix>*:not(.dg-cols):nth-child(odd){background:color-mix(in srgb,var(--lift) 42%,transparent)}
.dg-matrix>*>:first-child{text-align:left}
.dg-matrix>* >*{min-width:0}
.dg-matrix small,.dg-keyline small,.dg-route small,.dg-split small,.dg-facts small{display:block}
.dg-matrix .dg-cols{background:var(--lift);color:var(--mut);font-size:12px;line-height:1.65;font-weight:510}
.dg-matrix button[aria-pressed=true],.dg-matrix button:is(:hover,:focus-visible){background:var(--tint)!important}
.dg-matrix button[aria-pressed=true]{box-shadow:inset 3px 0 var(--blue)}
.dg-meter{display:block;max-width:164px;margin:4px 0 2px auto;background:var(--bd);height:5px;border-radius:3px;overflow:hidden}
.dg-meter i{display:block;height:100%;background:var(--blue);border-radius:3px}
.dg-meter.risk i{background:var(--amber)}
.dg-meter.muted i{background:var(--dim)}
.dg-switch{margin:8px 0;gap:5px}
.dg-switch button,.dg-pager button{line-height:1.6;min-height:32px;color:var(--mut);padding:4px 10px;font-size:13px;border-radius:6px;background:var(--lift);border:1px solid transparent}
.dg-switch button[aria-pressed=true],.dg-switch button:hover{background:var(--tint);color:var(--blue)}
.dg-switch [aria-pressed=true]{border-color:color-mix(in srgb,var(--blue) 48%,transparent);font-weight:620}
.dg-switch button b{font-weight:500}
.dg-steps{gap:7px}
.dg-steps .btn{font-size:12px;padding:6px 11px}
.dg-page :is(button,select,input):disabled{opacity:.5;cursor:default}
.dg-pager{margin:10px 0;justify-content:flex-end}
.dg-filter{margin:12px 0}
.dg-page .field,.dg-page .select{margin-top:3px;font-size:13px;line-height:1.6;min-width:0;max-width:100%;height:auto;padding:7px 9px;white-space:normal;border-radius:6px}
.dg-filter .field{max-width:320px;flex:1;min-width:130px}
.dg-page label{font-size:13px;color:var(--mut);min-width:0;line-height:1.6}
.dg-page .dg-check{display:flex;gap:6px;align-items:center}
.dg-delta{display:flex;align-items:center;justify-content:flex-end;gap:12px}
.dg-delta b{min-width:48px;font-size:13px}
.dg-axis{display:block;position:relative;width:100%;height:6px;background:var(--lift);border-radius:3px}
.dg-axis:after{content:'';position:absolute;top:-4px;bottom:-4px;left:50%;border-left:1px solid var(--dim)}
.dg-axis i{position:absolute;height:6px;top:0;border-radius:3px}
.dg-sector,.dg-stress,.dg-note,.dg-plan,.dg-checklist,.dg-split>div,.dg-tracked,.dg-example{margin:12px 0;border:var(--sep);border-radius:9px;padding:14px 16px;min-width:0}
.dg-page .dg-tracked{padding:12px 15px}
.dg-sector h3{font-size:16px}
.dg-facts,.dg-keyline{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px 18px;padding:12px 0;border-block:var(--sep);margin:10px 0}
.dg-facts b,.dg-keyline b{display:block;font-size:14px;line-height:1.65}
.dg-keyline b{font-size:17px}
.dg-counter b,.dg-warn>b,.dg-error{color:var(--amber)}
.dg-next,.dg-say{margin:9px 0 13px;background:var(--lift);border-radius:6px;padding:9px 12px;font-size:13px}
.dg-next>b{color:var(--blue)}
.dg-stocklinks{border-top:var(--sep);padding-top:9px;margin-top:9px;gap:5px 18px}
.dg-pair{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.dg-pair>div{margin:4px 0}
.dg-checklist ul{margin:6px 0 0 17px;padding:0;font-size:13px;line-height:1.8;list-style:disc;color:var(--mut)}
.dg-industry-line{padding:9px 13px;background:var(--lift);border-radius:8px;margin:12px 0}
.dg-price{flex-direction:column;gap:0;align-items:flex-end}
.dg-route{grid-template-columns:29px minmax(0,1fr) auto;padding:13px 0;border-bottom:var(--sep);align-items:start}
.dg-route .dg-flex{gap:5px 10px}
.dg-route p{margin-bottom:0}
.dg-route .dg-price b{font-size:14px}
.dg-num{width:27px;line-height:27px;border-radius:50%;text-align:center;color:var(--blue);background:var(--tint);font-size:13px;font-weight:630}
.dg-formrow{grid-template-columns:minmax(0,1fr) minmax(0,1.3fr) auto;align-items:end;margin:11px 0}
.dg-formrow .field,.dg-formrow .select{width:100%;display:block;height:37px}
.dg-plan>.dg-formrow{grid-template-columns:1fr 1fr}
.dg-plan>label{margin:10px 0}
.dg-plan textarea{width:100%;display:block;resize:vertical}
.dg-note h3{margin-top:8px}
.dg-tracked .dg-point{font-weight:600}
.dg-tracked p{max-height:9em;overflow:auto}
.dg-price small{font-size:12px}
.dg-case{grid-template-columns:1.2fr 1.32fr 1fr 1fr;margin-bottom:6px;line-height:1.7;font-size:13px}
.dg-case i{width:19px;height:3px;background:var(--blue);margin-right:7px;display:inline-block;vertical-align:middle}
.dg-case .dg-swatch-1{background:var(--amber)}
.dg-graph{position:relative;margin:14px 10px 4px 35px;height:172px;background:linear-gradient(0deg,var(--lift) 0%,transparent 83%);border-radius:5px}
.dg-graph svg{width:100%;height:100%;overflow:visible}
.dg-y{position:absolute;left:-34px;transform:translateY(-50%);font-size:12px;color:var(--mut)}
.dg-path-0{stroke:var(--blue)}
.dg-path-1{stroke:var(--amber);stroke-dasharray:5 3}
.dg-pt{width:8px;height:8px;position:absolute;transform:translate(-50%,-50%);background:var(--blue);border-radius:50%}
.dg-dot-1{background:var(--amber)}
.dg-cross{border:2px solid var(--ink);background:var(--bg);width:10px;height:10px}
.dg-legend{font-size:13px;color:var(--blue)}
.dg-legend span{color:var(--amber)}
.dg-ax{margin:4px 5px 8px 35px;color:var(--mut);font-size:12px}
.dg-scrub{display:flex;gap:16px;align-items:center;min-width:0;margin:12px 0}
.dg-scrub time{color:var(--blue);font-weight:600;font-size:14px;min-width:85px}
.dg-scrub input{accent-color:var(--action);flex:1;min-width:0;width:100%;cursor:pointer}
@container (max-width:930px){
 .dg-brief button{flex-basis:25%;gap:4px;font-size:11px;padding:6px 3px}
 .dg-brief button b{font-size:12px}
}
@container (max-width:750px){
 .dg-brief button{flex-basis:50%;justify-content:flex-start;padding:6px 9px;min-height:30px;white-space:normal}
 .dg-brief button:nth-child(odd):before{display:none}
 .dg-brief button span{font-size:11px}
 .dg-brief button svg{display:none}
}
@container dg (max-width:590px){
 .dg-page{font-size:13px;padding-right:9px}
 .dg-grid3,.dg-grid4,.dg-row-sector{gap:4px;font-size:12px;padding:7px 5px}
 .dg-grid4{grid-template-columns:1.1fr .84fr .97fr 1fr}
 .dg-grid3{grid-template-columns:1fr 1fr 1fr}
 .dg-row-sector{grid-template-columns:1.25fr 1.05fr 1fr .94fr}
 .dg-row-sector .dg-axis{display:none}
 .dg-delta b{font-size:12px;min-width:0}
 .dg-tabs{gap:1px;margin:7px 0 12px}
 .dg-tabs button{padding:6px 2px;flex:1;min-height:36px;font-size:13px}
 .dg-page .dg-hero,.dg-page .dg-tracked,.dg-checklist,.dg-split>div,.dg-sector,.dg-stress,.dg-example,.dg-note,.dg-plan{padding:10px}
 .dg-page .dg-hero h2{font-size:17px}
 .dg-facts,.dg-case{grid-template-columns:1fr 1fr;gap:8px}
 .dg-facts b,.dg-keyline b{font-size:13px}
 .dg-keyline,.dg-pair{gap:7px}
 .dg-pill{padding:2px 5px}
 .dg-switch button,.dg-steps .btn{font-size:12px;padding:4px 7px;min-height:31px}
 .dg-page .dg-formrow,.dg-plan>.dg-formrow{grid-template-columns:1fr 1fr;gap:6px}
 .dg-formrow>.btn{grid-column:1/-1}
 .dg-route{grid-template-columns:minmax(0,1fr) auto;gap:6px}
 .dg-num{display:none}
 .dg-graph{height:135px}
 .dg-case+.dg-case{border-top:var(--sep);padding-top:8px}
 .dg-case>small{font-size:11px}
 .dg-steps{gap:5px}
 .dg-legend{font-size:12px}
 .dg-stress select{width:auto}
 .dg-stress label{display:flex;align-items:center;justify-content:space-between;gap:8px;flex:1 1 auto}
}
@container dg (max-width:420px){
 .dg-pair,.dg-page .dg-formrow,.dg-plan>.dg-formrow{grid-template-columns:minmax(0,1fr)}
 .dg-tabs button{font-size:12px}
 .dg-page small,.dg-matrix .dg-cols{font-size:11px}
 .dg-checklist ul{margin-top:3px}
}
`

const dgWatchStyle=`
.dg-flows{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 10px;padding:8px 0;border-block:var(--sep)}
.dg-flows>div{display:flex;align-items:center;gap:3px 13px;flex-wrap:wrap}
.dg-flows>div:last-child{justify-content:flex-end}
.dg-flows .dg-link{font-weight:550;font-size:13px}
@container dg (max-width:640px){
 .dg-flows{display:block}
 .dg-flows>div:last-child{justify-content:flex-start}
 .dg-flows>div{gap:2px 9px}
}
.dg-watch-row{display:grid;grid-template-columns:1.12fr 1fr 1fr .81fr 16px;gap:3px 12px;align-items:center;padding:8px 13px;width:100%;font-size:13px;text-align:left;white-space:normal;line-height:1.6}
.dg-watch-row>*:nth-child(4){text-align:right}
.dg-watch-row>svg{color:var(--mut)}
@container dg (max-width:590px){
 .dg-watch-row{grid-template-columns:1.1fr .94fr .9fr .84fr;gap:3px;font-size:12px;padding:6px}
 .dg-watch-row svg{display:none}
}
@container dg (max-width:420px){
 .dg-watch-row{grid-template-columns:1.12fr 1fr .86fr}
 .dg-watch-row>*:nth-child(3){display:none}
}
.dg-page .sq-tabs{border-bottom:var(--sep);padding:0 0 9px;gap:5px}
.sq-opts{gap:7px 17px}
.sq-chart{margin:1px 10px 4px;font-size:12px}
.sq-chart .link{max-width:100%;white-space:normal}
.sq-industry p{line-height:1.7;margin:5px 0}
.sq-industry .link{white-space:normal}
.sq-opts .dg-switch{margin:2px 0;width:100%}
.sq-summary,.sq-range,.sq-industry{font-size:13px;line-height:1.7;margin:11px 0;padding:11px 14px;background:var(--lift);border-radius:8px}
.sq-range{border-left:3px solid var(--amber)}
.sq-labels{gap:7px;margin-top:6px}
.sq-timeline{display:grid;grid-auto-columns:1fr;grid-auto-flow:column;gap:2px;padding:10px 0 3px;text-align:center}
.sq-timeline>*{display:flex;flex-direction:column;min-width:0;align-items:center;gap:3px}
.sq-timeline>*+*{border-left:var(--sep)}
.sq-timeline>*:last-child b{color:var(--blue)}
.sq-industry .dg-keyline{margin-bottom:0;padding-bottom:6px;border-bottom:0}
.sq-industry .dg-keyline b{font-size:14px}
.sq-summary details,.sq-range details,.sq-industry details{padding:6px 0 0;margin:0}
@container dg (max-width:480px){
 .sq-summary,.sq-industry,.sq-range{padding:9px}
 .sq-timeline{font-size:12px;gap:0;font-variant-numeric:tabular-nums}
 .sq-timeline small{font-size:11px}
 .sq-timeline>*{overflow-wrap:anywhere}
 .dg-watch-row.sq-result{grid-template-columns:1.12fr .9fr 1fr .83fr;gap:2px;font-size:12px;padding:6px 4px}
 .dg-watch-row.sq-result>*:nth-child(3){display:block}
}
`
