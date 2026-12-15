const deskStyle = `
:host {
  color-scheme: inherit;
  --base: #0d1015;
  --bg: #15191f;
  --lift: #1c222c;
  --bd: #2b313c;
  --dim: #929fb2;
  --mut: #b2bdce;
  --ink: #f2f5fb;
  --teal: #58ded1;
  --tint: #163335;
  --blue: #86b5ff;
  --amber: #f3bf70;
  --red: #ff767c;
  --green: #48cd9e;
  --violet: #b6a5ff;
  --g: 18px;
}
.wd-clues {
  display:flex;
  flex-wrap:wrap;
  align-items:center;
  gap:6px 10px;
  margin:4px 16px 12px;
}
.wd-clues.overview {margin:12px 0 0}
.wd-clues button {
  min-height:30px;
  padding:4px 10px;
  border-radius:7px;
  color:var(--mut);
  background:var(--lift);
  font-size:13px;
}
.wd-clues button:hover,.wd-clues button[aria-pressed=true] {background:var(--tint);color:var(--teal)}
.wd-clues b {margin-left:4px;font-variant-numeric:tabular-nums}
.wd-clues .sm {display:flex;align-items:center;margin-left:auto}
.wd-clues.overview button:first-child {color:var(--teal)}
.found td small.wd-signs {white-space:normal;color:var(--teal);max-width:180px;line-height:1.45}
@media(max-width:670px){
  .wd-clues {gap:6px;margin-inline:10px}
  .wd-clues button {font-size:12px;padding-inline:8px}
  .wd-clues .sm {margin-left:0}
  .wd-clues.overview .sm {display:none}
}
.wd-tags {
  display:block;
  min-width:0;
  margin-top:4px;
  font-size:12px;
  line-height:1.45;
  color:var(--blue);
  white-space:nowrap;
  text-overflow:ellipsis;
  overflow:hidden;
}
.found td .wd-tags {max-width:174px}
.wd-topics,.wd-lookup,.wd-source {padding:10px 16px;font-size:13px;line-height:1.6;color:var(--mut)}
.wd-lookup {background:var(--lift)}
.wd-source {padding-block:2px 6px;font-size:12px;color:var(--dim)}
.wd-topics {border-bottom:1px solid var(--bd);overflow-wrap:anywhere}
.wd-topics summary {cursor:pointer;color:var(--blue)}
.wd-topics small {display:block;margin-top:6px}
.wd-topics .pill {white-space:normal}
@media (max-width:740px) {
  .found td .wd-tags {max-width:100%;font-size:11px}
  .tp-plot .wd-tags {white-space:normal}
}
* {
  box-sizing: border-box;
}
:host,
h1,
h2,
h3,
p,
ul {
  margin: 0;
}
:host {
  background: var(--base);
  color: var(--ink);
  font:
    14px/1.55 Inter,
    -apple-system,
    BlinkMacSystemFont,
    "Segoe UI",
    Arial,
    "PingFang SC",
    "Microsoft YaHei",
    "Noto Sans CJK SC",
    sans-serif;
  font-variant-numeric: tabular-nums;
}
button,
input,
select,
textarea {
  color: inherit;
  font: inherit;
  background: none;
  border: none;
  outline: none;
  min-width: 0;
}
button,
select {
  cursor: pointer;
  padding: 0;
  white-space: nowrap;
}
button:focus-visible,
input:focus-visible,
select:focus-visible,
textarea:focus-visible,
[tabindex]:focus-visible {
  outline: 2px solid var(--teal);
  outline-offset: 2px;
}
button[disabled] {
  opacity: 0.4;
  cursor: default;
}
button:not(:disabled):hover,
.link:hover {
  color: var(--teal);
}
strong,
b,
h1,
h2,
h3 {
  font-weight: 600;
}
h1 {
  font-size: 19px;
  white-space: nowrap;
}
h2 {
  font-size: 17px;
}
h3 {
  font-size: 15px;
}
small,
.sm {
  font-size: 12px;
  color: var(--dim);
}
.md {
  font-size: 13px;
}
.big {
  font-size: 23px;
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: 0.1px;
}
.bold {
  font-weight: 600;
}
.quiet {
  color: var(--dim);
}
.secondary {
  color: var(--mut);
}
.bright {
  color: var(--ink);
}
.teal,
.link {
  color: var(--teal);
}
.red {
  color: var(--red);
}
.green {
  color: var(--green);
}
.amber {
  color: var(--amber);
}
.blue {
  color: var(--blue);
}
.purple {
  color: var(--violet);
}
.end {
  text-align: right;
}
.left {
  text-align: left;
}
.clip {
  min-width: 0;
  text-overflow: ellipsis;
  overflow: hidden;
  white-space: nowrap;
}
.ico {
  flex: none;
  vertical-align: middle;
  display: inline-block;
}
.flex,
.row,
.btn,
.link,
.btns,
.tabs,
.tools,
.tg,
.brand,
.nav button,
.search,
.tab,
.ch,
.pill {
  display: flex;
  align-items: center;
  gap: 9px;
}
.row {
  justify-content: space-between;
}
.wrap {
  flex-wrap: wrap;
}
.f1 {
  flex: 1;
  min-width: 0;
}
.g6 {
  gap: 6px;
}
.g14 {
  gap: 14px;
}
.g22 {
  gap: 22px;
}
.top {
  align-items: flex-start;
}
.grid {
  display: grid;
  gap: var(--g);
}
.g2 {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.g3 {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.g4 {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}
.grid > * {
  min-width: 0;
}
.gap {
  margin-top: var(--g);
}
.mt {
  margin-top: 12px;
}
.mt6 {
  margin-top: 6px;
}
.mb {
  margin-bottom: 12px;
}
.link {
  font-size: 13px;
  gap: 5px;
}
.btn,
.search,
.select,
.field {
  display: inline-flex;
  border: 1px solid var(--line);
  color: var(--ink);
  justify-content: center;
  background: var(--bg);
  padding: 0 13px;
  border-radius: 7px;
  height: 35px;
  gap: 7px;
  font-size: 13px;
}
.btn:hover,
.ch:hover {
  border-color: #526275;
}
.btn.primary,
.btn.primary:not(:disabled):hover {
  background: var(--teal);
  color: #082a28;
  border-color: var(--teal);
  font-weight: 600;
}
.btn.primary:hover {
  filter: brightness(1.08);
}
.btn.square {
  width: 34px;
  padding: 0;
}
.pill {
  display: inline-flex;
  background: var(--lift);
  color: var(--mut);
  border-radius: 5px;
  padding: 3px 8px;
  white-space: nowrap;
  font-size: 12px;
  line-height: 18px;
  gap: 5px;
  font-weight: 500;
}
.pill.teal,
.on.teal {
  background: var(--tint);
  color: var(--teal);
}
.pill.amber {
  background: #3b3021;
  color: var(--amber);
}
.pill.blue {
  background: #1d2c45;
  color: var(--blue);
}
.pill.purple {
  background: #2d2845;
  color: var(--violet);
}
.pill.red {
  background: #3b242e;
  color: var(--red);
}
.pill.green {
  background: #172e2b;
  color: var(--green);
}
.head {
  background: var(--panel);
  border-bottom: 1px solid var(--bd);
  position: sticky;
  top: 0;
  z-index: 2;
}
.inside,
main {
  max-width: 1700px;
  margin: auto;
  padding: 0 28px;
}
.inside {
  height: 65px;
  display: flex;
  align-items: center;
  gap: 36px;
}
.nav {
  display: flex;
  gap: 29px;
  height: 100%;
}
.nav button {
  position: relative;
  font-size: 15px;
  font-weight: 500;
  color: var(--mut);
}
.nav button.on {
  color: var(--teal);
  font-weight: 600;
}
.nav button.on:after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 3px;
  background: var(--teal);
  border-radius: 2px;
}
.tools {
  margin-left: auto;
}
.wk {
  position: relative;
}
.wk select {
  position: absolute;
  inset: 0;
  opacity: 0;
  width: 100%;
  height: 100%;
}
option {
  background: var(--lift);
}
main {
  padding: 20px 28px 18px;
}
.panel {
  background: var(--bg);
  border: 1px solid var(--bd);
  border-radius: 12px;
  min-width: 0;
}
.pad {
  padding: 18px 20px;
}
.cap {
  padding: 16px 20px;
  min-height: 55px;
}
.cut {
  border-bottom: 1px solid var(--bd);
}
.kicker {
  font-size: 12px;
  color: var(--dim);
  display: flex;
  align-items: center;
  gap: 6px;
}
.rule {
  width: 1px;
  height: 16px;
  background: var(--bd);
  display: inline-block;
  margin: 0 3px;
}
.dot {
  height: 6px;
  width: 6px;
  background: currentColor;
  display: inline-block;
  border-radius: 50%;
  flex: none;
}
.pageTitle {
  font-size: 21px;
}
.foot {
  margin: 20px 0 0;
  color: var(--dim);
  font-size: 12px;
}
.bar {
  background: #303945;
  border-radius: 3px;
  height: 5px;
  overflow: hidden;
  min-width: 32px;
}
.bar i {
  display: block;
  border-radius: inherit;
  height: 100%;
  background: var(--teal);
}
.graph {
  display: block;
  width: 100%;
  overflow: visible;
}
.spark {
  width: 100%;
  max-width: 148px;
  flex: 1;
  min-width: 64px;
  display: block;
}
.market {
  display: grid;
  grid-template-columns: 1.17fr 1.65fr 0.95fr 1.07fr 1fr;
  align-items: center;
  padding: 18px 1px;
}
.market > div {
  padding: 0 21px;
  min-width: 0;
}
.market > div + div {
  border-left: 1px solid var(--bd);
}
.market .big {
  font-size: 22px;
}
.mvalue {
  margin: 4px 0;
}
.market .spark {
  max-width: 46%;
  margin-left: 5px;
}
.routes {
  display: grid;
  grid-template-columns: 1fr 1fr 1fr 0.8fr;
  gap: 12px;
  margin-top: 14px;
}
.route {
  padding: 15px 17px;
  text-align: left;
  background: var(--bg);
  gap: 12px;
  font-size: 14px;
  border-radius: 10px;
}
.route:hover,
.card:hover,
.hot:hover {
  background: var(--lift);
  border-color: #455463;
}
.route i {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 9px;
  background: color-mix(in srgb, currentColor 11%, transparent);
  flex: none;
}
.route .big {
  font-size: 21px;
}
.route small {
  font-weight: 400;
}
.route b {
  font-weight: 500;
}
.section {
  margin: 21px 0 12px;
}
.rank {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.4px;
  color: var(--teal);
  padding: 2px 6px;
  background: var(--tint);
  border-radius: 5px;
  font-weight: 600;
}
.card {
  padding: 15px 18px 13px;
  display: block;
  text-align: left;
  white-space: normal;
  transition: background 0.1s;
  cursor: pointer;
}
.card h3 {
  font-size: 17px;
  line-height: 1.45;
}
.card .big {
  font-size: 18px;
}
.card .graph {
  margin: 12px 0 11px;
}
.card label {
  color: var(--dim);
  font-size: 12px;
  display: block;
}
.cardstats {
  gap: 10px;
  padding-top: 11px;
  border-top: 1px solid var(--bd);
}
.cardstats b {
  font-size: 14px;
}
.cardstats > div:last-child {
  text-align: right;
}
.candle {
  width: 100%;
  display: block;
}
.bott {
  grid-template-columns: 1.12fr 1fr;
}
.listrow {
  display: grid;
  gap: 13px;
  align-items: center;
  min-height: 50px;
  padding: 9px 20px;
  border-top: 1px solid var(--bd);
  width: 100%;
  text-align: left;
  font-size: 13px;
}
.listrow:hover {
  background: var(--lift);
}
.irow {
  grid-template-columns: 1.3fr 1fr 1.4fr 0.9fr 15px;
}
.rrow {
  grid-template-columns: 1.25fr 1fr 1fr 0.75fr 15px;
}
.listrow .spark {
  height: 28px;
  max-width: 100px;
}
.listrow b {
  font-size: 14px;
}
.titlerow {
  background: var(--lift);
  min-height: 32px;
  color: var(--dim);
  padding-block: 6px;
  font-size: 12px;
}
.tabs {
  border-bottom: 1px solid var(--bd);
  gap: 25px;
}
.tab {
  font-size: 14px;
  line-height: 48px;
  font-weight: 500;
  color: var(--mut);
  position: relative;
  gap: 7px;
}
.tab.on {
  color: var(--teal);
}
.tab.on:after {
  content: "";
  position: absolute;
  bottom: -1px;
  left: 0;
  right: 0;
  height: 2px;
  background: var(--teal);
}
.num {
  font-size: 12px;
  line-height: 19px;
  min-width: 21px;
  border-radius: 5px;
  background: var(--lift);
  padding: 0 6px;
}
.tab.on .num {
  background: var(--tint);
}
.search {
  justify-content: flex-start;
  background: var(--base);
  color: var(--dim);
  width: 238px;
  padding: 0 10px;
}
.search input {
  width: 100%;
  color: var(--ink);
  font-size: 13px;
}
.search input::placeholder {
  color: #8593a8;
}
.btns {
  gap: 3px;
  padding: 3px;
  border-radius: 7px;
  background: var(--base);
  border: 1px solid var(--bd);
  width: fit-content;
}
.ch {
  color: var(--mut);
  font-size: 13px;
  padding: 5px 12px;
  border-radius: 5px;
  justify-content: center;
}
.ch.on {
  color: var(--ink);
  background: var(--bd);
}
.btns .ch.teal.on {
  color: var(--teal);
  background: var(--tint);
}
.hint {
  font-size: 13px;
  color: var(--mut);
  background: var(--lift);
  padding: 12px 15px;
  border-radius: 8px;
  line-height: 1.75;
}
.hint.amber {
  background: #2b251e;
  color: #efd1a1;
}
.hint.teal {
  background: #132929;
  color: #a7e1db;
}
.scroll {
  overflow: auto;
  scrollbar-width: thin;
  scrollbar-color: #364253 transparent;
}
table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
th,
td {
  height: 59px;
  text-align: right;
  padding: 7px 14px;
  border-bottom: 1px solid var(--bd);
}
th {
  color: var(--dim);
  font-size: 12px;
  font-weight: 400;
  background: var(--lift);
  height: 38px;
}
td:first-child,
th:first-child {
  padding-left: 21px;
}
td:last-child,
th:last-child {
  padding-right: 21px;
}
tbody tr:last-child td {
  border-bottom: none;
}
tbody tr[data-a] {
  cursor: pointer;
}
tbody tr:hover,
tbody tr.sel {
  background: var(--lift);
}
td b {
  font-size: 14px;
}
td small {
  display: block;
}
.tiny {
  width: 104px;
  display: inline-block;
  vertical-align: middle;
}
.control {
  padding: 13px 18px;
}
.empty {
  text-align: center;
  padding: 55px 20px;
  color: var(--dim);
}
.hrow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.intro {
  margin-bottom: 17px;
}
.details {
  grid-template-columns: minmax(0, 2.25fr) minmax(320px, 1fr);
  align-items: start;
}
.details .cap {
  padding-block: 13px;
}
.chartwrap {
  padding: 2px 14px 14px;
  position: relative;
}
.chartwrap .graph {
  cursor: crosshair;
}
.legend {
  font:
    12px/1.5 Arial,
    "Noto Sans CJK SC",
    sans-serif;
  gap: 16px;
}
.legend span {
  white-space: nowrap;
}
.insight {
  padding: 15px 18px;
  border-bottom: 1px solid var(--bd);
  font-size: 13px;
  color: var(--mut);
  line-height: 1.8;
}
.insight h3 {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--ink);
  font-size: 14px;
  margin-bottom: 5px;
}
.insight:last-child {
  border: none;
}
.insight b {
  color: var(--ink);
}
.kv {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  line-height: 2.1;
}
.kv span:first-child {
  color: var(--dim);
}
.kv b {
  font-weight: 500;
}
.deskStats > div {
  border-right: 1px solid var(--bd);
  padding-left: 6px;
}
.deskStats > div:last-child {
  border: 0;
}
.deskStats .big {
  font-size: 21px;
}
.sectorBox {
  display: grid;
  grid-template-columns: 294px minmax(0, 1fr);
  align-items: start;
  gap: 18px;
}
.sectorBtn {
  width: 100%;
  display: block;
  text-align: left;
  padding: 16px 18px;
  border-top: 1px solid var(--bd);
}
.sectorBtn.on {
  background: #183033;
  box-shadow: inset 3px 0px var(--teal);
}
.sectorBtn .bar {
  background: #303c45;
}
.overlay {
  z-index: 9;
  position: fixed;
  inset: 0;
  background: #05070aae;
  backdrop-filter: blur(2px);
  display: flex;
  justify-content: flex-end;
}
.sheet {
  background: var(--bg);
  border-left: 1px solid #343e4b;
  width: min(100%, 478px);
  padding: 24px;
  overflow-y: auto;
  box-shadow: -14px 0 65px #0004;
}
.field {
  width: 100%;
  display: block;
  margin-top: 8px;
  background: var(--base);
  padding: 9px 12px;
  height: auto;
  resize: vertical;
}
.sheet h2 {
  font-size: 19px;
}
.sheet label {
  display: block;
  font-weight: 500;
}
.sheet p {
  color: var(--mut);
  line-height: 1.75;
  font-size: 13px;
}
.sheet footer {
  margin: 22px 0;
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}
.sheet .btns {
  width: 100%;
}
.sheet .ch {
  flex: 1;
}
.sheet .hint {
  line-height: 1.7;
}
.sheet .kv {
  line-height: 2.35;
}
.flag {
  border-left: 2px solid var(--amber);
  padding-left: 10px;
}
.hide {
  display: none !important;
}

.cuttop {
  border-top: 1px solid var(--bd);
}
@container (max-width:1230px) {
  :host {
    --g: 14px;
  }
  .inside,
  main {
    padding-inline: 18px;
  }
  .inside {
    gap: 24px;
  }
  .nav {
    gap: 20px;
  }
  .route {
    gap: 8px;
    padding: 12px;
  }
  .market > div {
    padding: 0 14px;
  }
  .market .spark {
    display: none;
  }
  .market {
    grid-template-columns: 1.1fr 1fr 1fr 1fr 1.1fr;
  }
  .tabs {
    gap: 18px;
  }
  .card {
    padding: 14px;
  }
  .listrow {
    padding-inline: 14px;
    gap: 8px;
  }
  .caption {
    font-size: 11px;
  }
  .rrow {
    grid-template-columns: 1.2fr 1fr 0.9fr 0.8fr 12px;
  }
  .tiny {
    width: 78px;
  }
  td,
  th {
    padding-inline: 8px;
  }
  .sectorBox {
    grid-template-columns: 238px minmax(0, 1fr);
  }
}
@container (max-width:1030px) {
  .bott {
    grid-template-columns: 1fr;
  }
  .cardstats {
    grid-template-columns: 1fr 1fr;
    gap: 5px;
  }
  .cardstats > div:nth-child(even) {
    text-align: right;
  }
  .cardstats label {
    display: inline;
    margin-right: 6px;
  }
  .cardstats b {
    font-size: 12px;
  }
  .market > div {
    padding: 0 12px;
  }
  .details {
    grid-template-columns: minmax(0, 1fr) 285px;
  }
  .inside,
  main {
    padding-inline: 14px;
  }
  .nav button {
    font-size: 14px;
  }
  .sectorBox {
    grid-template-columns: 1fr;
  }
  .sectorBox > section {
    display: flex;
    overflow: auto;
  }
  .sectorBtn {
    min-width: 194px;
  }
  .sectorBox > section .cap {
    display: none;
  }
  .route {
    gap: 5px;
  }
  .route .big {
    font-size: 18px;
  }
  .card h3 {
    font-size: 15px;
  }
}
@container (max-width:860px) {
  .inside {
    height: auto;
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 0;
    padding-top: 10px;
  }
  .nav {
    grid-row: 2;
    grid-column: 1/-1;
    justify-content: space-between;
    gap: 6px;
    height: 44px;
  }
  .brand h1 {
    font-size: 17px;
  }
  .market > div:last-child {
    display: none;
  }
  .market {
    grid-template-columns: 1fr 1fr 1fr 1fr;
  }
  .market .big {
    font-size: 18px;
  }
  .g3,
  .details,
  .g2 {
    grid-template-columns: 1fr;
  }
  .g4 {
    grid-template-columns: 1fr 1fr;
  }
  .cardstats {
    grid-template-columns: repeat(4, 1fr);
  }
  .cardstats label {
    display: block;
  }
  .cardstats > div:nth-child(2) {
    text-align: left;
  }
  .card .graph {
    max-height: 140px;
  }
  .route i {
    display: flex;
  }
  .route {
    gap: 10px;
  }
  .routes {
    grid-template-columns: 1fr 1fr;
  }
  .tools .btn {
    height: 32px;
  }
  .foot .link {
    display: none;
  }
  .chartwrap {
    padding: 0 6px 8px;
  }
  .tabs {
    gap: 20px;
  }
  .wrap {
    flex-wrap: wrap;
  }
  .section {
    flex-wrap: wrap;
    gap: 6px;
  }
  .wide {
    display: none;
  }
  .sm {
    font-size: 12px;
  }
  .pad {
    padding: 15px;
  }
  .pageTitle {
    font-size: 19px;
  }
}
@container (max-width:560px) {
  :host {
    --g: 12px;
  }
  .inside,
  main {
    padding-inline: 12px;
  }
  main {
    padding-top: 12px;
  }
  .tools {
    gap: 6px;
  }
  .tools .btn {
    padding: 0 9px;
  }
  .market {
    grid-template-columns: 1fr 1fr;
    gap: 0;
    padding: 0;
  }
  .market > div {
    padding: 12px 14px;
  }
  .market > div:nth-child(3) {
    border-left: none;
  }
  .market > div:nth-child(n + 3) {
    border-top: 1px solid var(--bd);
  }
  .market > div:nth-child(5) {
    display: flex;
    align-items: center;
    justify-content: space-between;
    grid-column: 1 / -1;
    border-left: none;
    padding-block: 8px;
  }
  .market > div:nth-child(5) .big {
    font-size: 14px;
    margin: 0;
  }
  .market .big {
    font-size: 19px;
  }
  .market .kicker {
    font-size: 12px;
  }
  .routes {
    gap: 8px;
    margin-top: 10px;
  }
  .route {
    gap: 6px;
    padding: 10px;
    font-size: 13px;
  }
  .route i {
    width: 22px;
    height: 26px;
    background: transparent;
  }
  .route i .ico {
    width: 18px;
  }
  .route small {
    display: none;
  }
  .route .big {
    margin-left: auto;
    font-size: 18px;
  }
  .section {
    margin: 16px 0 9px;
    position: relative;
  }
  .section > .flex {
    flex-wrap: wrap;
    gap: 6px;
  }
  .section .pill {
    font-size: 11px;
    padding: 1px 6px;
  }
  .section .link {
    font-size: 12px;
  }
  .section .flex:has(.pill) {
    max-width: 73%;
  }
  .cardstats b {
    font-size: 14px;
  }
  .card h3 {
    font-size: 16px;
  }
  .cap {
    padding: 12px 14px;
    min-height: 46px;
  }
  .tab {
    font-size: 13px;
    line-height: 42px;
  }
  .card .graph {
    margin: 10px 0;
  }
  .tabs {
    gap: 16px;
  }
  .irow,
  .rrow {
    grid-template-columns: 1.4fr 1fr 0.8fr 12px;
    font-size: 12px;
    gap: 6px;
    min-height: 44px;
    padding-inline: 11px;
  }
  .irow > :nth-child(3),
  .rrow > :nth-child(3) {
    display: none;
  }
  .rrow .pill {
    font-size: 11px;
    padding: 2px 5px;
  }
  .titlerow {
    min-height: 32px;
  }
  .foot {
    font-size: 11px;
  }
  .foot .sm {
    font-size: 11px;
  }
  .search {
    width: 100%;
  }
  .control {
    padding: 12px;
  }
  .primary {
    padding: 0 11px;
  }
  .legend {
    gap: 8px;
    font-size: 11px;
  }
  .deskStats .big {
    font-size: 18px;
  }
  .deskStats > div:nth-child(2n) {
    border: none;
  }
  .intro .btn {
    font-size: 12px;
    padding: 0 10px;
  }
  .intro .square {
    width: 28px;
  }
  .intro .flex {
    gap: 6px;
  }
  .sheet {
    padding: 18px;
  }
  .ch {
    padding: 4px 8px;
  }
  .intro .btns {
    width: auto;
  }
  .scroll td:first-child,
  .scroll th:first-child {
    position: sticky;
    left: 0;
    background: var(--bg);
    padding-left: 13px;
    box-shadow: 2px 0px 8px #0003;
    max-width: 130px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .scroll td:first-child small {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .chartwrap {
    overflow: auto;
  }
  .chartwrap .graph {
    min-width: 540px;
  }
  h2 {
    font-size: 16px;
  }
}
.tab,
.btns .ch {
  flex-shrink: 0;
}
.tlist {
  max-width: 100%;
  overflow: auto;
}
.control .btns {
  max-width: 100%;
  flex-wrap: wrap;
}
.kv span:first-child:not(:last-child) {
  color: var(--dim);
}
.kv b .red:first-child {
  color: var(--red);
}
.kv b .green:first-child {
  color: var(--green);
}
.klegend {
  font-size: 12px;
  color: var(--dim);
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 9px;
}
.klegend i {
  display: inline-block;
  height: 2px;
  width: 14px;
  vertical-align: middle;
  margin-right: 4px;
}
@container (max-width:1030px) {
  .klegend {
    display: none;
  }
}
@container (max-width:560px) {
  .tabs {
    gap: 13px;
    justify-content: space-between;
  }
  .tabs .tab {
    display: flex;
    flex-direction: column;
    line-height: 20px;
    gap: 2px;
    padding-block: 9px;
    align-items: center;
  }
  .tabs .tab .num {
    min-width: 18px;
    padding: 0 5px;
  }
  .tabs .tab.on:after {
    bottom: 0;
  }
  .tabs .tab.on {
    border-bottom: 1px solid var(--teal);
  }
  .tabs .tab {
    font-size: 12px;
    letter-spacing: -0.2px;
  }
  .chartwrap .graph {
    min-width: 0;
  }
  .control {
    gap: 8px;
  }
  .control .btns .ch {
    font-size: 12px;
    padding: 4px 6px;
  }
  .control .select {
    padding: 0 3px;
    font-size: 12px;
    max-width: 105px;
  }
  .found table {
    width: 100%;
    table-layout: fixed;
  }
  .found :is(td, th) {
    padding-inline: 3px;
    font-size: 12px;
  }
  .found :is(td, th):nth-child(3),
  .found :is(td, th):nth-child(6),
  .found :is(td, th):nth-child(7),
  .found :is(td, th):nth-child(8),
  .found :is(td, th):nth-child(9),
  .found :is(td, th):nth-child(10) {
    display: none;
  }
  .found :is(td, th):first-child {
    width: 34%;
    box-shadow: none;
    padding-inline-start: 10px;
  }
  .found :is(td, th):nth-child(2) {
    width: 18%;
  }
  .found :is(td, th):nth-child(4) {
    width: 18%;
  }
  .found :is(td, th):nth-child(5) {
    width: 20%;
  }
  .found :is(td, th):last-child {
    width: 10%;
    padding-right: 10px;
  }
  .found .pill {
    font-size: 11px;
    padding: 1px 5px;
  }
  .found td small {
    font-size: 11px;
  }
  .nav button {
    font-size: 13px;
  }
  .row .pageTitle {
    font-size: 17px;
  }
  .grid.bott.gap .row h2 {
    font-size: 16px;
  }
  .sectorBox > section {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .sectorBox > section .sectorBtn {
    min-width: 0;
    padding: 10px;
    white-space: normal;
  }
  .sectorBtn h3 {
    font-size: 13px;
  }
  .sectorBtn .pill {
    font-size: 10px;
    padding: 0 3px;
  }
  .sectorBtn .row {
    gap: 3px;
  }
  .sheet .btns {
    flex-wrap: wrap;
  }
  .sheet .ch {
    padding-inline: 6px;
    font-size: 12px;
  }
  .sheet .kv {
    font-size: 12px;
  }
  .hint.flex {
    align-items: flex-start;
  }
  .hint.flex > b {
    min-width: 54px;
  }
  .inside .wk {
    font-size: 12px;
  }
  .deskStats > div:nth-child(odd) {
    padding-left: 0;
  }
  .section .pill {
    max-width: 100%;
  }
  .pageTitle + span.pill {
    font-size: 11px;
    padding-inline: 5px;
  }
}
@container (max-width:380px) {
  .tabs {
    gap: 7px;
  }
  .route {
    padding-inline: 6px;
    gap: 3px;
  }
  .ch {
    padding-inline: 6px;
  }
  .card .sm {
    font-size: 11px;
  }
  .btn {
    padding-inline: 8px;
  }
  .section .flex:has(.pill) {
    max-width: 66%;
  }
  .inside,
  main {
    padding-inline: 9px;
  }
  .intro.wrap .btn {
    font-size: 11px;
    padding-inline: 7px;
  }
  .tabs .tab {
    font-size: 11px;
  }
}

:host {
  display: block;
  height: 100dvh;
  overflow: auto;
  container-type: inline-size;
  --panel: light-dark(#fff, #12161c);
  --line: var(--bd);
  --brand: var(--teal);
  --up: var(--red);
  --down: var(--green);
  --caution: var(--amber);
  --wash: var(--bg);
  --tint: light-dark(#d9f2f2, #163335);
  --base: light-dark(#f4f6f9, #0d1015);
  --bg: light-dark(#fff, #15191f);
  --lift: light-dark(#eef2f6, #1c222c);
  --ink: light-dark(#172333, #f2f5fb);
  --mut: light-dark(#475669, #b2bdce);
  --dim: light-dark(#5a6a81, #929fb2);
  --bd: light-dark(#dae0e8, #2b313c);
  --teal: light-dark(#00786d, #58ded1);
  --amber: light-dark(#925505, #f3bf70);
  --blue: light-dark(#2365b9, #86b5ff);
  --violet: light-dark(#6244b2, #b6a5ff);
  --red: light-dark(#c72e35, #ff767c);
  --green: light-dark(#047b58, #48cd9e);
}
[hidden] {
  display: none !important;
}
main:focus {
  outline: 0;
}
.inside,
main {
  padding-right: 32px;
}
.tools {
  gap: 6px;
}
.wk input {
  position: relative;
  width: 125px;
  font-size: 13px;
}
button.link {
  display: inline-flex;
}
.plot {
  display: block;
  position: relative;
  height: 110px;
  width: 100%;
  margin: 10px 0;
  color: var(--dim);
  font-size: 12px;
  align-content: center;
  text-align: center;
}
.plot.mini {
  height: 32px;
  margin: 0;
}
.drawing {
  position: absolute;
  inset: 0;
}
.stale {
  position: absolute;
  right: 0;
  top: 0;
  background: var(--bg);
}
.sw-plot {
  margin: 18px 0;
  color: var(--teal);
}
.sw-plot figcaption {
  font-size: 12px;
}
.sw-plot figcaption span {
  color: var(--amber);
  margin-left: 10px;
}
.sectorBox > section {
  max-height: 78dvh;
  overflow: auto;
}
.hint.amber,
.pill.amber {
  background: color-mix(in srgb, var(--amber) 12%, var(--bg));
  color: var(--amber);
}
.pill.purple {
  background: color-mix(in srgb, var(--violet) 12%, var(--bg));
}
.pill.blue {
  background: color-mix(in srgb, var(--blue) 12%, var(--bg));
}
.btn.primary {
  color: light-dark(white, #082a28);
}
.sectorBtn.on {
  background: var(--tint);
}
.bott .panel {
  overflow: hidden;
}
.wd-advanced {
  border-top: 1px solid var(--bd);
  padding: 12px 18px;
  font-size: 13px;
}
summary {
  cursor: pointer;
  color: var(--mut);
}
.watch-block {
  margin-top: 14px;
}
.filterbox {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin-top: 10px;
}
.filterbox select {
  max-width: 100%;
}
.hint button {
  margin-left: 6px;
}
.chartwrap {
  min-height: 620px;
}
.fullscreen {
  position: fixed;
  inset: 0;
  z-index: 6;
  background: var(--bg);
  display: flex;
  flex-direction: column;
  overflow: auto;
}
.fullscreen .chartwrap {
  flex: 1;
}
.native {
  height: 640px;
}
.morelinks {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.notes {
  padding: 16px 20px;
  line-height: 1.8;
  font-size: 13px;
  color: var(--mut);
}
.notes small {
  display: block;
}
.notes .heading button {
  display: none;
}
.sw-facts {
  display: grid;
  gap: 8px;
  grid-template-columns: repeat(4, 1fr);
  margin-block: 8px;
}
.table-top .btns {
  flex-wrap: wrap;
}
@container (max-width:1300px) {
  .inside {
    gap: 16px;
  }
  .nav {
    gap: 16px;
  }
  .nav .ico {
    display: none;
  }
  .market > div {
    padding-inline: 14px;
  }
  .market .spark {
    max-width: 40%;
  }
  .route {
    gap: 8px;
    padding-inline: 12px;
  }
}
@container (max-width:1030px) {
  .nav {
    display: flex;
  }
  .tools {
    gap: 3px;
  }
  .inside {
    gap: 12px;
  }
  .tools .btn {
    padding-inline: 5px;
  }
  .tools .btn.square {
    width: 28px;
  }
  .nav button {
    font-size: 13px;
  }
  .klegend {
    display: none;
  }
}
@container (max-width:860px) {
  .head {
    position: sticky;
  }
  .inside {
    grid-template-columns: 1fr auto;
    gap: 0;
  }
  .tools {
    grid-column: 2;
  }
  .wk input {
    width: 114px;
  }
  .brand {
    padding-left: 42px;
  }
  .inside,
  main {
    padding-right: 16px;
  }
  .nav button {
    font-size: 14px;
  }
  .tools .guide {
    display: none;
  }
  .market .spark {
    display: none;
  }
}
@container (max-width:600px) {
  .tools .refresh {
    display: none;
  }
  .nav button {
    font-size: 13px;
  }
  .tools .latest {
    font-size: 12px;
  }
  .sheet {
    padding: 15px;
  }
  .inside {
    padding-right: 8px;
  }
  .brand {
    padding-left: 36px;
  }
  .brand h1 {
    font-size: 15px;
  }
  .wk input {
    width: 106px;
  }
  .tools .btn.square {
    width: 22px;
  }
  .wk .ico {
    display: none;
  }
  .nav {
    width: 100%;
  }
  .card .clip {
    max-width: 130px;
  }
  .market div small {
    font-size: 11px;
  }
  .sw-facts {
    grid-template-columns: 1fr 1fr;
  }
  .chartwrap {
    overflow: visible;
  }
  .tools .btn {
    padding: 2px;
  }
  .header-title {
    min-width: 0;
  }
  .foot {
    flex-wrap: wrap;
  }
  .foot .link {
    display: inline-flex;
  }
}
@container (max-width:385px) {
  .tools .prev,
  .tools .next {
    display: none;
  }
  .nav {
    gap: 4px;
  }
  .nav button {
    font-size: 12px;
  }
  .brand {
    padding-left: 36px;
  }
}
@media (min-width: 768px) {
  .brand {
    padding-left: 0;
  }
}
.snack {
  position: fixed;
  z-index: 200;
  bottom: 28px;
  left: 50%;
  transform: translateX(-50%);
  background: var(--lift);
  color: var(--ink);
  border: 1px solid var(--bd);
  border-radius: 9px;
  padding: 11px 18px;
  box-shadow: 0 6px 24px #0004;
  pointer-events: none;
  max-width: 90%;
}
.sw-market {
  display: grid;
  gap: 18px;
  background: var(--bg);
  border: 1px solid var(--bd);
  border-radius: 12px;
  padding: 18px;
}
.sw-market .fields,
.sw-index {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.sw-market details {
  margin-top: 10px;
  font-size: 13px;
  color: var(--mut);
  line-height: 1.75;
}
.sw-index small {
  display: block;
  margin-bottom: 5px;
}
.sw-plot {
  max-width: 430px;
  margin: 0;
}
.sw-plot svg {
  width: 100%;
}
.sw-plot figcaption {
  font-size: 12px;
}
.sw-index .gain {
  color: var(--red);
}
.sw-index .loss {
  color: var(--green);
}
#leadBoard {
  --brand: var(--teal);
  --wash: var(--lift);
  font-size: 13px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
#leadBoard .body {
  display: grid;
  grid-template-columns: minmax(220px, 30%) 1fr;
  gap: 14px;
}
#leadBoard .fields {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin: 10px 0;
}
#leadBoard button {
  border: 1px solid var(--bd);
  background: var(--bg);
  padding: 5px 10px;
  border-radius: 6px;
}
#leadBoard button.on,
#leadBoard button:hover {
  background: var(--tint);
  color: var(--teal);
}
#leadBoard .item {
  display: grid;
  grid-template-columns: 1fr auto;
  width: 100%;
  text-align: left;
}
#leadBoard .card {
  cursor: default;
  background: var(--base);
  padding: 12px;
  border-radius: 10px;
  display: block;
}
#leadBoard .change-market {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(135px, 1fr));
  gap: 10px;
  border-block: 1px solid var(--bd);
  margin-block: 8px;
  padding-block: 8px;
}
#leadBoard small {
  display: block;
}
#leadBoard .lead-result {
  display: grid;
  grid-template-columns: 1.3fr 1fr 1fr 0.8fr;
  gap: 6px;
  text-align: right;
  border-bottom: 1px solid var(--bd);
  padding: 7px 0;
}
#leadBoard .lead-result :first-child {
  text-align: left;
}
@container (max-width:780px) {
  #leadBoard .body {
    grid-template-columns: 1fr;
  }
  .sw-market {
    padding: 11px;
  }
  .sw-index {
    gap: 6px;
    font-size: 12px;
  }
}
@media (max-width: 767px) {
  .head .brand {
    padding-left: 54px;
    font-size: 17px;
    white-space: nowrap;
  }
  .head .inside {
    padding-left: 9px;
  }
  .head .nav {
    margin-top: 5px;
  }
  .head .tools .prev,
  .head .tools .next {
    display: none;
  }
}

.wd-book [data-account],.wd-book [data-evidence] {color:var(--ink);margin-bottom:12px}
.wd-book [data-account]>summary,.wd-book [data-evidence]>summary {color:var(--mut)}
.wd-book [data-account-name] {color:var(--dim);padding-left:12px}
.wd-book [data-evidence] {margin:12px 0}
.wd-book .tp {--sep:1px solid var(--bd);font-size:14px}
.tp-summary,.tp-table,.tp-detail>div,.tp-evidence {border:var(--sep);border-radius:12px;background:var(--bg)}
.tp-summary {display:grid;align-items:center;grid-template-columns:2.2fr 1.2fr 1fr .7fr;padding:16px 20px}
.tp-summary>div+div {border-left:var(--sep);padding-left:clamp(12px,2cqw,32px);font-size:18px}
.tp-state,.tp-weight {display:flex;align-items:center;gap:14px}
.tp-state>span {background:color-mix(in srgb,var(--tone) 10%,transparent);color:var(--tone);display:grid;place-items:center;border-radius:12px;width:40px;height:40px;flex-shrink:0}
.tp-headline {margin-inline-start:.5em}
.tp-state b,.tp-row .tp-weight b {color:var(--tone)}
.tp-state small {margin-top:4px}
.tp-weight span {color:var(--mut)}
.tp-weight .ico {color:var(--dim)}
.tp .increase {--tone:var(--teal)}
.tp .cutback {--tone:var(--amber)}
.tp .keep {--tone:var(--blue)}
.tp .defer {--tone:var(--mut)}
.tp-table {overflow:hidden;margin:14px 0}
.tp-row {display:grid;position:relative;grid-template-columns:1.15fr 1fr 1fr 1.4fr 1.32fr 2.6fr;gap:8px;align-items:center;min-height:65px;padding:9px 20px}
.tp-row+.tp-row {border-top:var(--sep)}
.tp-row.tp-head {font-size:12px;min-height:38px;background:var(--lift);color:var(--dim)}
.tp-action {justify-self:start;min-width:62px;font-weight:600;background:color-mix(in srgb,var(--tone) 11%,transparent);color:var(--tone);padding:3px 9px;border-radius:6px;text-align:center}
.tp-row .plot.mini {height:39px;width:84%;max-width:116px}
.tp-stock strong {font-size:15px}
.tp-why {color:var(--mut);font-size:13px;padding-right:22px}
.tp-row.chosen {box-shadow:inset 3px 0 var(--tone);background:color-mix(in srgb,var(--tone) 8%,transparent)}
.tp-row:hover {background-color:color-mix(in srgb,var(--tone) 12%,transparent)}
.tp-row button[data-select] {position:absolute;inset:0;padding:0 16px;display:flex;justify-content:end;align-items:center;color:var(--dim);border:0;background:transparent;outline-offset:-3px}
.tp-row.chosen button[data-select] {color:var(--tone)}
.tp-row.chosen button .ico {transform:rotate(90deg)}
.tp-row [data-retry] {position:relative;z-index:1}
.tp-detail {display:grid;grid-template-columns:1.6fr 1fr;gap:16px}
.tp-plot,.tp-evidence {padding:16px 20px;display:flex;flex-direction:column;gap:12px;min-width:0}
.tp-plot button[data-span] {font-size:12px;border:0;padding:4px 8px;min-height:26px;color:var(--mut)}
.tp-plot [data-span][aria-pressed=true] {background:var(--lift);color:var(--ink)}
.tp-legend {color:var(--blue);font-size:12px}
.tp-legend span {color:var(--amber)}
.tp-plot .plot {height:210px;flex:1 1 210px;margin:0;background:repeating-linear-gradient(transparent,transparent 39px,var(--bd) 40px)}
.tp-fact {display:flex;gap:10px}
.tp-fact .ico {margin-top:3px;color:var(--dim);flex-shrink:0}
.tp-fact p {font-size:13px;line-height:1.7;margin-top:3px;color:var(--mut)}
.tp-math {border-top:var(--sep);padding-top:10px;margin-top:auto}
.tp-math select {font-size:12px;padding:2px 5px;min-height:28px}
.tp-math summary {color:var(--teal);margin-top:5px}
.tp button.link {border:0;padding:0;min-height:0;background:transparent}
.tp-foot {margin-top:12px}
@container(max-width:1020px) {
  .tp-summary {grid-template-columns:2fr 1.35fr 1fr}
  .tp-summary>div:last-child,.tp-row .plot.mini,.tp-head span:nth-child(2) {display:none}
  .tp-row {grid-template-columns:1fr .8fr 1.4fr 1.1fr 2fr;padding-inline:14px}
  .tp-detail {grid-template-columns:1.15fr 1fr}
  .tp-weight {gap:7px}
}
@container(max-width:780px) {
  .tp-detail {grid-template-columns:1fr;gap:12px}
  .tp-evidence {grid-row:1}
  .tp-summary {grid-template-columns:1.2fr 1fr;padding:10px 12px}
  .tp-summary>div+div {font-size:16px}
  .tp-summary>div:nth-child(3),.tp-state small,.tp-state>span,.tp-row button[data-select] svg,.tp-head {display:none}
  .tp-state b {display:block}
  .tp-headline {margin:0}
  .tp-state>div {font-size:13px}
  .tp-row {grid-template-columns:1fr auto 1fr;grid-template-areas:"stock action weight" "reason reason size";min-height:70px;gap:4px 8px}
  .tp-action {grid-area:action;font-size:13px;min-width:50px}
  .tp-weight {grid-area:weight;justify-self:end;gap:5px}
  .tp-why {grid-area:reason;padding:0;font-size:12px}
  .tp-size {grid-area:size;justify-self:end;font-size:12px}
  .tp-stock {grid-area:stock}
  .wd-book .tp-stock small {display:none}
  .tp-foot,.tp-math .row {flex-wrap:wrap}
  .tp-plot,.tp-evidence {padding:14px}
}
@container(max-width:560px) {
  .tabs:has([data-a="rt:5"]) {gap:4px}
  .tabs .tab[data-a^="booktab:"] {flex-direction:row;gap:4px}
  .sheet>.row:first-child h2 {padding-left:42px}
  .wd-rules .grid.g2 {grid-template-columns:repeat(2,minmax(0,1fr))}
  .wd-rules .grid.g2 label {font-size:12px}
  .tp .tp-math select {max-width:100%}
  .tp-plot .plot {flex-basis:150px}
  .tp-summary {font-size:13px}
  .tp-row {padding:9px 11px;grid-template-columns:minmax(64px,1fr) auto minmax(106px,1fr)}
  .tp-weight {font-size:13px}
  .tp-stock strong {font-size:14px}
}

.wd5 {--sep:1px solid var(--bd)}
/* Weekly path quality uses the same host palette in both themes. */
.wq-filter {padding-top:0;gap:9px}
.wq-row {display:grid;grid-template-columns:4% minmax(0,1.5fr) 1.28fr .7fr .66fr .8fr .8fr 1.06fr 24px;align-items:center;gap:14px;padding:11px 20px;min-height:68px;cursor:pointer;border-top:var(--sep);text-align:right}
.wq-row>:nth-child(-n+3){text-align:left}
.wq-row .spark {width:100%;max-width:155px;display:block}
.wq-row>b {font-size:17px}
.wq-row>.rank {display:grid;place-items:center;height:27px;width:27px;background:var(--tint);border-radius:6px;color:var(--teal)}
.wq-head,.wq-row:not(.wq-head):hover,.wq-peer:hover,.wq-sector:hover {background:var(--lift)}
.wq-head {font-size:12px;color:var(--mut);min-height:38px;cursor:auto}
.wq-detail {padding:20px;border-bottom:var(--sep);font-size:13px}
.wq-detail>.hint {margin-bottom:15px}
.wq-detail strong {font-size:36px;letter-spacing:-1px}
.wq-detail .kv {margin-block:9px}
.wq-meter {margin-block:20px}
.wq-meter b {font-size:15px}
.wq-meter .bar {height:5px;margin-bottom:6px}
.wq-volume {border-top:var(--sep);margin-top:14px;padding-top:13px;line-height:1.55}
.wq-peers {grid-template-columns:minmax(0,1.12fr) minmax(0,1fr);align-items:start}
.wq-peer,.wq-sector {display:grid;width:100%;text-align:right;align-items:center;gap:14px;padding:16px;border-top:var(--sep);font-size:13px;grid-template-columns:minmax(0,1.4fr) 1.1fr .65fr .7fr 14px}
.wq-peer .spark {width:100%;max-width:126px;height:31px}
.wq-peer b:first-child,.wq-sector>:first-child{text-align:left}
.wq-sector {grid-template-columns:1.4fr 1fr 1fr .8fr}
.wq-sector .bar {height:4px;margin-top:5px}
.wq-industries {overflow-y:auto;max-height:545px}
.wq-sector.active {background:var(--tint);box-shadow:inset 3px 0 var(--teal)}
.wq-bars {display:flex;align-items:end;justify-content:space-around;margin-top:21px;color:var(--dim);font-size:12px}
.wq-bars div {text-align:center}
.wq-bars i {display:block;background:var(--teal);opacity:.47;margin:6px auto;border-radius:4px 4px 0 0;width:34px}
.wq-bars div:last-child i {opacity:1}
.sheet.wq-wide {width:min(100%,1050px)}
.wq-wide tr[data-index]{cursor:pointer}
.wq-pair {grid-template-columns:1fr 1fr;margin-top:24px}
.wq-pair svg {margin:22px 0}
.wq-pair .chosen {border-color:var(--teal)}
@media(max-width:1140px){
  .wq-row {gap:9px;font-size:13px;padding-inline:12px}
  .wq-hide {display:none}
}
@media(max-width:930px){
  .wq-peers,.wq-pair {grid-template-columns:minmax(0,1fr)}
  .wq-industries {max-height:210px}
  .wq-sector,.wq-peer {gap:7px;padding:12px}
  .wq-row {grid-template-columns:30px 1.4fr 1fr .6fr .8fr 20px}
  .wq-row>:nth-child(5),.wq-row>:nth-child(6),.wq-row>:nth-child(8){display:none}
}
@media(max-width:650px){
  .wq-row {grid-template-columns:26px minmax(0,1.3fr) minmax(0,1fr) 43px 55px 18px;gap:5px;padding:10px 8px;font-size:12px}
  .wq-row>b {font-size:13px}
  .wq-head {font-size:11px}
  .tabs:has([data-a="rt:6"]) {display:grid;grid-template-columns:repeat(4,1fr);height:auto;gap:3px}
  .tabs:has([data-a="rt:6"]) .tab {flex-direction:row;gap:3px;white-space:nowrap;padding:6px 0}
  .tabs:has([data-a="rt:6"]) .num {font-size:10px;padding:0 2px}
  .tabs:has([data-a="rt:6"]) .tab:nth-child(4) .num {display:none}
  .wq-row .sm {font-size:11px}
  .wq-filter .btns {display:grid;grid-template-columns:repeat(3,1fr);width:100%;gap:5px}
  .wq-filter .ch {font-size:12px;padding-inline:3px}
  .wq-detail,.sheet.wq-wide {padding:14px}
  .wq-sector,.wq-peer {font-size:12px;gap:6px;padding:10px}
  .wq-wide table {min-width:665px}
}

/* Weekly review. Container widths exclude the host sidebar. */
.recap {--rp:18px}
.recap-hero {display:grid;grid-template-columns:1.28fr 1fr auto;align-items:center;gap:32px;padding:21px 24px;
  background:linear-gradient(105deg,#142d31,#142127 36%,var(--bg));border-color:#2b474e}
.recap-hero.cold {background:linear-gradient(105deg,#302622,#262323 40%,var(--bg));border-color:#534033}
.recap-title {display:flex;align-items:center;gap:6px;white-space:normal;text-align:left;font-size:23px;font-weight:650;margin:5px 0 3px}
.recap-title .ico,.recap-index .ico {color:var(--dim)}
.recap-index {display:flex;align-items:center;justify-content:space-between;text-align:left;gap:12px;color:var(--dim);border-left:1px solid #394552;padding-left:28px;font-size:13px}
.recap-index b {display:block;font-size:22px;color:var(--ink);margin-top:4px}
.recap-index .spark {max-width:175px}
.recap-metrics {display:grid;grid-template-columns:auto auto;gap:6px 22px;color:var(--mut);font-size:13px}
.recap-metrics b {color:var(--ink);text-align:right}
.recap-pair {display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.08fr);gap:16px;margin:16px 0}
.recap-pair .row {margin-bottom:12px}
.recap-pair button:is(.recap-position,.recap-direction),.recap-row,.recap-route {
 display:grid;width:100%;align-items:center;text-align:left;gap:13px;border-top:var(--sep);cursor:pointer}
.recap-route {grid-template-columns:1fr auto;padding:12px 4px}
.recap-position {grid-template-columns:1fr 1.6fr .9fr 16px;min-height:73px;padding:9px 0}
.recap-direction {grid-template-columns:minmax(0,1.52fr) 75px 60px minmax(0,1fr) 15px;min-height:52px}
.recap-position>span,.recap-direction>span,.recap-row>span {min-width:0}
.recap-position .spark,.recap-row .spark {max-height:38px}
.recap-position b,.recap-direction b,.recap-row b {font-size:15px;color:var(--ink)}
.recap-direction .quiet,.recap-direction b:nth-child(3) {font-size:13px}
.recap-direction>b {text-align:right}
.recap-direction .clip {text-overflow:ellipsis}
.recap small,.recap-route small {display:block;margin-top:3px;color:var(--dim);font-size:12px}
.recap-position small {white-space:normal}
.recap-caption,.recap-foot {font-size:12px;line-height:1.6;color:var(--dim)}
.recap-caption {margin-top:10px}
.recap-position+.recap-caption {border-top:var(--sep);padding-top:11px;margin-top:0}
.recap-caption b {color:var(--mut)}
.recap-bars {height:28px;display:flex;gap:4px;justify-content:center;align-items:end}
.recap-bars i {background:currentColor;width:9px;border-radius:2px;opacity:.44}
.recap-bars i:last-child {opacity:1}
.recap-empty {text-align:center;min-height:180px;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:13px;color:var(--dim);font-size:13px}
.recap-empty b{color:var(--mut);font-size:15px}
.recap-top {padding:14px var(--rp);flex-wrap:wrap}
.recap-tabs {display:flex;align-items:center;gap:3px;background:var(--base);border:var(--sep);border-radius:9px;padding:3px}
.recap-tabs button {border-radius:6px;color:var(--mut);padding:6px 13px;font-size:13px}
.recap-tabs .on {color:var(--teal);background:var(--tint);font-weight:600}
.recap-row {grid-template-columns:minmax(134px,1.15fr) 1fr .68fr .92fr 1.52fr 1.8fr 32px;
  padding:0 var(--rp);min-height:62px;font-size:13px;color:var(--mut)}
.recap-row .pill,.recap-position .pill {display:inline-flex;line-height:16px}
.recap-row>button {padding:7px}
.recap-row:not(.recap-label):hover,.recap-position:hover,.recap-direction:hover,.recap-route:hover {background:var(--lift)}
.recap-label {font-size:12px;color:var(--dim);min-height:32px;background:var(--base);cursor:default}
.recap-foot {border-top:var(--sep);padding:11px var(--rp)}
.recap-foot .link,.recap-tools .link {font-size:12px}
.recap-tools {margin-top:13px}
.recap-mobile,.recap-tools .btn {display:none}
.sheet.recap-wide {width:min(620px,100%)}
.recap-plot {border:var(--sep);border-radius:10px;padding:0 14px 10px;background:var(--base);margin:15px 0;min-height:135px}
.recap-facts {display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:12px}
.recap-facts>div {background:var(--lift);padding:12px;border-radius:8px}
.recap-facts b {display:block;font-size:16px;margin-top:4px}
.recap-wide .wq-volume {margin-bottom:14px}
.recap-wide .flex.wrap {gap:7px}
@container (max-width:1170px){
  .recap {--rp:15px}
  .recap-title {font-size:20px}
  .recap-index {padding-left:18px}
  .recap-index .spark {max-width:135px}
  .recap-hero {gap:19px;padding:17px}
  .recap-direction {grid-template-columns:minmax(0,1.6fr) 67px 53px minmax(0,1fr) 12px}
  .recap-row,.recap-pair button:is(.recap-position,.recap-direction){gap:9px}
  .recap-row {grid-template-columns:minmax(126px,1fr) .95fr .7fr .85fr 1.36fr 1.53fr 30px}
}
@container (max-width:1060px){
  .recap-row {grid-template-columns:1.1fr .95fr .7fr .86fr 1.5fr 31px}
  .recap-row>span:nth-child(5),.recap-direction>span:nth-child(4),.tools .recap-shortcut {display:none}
  .recap-tools .btn {display:flex}
  .recap-direction {grid-template-columns:1fr 65px 53px 14px}
  .recap-metrics {column-gap:12px}
  .recap-position {grid-template-columns:1fr 1.5fr 15px}
  .recap-position>span:nth-child(3){display:none}
}
@container (max-width:870px){
  .recap-hero {grid-template-columns:1.35fr 1fr}
  .recap-metrics {display:none}
  .recap-tabs {order:3;width:100%}
  .recap-tabs button {flex:1;padding-inline:3px}
  .recap-pair {grid-template-columns:100%;gap:12px;margin:12px 0}
  .recap-empty {min-height:96px;gap:8px}
  .recap-position {grid-template-columns:1fr 1.6fr .85fr 12px}
  .recap-position>span:nth-child(3){display:block}
}
@container (max-width:700px){
  .recap {--rp:13px}
  .recap-hero {display:block;padding:14px}
  .recap-title {font-size:19px}
  .recap-index {border:0;border-top:1px solid #35464a;margin-top:10px;padding:9px 0 0;width:100%;font-size:12px}
  .recap-index b {font-size:17px;margin:0}
  .recap-index .spark {max-width:110px}
  .recap-mobile {display:block}
  .recap-position {min-height:63px}
  .recap-position b,.recap-direction b,.recap-row b {font-size:14px}
  .recap-position small,.recap-caption,.recap-row small,.recap-tabs button {font-size:11px}
  .recap-bars {gap:3px;height:23px}
  .recap-bars i {width:8px}
  .recap-direction {min-height:47px}
  .recap-row {grid-template-columns:minmax(0,1.2fr) minmax(0,.85fr) 83px 26px;gap:6px;min-height:80px;padding-block:7px}
  .recap-label {min-height:28px}
  .recap-row>span:nth-child(3),.recap-label>span:nth-child(6),.recap-row>span:nth-child(6) small {display:none}
  .recap-row>span:nth-child(6) {grid-column:1/-1;grid-row:2;font-size:11px}
  .recap-row>span:nth-child(6):before {content:"下周看什么　";color:var(--dim)}
  .recap-row .pill {font-size:11px;padding:2px 6px}
  .recap-foot {flex-wrap:wrap}
  .recap-top {padding-block:11px}
  .recap-tabs button {min-height:30px}
  .recap-pair .row {margin-bottom:8px}
  .recap-facts>div {padding:8px}
  .recap-facts small {font-size:11px}
  .recap-facts b {font-size:14px}
}
@container (max-width:385px){
  .recap-position {grid-template-columns:1fr 1.55fr 12px}
  .recap-position>span:nth-child(3){display:none}
  .recap-tabs {gap:1px}
  .recap-tabs button{padding-inline:0}
  .recap-direction{grid-template-columns:minmax(0,1fr) 50px 50px 12px}
  .recap-row .spark {min-width:40px}
}

/* 5.6. Keep compact rows in the existing shadow root, stack by information group. */
.wp-board,.wp-breakdown {--wp-color:var(--teal);min-width:0}
.wp-board.wp-danger,.wp-breakdown.wp-danger{--wp-color:var(--amber)}
.wp-breakdown {padding:12px 14px;background:color-mix(in srgb,var(--wp-color) 6%,var(--base));border:1px solid color-mix(in srgb,var(--wp-color) 28%,var(--bd));border-radius:9px;font-size:13px}
.wp-breakdown b,.wp-score b,.wp-breakdown summary,.wp-score .bar{color:var(--wp-color)}
.wp-breakdown details{margin-top:8px;color:var(--mut);font-size:12px}
.wp-breakdown .select {padding:5px 7px;min-width:0;font-size:13px}
#wp-size {width:64px}
.wp-cats{display:grid;gap:6px;margin:14px 0}
.wp-cats>div{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.wp-cats small{margin-right:6px}
.wp-cat{border:1px solid transparent;font-size:13px;color:var(--mut);padding:5px 7px;border-radius:6px}
.wp-cat span{font-size:11px;color:var(--dim)}
.wp-cat.on,.wp-cat:hover,.wp-score[aria-expanded=true]{color:var(--teal);background:var(--tint);border-color:var(--bd)}
.wp-board .wp-more{display:none}
.wp-factors{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px;margin:12px 0}
.details .wp-factors{grid-template-columns:repeat(2,minmax(0,1fr))}
.wp-row{display:grid;grid-template-columns:88px 1.2fr 1.15fr .8fr 1.1fr 1.5fr 1.4fr .9fr 27px;align-items:center;padding:13px 1px;gap:13px;border-bottom:1px solid var(--bd);cursor:pointer;font-size:13px}
.wp-row:hover{background:var(--lift)}
.wp-row>*{min-width:0;overflow-wrap:anywhere}
.wp-row b{font-size:15px}
.wp-row .spark{max-height:40px;width:100%}
.wp-row small,.wp-event small,.wp-reason small,.wp-breakdown small{font-size:12px;color:var(--dim);display:block;margin-top:3px}
.wp-score{text-align:left;padding:3px 7px 3px 2px;border-radius:6px}
.wp-score b{font-size:18px}
.wp-score small{font-size:11px}
.wp-head{font-size:12px;color:var(--dim);cursor:default;padding-bottom:8px}
.wp-reason{display:grid;grid-template-columns:minmax(0,1fr);white-space:normal;overflow-wrap:anywhere;align-content:start;gap:6px;padding:13px 15px;background:var(--base);border:1px solid var(--bd);border-radius:9px;text-align:left;color:var(--mut);font-size:13px}
.wp-reason>*,.wp-reason .wp-daily b{min-width:0;white-space:normal}
.wp-reason .row{flex-wrap:wrap}
.wp-reason strong{font-size:15px;color:var(--ink)}
.wp-exposure{margin-top:12px}.wp-exposure,.wp-feed{padding:10px 16px;display:flex;align-items:center;justify-content:space-between;gap:8px 14px;flex-wrap:wrap;border-radius:8px;background:var(--tint);font-size:13px}
.wp-feed{margin-top:10px;background:var(--lift)}
.wp-event{background:var(--lift);border-radius:7px;border-left:2px solid var(--blue);padding:11px;margin:9px 0}
.wp-weights,.wd-weights{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;font-size:12px}
.wp-protection{padding:12px 0;border-top:1px solid var(--bd);font-size:13px}
.wp-protection summary,.wp-breakdown summary{cursor:pointer}
.wp-steps input{flex:1;min-width:120px;accent-color:var(--teal)}
.sheet.wp-wide{width:min(1200px,100%)}
@media(max-width:1100px){
 .wp-row{grid-template-columns:70px 1.1fr .94fr .8fr 1fr 1.18fr 1.26fr .8fr 20px;gap:7px}
 .wp-row b{font-size:14px}.wp-factors{grid-template-columns:repeat(3,minmax(0,1fr))}
 .wp-breakdown .row{flex-wrap:wrap}
}
@media(max-width:840px){
 .wp-row{grid-template-columns:66px minmax(0,1fr) minmax(0,1fr) 22px;gap:7px}
 .wp-row>:nth-child(3){grid-area:2/1/3/3}
 .wp-row>:nth-child(4){grid-area:1/3;text-align:right}
 .wp-row>:nth-child(5){grid-area:3/1/4/3}
 .wp-row>:nth-child(6){grid-area:3/3/4/5}
 .wp-row>:nth-child(7){grid-area:4/1/5/5;display:flex;align-items:center;gap:8px}
 .wp-row>:nth-child(8){grid-area:2/3/3/5}
 .wp-row>:nth-child(9){grid-area:1/4}
 .wp-head{display:none}
 .wp-cats small{display:none}
 .wp-cats:not(.wp-show) div:not(:first-child) .wp-cat:not(.on),.wp-cats:not(.wp-show) div:first-child .wp-cat:nth-child(n+7):not(.on){display:none}
 .wp-board .wp-more{display:block;justify-self:start}
 .wp-cats>div{gap:3px}.wp-cat{font-size:12px;padding:4px}
 .wp-factors,.wd-weights{grid-template-columns:repeat(2,minmax(0,1fr))}
 .wp-exposure,.wp-feed,.wp-breakdown{font-size:12px;padding:9px}
 .wp-board .search {max-width:100%}
 .wp-board .select{max-width:100%}
 .recap .g3{grid-template-columns:minmax(0,1fr)}
}
/* Keep the ranked table and sector choices on the same workspace. */
.wp-board-grid{display:flex;gap:16px;align-items:flex-start}
.wp-main{min-width:0;flex:1}
.wp-sectors{width:155px;flex:none;display:grid;gap:5px;max-height:72vh;overflow:auto;background:var(--base);border:1px solid var(--bd);padding:12px;border-radius:9px;margin-top:12px}
.wp-sectors button{display:flex;align-items:center;justify-content:space-between}
.wp-sectors small{margin-bottom:6px}
.wp-industries{max-height:350px;overflow:auto}
.wp-compare{padding:0 20px 10px}
.wp-read{background:var(--tint);box-shadow:inset 2px 0 var(--teal)}
.wp-miniactions{display:grid;justify-items:center}
.wp-miniactions .link{font-size:18px;line-height:20px;padding:0 6px;color:var(--dim)}
.wp-daily{display:block;white-space:normal;line-height:1.6}
.wp-lot label{display:grid;gap:5px;font-size:13px}
.wp-lot input{width:100%}
.wp-lot input[type=checkbox]{width:auto}
.wp-lot{max-width:720px;margin-bottom:14px}
.wd-book [data-lot-editor]{margin-bottom:14px}
.wd-book [data-lot-editor] .primary{background:var(--brand);color:var(--base);border:0}
.wd-book [data-lot-editor] .primary:hover{color:var(--base);opacity:.9}
.tp-stock .link{font-size:15px;font-weight:600}
.wp-steps button:disabled{opacity:.45}
@container (max-width:1100px){
  .wp-board-grid{display:block}
  .wp-sectors{display:flex;flex-wrap:wrap;align-items:center;width:100%;max-height:180px;gap:4px}
  .wp-sectors small{margin:0 8px 0 0}
  .wp-sectors button{gap:6px}
}
@container (max-width:700px){
  .wp-compare{padding:0 12px 10px;gap:8px}
  .wp-lot .grid{grid-template-columns:1fr}
  .details>.panel,.details>div{min-width:0}
  .details .intro,.wp-prefs .select{max-width:100%}
  .intro>.flex{flex-wrap:wrap}
}
`
