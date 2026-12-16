const wdWorkbenchCss=`
.wd5 .wb-row,.wd5 .wb-trade,.wb-ping,.wb-counts,.wb-review{display:grid;min-width:0;align-items:center;gap:12px}
.wd5 .wb-row,.wd5 .wb-trade,.wb-ping{width:100%;text-align:left;padding:12px 16px;border-top:1px solid var(--bd);font-size:12px;line-height:1.55}
.wd5 .wb-row{grid-template-columns:1fr 1.18fr .8fr .82fr .9fr 1.26fr 1.14fr 1.32fr .72fr}
.wb-row>span,.wb-ping>span,.wb-review>*{min-width:0;overflow-wrap:anywhere}
.wb-row>span small,.wb-trade small,.wb-ping small,.wb-record small,.wb-counts b{display:block;margin-top:3px;font-size:11px;color:var(--dim)}
.wb-row .plot.mini{width:100%;height:42px}
.wb-row .pill{white-space:normal}
.wb-row b,.wb-trade b,.wb-ping b{font-size:13px}
.wb-row[role=button]{cursor:pointer}
.wb-row[role=button]:hover,.wb-trade.active,.wb-ping:hover,.wb-trade:hover{background:var(--tint)}
.wb-row .link{font-size:11.5px;padding:0}
.wb-row .wb-num{font-family:var(--mono)}
.wd5 .wb-row.wb-head,.wd5 .wb-trade.wb-head{padding-block:8px;background:var(--lift);color:var(--mut);font-size:11.5px}
.wb-ping{grid-template-columns:1fr 1.2fr .65fr;padding:9px 0}
.wb-ping>span:last-child{text-align:right}
.wb-proof{padding:9px 14px;margin-bottom:12px;background:var(--tint);border-radius:6px;display:grid;gap:6px;font-size:12px;line-height:1.75}
.wb-review .wb-proof{display:flex;flex-wrap:wrap;justify-content:space-between}
.wb-review .wb-proof b{display:block;margin-top:4px}
.wb-industries{margin-bottom:12px}
.wb-title{gap:8px}
.wb-title .select{font-size:12px}
.wb-list .wb-num small{font-family:inherit}
.wb-row .plot.mini .drawing{width:100%;height:100%}
.wb-record,.wb-filter{padding:11px 14px;border-block-start:1px solid var(--bd)}
.wb-form{display:flex;align-items:center;flex-wrap:wrap;gap:10px;padding-block:12px}
.wb-form input{max-width:100%;border:1px solid var(--bd);background:var(--canvas);color:var(--ink);padding:7px 10px;border-radius:6px}
.wb-form label{display:grid;gap:4px}
.wb-review{grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);align-items:start}
.wb-counts{grid-template-columns:repeat(4,1fr);margin-top:14px;color:var(--dim);font-size:12px}
.wb-counts b{font-size:17px;color:var(--ink)}
.wd5 .wb-trade{grid-template-columns:1.3fr repeat(3,1fr)}
.wb-trade>*:not(:first-child){text-align:right}
.wb-trade.active{box-shadow:inset 3px 0 var(--action)}
.wb-trade.active b:first-child{color:var(--blue)}
.wb-industries .wp-industries{display:flex;gap:14px;flex-wrap:wrap;max-height:220px;overflow:auto}
.wb-industries .recap-direction{display:flex;width:auto;flex:1 1 180px;gap:7px;align-items:center;justify-content:space-between;padding:4px 0}
.wb-industries .recap-direction>span:nth-child(4),.wb-industries .recap-caption{display:none}
.wb-industries .recap-bars{height:22px;width:40px}
.wb-industries .panel{padding:10px 16px}
.wd5 .wb-filter .select,.wb-list .select{max-width:100%}
.wd5 .recap{gap:12px}
.wd5 .recap-hero{padding-block:12px}
.wd5 .recap-hero .recap-title{font-size:16px}
.wd5 .ws-switch .btn{font-size:12px}
.wd5 .wb-lab{white-space:nowrap}
@container (max-width:1120px){
.wd5 .wb-row{grid-template-columns:1.1fr .85fr .84fr .94fr 1.28fr 1.14fr 1.32fr .78fr;gap:8px;padding-inline:11px}
.wd5 .wb-row>span:nth-child(2){display:none}
}
@container (max-width:900px){
.wd5 .wb-row{grid-template-columns:repeat(4,minmax(0,1fr));row-gap:10px}
.wd5 .wb-row.wb-head{display:none}
.wb-review{grid-template-columns:minmax(0,1fr)}
.wb-review>[data-story]{grid-row:1}
.wb-counts{grid-template-columns:1fr 1fr}
.wb-row>span:nth-child(3):before{content:"周收 "}
.wb-row>span:nth-child(5):before{content:"13 周 "}
}
@container (max-width:590px){
.wd5 .wb-row{grid-template-columns:1fr 1fr;gap:10px 8px;padding:14px}
.wd5 .wb-trade{padding:10px 7px;gap:4px;font-size:11px}
.wb-trade b,.wb-trade small{font-size:11px}
.wb-ping{gap:7px}
.wb-row>span:last-child{justify-content:start}
.wb-row .link{font-size:12px}
.wb-filter{gap:6px}
.wd5 .wb-lab .ico{display:none}
}
`
