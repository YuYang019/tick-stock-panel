const deskStyle=`
:host {
  display:block; height:100dvh; overflow:auto; container-type:inline-size;
  --bg:hsl(var(--base,240 5% 5%)); --panel:hsl(var(--surface,240 7% 10%));
  --ink:hsl(var(--fg-primary,0 0% 98%)); --muted:hsl(var(--fg-secondary,240 5% 78%));
  --line:hsl(var(--border,240 5% 22%) / .72); --blue:light-dark(#1762c2,#69a8fa);
  --hover:hsl(var(--elevated,240 9% 14%)); --active:hsl(var(--accent,217 91% 60%) / .09);
  --up:light-dark(#c62e31,#f96b64); --down:light-dark(#087958,#42bf90);
  --amber:light-dark(#9f5b00,#e6b452);
  background:var(--bg);color:var(--ink);font-size:13px;line-height:1.4;font-family:inherit;
  font-variant-numeric:tabular-nums;--header:44px
}
*{box-sizing:border-box}
[hidden]{display:none!important}
h1,h2,p{margin:0}
input,button,select{color:inherit;font:inherit;background:none;border:none;padding:0;min-width:0}
button,select,input[type=date],article{cursor:pointer}
button{display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap}
button:hover,.link:hover{color:var(--blue)}
button:disabled{opacity:.32;cursor:default}
button:focus-visible,input:focus-visible,select:focus-visible,article:focus-within{outline:2px solid var(--blue);outline-offset:2px}
main:focus,#chart:focus,.stock-name:focus-visible{outline:0}
svg{flex:none}
/* Leave the host's draggable 28px assistant handle clear of chart axes and actions. */
.page{margin:0 auto;padding:0 32px 12px 14px}
header,nav,.dates,.section-title,h2,.back-row,.actions,.price,.legend,.filters,.filters>div,.column-head{display:flex;align-items:center}
header{
  position:sticky;top:0;z-index:4;background:var(--bg);border-bottom:1px solid var(--line);
  height:var(--header);gap:26px
}
h1{font-size:16px;font-weight:600;white-space:nowrap}
nav{gap:20px;height:100%}
nav button{height:100%;font-size:14px;position:relative;font-weight:600;color:var(--muted)}
nav button[aria-pressed=true]{color:var(--ink)}
nav button[aria-pressed=true]::after{content:'';position:absolute;bottom:0;background:var(--blue);height:2px;width:100%}
.dates{margin-left:auto;gap:4px}
.dates button,.actions button{height:30px;padding:0 5px;border-radius:6px}
.dates button:enabled:hover,.actions button:hover,.filters button:hover{background:var(--hover)}
.dates input{font-size:13px;font-weight:500;width:130px;text-align:center}
.dates input::-webkit-calendar-picker-indicator{cursor:pointer;opacity:.8}
#latest{color:var(--blue);font-size:14px}
.section-title{justify-content:space-between;margin:7px 0 5px;min-height:22px;gap:8px}
h2{font-size:14px;gap:7px;font-weight:600}
.link{color:var(--blue)}
.link{padding:3px 0;font-weight:500;font-size:12px}
h2 span,.section-title>span,.start,.legend,.keys,.filters>span,.column-head,.price>span,small,.date,.headings,.empty,.pending,.highlight>span,.comparison>span{
  color:var(--muted);font-size:12px;font-weight:400
}
.empty{padding:50px 15px;text-align:center;background:var(--panel);border-radius:10px;margin:16px 0}
.stock-grid,.pairs,.highlights{display:grid;gap:12px}
.stock-grid{grid-template-columns:repeat(4,minmax(0,1fr))}
.tile,.highlight,.comparison,.peer,.history-row,.workspace{display:grid;min-width:0;align-items:center}
.stock-grid,.sectors,.comparison,.highlights{border-radius:8px;background:var(--panel);border:1px solid var(--line)}
.stock-grid{gap:1px;overflow:hidden;background:var(--line)}
.tile,.peer{background:var(--panel);grid-template-columns:minmax(0,1fr) auto;padding:7px 10px;gap:3px 6px}
.tile small,.peer small,.metric,.verdict{grid-column:1/-1}
.tile small,.peer small{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.warning{color:var(--amber)}
.chosen{color:var(--blue)}
.stock-name,.rate{font-size:14px;line-height:1.4;font-weight:600}
.stock-name{display:block;text-align:left;text-overflow:ellipsis;overflow:hidden;white-space:nowrap}
.rate{white-space:nowrap;justify-self:end;font-variant-numeric:tabular-nums}
.gain{color:var(--up)}.loss{color:var(--down)}
article:hover{background:var(--hover);border-color:var(--blue)}
article:hover .stock-name{color:var(--blue)}
.plot{position:relative;display:grid;place-items:center;user-select:none;min-width:0;color:var(--muted);overflow:hidden;font-size:14px}
.plot.card,.plot.pair{grid-column:1/-1;cursor:crosshair}
.card{height:clamp(66px,min(8.2cqw,calc((100dvh - 584px)/2)),132px)}
.drawing{position:absolute;inset:0}
.stale{position:absolute;pointer-events:none;background:var(--bg);padding:4px 8px;bottom:5px;right:5px}
.mini{height:44px}
.mini .pending{font-size:12px}
[data-retry]{color:var(--blue);font-size:14px;white-space:normal}
.highlights,.pairs{grid-auto-flow:column;grid-auto-columns:minmax(0,1fr)}
.highlights{gap:0}
.highlight,.comparison{grid-template-columns:auto 1fr auto;gap:6px 10px;padding:10px 13px}
.highlight+.highlight{border-left:1px solid var(--line)}
.highlight .rate,.highlight .stock-name{font-size:13px}
.comparison .stock-name,.comparison .rate{font-size:16px}
.comparison>span{font-size:12px}
.start{grid-column:1/-1;font-size:13px}
.pair{height:clamp(145px,min(19cqw,23dvh),245px)}
.filters{justify-content:space-between;gap:16px;margin:12px 0 6px}
.filters input,select{border:1px solid var(--line);background:var(--panel);padding:5px 10px;border-radius:5px}
.filters input{width:min(250px,35%)}
.filters button{border-radius:6px;padding:5px 12px;color:var(--muted)}
.filters [aria-pressed=true]{color:var(--ink);box-shadow:inset 0 -2px var(--blue);border-radius:0}
.history-row{grid-template-columns:1fr 1.4fr 1fr 1fr 1fr;gap:14px;border-bottom:1px solid var(--line);padding:5px 10px}
.history-row>*:nth-child(n+3){text-align:right}
.history-row .mini{height:37px}
.history-row small{display:block;font-size:11px;margin-top:1px}
.headings{background:var(--panel);border-radius:8px 8px 0 0;position:sticky;top:var(--header);z-index:2}
.back-row{height:32px;justify-content:space-between;color:var(--muted)}
.workspace{grid-template-columns:clamp(190px,21%,280px) minmax(0,1fr);align-items:stretch;height:max(560px,calc(100dvh - 88px));border-top:1px solid var(--line)}
aside,#chart{min-width:0;min-height:0;display:flex;flex-direction:column}
aside{border-right:1px solid var(--line)}
.column-head,#stocks button{display:flex;align-items:center;justify-content:space-between;padding:0 15px 0 10px}
.column-head{height:42px;flex:none}
.column-head b{font-size:14px;color:var(--ink)}
#stocks{overflow-y:auto;position:relative}
#stocks button{width:100%;height:44px;font-size:14px;font-weight:500;border-top:1px solid var(--line)}
#stocks span{overflow:hidden;text-overflow:ellipsis}
#stocks [aria-pressed=true]{background:var(--active);box-shadow:inset 3px 0 var(--blue)}
.keys{margin-top:auto;padding:10px}
#picker{display:none}
#chart{background:var(--bg);padding:6px 0 0 14px}
#chart.fullscreen,#chart:fullscreen{padding:12px;width:100%;height:100%;background:var(--bg)}
#chart.fullscreen{position:fixed;inset:0;z-index:10}
.actions{gap:4px;margin-left:auto;font-size:12px;color:var(--muted)}
.price{gap:8px;flex-wrap:wrap}
.price h2,.price b{font-size:18px}
.price b{border-left:1px solid var(--line);padding-left:12px}
.price .rate{font-size:16px}
.legend{gap:8px 16px;flex-wrap:wrap}
.legend span:before{content:"";width:21px;display:inline-block;vertical-align:middle;margin-right:6px;border-top:2px solid currentColor}
.legend .level:before{border-top-style:dashed}
.legend b{color:var(--ink)}
.legend span:first-of-type{color:var(--blue)}
.legend .level{color:var(--amber)}
#message{color:var(--amber)}
slot{display:contents}
::slotted([slot=native-chart]){display:block;min-height:410px;flex:1 0 410px;overflow:auto;margin:4px 0;color:var(--ink)}
#research{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border-top:1px solid var(--line);padding:9px 0 3px;gap:12px}
#research div+div{border-left:1px solid var(--line);padding-left:12px}
#research b{display:block;font-size:14px;margin:2px 0}
#research div:nth-child(2) b{color:var(--amber)}
#research span{color:var(--muted);font-size:12px}
.market{display:flex;align-items:center;gap:14px;flex-wrap:wrap;border-bottom:1px solid var(--line);min-height:32px;padding:4px 0;font-size:12px}
.market strong:before{content:'';display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--amber);margin:0 9px 2px 0}
.market>span{color:var(--muted);border-left:1px solid var(--line);padding-left:20px}
.market b{color:var(--ink)}
.market>span:last-child{color:var(--amber)}
.sectors{display:grid;grid-template-columns:clamp(204px,22%,300px) minmax(0,1fr);overflow:hidden}
.industries{display:flex;flex-direction:column;justify-content:flex-start;border-right:1px solid var(--line)}
.industries.all{overflow-y:auto;max-height:clamp(275px,37vh,405px)}
.industries button{display:flex;flex-direction:column;flex:1 0 auto;align-items:stretch;gap:6px;padding:9px 12px;border-bottom:1px solid var(--line)}
.industries button:last-child{border-bottom:0}
.industries button[aria-pressed=true]{background:var(--active);box-shadow:inset 3px 0 var(--blue)}
.industries span,.peer-head,.metric{display:flex;align-items:center;justify-content:space-between;gap:10px}
.industries b,.peer-head b{font-size:14px;font-weight:600}
.industries span:first-child{white-space:normal;text-align:left;flex-wrap:wrap;gap:4px}
.industries span>i{flex:1;background:var(--line);height:5px;border-radius:3px;overflow:hidden}
.industries i i{display:block;background:var(--blue);height:100%}
.peer-head{padding:6px 11px;flex-wrap:wrap}
.peer-grid{display:flex;flex-wrap:wrap;gap:1px;background:var(--line);border-block:1px solid var(--line)}
.peer{flex:1 0 31%}
.peer-head>span{display:flex;align-items:center;gap:10px}
.pager{display:inline-flex;align-items:center;gap:6px;font-size:12px}
.pager button{color:var(--blue);padding:0 6px}
.peer-grid.multi .card{height:clamp(55px,6.7dvh,83px)}
.multi .peer{padding:5px 10px}

.peer{padding:7px 10px;align-content:start}
.peer .card{height:clamp(86px,12dvh,136px)}
.actions span{margin-right:6px}
@container(max-width:1070px){.actions span{font-size:11px}}
.peer .stock-name,.peer .rate{font-size:14px}
.metric{font-size:12px;font-weight:500}
.strength{flex:1;height:5px;background:linear-gradient(to right,var(--up) var(--strength),var(--line) 0);mask:repeating-linear-gradient(to right,black 0 calc(100% / 13 - 2px),transparent 0 calc(100% / 13))}
.reason{font-size:12px;color:var(--muted);padding:6px 11px}

.verdict{font-size:13px;font-weight:500;border-top:1px solid var(--line);padding-top:7px}
#chart.fullscreen,#chart:fullscreen{overflow:auto}
#chart.fullscreen #research,#chart:fullscreen #research{display:none}
@container(max-width:1070px){
  .peer,.industries button{padding:7px}
  .peer-head{gap:4px}
  .peer-head>span{flex-wrap:wrap;gap:2px 10px}
}
@container(max-width:960px){
  .highlight{padding:14px 9px;gap:6px}
  .tile{padding:10px}
  .price{gap:8px}
  .price b{padding-left:8px}
  .dates{gap:0}
}
@container(max-width:909px){
  .sectors{display:block}
  .industries{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border:0;border-bottom:1px solid var(--line)}
  .industries button{border-right:1px solid var(--line);border-bottom:0}
  .industries.all{max-height:206px}
  .industries span:first-child{display:grid}
  #research{gap:8px}
  #research div+div{padding-left:8px}
  .stock-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
  .card{height:clamp(92px,15cqw,142px)}
  .highlights{grid-auto-flow:row}
  .highlight+.highlight{border-left:none;border-top:1px solid var(--line)}
  .highlight{padding:12px 16px;gap:14px}
  .comparison{padding:12px}
  .workspace{grid-template-columns:minmax(190px,25%) minmax(0,1fr)}
  #stocks button{padding:0 9px;font-size:15px}
  .column-head{padding:0 8px}
  .legend{gap:5px 12px}
  nav{gap:16px}
}
@container(max-width:760px){
  .filters{flex-wrap:wrap;gap:10px}
  .filters input{width:100%}
  .market{gap:5px 12px}
  .market>span{padding:0;border:0}
  .market>span:not(:last-child){order:3}
  .legend{gap:8px}
  .peer{padding:8px}
  .peer .rate,.peer .stock-name{font-size:14px}
  #research{display:block;padding:6px 0}
  #research div,#research div+div{display:grid;grid-template-columns:90px minmax(0,1fr);border:0;padding:8px 0}
  #research span{grid-column:2}
  #research b{margin:0}
  ::slotted([slot=native-chart]){flex:0 0 475px}
  .peer-head{padding:10px}
  .industries b{font-size:15px}
  header{height:auto;display:grid;grid-template-columns:1fr auto;gap:4px;padding-top:10px}
  nav{grid-row:2;grid-column:1/-1;height:40px;gap:25px}
  .dates input{font-size:14px;width:130px}
  .dates button{padding:0 4px}
  .section-title{margin:7px 0 5px;flex-wrap:wrap}
  .pairs{grid-auto-flow:row}
  .pair{height:185px}
  .headings{position:static}
  .workspace{display:flex;height:auto;min-height:460px}
  aside{display:none}
  #picker{display:block;padding:5px 8px;color:var(--ink)}
  #chart{flex:1;padding:10px 0}
  .history-row{grid-template-columns:1fr 1fr 94px 82px 90px;gap:8px;padding:10px 4px}
  .history-row .date,.history-row>span{font-size:13px}
}
@container(max-width:540px){
  .peer{flex-basis:100%;padding:8px 10px}
  .peer .card,.peer-grid.multi .card{height:95px}
  .peer-head>span{flex-wrap:wrap;gap:4px 10px}
  .page{padding-left:10px}
  .industries span{font-size:13px;gap:4px}
  .industries b{font-size:14px}
  .industries button{padding:8px;gap:5px}
  .industries small{font-size:12px}
  .metric{gap:10px}
  .metric .strength{max-width:178px}
  .filters>div{order:3}
  .filters input{width:48%}
  .legend{font-size:12px}
  .legend span:before{width:12px}
  .comparison{gap:6px}
  .history-row>span:last-child{grid-column:3;grid-row:2}
  .price{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:3px 10px}
  .price h2{grid-column:1/3}
  .price>span{grid-column:1/3;grid-row:2}
  .price b,.price .rate{grid-column:3;grid-row:1;text-align:right;border:0}
  .price .rate{grid-row:2;font-size:14px}
  .price .actions{grid-column:1/-1;justify-content:space-between;width:100%}
  .industries button{min-height:70px}
  .market>span:not(:last-child){width:100%}
  .page{padding-right:14px}
  .section-title,.back-row,.filters>span{padding-right:20px}
  .stock-grid{grid-template-columns:1fr}
  .card{height:clamp(100px,32cqw,146px)}
  .tile{padding:8px 10px}
  header{display:flex;flex-wrap:wrap;gap:0 8px}
  nav{order:3}
  .dates{margin-left:auto}
  .dates input{width:115px;font-size:13px}
  #latest{font-size:13px}
  .section-title h2{flex-wrap:wrap;gap:6px}
  .filters{flex-wrap:wrap;gap:8px}
  .filters button{padding:6px 9px}
  .history-row{grid-template-columns:minmax(0,1fr) 29% minmax(0,1fr);grid-template-rows:auto auto;gap:3px 7px}
  .history-row .mini,.headings span:nth-child(2){grid-column:2;grid-row:1/3}
  .history-row .date{grid-column:1;grid-row:2;text-align:left}
  .history-row .rate{grid-column:3;grid-row:1}
  .history-row small,.headings span:nth-child(3),.headings span:last-child{display:none}
  .headings{grid-template-rows:auto}
  .price .actions{margin-left:0}
  .price h2,.price b{font-size:16px}
  .price>span{font-size:13px}
  #chart.fullscreen,#chart:fullscreen{padding:12px}
}
/* The native popover stays above chart canvases and clipped industry panels. */
.page .help{
  flex:none;width:24px;height:24px;margin:-3px -2px -3px 1px;padding:0;vertical-align:middle;
  color:var(--muted);opacity:.82;border-radius:50%;cursor:help
}
h2 .help{margin-inline:-5px -3px}
.page .help:is(:hover,:focus-visible,.showing){color:var(--blue);opacity:1;background:var(--active)}
#desk-tip{
  position:fixed;z-index:12;inset:auto;margin:0;padding:12px 14px;width:min(330px,calc(100vw - 16px));
  max-height:calc(100dvh - 16px);overflow:auto;border:1px solid var(--line);border-radius:8px;
  background:var(--panel);color:var(--muted);box-shadow:0 5px 22px #0003;
  font-family:inherit;text-align:left;white-space:normal;overflow-wrap:anywhere
}
#desk-tip p{line-height:1.55;font-size:13px;font-weight:400}
#desk-tip p:first-child{font-weight:600;color:var(--ink);font-size:14px}
#desk-tip p+p{margin-top:6px}
@media(pointer:coarse){
  .page .help{cursor:pointer}
  .page .help svg{width:17px;height:17px}
}
@media(max-width:767px){
  header{padding-top:14px;row-gap:9px}
  h1{padding-left:calc(52px + env(safe-area-inset-left,0px))}
  nav{margin-top:7px}
}
`
