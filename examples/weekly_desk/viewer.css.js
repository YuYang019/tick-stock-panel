const vwCss=`
.wm-views,.wm-board .recap-tabs{display:flex;align-items:center;gap:3px;border-radius:8px;padding:3px;border:1px solid var(--bd);background:var(--canvas)}
.wm-views button,.wm-board .recap-tabs button,.vw-tools button:not(.link){padding:6px 12px;color:var(--mut);font-size:13px;border-radius:5px}
.wm-views button.on,.wm-board .recap-tabs button.on,.vw-tools button.on{background:var(--tint);color:var(--blue);font-weight:600}
.wm-views .wm-auto{font-size:11px;padding:5px 7px;color:var(--dim)}
.wm-views .wm-auto[aria-pressed=true]{color:var(--blue)}
.wm-card .wm-views button{padding-block:5px}
.wm-head{padding:10px 16px;gap:10px}
.wm-head .select,.wm-head .btn{font-size:12px}
.wm-row{display:grid;grid-template-columns:23px minmax(118px,1.1fr) 1fr .83fr .8fr .9fr 1.64fr 1.16fr 1.28fr 27px;align-items:center;gap:10px;min-height:64px;padding:7px 16px;border-top:var(--sep);font-size:13px}
.wm-row.wm-promoted{background:var(--tint);box-shadow:inset 3px 0 var(--blue)}
.wm-board .recap-tabs{flex-wrap:wrap}
.wm-head [data-a="wmFollow"]{font-weight:600}
.wm-row[role=button]{cursor:pointer}
.wm-row[role=button]:hover{background:var(--lift)}
.wm-row>*{min-width:0}
.wm-row small{display:block;font-size:11.5px;margin-top:3px;line-height:1.5}
.wm-row .end{font-family:var(--mono);font-size:13px}
.wm-row .end b.blue{font-size:16px;color:var(--blue)}
.wm-row .spark{display:block;width:100%;max-height:40px}
.wm-row .pill{display:inline-block;font-size:11px;padding:2px 6px}
.wm-label{background:var(--lift);color:var(--mut);font-size:12px;min-height:36px;padding-block:4px}
.wm-label .link{font-size:12px;padding:2px 0}
.wm-board .wm-head:last-child{border-top:var(--sep)}
.wm-row .star.on{color:var(--amber)}
@container(max-width:1180px){
 .wm-row{grid-template-columns:20px 1fr .92fr .78fr .85fr .92fr 1.52fr 1.24fr 27px;gap:8px;padding-inline:10px}
 .wm-row>*:nth-child(8){display:none}
}
@container(max-width:980px){
 .wm-row{grid-template-columns:18px 1fr .85fr .96fr 1fr 1.5fr 26px}
 .wm-row>*:nth-child(3),.wm-row>*:nth-child(9){display:none}
}
@container(max-width:730px){
 .wm-head{padding:10px}
 .wm-head>.flex{width:100%;justify-content:space-between}
 .wm-head .recap-tabs{order:0}
 .wm-row small{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
 .wm-views{order:3;width:100%}
 .wm-views button:not(.wm-auto){flex:1}
 .wm-head .flex{flex-wrap:wrap;gap:4px}
 #wm-find{width:148px}
 .wm-board .recap-tabs button{padding:5px 7px;font-size:12px}
 .wm-row{grid-template-columns:16px minmax(0,1fr) 54px 66px 1.2fr;gap:4px;padding:7px 6px;font-size:11px}
 .wm-row .end,.wm-label .link,.wm-row .end b.blue{font-size:11px}
 .wm-row small{font-size:10px}
 .wm-row>*:nth-child(5),.wm-row>*:nth-child(10){display:none}
}
main.vw-active{padding:0 16px 0;max-width:none}
main.vw-active .foot{display:none}
.vw-top{min-height:54px;gap:6px;padding-block:7px;flex-wrap:wrap}
.vw-top .vw-back .clip{max-width:clamp(145px,29cqw,410px)}
.vw-shell{display:grid;grid-template-columns:174px minmax(0,1fr) clamp(322px,28cqw,424px);gap:12px;height:max(555px,var(--room,calc(100dvh - 140px)));font-size:13px}
.vw-shell.vw-wide{grid-template-columns:minmax(0,1fr) clamp(340px,30cqw,460px)}
.vw-shell.vw-wide .vw-rail{display:none}
.vw-shell>.panel{min-height:0;display:flex;flex-direction:column;overflow:hidden;border-radius:8px}
.vw-rail>.row,.vw-rail>small{padding:9px 10px;gap:4px;white-space:nowrap}
.vw-rail>.row small{font-size:11px}
.vw-codes{display:flex;flex-direction:column}
.vw-codes button{flex:1 0 auto;min-height:49px;max-height:79px}
.vw-right .vw-pane>.life-band{flex-wrap:wrap}
.vw-rail>.row,.vw-title{border-bottom:var(--sep)}
.vw-rail>small{border-top:var(--sep)}
.vw-codes,.vw-pane{flex:1;min-height:0;overflow:auto;scrollbar-width:thin}
.vw-codes button{width:100%;text-align:left;border-bottom:var(--sep);padding:5px 10px;display:block}
.vw-codes button>.row{gap:5px}
.vw-codes button small{display:block;margin-top:3px;font-size:11.5px}
.vw-codes button[aria-pressed=true]{background:var(--tint);box-shadow:inset 3px 0 var(--action)}
.vw-codes button:hover,.vw-tabs button:hover{background:var(--lift)}
.vw-title{padding:11px 13px;gap:5px}
.vw-title h2{font-size:18px}
.vw-title b{font:600 19px var(--mono)}
.vw-title .flex{gap:6px}
.vw-tools{padding:5px 12px;gap:2px}
.vw-tools .flex{gap:6px}
.vw-tools button:not(.link){font-size:12px;padding:4px 7px}
.vw-shell>.vw-center{overflow:auto;container-type:inline-size}
.vw-value{padding:6px 12px 8px;border-bottom:var(--sep);font-variant-numeric:tabular-nums}
.vw-value>small{font-size:11px;color:var(--mut)}
.vw-value>div{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:6px;margin-top:4px}
.vw-value span{display:grid;gap:2px;min-width:0}
.vw-value span small{font-size:11px;color:var(--mut)}
.vw-value b{font:500 12px var(--mono);overflow-wrap:anywhere}
@container(max-width:640px){.vw-value>div{grid-template-columns:repeat(3,minmax(0,1fr))}}
.vw-center .chartwrap{min-height:375px;flex:1 1 auto;overflow:auto;padding:0 9px}
.vw-center slot{display:block;height:100%}
.vw-stats{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:5px;padding:10px;border-top:var(--sep)}
.vw-stats small{font-size:11px}
.vw-stats b{display:block;font:500 14px var(--mono);margin-top:3px}
.vw-right{overflow-wrap:anywhere}
.vw-reader,.vw-levels{--dim:color-mix(in srgb,var(--mut) 88%,var(--bg))}
.vw-reader{--inset:15px;--rule:1px solid color-mix(in srgb,var(--bd) 70%,transparent);line-height:1.55}
.vw-summary{flex:none;padding:13px var(--inset) 14px;background:var(--tint);border-bottom:var(--sep);max-height:32%;overflow:auto}
.vw-summary .row{color:var(--blue);line-height:20px;font-weight:500}
.vw-summary time{color:var(--dim);font-size:12px;white-space:nowrap;font-weight:400}
.vw-summary h3{font-size:19px;line-height:1.5;margin:6px 0 4px}
.vw-summary p{margin:0;color:var(--mut);font-size:13px;line-height:1.6}
.vw-summary small{display:block;margin-top:4px}
.vw-mobile-stock{display:none}
.vw-tabs{flex:none;display:flex;gap:3px;padding:0 7px;border-bottom:var(--sep)}
.vw-tabs button{flex:1;text-align:center;white-space:nowrap;height:43px;color:var(--mut);font-size:13px}
.vw-tabs button[aria-pressed=true]{color:var(--blue);box-shadow:inset 0 -2px var(--action);font-weight:600}
.vw-actions{flex:none;order:3;border-top:var(--sep);padding:3px 12px 10px}
.vw-actions .row{margin-bottom:1px;flex-wrap:wrap;gap:5px}
.vw-actions .link{min-height:32px;gap:4px}
.vw-actions .btn{flex:1;justify-content:center;height:36px;gap:5px;padding-inline:6px}
.vw-actions .btn.primary,.vw-actions .btn.primary:not(:disabled):hover{
 background:color-mix(in srgb,var(--action) 82%,black);
 border-color:transparent
}
.vw-reader .vw-pane{scroll-padding-block:6px;container:dg / inline-size}
.vw-reader [data-sq-response]>small{display:block;padding:10px var(--inset);color:var(--dim)}
.dg-current .dg-next{margin:5px 0 0;padding:0;background:none}
.dg-current .dg-rule{padding:0;margin:3px 0}
.dg-current .dg-rule b{font-size:13px;font-weight:500}
.vw-reader .vw-warning>details>summary>b{color:var(--amber);font-weight:600}
.vw-reader [data-vw-range]>summary{flex-wrap:wrap;gap:2px 5px}
.vw-reader [data-vw-range] .sq-range{margin:0;padding:4px 0;border:0}
.vw-reader [data-vw-range] .sq-timeline{font-size:12px}
.vw-reader [data-vw-range] .sq-timeline small{font-size:11px}
.vw-reader [data-vw-range] .sq-timeline b{font-weight:550;font-variant-numeric:tabular-nums}
.vw-reader [data-vw-range] .sq-range summary{cursor:pointer;color:var(--blue)}
.vw-reader [data-vw-quality]>.vw-content{padding:0;background:var(--bg)}
.vw-reader [data-vw-quality] .vw-block{padding-inline:var(--inset)}
.vw-reader .dg-page{font-size:13px;padding:12px var(--inset);line-height:1.6;border-bottom:var(--sep)}
.vw-reader .dg-page .dg-foot{gap:6px 10px;margin:8px 0;padding:0}
.vw-reader .dg-page .dg-foot:first-child{margin-top:0}
.vw-reader .dg-page .dg-heading{margin-top:11px}
.vw-reader .dg-page h3{font-size:14px}
.vw-reader .dg-grid3{grid-template-columns:1.08fr .82fr 1.1fr}
.vw-reader .dg-page .dg-note,.vw-reader .dg-page .dg-plan{margin-top:1px}
.vw-reader .dg-page .dg-keyline{font-variant-numeric:tabular-nums}
.vw-reader .vw-paths:empty,.vw-reader .vw-thesis:empty{display:none}
.vw-reader .vw-paths .dg-empty,.vw-reader .vw-thesis .dg-empty{padding:5px 0;text-align:left;font-size:12px}
.vw-reader .vw-paths details{margin-bottom:0;padding-bottom:0}
.vw-reader button:focus-visible,.vw-disclosure>summary:focus-visible{outline:2px solid var(--blue);outline-offset:-2px}
.vw-right h2{font-size:14px}
.vw-reader .wq-detail,.vw-reader .vw-logic{padding:0;border:0;font-size:13px;line-height:inherit}
.vw-block{padding:15px var(--inset) 14px;border-bottom:var(--sep)}
.vw-heading{display:flex;align-items:center;justify-content:space-between;gap:5px;margin:0 0 9px}
.vw-heading h3{font-size:14px;line-height:1.5;flex:none}
.vw-heading>span{display:flex;align-items:center;gap:7px;font-size:12px;color:var(--dim);text-align:right}
.vw-heading .link{min-height:20px;gap:1px}
.vw-anchors{padding-bottom:7px}
.vw-anchors .vw-heading{margin-bottom:4px}
.vw-watch,.vw-step,.vw-recent{white-space:normal}
.vw-watch{width:100%;display:grid;grid-template-columns:28px minmax(0,1fr) auto;gap:10px;align-items:center;padding:10px 0;text-align:left}
.vw-watch+.vw-watch,.vw-step+.vw-step{border-top:var(--rule)}
.vw-unit{display:grid;place-items:center;width:27px;height:29px;background:var(--tint);border-radius:6px;font-size:13px;font-weight:600}
.vw-unit.amber{background:color-mix(in srgb,var(--amber) 12%,transparent)}
.vw-watch b,.vw-watch small{display:block}
.vw-watch b{font-size:14px}
.vw-watch small{margin-top:3px;line-height:1.55}
.vw-watch span:last-child{text-align:right;white-space:nowrap}
.vw-watch span:last-child b{font:600 18px/1.24 var(--mono);letter-spacing:-.35px}
.vw-point{display:grid;grid-template-columns:30px minmax(0,1fr);gap:9px;line-height:1.65;color:var(--mut)}
.vw-point+.vw-point{margin-top:7px}
.vw-point span:not(.amber){color:var(--dim)}
.vw-content .life-band,.vw-content .wb-proof{margin:8px 0;line-height:1.6;flex-wrap:wrap}
.vw-pane .wd-topics{margin:10px 13px;padding:8px 0;cursor:pointer;font-size:12px;color:var(--blue)}
.vw-content .pad,.vw-content .insight,.vw-content .life-box{padding:10px 0}
.vw-disclosure,.vw-recent{border-bottom:var(--rule)}
.vw-disclosure>summary,.vw-recent{display:flex;align-items:center;gap:5px;min-height:46px;padding:10px var(--inset);cursor:pointer;font-size:13px;list-style:none}
.vw-disclosure>summary::-webkit-details-marker{display:none}
.vw-disclosure>summary>b,.vw-recent>b{font-weight:500;flex:none}
.vw-disclosure>summary>span,.vw-recent span{margin-left:auto;text-align:right;font-size:12px;line-height:1.5;color:var(--dim)}
.vw-disclosure>summary svg,.vw-recent svg{color:var(--dim);flex:none}
.vw-disclosure[open]>summary,.vw-disclosure>summary:hover,.vw-recent:hover{background:var(--lift);color:var(--blue)}
.vw-disclosure[open]>summary>svg{transform:rotate(90deg)}
.vw-content{padding:5px var(--inset) 12px;background:var(--lift);font-size:12px;line-height:1.7}
.vw-content>p{color:var(--mut);margin-top:6px}
.vw-content .row,.vw-content .kv{gap:6px;flex-wrap:wrap}
.vw-content .kv b{text-align:right}
.vw-content .jr-facts{padding:0}
.vw-content .life-box{background:none;border:none}
.vw-content .life-events{grid-template-columns:minmax(0,1fr)}
.vw-content .life-events button{grid-template-columns:minmax(0,1fr) auto;gap:1px 5px;padding:8px 10px}
.vw-content .life-events b{grid-area:2 / 1 / 3 / -1;line-height:1.6}
.vw-content button,.vw-diagnosis .jr-repair{white-space:normal;overflow-wrap:anywhere}
.vw-content .life-events button small{font-variant-numeric:tabular-nums}
.vw-content .life-reasons button,.vw-content .pt-detail{min-width:0;max-width:100%}
.vw-content .row>*,.vw-content .kv>*{min-width:0;max-width:100%}
.vw-reader .vw-step:focus-visible{outline-offset:-2px}
.vw-reader .vw-heading h3{color:var(--ink)}
.vw-reader [data-vw-repair]:empty{display:none}
.vw-reader [data-vw-repair] .jr-repair{margin:0}
.vw-reader [data-vw-repair] .row{flex-wrap:wrap}
.vw-recent{width:100%;border:0}
.vw-recent>span{color:var(--blue)}
.ws-story .vw-content>.row{font-variant-numeric:tabular-nums;padding-block:3px}
.ws-story small{display:block;margin-top:3px;line-height:1.55}
.ws-story strong{font-weight:500}
.vw-grades,.vw-gains{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.vw-grades{background:var(--tint);border-radius:6px;padding:10px 12px;margin-bottom:8px}
.vw-grades .row{flex-direction:column;gap:3px;align-items:flex-start;font-size:12px;color:var(--dim)}
.vw-grades b{font-size:17px}
.vw-reader .wq-detail .kv,.vw-reader .wq-detail [data-burst]{margin:0}
.vw-reader .wq-detail .vw-block{padding-block:12px}
.vw-reader [data-vw-quality] .vw-disclosure>summary,.vw-reader [data-vw-pane="2"] .vw-disclosure>summary{min-height:41px;padding-block:8px}
.vw-grades .row:last-child b{color:var(--blue)}
.vw-reader .vw-block .kv{font-size:13px;line-height:1.65;padding-block:4px}
.vw-gains{grid-template-columns:repeat(3,minmax(0,1fr));gap:5px}
.vw-gains b{display:block;font:500 15px/1.55 var(--mono);letter-spacing:-.25px;margin-top:3px}
.vw-step{display:grid;grid-template-columns:49px minmax(0,1fr) auto;align-items:baseline;width:100%;gap:9px;padding:8px 0;text-align:left;color:var(--mut)}
.vw-step time{color:var(--dim);font:13px/20px var(--mono)}
.vw-step b{font:500 14px/1.45 var(--mono);color:var(--ink)}
button.vw-step:hover span{text-decoration:underline}
.vw-steps .vw-heading{margin-bottom:4px}
.vw-reader .dr-headline,.vw-reader .dr-excerpt{display:block;overflow:visible;color:var(--ink);font-size:15px;line-height:1.6}
.vw-reader .vw-logic small{display:block;margin-top:5px;line-height:1.65}
.vw-logic .nr-summary{margin:0;padding:14px var(--inset);border-radius:0}
.vw-logic p{line-height:1.7}
.vw-levels .row{flex-wrap:wrap;margin-bottom:10px}
.vw-levels p{margin:10px 0}
.vw-levels .kv{gap:10px;flex-wrap:wrap}
.vw-rung{position:relative;display:grid;grid-template-columns:12px minmax(50px,auto) minmax(50px,1fr) minmax(0,auto);align-items:center;gap:6px;min-height:43px;padding:5px 4px;isolation:isolate;font-size:13px;overflow-wrap:anywhere}
.vw-rung:before,.vw-rung:after{position:absolute;content:"";width:1px;height:50%;left:9px;top:0;background:var(--bd);z-index:-1}
.vw-rung:after{top:50%}
.row+.vw-rung:before,.vw-rung:last-of-type:after{display:none}
.vw-rung i{height:8px;width:8px;border:1.5px solid var(--dim);background:var(--bg);border-radius:50%;margin-left:1.5px}
.vw-rung b{font:600 15px/1.3 var(--mono)}
.vw-rung small{text-align:right}
.vw-rung.current{background:var(--tint);color:var(--blue);border-radius:4px}
.vw-rung.current i{background:var(--blue);border-color:var(--blue)}
.vw-rung.current small{color:var(--blue)}
.vw-rung.mine{font-weight:600}
.vw-grade{padding:12px 14px 7px;border-bottom:var(--sep)}
.vw-factor{margin-top:7px;display:grid;grid-template-columns:68px 1fr 70px;gap:6px;align-items:center;font-size:12px}
.vw-factor small{text-align:right;font:11px var(--mono)}
.vw-factor>i{display:block;background:var(--bd);border-radius:5px;height:5px;overflow:hidden}
.vw-factor>i>i{height:100%;display:block;background:var(--blue)}
@container(max-width:1220px){
 .vw-shell{grid-template-columns:151px minmax(0,1fr) 318px;gap:8px}
 .vw-codes button{padding-inline:7px;font-size:12px}
 .vw-shell.vw-wide{grid-template-columns:minmax(0,1fr) 330px}
 .vw-title .pill{display:none}
}
@media(max-height:845px){
 .vw-rail .vw-codes button{padding-block:3px}
 .vw-rail .vw-codes button small{margin-top:1px}
 .vw-rail>small{padding-block:6px}
 @container(min-width:806px){
  .vw-reader{--inset:13px}
  .vw-summary{padding-block:8px}
  .vw-summary .row{line-height:18px}
  .vw-summary h3{margin:3px 0 2px}
  .vw-actions{padding-block:2px 7px}
  .vw-actions .link{min-height:28px}
  .vw-actions .btn{height:34px}
  .vw-tabs button{height:36px}
  .vw-block{padding-block:9px}
  .vw-heading{margin-bottom:5px}
  .vw-anchors{padding-block:9px 3px}
  .vw-anchors .vw-heading{margin-bottom:1px}
  .vw-watch{padding-block:5px}
  .vw-watch small{margin-top:1px}
  .vw-evidence{padding-block:8px}
  .vw-evidence .vw-heading{margin-bottom:4px}
  .vw-point+.vw-point{margin-top:4px}
  .vw-disclosure>summary,.vw-recent{min-height:32px;padding-block:5px}
 }
}
@container(max-width:1050px){
 .vw .vw-shell{grid-template-columns:minmax(0,1fr) 316px}
 .vw-shell .vw-rail,.vw .vw-fold{display:none}
 .vw-stats{grid-template-columns:repeat(4,1fr)}
 .vw-stats>div:nth-child(3){display:none}
}
@container(max-width:805px){
 main.vw-active{padding-inline:9px}
 .vw .vw-shell{display:flex;flex-direction:column;height:auto;gap:10px}
 .vw-shell>.vw-center{height:705px;flex:none}
 .vw-shell>.vw-right{min-height:0;overflow:visible}
 .vw-summary{max-height:none}
 .vw-mobile-stock{display:block;margin-bottom:4px;font-size:14px;padding-left:32px}
 .vw-reader{--inset:14px}
 .vw-reader .vw-pane{scroll-margin-top:104px}
 .vw-heading .link{min-height:30px}
 .vw-reader .vw-pane .vw-disclosure>summary,.vw-recent{min-height:48px}
 .vw-actions .link{min-height:36px}
 .vw-actions .btn{height:40px}
 .vw-watch{padding-block:11px}
 .vw-pane{overflow:visible;flex:auto}
 .vw-stats{display:none}
 .vw-top .btn,.vw-top .link{font-size:12px;padding-inline:6px}
 .vw-top .flex{gap:4px;flex-wrap:wrap}
 .vw-top .vw-back .clip{max-width:190px}
 .vw-tabs{position:sticky;top:54px;z-index:1;background:var(--bg)}
 .vw-title{padding:9px}
 .vw-title h2,.vw-title b{font-size:15px}
 .vw-tools .link{font-size:11px}
}

.jr-track{padding:8px 12px;border-top:var(--sep);font-size:12px;flex:none}
.jr-track .row{gap:5px}
.jr-track .link{font-size:12px}
.jr-nodes{display:flex;align-items:start}
.jr-nodes button{position:relative;flex:1;min-width:0;padding:6px 0 0;text-align:center;font-size:12px}
.jr-nodes i{display:block;width:10px;height:10px;border-radius:50%;border:2px solid var(--action);background:var(--bg);margin:0 auto 5px;position:relative}
.jr-nodes button:before{content:'';position:absolute;left:0;right:0;top:10px;height:2px;background:var(--bd)}
.jr-nodes button:first-child:before{left:50%}
.jr-nodes button:last-child:before{right:50%}
.jr-nodes small{display:block;font:11px var(--mono);margin-top:3px}
.jr-nodes button[aria-pressed=true],.jr-nodes button:hover{color:var(--blue)}
.jr-nodes button[aria-pressed=true] i,.jr-nodes button:hover i{background:var(--action);box-shadow:0 0 0 3px var(--tint)}
.jr-facts{padding:12px 14px;border-bottom:var(--sep);font-size:13px;line-height:1.6}
.jr-facts h3{font-size:16px}
.jr-facts .row{gap:6px;flex-wrap:wrap;margin:5px 0}
.jr-facts p{margin:4px 0}
.jr-facts .jr-head{border-top:var(--sep);margin:11px 0 6px;padding-top:10px}
.jr-facts .jr-next{color:var(--amber);background:color-mix(in srgb,var(--amber) 8%,var(--bg));border-radius:6px;margin:8px 0;padding:8px 10px}
.jr-facts .jr-repair{display:block;width:100%;text-align:left;background:var(--tint);border:1px solid var(--bd);border-left:3px solid var(--action);border-radius:6px;padding:8px 10px;margin:8px 0;color:var(--ink);font-size:13px;line-height:1.6}
.jr-facts .jr-repair>span{display:block}
.jr-facts .jr-repair>.row{display:flex;justify-content:space-between;margin:2px 0}
.jr-facts .jr-repair strong,.jr-facts .jr-repair b{color:var(--blue)}
.jr-facts button.jr-repair:hover,.jr-facts button.jr-repair:focus-visible{border-color:var(--action)}
.jr-facts .jr-lost{border-left-color:var(--amber)}
.jr-facts .jr-lost b{color:var(--amber)}
.jr-focus .vw-center .chartwrap{padding-bottom:55px;min-height:475px}
.jr-focus .jr-log summary{padding-block:3px}
.jr-key{border-bottom:var(--sep);padding-bottom:4px;margin-bottom:5px}
.jr-key b{color:var(--amber)}
.jr-facts summary{color:var(--blue);cursor:pointer}
.jr-facts .link{font-size:13px;padding:0}
.jr-facts details{font-size:12px;color:var(--mut)}
.jr-slider{display:flex;align-items:center;gap:6px;margin-top:10px}
.jr-slider input{flex:1;min-width:28px;accent-color:var(--action)}
.jr-slider button{font-size:12px;padding:5px}
.jr-replay .vw-shell{height:max(590px,calc(100dvh - 200px))}
.jr-replay .vw-center .chartwrap{min-height:400px}
@container(max-width:805px){
 .jr-replay .vw-shell{height:auto;display:flex;flex-direction:column}
 .jr-replay .vw-center{height:600px;flex:none}
 .jr-replay .vw-right{flex:none}
 .jr-replay .vw-pane{overflow:visible}
 .vw-shell>.vw-center{height:auto;flex:none}
 .vw-center .chartwrap{height:535px;flex:none}
}
@container(max-width:420px){
 .vw-reader{--inset:11px}
 .vw-watch{grid-template-columns:24px minmax(0,1fr) auto;gap:7px}
 .vw-unit{width:24px;height:27px}
 .vw-actions{padding-inline:9px}
 .vw-actions .link{gap:2px}
 .vw-gains b{font-size:14px}
 .jr-track{padding-inline:5px}
 .jr-nodes button{font-size:11px;white-space:normal}
 .jr-nodes small{font-size:10px}
}

.jr-pin{font-size:10px;vertical-align:middle;margin-left:4px}
.pt-board:empty,.pt-detail:empty,.pt-records[hidden],.jr-replay [data-overlay-toggle][hidden]{display:none}
.pt-records{display:contents}
.pt-heading .pt-toggle{font-size:12px;padding:3px 5px}
.jr-replay [data-overlay-toggle]{font-size:13px;padding:6px 10px}
@container(max-width:590px){.jr-replay .vw-top .flex:has([data-overlay-toggle]:not([hidden])) small{display:none}}
.pt-board,.pt-detail{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:9px 14px;font-size:13px;background:var(--bg);border-bottom:var(--sep)}
.pt-board .pt-heading,.pt-detail .pt-heading{display:flex;align-items:center;gap:8px}
.pt-detail .pt-heading,.pt-detail details,.pt-board details[open]{width:100%}
.pt-detail .pt-heading{justify-content:space-between}
.pt-hit{display:inline-flex;gap:7px;align-items:center;border-radius:6px;background:var(--tint);color:var(--blue);padding:6px 9px;max-width:100%;font-size:12px;white-space:normal}
.pt-hit b{overflow-wrap:anywhere}
.pt-hit small{margin-left:auto;color:inherit;font:11px var(--mono);white-space:nowrap}
.pt-lost{color:var(--amber);background:color-mix(in srgb,var(--amber) 8%,var(--bg))}
.pt-detail .pt-hit{display:flex;width:100%}
.pt-detail details[open],.pt-board details[open]{overflow:auto;max-height:255px}
.pt-detail summary,.pt-board summary{color:var(--blue);cursor:pointer;padding-block:3px;font-size:12px}
.pt-detail details button,.pt-board details button{margin:3px 5px 0 0}
.pt-hit:hover{outline:1px solid currentColor}
.pt-proof h3{color:var(--blue)}
.pt-proof .pt-leg{display:grid;align-items:center;grid-template-columns:88px 1fr 54px;gap:8px;margin:9px 0}
.pt-proof .pt-leg i{height:8px;background:var(--blue);border-radius:2px}
.pt-proof .pt-leg b{text-align:right;font-family:var(--mono)}
@container(max-width:590px){.pt-board .pt-hit{width:100%}.pt-detail,.pt-board{padding:8px 10px}}
.jr-board{display:flex;align-items:center;gap:7px 14px;flex-wrap:wrap;border-top:var(--sep);padding:7px 14px;font-size:12px}
.jr-board:empty,.jr-check:empty{display:none}
.jr-check{color:var(--dim);font-size:12px;white-space:nowrap}
@container(max-width:900px){.jr-check{order:6;font-size:11px}}
.jr-board>small:last-child{margin-left:auto}
.jr-signals{display:flex;align-items:center;gap:6px;flex-wrap:wrap;color:var(--blue)}
.jr-signals b{margin-right:4px;font-size:13px}
.jr-signals button{display:inline-flex;align-items:center;gap:5px;white-space:nowrap;padding:5px 9px;background:var(--tint);border-radius:6px;color:inherit;font-size:13px}
.jr-signals button small{margin:0;color:inherit;font:11px var(--mono)}
.jr-signals button:hover,.jr-signals button:focus-visible{outline:1px solid currentColor}
.jr-failed{color:var(--amber)}
.jr-failed button{background:color-mix(in srgb,var(--amber) 9%,var(--bg))}
.jr-review{padding:9px 13px;border-block:var(--sep);background:color-mix(in srgb,var(--amber) 7%,var(--bg));font-size:12px;gap:8px}
.jr-review[hidden],.wm-card .jr-away{display:none}
.jr-review .btn{padding:4px 9px;font-size:12px}
.jr-urgent{background:color-mix(in srgb,var(--amber) 8%,var(--bg));padding:8px 12px 10px;border-radius:7px}
.jr-urgent h3{color:var(--amber)}
.jr-urgent .jr-next{background:none;padding:0}
.jr-two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));background:var(--lift);border-radius:7px;margin:12px 0 7px;padding:10px 0}
.jr-two>div{padding:0 11px}
.jr-two>div+div{border-left:var(--sep)}
.jr-two b{display:block;font:600 18px/1.6 var(--mono)}
.jr-two small{font-size:12px}
.jr-bar{display:grid;grid-template-columns:54px 1fr 65px;gap:10px;margin:14px 0;align-items:center}
.jr-bar i{height:16px;border-radius:3px}
.jr-rounds{margin-bottom:6px;padding-bottom:6px;border-bottom:var(--sep)}
.jr-rounds>.row{margin-bottom:4px;flex-wrap:wrap}
.jr-round{display:grid;align-items:center;grid-template-columns:1.05fr 1fr 1fr 1fr .95fr 1fr;gap:4px;line-height:1.5;padding:3px 5px;text-align:center;font-variant-numeric:tabular-nums}
.jr-round>span:first-child{text-align:left}
.jr-round>span:last-child{text-align:right}
.jr-round svg{height:22px;max-width:100%;vertical-align:middle}
.jr-round .link{font-size:12px;padding:2px 0}
.jr-round:last-child{background:var(--lift);border-radius:4px}
.jr-round>span:last-child .link{color:inherit}
.jr-log{margin-top:5px}
.jr-log summary{cursor:pointer;color:var(--blue)}
.jr-log .link{width:100%;padding:5px 0}
.jr-log[open]{max-height:175px;overflow:auto}
.jr-nodes button{white-space:normal}
.jr-replay .vw-center .chartwrap{min-height:365px}
@container(max-width:590px){
 .jr-round{grid-template-columns:repeat(4,minmax(0,1fr)) 1.15fr;font-size:11px;gap:2px}
 .jr-round span:nth-child(2){display:none}
 .jr-round .link{font-size:11px;white-space:normal}
}
@container(max-width:805px){
 .jr-replay .vw-shell>.vw-center{height:auto}
 .jr-replay .chartwrap{height:455px}
 .jr-focus{scroll-margin-top:52px}
 .jr-focus .vw-center .chartwrap{height:545px;padding-bottom:110px}
}
`
