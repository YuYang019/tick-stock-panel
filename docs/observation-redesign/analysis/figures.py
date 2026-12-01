"""用真实序列生成对比原型 HTML，再由 Chrome 无头截图（只读数据）。

用法：python figures.py  → docs/observation-redesign/figures/*.html，截图由 shoot.sh 生成
"""
import json
from pathlib import Path

import numpy as np

HERE = Path(__file__).parent
OUT = HERE.parent / "figures"
ECHARTS = (HERE.parents[2] / "frontend/node_modules/echarts/dist/echarts.min.js").resolve()
C = ["#527cf4", "#a66de0", "#dd8c38", "#38a8b0", "#d96c95", "#839741"]
GREY = "#9aa3b2"

sm = json.loads((HERE / "smoothed.json").read_text())
DATES = sm["dates"]
S = sm["series"]


def tail(values, n):
    return [None if v is None else round(v, 4) for v in values[-n:]]


def cumulative(daily_pct, n):
    x = np.array([np.nan if v is None else v for v in daily_pct[-n:]])
    out, level = [], 100.0
    for v in x:
        level = level * (1 + (0 if np.isnan(v) else v) / 100)
        out.append(round(level, 3))
    return out


def rebase(close, n):
    x = [v for v in close[-n:]]
    base = next(v for v in x if v is not None)
    return [None if v is None else round(100 * v / base, 3) for v in x]


def s(name, data, color=C[0], width=2, kind="line", opacity=1.0, dash="solid", area=False):
    return {"name": name, "data": data, "color": color, "width": width, "kind": kind, "opacity": opacity,
            "dash": dash, "area": area}


def page(file, title, intro, panels, width=1440, cols=2):
    cfg = {"title": title, "intro": intro, "panels": panels, "cols": cols}
    rows, used = [], 0
    for p in panels:  # 估算页面高度供无头截图使用
        span = cols if p.get("full") else 1
        if not rows or used + span > cols:
            rows.append(0)
            used = 0
        used += span
        rows[-1] = max(rows[-1], p["height"] + 48 + (22 if p.get("note") else 0) + (16 if p.get("legend") else 0))
    est = 110 + sum(rows) + 12 * len(rows)
    html = f"""<!doctype html><html lang="zh-CN" data-height="{est}"><head><meta charset="utf-8"><title>{title}</title>
<script src="file://{ECHARTS}"></script>
<style>
body{{margin:0;padding:20px 24px;font-family:-apple-system,"PingFang SC","Hiragino Sans GB",sans-serif;background:#f6f7f9;color:#1f2430;width:{width - 48}px}}
h1{{font-size:20px;margin:0 0 6px}} .intro{{font-size:13px;color:#5b6475;margin:0 0 14px;line-height:1.6}}
.grid{{display:grid;grid-template-columns:repeat(var(--cols),minmax(0,1fr));gap:12px}}
.card{{background:#fff;border:1px solid #e3e6ec;border-radius:10px;padding:10px 14px}}
.card h2{{font-size:14px;margin:0 0 2px}} .note{{font-size:12px;color:#6b7385;margin:0 0 6px;line-height:1.5}}
.full{{grid-column:1/-1}} .tag{{display:inline-block;font-size:11px;padding:1px 6px;border-radius:4px;margin-left:6px}}
.bad{{background:#fde8ec;color:#b4234a}} .good{{background:#e3f5ea;color:#1e7a45}} .mid{{background:#eef0f4;color:#5b6475}}
</style></head><body><h1>{title}</h1><p class="intro">{intro}</p><div class="grid" id="g" style="--cols:{cols}"></div>
<script>
const cfg={json.dumps(cfg, ensure_ascii=False)};
const dates={json.dumps(DATES)};
const g=document.getElementById('g');
cfg.panels.forEach((p,i)=>{{
  const el=document.createElement('section');el.className='card'+(p.full?' full':'');
  el.innerHTML=`<h2>${{p.title}}${{p.tag?`<span class="tag ${{p.tag[0]}}">${{p.tag[1]}}</span>`:''}}</h2>${{p.note?`<p class="note">${{p.note}}</p>`:''}}<div style="height:${{p.height}}px"></div>`;
  g.appendChild(el);
  const n=p.series[0].data.length, x=dates.slice(-n);
  const chart=echarts.init(el.lastChild,null,{{renderer:'canvas'}});
  chart.setOption({{animation:false,grid:{{left:48,right:p.rightPad||(p.endLabel?72:16),top:p.legend?26:8,bottom:24}},
    legend:p.legend?{{top:0,left:0,itemWidth:14,itemHeight:8,textStyle:{{fontSize:11}}}}:undefined,
    xAxis:{{type:'category',data:x,boundaryGap:false,axisLabel:{{fontSize:10,color:'#6b7385',hideOverlap:true}}}},
    yAxis:{{type:'value',scale:true,splitNumber:3,min:p.min,max:p.max,axisLabel:{{fontSize:10,color:'#6b7385'}},splitLine:{{lineStyle:{{color:'#eef0f4'}}}}}},
    series:p.series.map((q,k)=>({{name:q.name,type:q.kind,data:q.data,showSymbol:false,connectNulls:false,
      itemStyle:{{color:q.color,opacity:q.opacity}},barWidth:q.kind==='bar'?'60%':undefined,
      lineStyle:{{color:q.color,width:q.width,opacity:q.opacity,type:q.dash}},
      areaStyle:q.area?{{color:q.color,opacity:0.08}}:undefined,
      endLabel:p.endLabel&&q.kind==='line'&&q.opacity>0.5?{{show:true,fontSize:11,color:q.color,formatter:o=>o.value==null?'':(+o.value).toFixed(p.digits??1)}}:undefined,
      markLine:k===0&&p.refs?{{silent:true,symbol:'none',lineStyle:{{type:'dashed',color:'#9aa3b2'}},label:{{fontSize:10,formatter:'{{b}}',position:'insideEndTop'}},data:p.refs.map(r=>({{yAxis:r[0],name:r[1]}}))}}:undefined,
      markArea:k===0&&p.bands?{{silent:true,data:p.bands.map(b=>[{{yAxis:b[0],itemStyle:{{color:b[2],opacity:0.10}}}},{{yAxis:b[1]}}])}}:undefined
    }}))}});
}});
</script></body></html>"""
    (OUT / file).write_text(html)


