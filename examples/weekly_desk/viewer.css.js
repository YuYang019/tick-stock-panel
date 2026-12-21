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
.vw-summary{padding:12px 14px;background:var(--tint);border-bottom:var(--sep);max-height:30%;overflow:auto}
.vw-summary .row{justify-content:flex-start;gap:6px}
.vw-summary h3{font-size:15px;margin:6px 0}
.vw-summary p{margin:0;color:var(--mut);font-size:12px;line-height:1.55}
.vw-summary small{display:block;margin-top:4px}
.vw-tabs{display:flex;gap:3px;padding:0 7px;border-bottom:var(--sep)}
.vw-tabs button{flex:1;text-align:center;white-space:nowrap;padding:11px 0;color:var(--mut);font-size:13px}
.vw-tabs button[aria-pressed=true]{color:var(--blue);box-shadow:inset 0 -2px var(--action);font-weight:600}
.vw-actions{order:3;border-top:var(--sep);padding:9px 12px}
.vw-actions .row{margin-bottom:7px;flex-wrap:wrap;gap:5px}
.vw-actions .btn{flex:1;justify-content:center}
.vw-basics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));padding:10px 13px;gap:8px;font-size:12px;color:var(--mut);border-block:var(--sep)}
.vw-basics b{font-weight:500;color:var(--ink)}
.vw-right .dx-report,.vw-right .dr-block,.vw-right .wq-detail,.vw-right .life-box{padding:12px 14px}
.vw-right .dx-report dl>div{padding:6px 0;line-height:1.5;grid-template-columns:75px 1fr}
.vw-right h2{font-size:14px}
.vw-pane .life-band,.vw-pane .wb-proof{margin:8px;line-height:1.6}
.vw-pane .wd-topics,.vw-more{margin:10px 13px;padding:8px 0;cursor:pointer;font-size:12px;color:var(--blue)}
.vw-more[open]{color:var(--ink)}
.vw-more .pad,.vw-more .insight{padding:10px 3px}
.ws-story{padding:10px 14px;border-bottom:var(--sep);line-height:1.65;font-size:12px}
.ws-story summary{color:var(--blue);cursor:pointer;font-size:13px}
.ws-story details[open]{padding-bottom:6px}
.ws-story .row>span:last-child{font-variant-numeric:tabular-nums}
.ws-story small{display:block;margin-top:3px;line-height:1.55}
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
 .vw-summary{padding:8px 11px}
 .vw-summary h3{margin:3px 0}
 .vw-actions{padding-block:6px}
 .vw-right .dx-report{padding:9px 11px}
 .vw-factor{margin-top:4px}
 .vw-grade{padding:8px 11px}
 .vw-tabs button{padding-block:8px}
 .vw-right .dx-report dl>div{padding-block:4px}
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
