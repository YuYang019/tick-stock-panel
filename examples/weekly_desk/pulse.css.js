const pdStyle=`
.wd5 .sheet.ml-wide:has([data-pulse]){width:min(1150px,98vw)}
[data-pulse]{container:pd / inline-size;font-size:13px;overflow-wrap:anywhere}
[data-pulse] button,.pd-compare,.pd-proof,.pd-origin{white-space:normal;overflow-wrap:anywhere}
.pd-date{margin:12px 0;gap:7px}.pd-date>small{text-wrap:balance}.pd-date>div,.pd-content .row>div{gap:12px}
.pd-layout{display:grid;grid-template-columns:minmax(218px,25%) minmax(0,1fr);gap:17px;align-items:start}
.pd-rail,.pd-content{min-width:0}
.pd-rail .pd-phase{width:100%;padding:5px 8px;font-size:12px;margin-bottom:9px;min-height:32px}
.pd-left button b{overflow-wrap:anywhere;min-width:0}
.pd-left button>span{flex-wrap:wrap}
.pd-toggle.link{display:none}
.pd-filters{display:flex;flex-wrap:wrap;gap:5px;margin-block:8px}
.pd-filters button{flex:1 1 auto;background:var(--lift);color:var(--mut);font-size:12px;line-height:1.5;
  min-height:31px;padding:5px 7px;border-radius:5px}
.pd-filters button[aria-pressed=true],.pd-filters button:hover{background:var(--tint);color:var(--blue);font-weight:600}
.pd-rail .pd-filters{margin-top:0}.pd-rail .pd-filters button{padding-inline:5px}
.pd-rail .field,.pd-rail .pd-why{margin:0 0 9px}
.pd-left{display:grid;grid-template-columns:100%;gap:5px;max-height:62vh;overflow:auto}
.pd-left button{display:block;text-align:left;padding:10px 11px;border:1px solid transparent;border-radius:7px;width:100%;line-height:1.55}
.pd-left button>span{display:flex;align-items:center;justify-content:space-between;gap:6px}
.pd-left .pill{white-space:nowrap}
.pd-left button[aria-pressed=true],.pd-left button:hover,.pd-row:hover,.pd-row[data-pd-target]{background:var(--tint)}
.pd-left button[aria-pressed=true]{border-color:var(--action);color:var(--blue)}
.pd-left button:focus-visible,.pd-row:focus-visible{outline-offset:-2px}
.pd-left small,.pd-row small{display:block;margin-top:3px;color:var(--mut)}
.pd-total{margin:12px 3px 0;padding:12px 8px;border-top:var(--sep);color:var(--mut);font-size:12px;line-height:1.7}
.pd-total small{display:block;color:inherit}.pd-total .link{padding-block:4px}
.pd-content{padding:16px 18px;line-height:1.65;scroll-margin-top:5px}
.pd-content h2{font-size:16px}.pd-content .row,.pd-date{gap:10px}
.pd-content>small{display:block;margin-top:6px}
.pd-tabs{gap:0 14px;border-bottom:var(--sep);margin-top:10px}
.pd-tabs button{padding-block:6px;font-size:13px;border-bottom:2px solid transparent}
.pd-tabs button[aria-pressed=true]{color:var(--blue);border-color:var(--action);font-weight:600}
.pd-tabs .link{margin-left:auto;font-size:12px}
.pd-content .pd-headline{margin:14px 0 2px;font-size:15px}
.pd-charts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin-top:12px}
.pd-charts section{padding:12px 13px;background:var(--lift);border-radius:7px;min-width:0}
.pd-charts h3{font-size:13px}.pd-width-detail{display:none}
.pd-bars{display:flex;justify-content:space-between;gap:4px;margin-top:8px}
.pd-bars>div{flex:1;text-align:center;min-width:0;font-size:12px}
.pd-bars i{display:flex;align-items:end;width:min(62%,24px);height:43px;margin:3px auto}
.pd-bars u,.pd-ratio u{display:block;width:100%;background:var(--action);border-radius:3px}
.pd-bars>div:not(:last-child) u{opacity:.46}.pd-bars>div:last-child{color:var(--blue)}
.pd-bars small{font-size:11px}.pd-ratio{display:grid;grid-template-columns:75px 1fr auto;align-items:center;gap:8px;margin-top:9px;font-size:12px}
.pd-ratio i{background:var(--bd);height:6px;border-radius:4px}.pd-ratio u{height:100%}
.pd-ratio b{font:600 12px var(--mono);min-width:54px;text-align:right}
.pd-overlap{display:flex;align-items:center;flex-wrap:wrap;gap:4px 9px;font-size:12px;color:var(--mut);margin-top:9px}
.pd-watch{margin-top:14px}.pd-watch small{margin-left:4px}
.pd-expand.link{margin:7px auto 0;justify-content:center}
[data-pd-list]{max-height:42vh;overflow:auto;margin-top:7px;scroll-padding-top:34px}
.pd-row{display:grid;grid-template-columns:1.1fr 1.25fr .86fr .88fr 1.13fr 15px;gap:6px;align-items:center;text-align:right;padding:8px 5px;width:100%;border-bottom:var(--sep);font-size:13px}
.pd-row>span{min-width:0}
.pd-head{padding-block:6px;position:sticky;top:0;background:var(--bg);font-size:12px;color:var(--mut)}
.pd-row>span:first-child{text-align:left}.pd-mini svg{width:min(100%,102px);height:31px;stroke:var(--blue);stroke-width:1.6;fill:none}
.pd-content details summary{cursor:pointer;color:var(--mut)}
.pd-content details p{margin-top:7px}
[data-pd-prior]{padding:8px 0;border-bottom:var(--sep)}
[data-pd-prior] b{color:var(--ink)}
[data-pd-peer],[data-pd-week]{max-width:100%;min-width:0}
.pd-compare>div{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;padding:12px 0;border-bottom:var(--sep);text-align:right;font-size:13px}
.pd-compare>div>:first-child{text-align:left;color:var(--mut)}
.pd-origin.lt-group{display:block}.pd-origin>.row{gap:4px 8px}.pd-origin>small{display:block;margin-top:4px;color:var(--mut)}
.pd-proof .hint{margin-top:8px}.pd-proof .hint p{margin-top:4px}
.pd-proof h3{margin:14px 0 6px}.pd-proof .row{gap:6px;align-items:baseline;margin-block:6px}
.pd-proof .row>span,.pd-dupe span{min-width:0}
.pd-chips,.pd-dupe{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:10px}
.pd-chip{font-size:12px;border:1px solid var(--bd);border-radius:6px;padding:6px 10px;line-height:1.55}
.pd-chip:hover{color:var(--blue);background:var(--tint)}
.pd-dupe{justify-content:space-between;margin:0;padding:10px 0;border-bottom:var(--sep)}
.wp-prefs [data-sector-choice]{max-width:100%;flex:1 1 160px;min-width:0}
@container pd (max-width:860px){.pd-charts{grid-template-columns:1fr}.pd-content{padding:13px}}
@container pd (max-width:690px){
.pd-layout{grid-template-columns:100%;gap:11px}
.pd-charts>section:first-child{display:none}.pd-width-detail{display:block;padding:10px;background:var(--lift);margin-block:8px;border-radius:7px}
.pd-rail{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;border-bottom:var(--sep);padding-bottom:9px}
.pd-rail .pd-toggle.link{display:flex}
.pd-rail:not(.pd-open)>:not(.pd-toggle,.pd-total),.pd-total b,.pd-total small{display:none}
.pd-open .pd-toggle svg{transform:rotate(180deg)}
.pd-total{order:1;margin:0;padding:0;border:0}.pd-rail>:not(.pd-toggle,.pd-total){order:2;flex:1 0 100%;margin:0}
.pd-rail:not(.pd-open) .pd-phase{display:none}
.pd-left{grid-template-columns:repeat(2,minmax(0,1fr));max-height:210px}
.pd-left button{padding:7px;font-size:12px}.pd-left button>span{gap:5px;flex-wrap:wrap}.pd-date small{font-size:12px}
.pd-left small,.pd-row .pd-mini{display:none}.pd-content{padding:0;border:0}
.pd-row{grid-template-columns:1.15fr .83fr .95fr 1.13fr 13px;font-size:12px;gap:3px;padding-inline:0}
.pd-head{font-size:11px}.pd-charts section{padding:10px}.pd-tabs{gap:0 8px}.pd-tabs button{font-size:12px}
.pd-bars small{font-size:10px}.pd-bars i{height:37px}.pd-content .pd-headline{font-size:14px}
.pd-filters button{padding:7px 6px}.pd-tabs .link{margin-left:0}
}
@container pd (max-width:385px){
.pd-content .pd-filters button{flex-basis:42%}.pd-content .pd-headline{margin-top:9px}
.pd-charts{gap:8px}.pd-date{margin-block:8px}.pd-row{font-size:11.5px}.pd-head{font-size:11px}
}
`
