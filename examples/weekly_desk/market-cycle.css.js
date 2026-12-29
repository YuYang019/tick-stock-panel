const wdCycleCSS = `
.wd-cycle{min-width:0;line-height:1.6;color:var(--ink);margin-bottom:16px;padding-bottom:13px;border-bottom:1px solid var(--bd)}
.wd-cycle-title,.wd-cycle-tip{display:flex;align-items:center;gap:8px}
.wd-cycle-title{justify-content:space-between;font-size:12px;color:var(--mut)}
.wd-cycle-title h2{margin:0;font-size:15px;color:var(--ink)}
.wd-cycle-tip{margin:9px 0 10px;border-radius:7px;padding:10px 12px;font-size:13px;color:var(--blue);background:var(--tint)}
.wd-cycle-tip.warn{color:var(--amber);background:color-mix(in srgb,var(--amber) 9%,var(--bg))}
.wd-cycle-tip svg{flex-shrink:0}
.wd-cycle-caption,.wd-cycle details p{font-size:12px;color:var(--mut);line-height:1.65;overflow-wrap:anywhere}
.wd-cycle-row{display:grid;grid-template-columns:72px 70px minmax(20px,1fr) 62px;align-items:center;gap:9px;padding:9px 0;font-size:13px}
.wd-cycle-row .pill{justify-self:start}
.wd-cycle-rate{text-align:right;font-family:var(--mono);font-variant-numeric:tabular-nums}
.wd-cycle-rail{display:block;position:relative;overflow:hidden;border-radius:4px;height:7px;background:var(--bd)}
.wd-cycle-rail i{display:block;height:100%;background:var(--action)}
.wd-cycle-rail.weak i{background:var(--amber)}
.wd-cycle-rail::after{content:"";position:absolute;inset:0 auto 0 50%;width:1px;background:var(--bg)}
.wd-cycle details{margin:3px 0 10px;font-size:12px}
.wd-cycle details summary{width:fit-content;padding-block:5px;cursor:pointer;color:var(--blue);font-weight:600}
.wd-cycle details summary:focus-visible{outline:2px solid var(--action);outline-offset:2px}
.wd-cycle details p{margin:4px 0 8px}
@media(max-width:560px){
 .wd-cycle-row{grid-template-columns:64px 64px minmax(12px,1fr) 50px;gap:5px;font-size:12px}
 .wd-cycle-row .pill{font-size:11px;padding-inline:6px}
 .wd-cycle-tip{font-size:12px;padding:9px 10px}
}
`
