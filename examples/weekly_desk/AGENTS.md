# 周线观察台工作约定

先遵循[项目入口](../../AGENTS.md)。本文件补充扩展私有约束。以[当前实现说明](../../docs/research/weekly-desk-56.md)、[产品原则](../../docs/product/principles.md)和用户最近确认的变更为准。

## 改之前

- 确认修改落在复盘、发现、持仓、追踪中的哪条路径。分清原榜与研究排序、研究证据与账户动作、历史界面与当前账户。术语有歧义先查[词表](../../docs/product/glossary.md)。
- 先看已有同类实现和测试。改动端到端跨越两处以上时，用一行记录每个用户结果对应的输入、后端、页面、反例与验收。没有经过的环节注明原因。
- 页面原型沿用最近认可的同周基线，重要变化经确认后实施。保留原榜、完整列表、行业与量价、个股详情、星标及返回路径。减少用户输入，不删决策依据。

## 修改与验证

| 改动 | 优先核对 | 必测反例 |
| --- | --- | --- |
| 发现、评分 | `backend/scores.py`、`priority.js`、`research.js` | 重复标签不加分，后页高分应排到首页，切回原榜名次不变。高分遇到暂停仍不能放行 |
| 分型、主升 | `backend/motion.py`、`backend/structure.py`、`backend/evidence.py`、`insights.js` | 中矿资源 2026-04-03 的局部低点最早 04-07 可见，04-10 周线风险仍独立。截断后结果一致 |
| 规则、试算 | `rules.js`、`advice.js`、`backend/advice.py` | 五只与 50% 首仓可保存。单股 30% 时保留草稿、提示冲突，未成交的卖款不可再用 |
| 日更与归因 | `backend/daily_watch.py`、`backend/attribution.py`、`ledger.js` | 不开页面验证自动更新，失败保留旧日期。缺成交不能虚构盈亏，模拟流水单列 |
| 对外研究 | `hub.js`、`backend/agent.py`、MCP 工具 | 同一日期、来源、参数比较公开事实，账户、星标顺序、笔记及未来收益不得混入 |

## 交付边界

在仓库根运行专项检查。打包使用 [build.py](build.py)，用 `python scripts/lint_weekly_desk.py --only lint --package <ZIP>` 核对将交付的文件。若最后又改了内容，重新构建并测试变动部分。页面验收看安装包运行后的 `/weekly-desk`，历史原型或教学样例只能说明各自覆盖的范围。