def spread20(n):
    """近 20 日累计：个股中位数日涨跌 − 沪深 300 日涨跌（百分点，单侧窗口）。"""
    close = np.array([np.nan if v is None else v for v in S["000300.SH"]["raw"]])
    idx = np.full_like(close, np.nan)
    idx[1:] = 100 * (close[1:] / close[:-1] - 1)
    med = np.array([np.nan if v is None else v for v in S["middle"]["raw"]])
    d = med - idx
    out = np.full_like(d, np.nan)
    for t in range(19, len(d)):
        w = d[t - 19:t + 1]
        if not np.isnan(w).any():
            out[t] = w.sum()
    return [None if np.isnan(v) else round(float(v), 3) for v in out[-n:]]


TRUE = json.loads((HERE / "true_median.json").read_text())


def true_spread20(n):
    """截面 20 日涨跌幅中位数 − 沪深300 20 日涨跌幅（百分点）。"""
    close = S["000300.SH"]["raw"]
    pos = {d: i for i, d in enumerate(DATES)}
    out = []
    for d, m in zip(TRUE["dates250"], TRUE["median20"]):
        t = pos[d]
        a, b = close[t - 20], close[t]
        out.append(None if a is None or b is None else round(m - 100 * (b / a - 1), 3))
    return out[-n:]


