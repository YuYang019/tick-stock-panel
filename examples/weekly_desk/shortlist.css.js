
const wdShortStyle = `
.ws-switch {margin-bottom:12px;gap:12px}
.ws-nav{display:flex;flex-wrap:wrap;gap:9px 16px;align-items:center;justify-content:space-between;margin-bottom:12px}
.ws-nav .ws-switch{margin:0;gap:10px}
.ws-nav .sc-buttons{display:flex;flex-wrap:wrap;gap:4px;padding:3px;background:var(--bg);border:var(--sep);border-radius:9px}
.ws-nav .sc-buttons button{border:0;min-height:32px;padding:6px 16px;border-radius:6px;font-size:14px;font-weight:550;line-height:1.5}
.ws-nav .sc-buttons button[aria-pressed=true]{background:var(--tint);color:var(--blue);font-weight:620}
.ws-nav .ws-switch>div{border:0;padding:0}
.ws-nav .ws-switch>div button{font-size:13px;padding:6px 9px}
.ws-panel .sc-filter{justify-content:space-between;flex-direction:row;align-items:center;flex-wrap:wrap;gap:5px 10px;padding:7px 15px}
.ws-panel .sc-options{margin-left:0;display:flex;flex-wrap:wrap;gap:4px 6px;width:100%}
.ws-panel .sc-options .sc-drill{margin-left:auto;border:0;background:none;color:var(--blue);padding-right:0}
.ws-panel .sc-options button{font-size:12px;padding:5px 10px;min-height:30px}
.ws-panel .sc-divider{height:16px;border-left:var(--sep)}
.ws-panel .sc-note{background:var(--lift);line-height:1.6}
.ws-panel .sc-note .link{margin-left:12px}
.ws-row .sc-progress{color:var(--blue)}
.ws-info{display:flex;flex-wrap:wrap;align-items:center;border-top:var(--sep);font-size:12px}
.wd5 .ws-info .rd-tools{flex:1;min-width:0;border:0}
.ws-info .sc-note{width:100%;border:0}
.ws-panel .sc-help{padding:0 15px;line-height:1.55}
.ws-panel .sc-help summary{cursor:pointer;color:var(--blue);padding-block:8px}
.ws-panel .sc-help[open]{width:100%;background:var(--lift);padding-bottom:8px}
.ws-panel .sc-help[open] summary{font-weight:600}
.ws-panel .wb-filter>small:empty{display:none}
.sc-brief [data-sc-preview] summary{font-size:13px;cursor:pointer;color:var(--blue);line-height:2}
.sc-brief [data-sc-preview] .flex{padding-top:4px}
@container (max-width:630px){
 .ws-nav{gap:6px}
 .ws-nav .sc-line,.ws-nav .ws-switch{width:100%}
 .ws-nav .sc-buttons{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));width:100%;gap:2px}
 .ws-nav .sc-buttons button{font-size:13px;white-space:normal;padding:6px 0}
 .ws-nav .ws-switch{gap:4px;justify-content:space-between}
 .ws-nav .ws-switch>div{gap:2px}
 .ws-nav .ws-switch>div button,.ws-nav .ws-switch>button{font-size:12px;padding:6px 4px}
 .ws-nav .ws-switch>button .ico{display:none}
 .ws-panel .ws-scope{display:none}
 .wd5 .ws-panel .ws-top{gap:4px;padding:7px 10px}
 .wd5 .ws-panel .ws-top .flex{gap:6px}
 .ws-panel .wb-filter{padding:7px 10px}
 .ws-panel .ws-actions{width:100%;gap:4px}
 .wd5 .ws-panel .ws-actions .select{flex:1 1 72px;width:72px;font-size:12px;padding-inline:4px;min-height:32px}
 .wd5 .ws-panel .ws-actions .rd-sort{flex-basis:94px}
 .wd5 .ws-panel .ws-actions [data-wb="waveFilter"]:has(option:not([value=""]):checked){flex-basis:145px}
 .ws-panel .ws-actions .ch{padding-inline:3px;min-height:32px;font-size:12px}
 .ws-info .sc-help{padding-inline:9px}
 .wd5 .ws-info .rd-tools{gap:2px;padding:4px 9px}
 .wd5 .ws-info .rd-tools>.flex{gap:3px 6px}
 .ws-panel .sc-filter{padding:7px 10px}
 .ws-panel .sc-options{gap:4px}
 .ws-panel .sc-options button{min-height:32px;padding:4px 6px}
 .ws-panel .sc-divider{display:none}
}
@container (max-width:360px){
 .ws-nav .ws-switch>div button,.ws-nav .ws-switch>button{padding-inline:2px}
 .ws-nav .ws-switch{gap:2px}
 .ws-panel .sc-options button{padding-inline:4px}
}
.ws-switch h2 small {font-weight:400;margin-left:6px}
.ws-switch>div {display:flex;flex-wrap:wrap;gap:3px;border:1px solid var(--bd);border-radius:8px;padding:3px;max-width:100%}
.ws-switch>div button {padding:6px 11px;border-radius:5px;font-size:12px;white-space:nowrap;color:var(--mut)}
.ws-switch>div .on {background:var(--tint);color:var(--blue);font-weight:600}
.ws-home {padding:13px 17px}
.ws-ticker {display:grid;grid-template-columns:repeat(10,minmax(0,1fr));gap:10px 0;padding-top:12px}
.ws-reserve i {height:62px;margin-inline:8px;border-radius:5px;background:var(--lift)}
.ws-ticker button {text-align:left;border-left:1px solid var(--bd);padding:0 10px;white-space:normal;overflow-wrap:anywhere}
.ws-ticker button:first-child {padding-left:0;border:0}
.ws-ticker button span {display:block;margin-bottom:4px;color:var(--blue);font-size:11px}
.ws-ticker button.ws-alt span,.ws-sep.ws-alt b {color:var(--violet)}
.ws-ticker button b {font-size:13px}
.ws-ticker small,.ws-grid small {display:block;font-size:11.5px;line-height:1.55;margin-top:3px}
.ws-panel {overflow:hidden}
.ws-top,.ws-foot,.ws-factors {padding:13px 17px}
.ws-top input {width:180px;max-width:100%;font-size:12px}
.ws-why,.ws-changes {margin:0 17px 12px;font-size:12px;line-height:1.7}
.ws-changes summary,.ws-why summary {color:var(--blue);cursor:pointer}
.ws-changes p,.ws-why p {margin-top:6px;color:var(--mut)}
.ws-feed {display:flex;flex-wrap:wrap;gap:6px 18px;margin-top:8px;padding:8px;max-height:235px;overflow:auto;background:var(--lift)}
.ws-grid {display:grid;align-items:center;gap:12px;grid-template-columns:1.08fr 1.57fr 1.4fr 1fr 1.42fr 1.54fr 1.65fr 34px;font-size:12px;padding:12px 18px;border-top:1px solid var(--bd);line-height:1.6;color:var(--mut)}
.ws-grid>* {min-width:0;overflow-wrap:anywhere}
.ws-grid .ws-plot .mini {display:block;width:100%;height:42px;max-width:154px}
.ws-row {min-height:73px;cursor:pointer}
.ws-row:hover {background:var(--tint)}
.ws-head {background:var(--canvas);font-size:11.5px;padding-block:9px}
.ws-head span:nth-child(5),.ws-reason {padding-left:8px}
.ws-name b,.ws-row .end b,.ws-stage,.ws-next {color:var(--ink)}
.ws-name b,.ws-row .end b {font-size:13px}
.ws-row .end b,.ws-score {font-family:var(--mono);font-variant-numeric:tabular-nums}
.ws-score {display:flex;gap:5px;align-items:center;flex-wrap:wrap;font-size:11.5px;text-align:left}
.ws-score b {font-size:14px;color:var(--blue)}
.ws-mark {justify-self:center;padding:6px}
.ws-mark[aria-pressed=true] {color:var(--blue)}
.ws-mark[aria-pressed=true] svg {fill:var(--tint)}
.ws-sep {display:flex;align-items:center;gap:10px;flex-wrap:wrap;border-top:1px solid var(--bd);padding:8px 18px;background:var(--tint)}
.ws-sep b,.ws-factors b {color:var(--blue)}
.ws-sep.ws-alt {background:color-mix(in srgb,var(--violet) 8%,transparent)}
.ws-factors {background:var(--lift);font-size:12px}
.ws-factors small {display:block;margin-top:6px}
.ws-foot {border-top:1px solid var(--bd)}
@container (max-width:1080px) {
 .ws-grid {gap:8px;padding-inline:12px;grid-template-columns:87px 1.35fr 1.2fr .9fr 1.42fr 1.45fr 1.43fr 28px}
 .ws-ticker {grid-template-columns:repeat(5,minmax(0,1fr))}
 .ws-ticker button {padding-inline:8px}
 .ws-score {gap:4px}
 .ws-head span:nth-child(5),.ws-reason {padding-left:0}
}
@container (max-width:820px) {
 .ws-grid {grid-template-columns:minmax(0,1.2fr) minmax(0,1fr) minmax(0,1fr) 29px;gap:8px}
 .ws-head {display:none}
 .ws-grid .ws-name {grid-area:1/1}
 .ws-grid .ws-plot {grid-area:1/2}
 .ws-grid .end {grid-area:1/3}
 .ws-grid>:last-child {grid-area:1/4}
 .ws-grid .ws-score {grid-area:2/1}
 .ws-grid .ws-reason {grid-area:2/2/3/5;display:flex;align-items:center;gap:5px;flex-wrap:wrap}
 .ws-grid .ws-stage {grid-area:3/1/4/3}
 .ws-grid .ws-next {grid-area:3/3/4/5}
 .ws-switch>div button {padding:6px 9px}
}
@container (max-width:530px) {
 .ws-home,.ws-top,.ws-foot,.ws-factors {padding:12px}
 .ws-ticker {grid-template-columns:repeat(3,minmax(0,1fr))}
 .ws-ticker button {padding-inline:5px}
 .ws-ticker button b {font-size:12px}
 .ws-grid small {font-size:11px}
 .ws-sep {padding:9px 12px;gap:4px}
 .ws-switch>div button {padding-inline:7px}
 .ws-top input {width:100%}
}
.rd-tools{padding:10px 14px;border-top:1px solid var(--bd);background:var(--canvas);font-size:12px}
.rd-tools>.row+.row{margin-top:7px}
.rd-tools .ch,.rd-history .ch{font-size:12px}
.rd-toggle{color:var(--blue);border:1px solid var(--bd);border-radius:5px;min-width:23px;height:23px;margin-right:4px;line-height:20px;font-weight:600}
.rd-toggle[aria-pressed=true],.rd-em{background:var(--tint);color:var(--blue)}
.rd-toggle[aria-pressed=true]{border-color:var(--blue)}
.rd-quality{padding:12px;border-radius:7px;background:var(--tint);font-size:12px;line-height:1.65}
.rd-quality summary{color:var(--blue);margin-top:6px;cursor:pointer}
.rd-quality p{margin-top:5px;color:var(--mut)}
.rd-band{display:grid;grid-template-columns:118px repeat(var(--rd-n),minmax(0,1fr));align-items:center;border-top:1px solid var(--bd)}
.rd-band>div,.rd-band>small{min-width:0;overflow-wrap:anywhere;padding:9px 12px}
.rd-band>div{border-left:1px solid var(--bd);display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:4px}
.rd-band .plot.mini{display:block;width:100%;height:54px;min-width:0}
.rd-band .link{font-weight:600;padding:0}
.rd-history{display:grid;grid-template-columns:1.5fr repeat(3,minmax(0,1fr));align-items:center;gap:12px 6px}
.rd-history small{display:block}
.rd-text{width:100%;min-height:300px;padding:14px;border:1px solid var(--bd);border-radius:8px;background:var(--lift);color:var(--ink);line-height:1.7}
@container (min-width:1100px){
 .wm-card:has(.rd-tools) .recap-top{padding-block:4px}
 .wm-card:has(.rd-tools) .wm-week-tools{padding-block:4px}
 .wm-card:has(.rd-tools) .recap-label{min-height:22px;padding-block:2px}
 .wm-card .rd-tools{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;padding-block:4px}
 .wm-card .rd-tools>.row{margin-top:0;gap:10px}
 .wm-card .rd-tools .flex{gap:6px}
 .wm-card .rd-tools .ch{padding:4px 8px}
}
@container (max-width:740px){
 .rd-actions{padding-right:22px}
 .rd-tools{padding:8px}
 .rd-tools .ch{padding-inline:7px}
 .rd-band{grid-template-columns:56px repeat(var(--rd-n),minmax(0,1fr));font-size:12px}
 .rd-band>div,.rd-band>small{padding:7px 4px}
 .rd-band small{font-size:11px}
 .rd-band>div{display:block}
 .rd-band>div small{display:block}
 .rd-history{font-size:11px;gap:8px 3px}
}
`
