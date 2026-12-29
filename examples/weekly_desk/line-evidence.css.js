const lcStyle=`
.wd5 .sheet.lc-wide{width:min(900px,98vw)}
.lc-evidence{container:cyclePanel / inline-size;font-size:13px;overflow-wrap:anywhere}
.lc-call{background:var(--tint);color:var(--ink);border-radius:8px;padding:12px 14px;margin-block:10px;line-height:1.65}
.lc-call>b{color:var(--blue);font-size:15px}
.lc-call.warn{border-left:3px solid var(--amber)}
.lc-call.warn>b{color:var(--amber)}
.lc-call small,.lc-block small{color:var(--mut);display:block}
.lc-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.lc-block{border:1px solid var(--bd);border-radius:8px;padding:13px;min-width:0}
.lc-block h3{margin:0 0 7px;font-size:14px;line-height:1.55}
.lc-block p,.lc-prior p{margin:6px 0;color:var(--mut);line-height:1.65}
.lc-row{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr) minmax(0,1fr);gap:6px;padding:5px 0;align-items:center}
.lc-row>span:not(:first-child){text-align:right}
.lc-label{color:var(--mut);border-bottom:var(--sep);font-size:12px;margin-top:6px}
.lc-inline,.lc-prior{margin-top:12px}
.lc-inline>summary,.lc-prior>summary{cursor:pointer;color:var(--blue);font-size:13px;padding:6px 0}
.lc-chart{margin:0}
.lc-chart figcaption{font-size:12px;color:var(--mut)}
.lc-chart b,.lc-review{color:var(--blue)}
.lc-chart svg{display:block;width:100%;margin-top:12px}
.lc-chart polyline{fill:none;stroke:var(--mut);stroke-width:1.4;stroke-linejoin:round}
.lc-chart polyline:last-child{stroke:var(--blue);stroke-width:2.6}
.wd5 .lc-link.link{display:flex;white-space:normal;text-align:left;padding:6px var(--fc-pad,12px);font-size:12px;max-width:100%;overflow-wrap:anywhere}
@container cyclePanel (max-width:590px){
 .lc-grid{grid-template-columns:minmax(0,1fr);gap:8px}
 .lc-block,.lc-call{padding:10px}
 .lc-row{font-size:12px}
}
`
