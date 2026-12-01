"""推荐方案「盘后判断」视图的静态原型：真实数据 + 真实事件研究结果（只读）。

输出 figures/prototype.html；用 shoot.sh 分别截 1440 与 500 宽。
"""
import json
from pathlib import Path

HERE = Path(__file__).parent
OUT = HERE.parent / "figures"
ECHARTS = (HERE.parents[2] / "frontend/node_modules/echarts/dist/echarts.min.js").resolve()
sm = json.loads((HERE / "smoothed.json").read_text())
TRUE = json.loads((HERE / "true_median.json").read_text())
DIAG = json.loads((HERE / "diagnostics.json").read_text())
D, S = sm["dates"], sm["series"]
N = 250


def tail(v, n=N):
    return [None if x is None else round(x, 3) for x in v[-n:]]


def tier(rank):
    """分位档位：只描述位置，不做冷热判断。"""
    if rank is None:
        return "无数据"
    return ["很低", "偏低", "中间", "偏高", "很高"][min(int(rank // 20), 4)]


def at(k, name="raw", off=0):
    return S[k][name][-1 - off]


close = S["000300.SH"]["raw"]
pos = {d: i for i, d in enumerate(D)}
hs20 = [None if close[pos[d] - 20] is None or close[pos[d]] is None else 100 * (close[pos[d]] / close[pos[d] - 20] - 1)
        for d in TRUE["dates250"]]
spread = [None if h is None else round(m - h, 3) for m, h in zip(TRUE["median20"], hs20)]
last_hs = next(i for i in range(len(hs20) - 1, -1, -1) if hs20[i] is not None)
st = DIAG["states"]
wk = st["宽度极弱：站上MA20占比 250 日分位 ≤ 10"]["h20"]
pr = st["压力高：市场压力分 ≥ 80"]["h20"]
ac = st["成交过热：相对成交额 MA5 的 250 日分位 ≥ 90"]["h20"]


def ev(s):
    return (f"历史 {s['n']} 次（2022 起，不重叠）：触发后 20 日沪深300 中位 {s['median']:+.2f}%，"
            f"同期任意一天 {s['base_median']:+.2f}%；最深 {s['worst_adverse']:.1f}%。")


CARDS = [
    {"q": "普通股票和指数同向吗？", "value": f"{spread[last_hs]:+.1f}", "unit": "个百分点",
     "sub": f"近 20 日个股中位数 {TRUE['median20'][last_hs]:+.1f}% · 沪深300 {hs20[last_hs]:+.1f}%（截至 {TRUE['dates250'][last_hs]}）",
     "status": "指数强于多数股票" if spread[last_hs] < -2 else "多数股票强于指数" if spread[last_hs] > 2 else "大致同向",
     "evidence": "描述性读数，不产生信号。沪深300 12-01 日线尚未同步，差值停在 11-30。",
     "chart": {"kind": "spread", "data": spread, "refs": [[0, "同向"]]}},
    {"q": "上涨扩散到中期趋势了吗？", "value": f"{at('width'):.1f}", "unit": "% 站上 MA20",
     "sub": f"5 日均 {at('width', 'ma5'):.1f}%（蓝线末端）· 5 日均的 250 日分位 {at('width', 'rank250_ma5'):.0f}，5 日前 {at('width', 'rank250_ma5', 5):.0f} · 20 日前原值 {at('width', off=20):.1f}%",
     "status": ("离开低位区" if at("width", "rank250_ma5", 5) <= 10 < at("width", "rank250_ma5") else
                "处于低位区" if at("width", "rank250_ma5") <= 10 else
                "离开高位区" if at("width", "rank250_ma5", 5) >= 90 > at("width", "rank250_ma5") else
                "处于高位区" if at("width", "rank250_ma5") >= 90 else tier(at("width", "rank250_ma5"))),
     "evidence": "参考·极弱区（原值分位 ≤ 10）" + ev(wk) + " 样本少于 20 次，仅供参考。",
     "chart": {"kind": "smooth", "raw": tail(S["width"]["raw"]), "main": tail(S["width"]["ma5"]), "min": 0, "max": 100,
               "bands": [[0, 15, "#527cf4"], [80, 100, "#d96c95"]]}},
    {"q": "成交比过去一年活跃吗？", "value": f"{at('activity', 'rank250_ma5'):.0f}", "unit": "分位（5 日均）",
     "sub": f"今日相对成交额 {at('activity'):.2f} 倍 · 5 日均 {at('activity', 'ma5'):.2f} 倍 · 5 日前分位 {at('activity', 'rank250_ma5', 5):.0f}",
     "status": tier(at("activity", "rank250_ma5")), "evidence": "参考·过热区（分位 ≥ 90）" + ev(ac) + " 与任意一天差异不稳定。",
     "chart": {"kind": "rank", "main": tail(S["activity"]["rank250_ma5"]), "min": 0, "max": 100,
               "bands": [[90, 100, "#d96c95"], [0, 10, "#527cf4"]]}},
    {"q": "市场压力在加大还是缓解？", "value": f"{at('pressure'):.0f}", "unit": "分（0–100）",
     "sub": f"5 日前 {at('pressure', off=5):.0f} · 20 日前 {at('pressure', off=20):.0f} · 由宽度 50% + 下尾 25% + 跌停 25% 的 120 日分位合成",
     "status": "回落中" if at("pressure") < at("pressure", off=5) else "上升中", "evidence": "参考·高压力（≥ 80 分）" + ev(pr) + " 高压力本身没有显示出择时优势。",
     "chart": {"kind": "smooth", "raw": tail(S["pressure"]["raw"]), "main": tail(S["pressure"]["ma5"]), "min": 0, "max": 100,
               "bands": [[80, 100, "#d96c95"]]}},
]


def render(width: int, file: str) -> None:
    cols = 2 if width >= 900 else 1
    est = 150 + (len(CARDS) // cols) * 330 if cols == 2 else 150 + len(CARDS) * 330
    html = f"""<!doctype html><html lang="zh-CN" data-height="{est}"><head><meta charset="utf-8">
<script src="file://{ECHARTS}"></script>
<style>
*{{box-sizing:border-box}} body{{margin:0;padding:14px;font-family:-apple-system,"PingFang SC","Hiragino Sans GB",sans-serif;background:#f6f7f9;color:#1f2430;width:{width}px}}
header{{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:10px}}
header h1{{font-size:17px;margin:0;margin-right:auto}} .meta{{font-size:12px;color:#6b7385;width:100%}}
.seg{{display:inline-flex;border:1px solid #d9dde5;border-radius:8px;overflow:hidden}} .seg span{{font-size:12px;padding:4px 10px;background:#fff}}
.seg .on{{background:#1f2430;color:#fff}} .btn{{font-size:12px;padding:4px 10px;border:1px solid #d9dde5;border-radius:8px;background:#fff}}
.grid{{display:grid;grid-template-columns:repeat({cols},minmax(0,1fr));gap:10px}}
.card{{background:#fff;border:1px solid #e3e6ec;border-radius:10px;padding:12px 14px}}
.q{{font-size:14px;font-weight:600;margin:0 0 6px}} .row{{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}}
.v{{font-size:28px;font-weight:700;font-variant-numeric:tabular-nums}} .u{{font-size:12px;color:#6b7385}}
.st{{font-size:12px;padding:2px 8px;border-radius:999px;background:#eef0f4;color:#3a4252;margin-left:auto}}
.sub{{font-size:12px;color:#4a5263;margin:4px 0 0;line-height:1.5}} .evi{{font-size:11px;color:#7a8294;margin:6px 0 0;line-height:1.5;border-top:1px dashed #e3e6ec;padding-top:6px}}
.chart{{height:160px;margin-top:6px}}
</style></head><body>
<header><h1>盘后判断 · 2026-12-01</h1>
<span class="seg"><span>60</span><span>120</span><span class="on">250</span></span>
<span class="seg"><span class="on">查看</span><span>编辑</span></span><span class="btn">研究 ▸</span>
<p class="meta">数据截至 12-01 盘后确认 · 5,216 只有效样本 · 沪深300 日线截至 11-30 · 主线为当日及以前数据的 5 日均线，灰线为原值</p></header>
<div class="grid" id="g"></div>
<script>
const cards={json.dumps(CARDS, ensure_ascii=False)};
const dates={json.dumps(D[-N:])};
const g=document.getElementById('g');
cards.forEach(c=>{{
  const el=document.createElement('section');el.className='card';
  el.innerHTML=`<p class="q">${{c.q}}</p><div class="row"><span class="v">${{c.value}}</span><span class="u">${{c.unit}}</span><span class="st">${{c.status}}</span></div>
  <p class="sub">${{c.sub}}</p><div class="chart"></div><p class="evi">${{c.evidence}}</p>`;
  g.appendChild(el);
  const ch=echarts.init(el.querySelector('.chart'));const k=c.chart;const series=[];
  const base={{type:'line',showSymbol:false,connectNulls:false}};
  if(k.kind==='spread') series.push({{...base,data:k.data,lineStyle:{{width:2,color:'#a66de0'}},areaStyle:{{color:'#a66de0',opacity:.08}},
     markLine:{{silent:true,symbol:'none',lineStyle:{{type:'dashed',color:'#9aa3b2'}},label:{{fontSize:10,formatter:'{{b}}',position:'insideEndTop'}},data:k.refs.map(r=>({{yAxis:r[0],name:r[1]}}))}}}});
  if(k.raw) series.push({{...base,data:k.raw,lineStyle:{{width:1,color:'#9aa3b2',opacity:.5}},z:1}});
  if(k.main) series.push({{...base,data:k.main,lineStyle:{{width:2.2,color:'#527cf4'}},z:3,
     endLabel:{{show:true,fontSize:11,color:'#527cf4',formatter:o=>o.value==null?'':(+o.value).toFixed(0)}},
     markArea:k.bands?{{silent:true,data:k.bands.map(b=>[{{yAxis:b[0],itemStyle:{{color:b[2],opacity:.09}}}},{{yAxis:b[1]}}])}}:undefined}});
  ch.setOption({{animation:false,grid:{{left:36,right:34,top:6,bottom:20}},tooltip:{{trigger:'axis'}},
    xAxis:{{type:'category',data:dates,boundaryGap:false,axisLabel:{{fontSize:10,color:'#7a8294',hideOverlap:true}}}},
    yAxis:{{type:'value',scale:true,splitNumber:3,min:k.min,max:k.max,axisLabel:{{fontSize:10,color:'#7a8294'}},splitLine:{{lineStyle:{{color:'#eef0f4'}}}}}},series}});
}});
</script></body></html>"""
    (OUT / file).write_text(html)


if __name__ == "__main__":
    render(1440, "prototype-desktop.html")
    render(500, "prototype-mobile.html")
    print([c["status"] for c in CARDS])
