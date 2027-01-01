// Three primary workspaces. Keep the registered positions and review links reachable
// without letting secondary controls squeeze the tab strip.
const deskCompactStyle=`
.wd-personal .tabs,.wd-personal-actions,.wd-personal .tab,.wd-queue-link{display:flex;align-items:center;flex-wrap:wrap}
.wd-personal .tabs{flex:0 0 auto;gap:22px;overflow:visible}
.wd-personal .tab{gap:4px;flex:0 0 auto}
.wd-personal .tab[aria-pressed=true]{color:var(--blue)}
.wd-personal-actions{gap:8px 16px;justify-content:flex-end}
.wd-personal-actions .link{font-size:13px;min-height:32px}
.wd-queue-link{gap:4px}
.wd-queue-link small:empty,.wd-personal-actions .num:empty{display:none}
.wd-personal-actions .link[aria-pressed=true]{font-weight:600;color:var(--ink)}
.wr-extra summary{color:var(--blue);cursor:pointer;font-size:13px;line-height:30px}
.wr-extra[open] .flex{padding:3px 0;gap:6px 12px}
.wr-extra .link{min-height:28px}
.wr-result{display:grid;align-content:start;gap:6px;min-width:0;overflow-wrap:anywhere;padding:12px 14px;border:var(--sep);border-radius:8px;background:var(--lift)}
.wr-result strong{font-weight:600;font-size:15px}
.wp-daily>small.amber{display:block;margin-bottom:4px}
.wd-library{padding:9px 14px;margin-bottom:12px}
.wd-library .ws-switch,.wd-library [data-original-routes]{display:flex;align-items:center;gap:5px 10px;flex-wrap:wrap;margin:0}
.wd-library [data-original-routes]{padding-top:7px;margin-top:7px;border-top:var(--sep)}
.wd-library .ws-switch>div{display:flex;flex-wrap:wrap}
.wd-library small{font-size:12px;color:var(--mut)}
.wd-library .ch{font-size:12px;min-height:29px}
.wd-aux{padding:10px 0;font-size:12px}
.wd-aux summary{display:list-item;cursor:pointer;color:var(--mut);width:fit-content}
.wd-aux .recap-tools{justify-content:flex-start}
.wd5 .wm-views .lt-nav{display:contents}
.wd5 .wm-views .lt-nav>button{background:transparent;border:0}
.wd5 .wm-views .lt-nav>button:hover{background:var(--tint);color:var(--blue)}
.wd5 .wm-views button{white-space:nowrap}
.fc-strip .wb-changed{grid-column:1/-1;display:flex;align-items:center;min-width:0;border-top:var(--sep);border-left:0}
.fc-strip .wb-changed .fc-tile{min-height:38px;flex-direction:row;justify-content:flex-start;align-items:center;gap:14px;padding-block:6px}
.fc-strip .wb-changed .fc-tile>b{font-size:13px;color:var(--blue);display:flex;align-items:center;gap:4px}
.fc-strip .wb-changed .fc-tile>small{min-width:0}
.fc-strip .wb-changed .fc-kicker,.fc-strip .wb-changed .fc-tile>b{flex-shrink:0}
.wd5 .wm-card .wm-views{flex-wrap:wrap}
.wd5 .fc-home .wm-views button{padding-inline:9px}
.wd5 .fc-home .wm-views .wm-auto{padding-inline:6px}
@container (max-width:960px){
 .wd5 .wd-personal{gap:6px;align-items:stretch}
 .wd5 .wd-personal .tabs{flex:1 0 100%;width:100%;gap:16px}
 .wd5 .wd-personal-actions{width:100%;justify-content:flex-start;gap:3px 16px}
 .wd5 .wd-personal-actions .link{font-size:12px}
 .fc-strip .fc-tile,.fc-strip .wb-changed .fc-tile{padding-inline:11px}
}
@container (max-width:805px){
 .fc-strip{grid-template-columns:repeat(2,minmax(0,1fr))}
 .fc-strip .wb-changed{grid-column:auto;border-left:var(--sep)}
 .fc-strip .wb-changed .fc-tile{flex-direction:column;align-items:stretch;justify-content:center;gap:2px;padding-block:9px;min-height:70px}
 .fc-strip .fc-tile small{white-space:normal}
 .wd5 .fc-home .wm-card .wm-views{flex:1 0 100%;width:100%;gap:0;min-width:0;order:0}
 .wd5 .fc-home .wm-card .wm-views button{flex:1 1 auto;padding:6px 4px;min-height:32px}
 .fc-home .wm-card .recap-top:has(.wm-views)>div:first-child{display:none}
 .wd5 .fc-home .wm-card .recap-top{gap:6px 10px}
 .wd5 .fc-home .wm-card .wm-actions{margin-inline-start:auto}
}
@container (max-width:540px){
 .wd5 .wd-personal .tabs{justify-content:space-between;gap:0 6px}
 .wd5 .wd-personal .tab{font-size:13px;padding:0 2px}
 .wd5 .wd-personal-actions{justify-content:space-between;gap:2px 9px}
 .wd5 .wd-personal-actions .ico{display:none}
 .wd5 .wd-personal-actions small:not(:empty){font-size:11px}
 .wd5 .fc-home .wm-card .wm-views button{font-size:12px;padding-inline:3px}
 .wd5 .fc-home .wm-card .wm-views .wm-auto{font-size:11px}
 .wd5 .fc-review-nav{padding:6px 8px}
 .wd5 .fc-review-nav .flex{width:100%;justify-content:space-between;gap:3px}
 .wd5 .fc-review-nav .ch{font-size:12px}
 .wd5 .fc-review-nav .wr-extra .ico{display:none}
 .wd5 .fc-review-nav .wr-extra{width:100%}
 .wd5 .fc-review-nav .wr-extra summary{line-height:24px;font-size:12px}
}
@container (max-width:350px){
 .wd5 .fc-home .wm-card .wm-views button:not(.wm-auto){font-size:12px;padding-inline:2px}
 .wd5 .fc-home .wm-card .wm-views .wm-auto{white-space:normal}
 .wd5 .wd-personal .tab{font-size:12px}
}
`
