const drCss=`
.ml-toolbar{gap:10px}
.ml-sort{display:flex;gap:2px;background:var(--lift);padding:3px;border-radius:6px}
.ml-sort button{font-size:13px;padding:7px 11px;border-radius:4px;color:var(--mut)}
.ml-sort button[aria-pressed=true]{background:var(--bg);color:var(--blue);font-weight:600}
.ml-toolbar form{min-width:0;max-width:100%}
.ml-toolbar .field{width:155px;min-width:0}
.ml-panel .ml-meta{color:var(--dim);font-size:12px;margin:10px 0;align-items:baseline}
.ml-meta summary{cursor:pointer;color:var(--blue)}
.ml-meta details[open]{width:100%;line-height:1.65}
.ml-industry{padding:16px 0;border-top:var(--sep)}
.ml-industry .row b{font-size:16px}
.ml-reason{color:var(--mut);font-size:13px;line-height:1.55;margin:5px 0 0}
.ml-bar,.ml-bar i{display:block;height:3px;border-radius:2px;background:var(--bd);max-width:100%;margin-top:5px}
.ml-bar i{background:var(--action)}
@container(max-width:600px){.ml-toolbar form,.ml-sort{width:100%}.ml-toolbar .field,.ml-sort button{flex:1}.ml-sort button{padding-inline:3px}.ml-industry .row{gap:5px}}
.ml-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(126px,1fr));gap:10px;padding:10px 0;color:var(--mut);font-size:12px}
.ml-facts b{display:block;margin-top:3px;color:var(--ink);font:500 14px var(--mono)}
.ml-industry .link{padding:4px 6px}
.ml-panel {container:mainlines / inline-size}
@media(max-width:600px){.sheet.ml-wide>div:first-child h2{padding-left:48px;line-height:1.5;white-space:normal}}
.ml-panel .ml-meta{gap:6px 12px}
.ml-panel .ml-sort{flex-wrap:wrap}
.ml-cards,.ml-weeks,.ml-split,.ml-company,.ml-numbers,.ml-line{display:grid;gap:10px;min-width:0}
.ml-cards,.ml-weeks{grid-template-columns:repeat(4,minmax(0,1fr))}
.ml-cards button{white-space:normal;border:1px solid var(--bd);border-radius:8px;padding:12px;text-align:left;background:var(--bg);overflow-wrap:anywhere}
.ml-cards button[aria-pressed=true],.ml-cards button:hover{border-color:var(--action);background:var(--tint)}
.ml-cards small{display:block;color:var(--blue);font-weight:600}
.ml-cards b{display:block;font-size:15px;margin:5px 0}
.ml-cards span,.ml-company small,.ml-numbers small,.ml-weeks small{color:var(--mut);font-size:12px}
.ml-split{grid-template-columns:minmax(0,1.38fr) minmax(0,1fr);margin-top:12px;align-items:start}
.ml-split .panel{min-width:0}
.ml-line{white-space:normal;grid-template-columns:minmax(0,1.25fr) .8fr .83fr .84fr .87fr 1fr;color:var(--ink);align-items:center;gap:4px;text-align:right;width:100%;font-size:12px;padding:12px 6px;border-top:var(--sep);line-height:1.55}
.ml-line b,.ml-line>span:first-child{text-align:left;overflow-wrap:anywhere}
.ml-line span{min-width:0}
.ml-line small{display:none}
.ml-head{color:var(--mut);background:var(--lift)}
.ml-line[aria-pressed=true],.ml-line:hover{background:var(--tint);color:var(--blue)}
.ml-line[aria-pressed=true]{box-shadow:inset 3px 0 var(--action)}
.ml-numbers,.ml-company{grid-template-columns:repeat(3,minmax(0,1fr));margin-top:11px;align-items:center}
.ml-numbers b,.ml-weeks b{display:block;font:600 15px var(--mono);margin:6px 0}
.ml-weeks{gap:4px;margin:12px 0}
.ml-weeks>div{border-top:2px solid var(--action);text-align:center;padding:9px 1px;background:var(--lift);border-radius:3px}
.ml-weeks b{font-size:13px}
.ml-weeks small{font-size:11px;display:block}
.ml-company button{white-space:normal;text-align:left;overflow-wrap:anywhere}
.ml-company b{text-align:right;font:500 13px var(--mono)}
.sheet textarea[data-ml-prompt]{width:100%;height:245px;resize:vertical;line-height:1.7}
.wq-detail [data-burst]{margin-bottom:12px}
@container mainlines (max-width:980px){
  .ml-split{grid-template-columns:1fr}
  .ml-cards{grid-template-columns:1fr 1fr}
}
@container mainlines (max-width:580px){
  .ml-line{grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;font-size:13px}
  .ml-line b{grid-column:span 2;font-size:14px}
  .ml-line small{display:block;font-size:11px;color:var(--mut)}
  .ml-line>span:nth-child(3),.ml-line>span:nth-child(6){text-align:left}
  .ml-line>span:nth-child(4){text-align:center}
  .ml-line>span:nth-child(6){grid-column:1/-1}
  .ml-head{display:none}
  .ml-line>span:nth-child(6) small{display:inline;margin-right:6px}
  .ml-weeks{grid-template-columns:1fr 1fr}
  .ml-numbers b{font-size:13px}
  .ml-cards{gap:6px}.ml-split .pad{padding:11px}.ml-split .row,.ml-panel .row{flex-wrap:wrap}.ml-line .pick-tag{white-space:normal}
  .ml-cards button{padding:9px}
  .ml-panel .ml-sort button{flex:1 1 26%}
}
.nr-summary,.nr-report{border-top:1px solid var(--bd);padding-top:10px;margin-top:10px}
.nr-summary small,.nr-report small{display:block;color:var(--mut);line-height:1.6}
.nr-summary p,.nr-report p{margin:5px 0}
.nr-report{margin-bottom:14px;padding-bottom:12px;border-bottom:1px solid var(--bd)}
.nr-report .dr-fact{margin:7px 0}
.nr-report [data-nr-result]{font-size:12px}
.nr-window{margin:10px 0 6px;border:1px solid var(--bd);border-radius:6px;overflow:hidden}
.nr-window>div{display:grid;grid-template-columns:1fr 1fr 1fr 1.5fr;gap:5px;padding:6px 10px;align-items:center;font-size:12px;font-variant-numeric:tabular-nums}
.nr-window>div:first-child{background:var(--lift);color:var(--mut)}
.nr-window>div+div{border-top:1px solid var(--bd)}
@container(max-width:560px){
  .nr-report .dr-table td,.nr-report .dr-table th{padding:7px 5px;min-width:100px}
  .nr-report .dr-table td:first-child,.nr-report .dr-table th:first-child{min-width:64px;max-width:82px}
  .nr-report [data-nr-result]{padding-right:16px}
}
.nr-window b{color:var(--blue);font-weight:500}
.nr-window span:not(:first-child),.nr-window b{text-align:right}

.wd5 .sheet.dr-wide{width:min(790px,100%);padding:22px 24px}
.dr-block{padding:15px 16px;border-bottom:1px solid var(--bd);font-size:12px;line-height:1.68;overflow-wrap:anywhere}
.dr-block h3,.dr-wide h3{font-size:14px;font-weight:600}
.dr-headline{display:block;font-size:14px;margin:8px 0;color:var(--blue)}
.dr-block>div:not(.flex):not(.row){display:grid;grid-template-columns:36px minmax(0,1fr);margin:4px 0}
.dr-block>div>span:first-child{color:var(--dim)}
.dr-block .dr-headline,.dr-block .dr-excerpt,.dr-notice>span:not(.pill){display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden}
.dr-block>.flex{margin-top:10px;gap:12px}
.dr-wide .dr-top{padding-block:7px}
.dr-wide details.dr-aim{border:0;padding:4px 0;max-width:100%}
.dr-wide .dr-aim select{margin-top:8px;max-width:100%}
.dr-wide [data-dr-status]:not(:empty){display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--mut);padding-block:6px}
.dr-wide .dr-problem{margin-top:14px;padding:12px 14px;border-radius:7px;background:var(--tint)}
.dr-wide .dr-problem p{margin:6px 0 0;color:var(--ink)}
.dr-wide .dr-figures{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:14px 0}
.dr-figures span{color:var(--mut);font-size:12px}
.dr-figures b{display:block;color:var(--ink);font:500 16px/1.7 var(--mono)}
.dr-wide ol{padding-left:19px;display:grid;gap:9px;margin:12px 0;font-size:13px}
.dr-wide li::marker{color:var(--blue)}
.dr-wide details{border-block-start:1px solid var(--bd);padding:13px 0;overflow-wrap:anywhere}
.dr-wide summary{cursor:pointer;color:var(--blue)}
.dr-wide .field{border:1px solid var(--bd);background:var(--canvas);color:var(--ink);border-radius:6px;line-height:1.65;font-size:12px}
.dr-wide footer{gap:13px;position:sticky;bottom:0;z-index:2;background:var(--bg);padding:12px 0;border-top:1px solid var(--bd)}
.dr-wide .dr-message:not(:empty){margin:10px 0;padding:9px 12px;border-radius:6px;color:var(--amber);background:var(--lift)}
.dr-compare,.dr-report,.dr-preview{padding:12px 15px;border-radius:7px;border:1px solid var(--bd);margin:12px 0}
.dr-compare .flex,.dr-report>div{margin-top:8px}
.dr-wide button[aria-pressed=true]{color:var(--blue);border-color:var(--blue);background:var(--tint)}
.dr-wide .dr-table{margin:12px 0;border:1px solid var(--bd);border-radius:7px}
.dr-wide .dr-table td,.dr-wide .dr-table th{text-align:left;white-space:normal;min-width:124px;max-width:240px;height:auto;padding:7px 11px;overflow-wrap:anywhere}
.dr-wide small{display:block;color:var(--dim);font-size:11.5px;line-height:1.65}
.dr-fact{display:grid;grid-template-columns:75px minmax(0,1fr);gap:10px}
.dr-fact>span{color:var(--dim)}
.dr-wide form .field{margin:0;flex:1;min-width:120px}
.dr-notice{display:flex;gap:14px;align-items:center;margin-top:9px;padding:9px 0;border-top:1px solid var(--bd);flex-wrap:wrap;overflow-wrap:anywhere}
.dr-notice>span:not(.pill){flex:1;min-width:130px}
.dr-notice .pill{max-width:100%;white-space:normal}
[data-dr-notices]:empty{display:none}
@container(max-width:860px){.dr-block{background:var(--bg);border:1px solid var(--bd);border-radius:8px}}
@container(max-width:560px){.wd5 .sheet.dr-wide{padding:14px 12px}.dr-wide .dr-figures{grid-template-columns:1fr 1fr}.dr-wide .dr-report,.dr-wide .dr-compare,.dr-wide .dr-preview{padding:10px}.dr-wide footer{justify-content:flex-start}.dr-wide .field{max-width:100%}.dr-block{padding:12px}.dr-block .flex{gap:8px}}
`
