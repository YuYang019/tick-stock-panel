const pdStyle=`
.wd5 .sheet.ml-wide:has([data-pulse]){width:min(1150px,98vw)}
[data-pulse]{container:pd / inline-size;font-size:13px;overflow-wrap:anywhere}
[data-pulse] button,.pd-compare{white-space:normal;overflow-wrap:anywhere}
.pd-date{margin:13px 0;gap:7px}.pd-date>div,.pd-content .row>div{gap:12px}
.pd-layout{display:grid;grid-template-columns:minmax(210px,26%) minmax(0,1fr);gap:16px;align-items:start}
.pd-left{display:grid;gap:4px;max-height:62vh;overflow:auto}
.pd-left button{display:block;text-align:left;padding:13px 12px;border:1px solid transparent;border-radius:8px;width:100%;line-height:1.55}
.pd-left button>span{display:flex;align-items:center;justify-content:space-between;gap:8px}
.pd-left .pill{white-space:nowrap}
.pd-left button[aria-pressed=true],.pd-left button:hover,.pd-row:hover{background:var(--tint)}
.pd-left button[aria-pressed=true]{border-color:var(--action);color:var(--blue)}
.pd-left small,.pd-row small{display:block;margin-top:4px;color:var(--mut)}
.pd-content{min-width:0;padding:18px;line-height:1.65;scroll-margin-top:5px}
.pd-content h2{font-size:16px}.pd-content .row,.pd-date{gap:10px}
.pd-tabs{gap:14px;border-bottom:var(--sep);margin:10px 0}
.pd-tabs button{padding-block:6px;font-size:13px;border-bottom:2px solid transparent}
.pd-tabs button[aria-pressed=true]{color:var(--blue);border-color:var(--action)}
.pd-charts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:15px 0 18px}
.pd-charts section{padding:14px;background:var(--lift);border-radius:8px;min-width:0}
.pd-charts h3{font-size:13px}
.pd-bars{display:flex;justify-content:space-between;gap:4px;margin-top:10px}
.pd-bars>div{flex:1;text-align:center;min-width:0;font-size:12px}
.pd-bars i{display:flex;align-items:end;width:min(70%,24px);height:54px;margin:4px auto}
.pd-bars u,.pd-ratio u{display:block;width:100%;background:var(--action);border-radius:3px}
.pd-bars>div:not(:last-child) u{opacity:.46}.pd-bars>div:last-child{color:var(--blue)}
.pd-bars small{font-size:11px}.pd-ratio{display:grid;grid-template-columns:75px 1fr auto;align-items:center;gap:8px;margin-top:12px}
.pd-ratio i{background:var(--bd);height:7px;border-radius:4px}.pd-ratio u{height:100%}
.pd-ratio b{font:600 12px var(--mono);min-width:54px;text-align:right}
[data-pd-list]{max-height:42vh;overflow:auto;margin-top:7px}
.pd-row{display:grid;grid-template-columns:1.1fr 1.25fr .86fr .88fr 1.1fr 15px;gap:7px;align-items:center;text-align:right;padding:10px 5px;width:100%;border-bottom:var(--sep);font-size:13px}
.pd-head{padding-block:6px;position:sticky;top:0;background:var(--bg);font-size:12px;color:var(--mut)}
.pd-row>span:first-child{text-align:left}.pd-mini svg{width:min(100%,102px);height:31px;stroke:var(--blue);stroke-width:1.6;fill:none}
[data-pd-peer],[data-pd-week]{max-width:100%;min-width:0}
.pd-compare>div{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;padding:12px 0;border-bottom:var(--sep);text-align:right;font-size:13px}
.pd-compare>div>:first-child{text-align:left;color:var(--mut)}
.wp-prefs [data-sector-choice]{max-width:100%;flex:1 1 160px;min-width:0}
@container pd (max-width:910px){.pd-charts{grid-template-columns:1fr}}
@container pd (max-width:690px){
.pd-layout{grid-template-columns:100%;gap:10px}.pd-left{grid-template-columns:repeat(2,minmax(0,1fr));max-height:190px}
.pd-left button{padding:7px;font-size:12px}.pd-left button>span{gap:5px;flex-wrap:wrap}.pd-date small{font-size:11px}.pd-left button>span>b{font-size:12px}
.pd-left small,.pd-row .pd-mini{display:none}.pd-content{padding:10px}
.pd-row{grid-template-columns:1.15fr .83fr .95fr 1.13fr 13px;font-size:12px;gap:3px;padding-inline:0}
.pd-head{font-size:11px}.pd-charts section{padding:10px}.pd-tabs{gap:8px}.pd-tabs button{font-size:12px}
.pd-bars small{font-size:10px}.pd-bars i{height:42px}
}
`
