const wdLineBoardStyle=`
.lb-board .ml-toolbar input[data-lb-search]{margin:0;width:min(240px,100%)}
.lb-board .lb-day{display:block;margin-top:10px;color:var(--mut)}
.lb-grid{display:grid;grid-template-columns:minmax(215px,29%) minmax(0,1fr);gap:16px;align-items:start}
.lb-options{border:1px solid var(--bd);border-radius:8px;max-height:min(62vh,640px);overflow:auto}
.lb-options button,.lb-stock{display:flex;justify-content:space-between;align-items:center;gap:10px;
  text-align:left;width:100%;padding:13px 12px;white-space:normal;overflow-wrap:anywhere;
  font-size:13px;line-height:1.55;border-bottom:var(--sep)}
.lb-options button:last-child{border-bottom:none}
.lb-options small{display:block;color:var(--mut);margin-top:3px}
.lb-options button[aria-pressed=true],.lb-options button:hover,.lb-stock:hover{background:var(--tint);color:var(--blue)}
.lb-options button[aria-pressed=true]{box-shadow:inset 3px 0 var(--action)}
.lb-options button[aria-pressed=true] small{color:var(--blue)}
.lb-options button:focus-visible,.lb-stock:focus-visible{outline-offset:-2px}
.lb-detail{min-width:0;padding:18px;overflow-wrap:anywhere;scroll-margin-top:8px}
.lb-detail .lb-metrics{background:var(--lift);padding:12px 14px;border-radius:7px;line-height:1.5}
.lb-detail .lb-metrics small,.lb-stock small{color:var(--mut)}
.lb-detail .lb-metrics b{font:600 14px/1.5 var(--mono);margin:4px 0 0}
.lb-stock{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr) minmax(0,.87fr) 16px;
  color:var(--mut);font-size:12px;padding:11px 6px}
.lb-stock b{font-size:13px;color:var(--ink)}
.lb-stock small{font-family:var(--mono)}
.lb-stock .pill{white-space:normal}
.lb-stock .ico{justify-self:end}
@container mainlines (max-width:700px){
  .lb-board .ml-toolbar input[data-lb-search]{width:100%;flex:1 1 100%}
  .lb-grid{grid-template-columns:minmax(0,1fr);gap:12px}
  .lb-options{max-height:min(32vh,260px)}
  .lb-options button{padding:10px}
  .lb-detail{padding:12px}
  .lb-detail .lb-metrics{padding:9px;gap:6px}
  .lb-detail .lb-metrics b{font-size:13px}
}
@container mainlines (max-width:450px){
  .lb-board .ml-sort{width:100%}
  .lb-board .ml-sort button{padding:7px 3px;font-size:12px;flex:1}
  .lb-stock{grid-template-columns:minmax(0,1fr) auto 14px;gap:4px 8px}
  .lb-stock>span:first-child{grid-column:1/-1}
  .lb-stock .pill{padding:1px 5px}
  .lb-detail .btn{width:100%}
}
`