def experiments():
    n = 120
    close = S["000300.SH"]["raw"]
    idx_ret = [None] + [None if a is None or b is None else 100 * (b / a - 1) for a, b in zip(close[:-1], close[1:])]
    # E1 现状主图 vs 拆分
    page("e1-distribution.html", "实验 1 · 「指数和多数股票是否同向？」怎么画",
         "数据：本地真实序列，最近 120 个交易日（截至 2026-12-01）。左：现状，四条日频收益线叠在一张 240px 图里。右：把问题拆成两个可读的量。",
         [{"title": "A 现状：P10 / 中位数 / P90 / 沪深300 日涨跌幅", "tag": ["bad", "看不出趋势"], "height": 240, "legend": True,
           "series": [s("下尾 P10", tail(S["lower"]["raw"], n), C[0], 1.5), s("中位数", tail(S["middle"]["raw"], n), C[1], 1.5, dash="dashed"),
                      s("上尾 P90", tail(S["upper"]["raw"], n), C[2], 1.5, dash="dotted"), s("沪深300", tail(idx_ret, n), C[3], 1.5)]},
          {"title": "B 推荐：区间累计涨跌（%）· 沪深300 vs 个股截面中位数", "tag": ["good", "趋势一眼可见"], "height": 240, "legend": True, "endLabel": True,
           "note": "个股线 = 每只股票自起点至当日的复权涨跌幅取中位数（真实截面，非日中位数连乘；连乘 120 日偏差达 −13 个百分点）。",
           "series": [s("沪深300", [None if v is None else round(v - 100, 3) for v in rebase(close, n)], C[3], 2),
                      s("个股中位数", [round(v, 3) for v in TRUE["since_start"][-n:]], C[1], 2)]},
          {"title": "B 补充：近 20 日“个股中位数 − 沪深300”涨跌幅差（百分点）", "height": 150, "endLabel": True, "refs": [[0, "同向"]],
           "note": "> 0：多数股票跑赢指数；< 0：指数靠少数权重股撑着。两项均为真实 20 日区间涨跌幅。", "full": True,
           "series": [s("20 日差", true_spread20(n), C[1], 2, area=True)]}])
    # E2 平滑：单侧 vs 居中
    page("e2-smoothing.html", "实验 2 · 平滑方法：原值 / 单侧 MA5 / EWMA10 / MA20 / 居中 MA21（反例）",
         "以「上涨占比」为例（日自相关 0.00，单日几乎是噪声）。单侧平滑在截断测试中历史读数不变；居中均线在截断后最后 10 天读数会变，存在未来函数。",
         [{"title": "原值", "tag": ["bad", "每月 14 次换向"], "height": 160, "series": [s("原值", tail(S["up"]["raw"], n), GREY, 1.2)], "refs": [[50, "50%"]], "min": 0, "max": 100},
          {"title": "原值（淡）+ 单侧 MA5（主线）", "tag": ["good", "推荐：短线视角"], "height": 160, "endLabel": True, "refs": [[50, "50%"]], "min": 0, "max": 100,
           "series": [s("MA5", tail(S["up"]["ma5"], n), C[0], 2.2), s("原值", tail(S["up"]["raw"], n), GREY, 1, opacity=0.45)]},
          {"title": "原值（淡）+ 单侧 MA20", "tag": ["mid", "中期视角，滞后约 10 日"], "height": 160, "endLabel": True, "refs": [[50, "50%"]], "min": 0, "max": 100,
           "series": [s("MA20", tail(S["up"]["ma20"], n), C[0], 2.2), s("原值", tail(S["up"]["raw"], n), GREY, 1, opacity=0.45)]},
          {"title": "居中 MA21（反例）", "tag": ["bad", "用到未来 10 天"], "height": 160, "refs": [[50, "50%"]], "min": 0, "max": 100,
           "note": "最近 10 天无法计算；历史上每个点都偷看了后 10 天，回看时会显得“提前转向”。",
           "series": [s("居中 MA21", tail(S["up"]["centered21"], n), C[4], 2.2, dash="dashed"), s("原值", tail(S["up"]["raw"], n), GREY, 1, opacity=0.45)]}])
    # E3 原值轴 vs 分位轴
    page("e3-axis.html", "实验 3 · 原值轴 vs 历史分位轴（相对成交额）",
         "原值“1.18 倍”需要用户自己记住平时多少才算高；250 日分位直接回答“现在比过去一年的多少天高”。分位只用当日及以前数据。",
         [{"title": "原值：相对成交额（倍）", "height": 170, "endLabel": True, "digits": 2, "refs": [[1, "近期典型水平"]],
           "series": [s("相对成交额", tail(S["activity"]["raw"], n), C[0], 1.2, kind="bar")]},
          {"title": "推荐：MA5 的 250 日历史分位", "height": 170, "endLabel": True, "digits": 0, "min": 0, "max": 100,
           "bands": [[90, 100, "#d96c95"], [0, 10, "#527cf4"]], "refs": [[50, "中位"]],
           "series": [s("分位", tail(S["activity"]["rank250_ma5"], n), C[0], 2.2)]}])
    # E4 图高
    page("e4-height.html", "实验 4 · 图高 128 / 180 / 240（站上 MA20 占比，120 日）", "同一序列，不同绘图区高度。",
         [{"title": f"{h}px", "height": h, "endLabel": True, "refs": [[50, "50%"]], "min": 0, "max": 100, "full": True,
           "series": [s("MA20 上方占比", tail(S["width"]["raw"], n), C[0], 2)]} for h in (128, 180, 240)], cols=1)
    # E5 窗口
    page("e5-window.html", "实验 5 · 默认窗口 120 日 vs 250 日（站上 MA20 占比 + 分位带）",
         "120 日只能看到一段行情；250 日能看到完整的强弱轮换，也是分位计算的基准长度。",
         [{"title": f"最近 {m} 个交易日", "height": 180, "endLabel": True, "min": 0, "max": 100, "full": True,
           "bands": [[0, 15, "#527cf4"], [80, 100, "#d96c95"]],
           "series": [s("站上 MA20 占比", tail(S["width"]["raw"], m), C[0], 1.8)]} for m in (120, 250)], cols=1)


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    experiments()
    print(sorted(p.name for p in OUT.glob("*.html")))
