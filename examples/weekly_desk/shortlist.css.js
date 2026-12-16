
const wdShortStyle = `
.ws-switch {margin-bottom:12px;gap:12px}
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
`
