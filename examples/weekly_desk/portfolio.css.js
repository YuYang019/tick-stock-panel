function wdPortfolioCss(){
  return `
.pf-cutoff{margin:0 14px 10px;gap:6px}
.pf-cutoff .btn[aria-pressed=true]{color:var(--blue);background:var(--tint)}
.pf-strip,.pf-group,.pf-home{display:flex;align-items:center;justify-content:space-between;gap:7px 16px;flex-wrap:wrap}
.pf-home{font-size:13px;padding:10px 15px;border:var(--sep);border-radius:8px;background:var(--bg)}
.pf-home small{color:var(--mut)}
.pf-strip,.pf-group{padding-top:7px;color:var(--mut);font-size:12px}
.pf-strip b:not(.amber),.pf-group b{color:var(--ink);font-weight:500}
.pf-strip b{padding-left:4px}
.wd-book .wh-stats{grid-template-columns:1fr 1fr 1.25fr auto}
.wd-book .wh-stats[hidden],.wd-book .wh-funds[hidden]{display:none}
.wd-book .pf-summary{border-top:var(--sep);padding:8px 18px}
.wd-book .pf-summary>summary{color:var(--blue);font-size:13px}
.pf-summary [data-pf-status]{margin-left:8px;color:var(--mut)}
.pf-summary [data-pf-status].amber{color:var(--amber)}
.wd-book [data-portfolio-risk] .link{border:0;background:none;color:var(--blue);padding:0}
[data-portfolio-risk]{font-size:13px;line-height:1.7;overflow-wrap:anywhere}
[data-portfolio-risk] p,[data-portfolio-detail] p{font-size:12.5px;color:var(--mut);line-height:1.8;margin-top:5px}
[data-portfolio-detail] .wh-focus{margin:12px 0}
[data-portfolio-detail] :is(.wh-fact,details){padding:10px 0;border-top:1px solid var(--bd)}
[data-portfolio-detail] summary{color:var(--blue);font-size:12px;cursor:pointer}
.pf-type{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;font-size:13px}
.pf-block{margin-top:12px;padding-top:10px;border-top:var(--sep)}
.pf-group>span{font-variant-numeric:tabular-nums}
.pf-group [data-pf-stock]{white-space:normal;overflow-wrap:anywhere}
@container(max-width:960px){
 .wd-book .wh-stats{grid-template-columns:1fr 1fr 1fr}
}
@container(max-width:720px){
 .wd-book .wh-stats{grid-template-columns:repeat(2,minmax(0,1fr))}
 .wd-book .wh-stats>div:nth-child(3){grid-column:1/-1}
 .wd-book .wh-stats>div:nth-child(3) small{display:inline-block;margin-right:8px}
 .wd-book .wh-stats strong{font-size:14px}
 .wd-book .pf-summary{padding:8px 12px}
 .pf-group{gap:3px}
 .wd-book .wh-stats br{display:none}
 .wd-book .wh-stats>small{display:flex;gap:8px}
}
`
}
