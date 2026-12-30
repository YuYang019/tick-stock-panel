const mrStyle=`
.wd5 .sheet.mr-wide{width:min(880px,99vw)}
.mr-work{padding-right:5px;container-type:inline-size;container-name:research;line-height:1.65;overflow-wrap:anywhere}
.mr-work .mr-tools,.mr-head,.mr-line,.mr-math,.mr-actions{display:flex;align-items:center;justify-content:space-between;gap:8px 12px;flex-wrap:wrap}
.mr-tools .link,.mr-actions .btn{display:inline-flex;align-items:center;gap:5px}
.mr-work .mr-tools{padding-bottom:12px;border-bottom:var(--sep)}
.mr-work .mr-tabs{display:flex;flex-wrap:wrap;gap:3px;margin:14px 0;background:var(--lift);border-radius:7px;padding:3px}
.mr-work .mr-tabs button{font-size:13px;color:var(--mut);flex:auto;padding:6px 10px;border:0;border-radius:4px;min-height:33px}
.mr-work .mr-tabs button:is([aria-pressed=true],:hover){background:var(--bg);color:var(--blue);font-weight:600}
.mr-work .mr-message:not(:empty){padding:8px 11px;border-radius:6px;background:var(--lift);color:var(--amber);margin:8px 0;font-size:13px}
.mr-head{margin:14px 0 5px}
.mr-work .mr-head h2{font-size:17px}
.mr-work h3{font-size:14px;line-height:1.65}
.mr-work p{font-size:13px;line-height:1.68;margin:3px 0}
.mr-work small{font-size:12px;line-height:1.65;color:var(--mut)}
.mr-role{font-size:12px;color:var(--blue);background:var(--tint);padding:2px 7px;border-radius:5px;justify-self:start}
.mr-brief{background:var(--tint);padding:12px 14px;margin-top:13px;border-radius:7px}
.mr-work .mr-brief h3{font-size:15px;color:var(--ink)}
.mr-brief p{margin-bottom:0}
.mr-delta,.mr-case{border:1px solid var(--bd);border-radius:8px;margin-top:12px;padding:12px 15px}
.mr-case>.mr-head,.mr-delta>.mr-head{margin-top:0}
.mr-case>h3{margin:9px 0 4px}
.mr-text label,.mr-delta label{display:flex;align-items:center;gap:7px;font-size:13px}
.mr-delta pre{white-space:pre-wrap;font-size:12px;line-height:1.7}
.mr-split,.mr-person{display:grid;align-items:center;gap:6px 12px;font-size:13px;border-bottom:var(--sep)}
.mr-split{grid-template-columns:1.25fr repeat(4,1fr);text-align:right;padding:6px}
.mr-split span:first-child{text-align:left}
.mr-split.mr-col{font-size:12px;color:var(--mut);background:var(--lift)}
.mr-split+small{margin-top:6px}
.mr-person{grid-template-columns:105px minmax(90px,.7fr) 2fr 80px;padding:8px 5px}
.mr-number{text-align:right;font-family:var(--mono)}
.mr-work .mr-question{font-size:12px;line-height:1.6;color:var(--mut)}
.mr-person .mr-number small{font-size:11px}
.mr-subjects{margin:0 0 7px}
.mr-work details{padding:10px 0}
.mr-work .mr-text{margin:6px 0}
.mr-text label{margin-top:7px}
.mr-text textarea{width:100%;line-height:1.55;font-size:13px}
.mr-work details p,.mr-report .dr-fact,.mr-work .mr-line{margin-top:6px;font-size:13px}
.mr-work .mr-line{border-bottom:var(--sep);padding:4px 0}
.mr-math{margin:12px 0;font-size:13px}
.mr-math .field,.mr-math select{margin:0;flex:1;min-width:120px;max-width:225px}
.mr-math b{flex:auto}
.mr-actions{margin-top:6px;justify-content:flex-start;border-top:var(--sep);padding:11px 0 7px}
.mr-work .dr-preview{margin-top:12px;padding:14px}
.mr-version{padding:8px 0 3px}
.mr-report article+article{padding-top:9px;border-top:var(--sep)}
.mr-sources{padding-top:8px;border-top:var(--sep);font-size:13px}
.mr-work .mr-report a{white-space:normal;overflow-wrap:anywhere}
.mr-work :is(button,summary):focus-visible{outline:2px solid var(--blue);outline-offset:2px}
@container research (max-width:590px){
 .mr-work [data-mr-body]{padding-right:12px}
 .mr-work .mr-tabs button{font-size:12px;min-width:0;padding:5px 0}
 .mr-work .mr-tabs{display:grid;grid-template-columns:repeat(5,minmax(0,1fr))}
 .mr-work .mr-actions{gap:6px 11px}
 .mr-work .mr-actions button{font-size:12px}
 .mr-person{grid-template-columns:minmax(76px,1fr) minmax(82px,1.15fr) minmax(55px,.75fr);gap:3px 6px}
 .mr-question{grid-column:1/-1;grid-row:2}
 .mr-split{font-size:12px;padding:6px 1px;grid-template-columns:1.3fr .7fr .8fr 1fr 1.1fr;gap:3px}
 .mr-work .mr-role{padding:2px 5px}
 .mr-work .mr-tabs{margin:10px 0}
 .mr-work .mr-brief,.mr-work .mr-case,.mr-work .mr-delta{padding:9px 11px}
 .mr-work .mr-report .dr-fact{grid-template-columns:62px minmax(0,1fr);gap:6px}
 .mr-work .mr-actions .btn{padding-inline:10px}
}
`
