
function wdPortfolioCss(){
  return `
.pf-cutoff{margin:0 14px 10px;gap:6px}
.pf-cutoff .btn[aria-pressed=true]{color:var(--blue);background:var(--tint)}
.pf-strip,.pf-group,.pf-head{display:flex;align-items:center;justify-content:space-between;gap:8px 12px;flex-wrap:wrap}
.pf-head{margin:8px 0 14px}
.pf-strip,.pf-group{padding-top:10px;color:var(--mut);font-size:12px}
.pf-strip b:not(.amber),.pf-group b{color:var(--ink);font-weight:500}
.pf-strip b{padding-left:4px}
.pf-switch{display:flex;gap:3px;border-radius:8px;background:var(--lift);padding:3px;max-width:100%;flex-wrap:wrap}
.wd-book .pf-switch button{color:var(--mut);border:0;background:transparent;font-size:12px;min-height:29px;padding:5px 10px}
.wd-book .pf-switch [aria-pressed=true]{background:var(--bg);color:var(--blue);font-weight:600}
.wd-book [data-pf-tabs] .link,.wd-book [data-portfolio-risk] .link{border:0;background:none;color:var(--blue);padding:0}
.wd-book[data-pf-active=risk] :is(.wh-list,[data-chart],[data-trades],[data-evidence]),.wd-book[data-pf-active=lots] :is([data-chart],[data-trades]){display:none}
[data-portfolio-risk]{font-size:13px;line-height:1.7;overflow-wrap:anywhere}
[data-portfolio-risk] p,[data-portfolio-detail] p{font-size:12.5px;color:var(--mut);line-height:1.8;margin-top:5px}
[data-portfolio-detail] .wh-focus{margin:12px 0}
[data-portfolio-detail] :is(.wh-fact,details){padding:10px 0;border-top:1px solid var(--bd)}
[data-portfolio-detail] summary,[data-portfolio-risk] summary{color:var(--blue);font-size:12px;cursor:pointer}
.pf-note{padding:12px 15px;display:flex;align-items:flex-start;gap:10px;margin:13px 0 16px;background:var(--tint);color:var(--blue);border-radius:8px}
.pf-note.warn{background:color-mix(in srgb,var(--amber) 9%,var(--bg));color:var(--amber)}
.pf-note svg{flex:none;margin-top:2px}
.pf-metrics,.pf-split,.pf-line{display:grid;align-items:center;gap:14px}
.pf-metrics{grid-template-columns:repeat(4,minmax(0,1fr));padding:6px 0}
.pf-metrics>div{padding-left:18px;border-left:1px solid var(--bd)}
.pf-metrics>div:first-child{border:0;padding:0}
.pf-metrics strong{font-family:var(--mono);font-size:clamp(15px,2cqi,19px);display:block;margin:4px 0;font-weight:500}
.pf-example{margin:12px 0}
.pf-example b{display:block;font-size:13px;margin:5px 0}
.pf-split{grid-template-columns:minmax(0,1.32fr) minmax(0,1fr);align-items:stretch}
.wd-book .pf-line{grid-template-columns:1.1fr .85fr 1.2fr 1fr;width:100%;border:0;border-radius:0;background:none;border-bottom:1px solid var(--bd);text-align:right;padding:13px 2px;min-height:58px}
.wd-book button.pf-line:hover{background:var(--tint)}
.pf-line:first-of-type:not(button){color:var(--dim);font-size:12px}
.pf-line span:first-child{text-align:left}
.pf-line i{background:var(--lift);width:38%;height:6px;border-radius:4px;display:inline-block;margin-right:9px;vertical-align:middle}
.pf-line u{display:block;background:var(--blue);height:100%;border-radius:4px}
.pf-block{margin:12px 0;padding:12px 0;border-block:1px solid var(--bd)}
.pf-block details{margin-top:12px}
.pf-meter{position:relative;height:11px;background:var(--lift);border-radius:4px;margin:28px 0 16px}
.pf-meter div,.pf-meter b,.pf-meter i{position:absolute;top:0;left:0;height:100%;background:var(--amber);border-radius:4px}
.pf-meter b{background:var(--blue)}.pf-meter i{width:1px;top:-6px;height:23px;background:var(--mut)}
@container(max-width:960px){.pf-split{grid-template-columns:minmax(0,1fr)}}
@container(max-width:780px){
 .pf-metrics{grid-template-columns:1fr 1fr}
 .pf-metrics>div{border:0;padding:0}
 .pf-line i{display:none}
 .wd-book .pf-line{gap:6px;grid-template-columns:1.1fr .85fr .85fr 1.1fr;font-size:12px}
 .wd-book .pf-switch button{padding-inline:6px}
 .pf-group{gap:3px}
}
@media(max-width:740px){.pf-strip{display:grid;grid-template-columns:1fr 1fr}.pf-strip span:last-child{grid-column:1/-1}}
`
}
