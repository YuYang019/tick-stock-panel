# 周线观察台工作约定

先遵循[项目入口](../../AGENTS.md)。**观察台提供价格证据和待核实问题，金融 Agent 在外部运行。** 没有额外数据、外部客户端或研究回填时，保留现有数据能支持的功能。

| 当前任务 | 先核对什么 |
| --- | --- |
| 提方案、研究产业主线、补数据 | 先读[产品原则](../../docs/product/principles.md)和[演进计划](../../docs/product/stock-roadmap.md)的本轮决定、第六至八节。区分当前可用、缺失和仍待验证的证据 |
| 判断功能是否已有 | 查[扩展清单](extension.yaml)、[当前使用说明](../../docs/research/weekly-desk-600.md)和实现。6.0 的投资复盘归入我的投资，模拟账户与历史策略验证已移出页面。询问线上行为时另查实际安装版本与数据日期 |
| 对接外部研究 | 查[交接方式和数据前提](../../docs/research/weekly-agent.md)。先看复制问题、公开文件或只读接口能否满足需求，归档另行授权 |
| 解释评分或交易规则 | 从[基础口径](../../docs/research/weekly-desk-56.md)出发，对照当前版本实现和用户已确认的变更 |

## 改之前

- 确认修改落在复盘、发现、持仓、追踪中的哪条路径。分清原榜与研究排序、研究证据与账户动作、历史界面与当前账户。术语有歧义先查[词表](../../docs/product/glossary.md)。
- 跨模块改动核对每项结果的输入、后端、页面、反例与验收证据。
- 简化复盘时保留大盘走势与量能、持仓、行业方向、候选走势与量价、原榜名次、分类、完整列表、个股详情、星标及返回路径。
- 交易参数在交易规则中维护。日常页面按实际登记核对退出条件和仓位限制。星标、研究排序、模拟试验均不能充当真实成交。

涉及样式或新增入口时读取 [stock-ui-consistency](../../.agents/skills/stock-ui-consistency/SKILL.md)。按[组件索引](../../docs/product/component-inventory.md)核实当前实现。交互变化还要运行[真实宿主浏览器验收](../../tests/e2e/weekly-desk/README.md)，查看成功截图并复查失败轨迹。

## 修改与验证

| 改动 | 优先核对 | 必测反例 |
| --- | --- | --- |
| 持仓、资金、批次 | `book.js`、`holdings.js`、`portfolio.js`、宿主 lots | 两次买入同股，改一笔、取消删除、删一笔、刷新、清空。无资金能看盈亏，切周不带入当前账户，重新扫描保留已触发的锁定，星标不分配资金。6.0 不读取模拟盘 |
| 视觉、看图、导航 | `desk-style.js`、`layout.js`、`desk.js`、宿主内嵌图表 | 长行业名、三行入选原因、明暗主题、手机遮挡、从第 2 页进入详情、退出回放后按 Esc 回原位 |
| 跨周跟踪、名单表现 | [原位与后续价格](backend/continuity.py)、[归档与去重](backend/lifecycle.py)、[本机记录](carry.js)、[名单复盘](cohort.js) | 离榜不换原位，静默不关风险。用同一日期比对后台分批和手动重建，缺起点前四周不能猜去重。已有当周名单不重排，没留存的首页不能补造 |
| 趋势候选与阅读名额 | [5.32 使用与反例](../../docs/research/weekly-reading-532.md)、[条件](backend/participation.py)、[名单对照](backend/reading_lab.py) | 公开十只与实际首页分开核对。保留综合榜外候选、上一页位置和首次符合日期。缺历史的补算不计入当周留存。 |
| 研发侧模拟风险与试验簿 | [账户重放](backend/fragility.py)、[样本登记](backend/trialbook.py) | 剔除最大赢家后重放名额和现金。前瞻记录不读取事后扰动。核对旧版账本、空仓暂停和失败记录。 |
| 发现、评分 | `backend/scores.py`、`priority.js`、`research.js` | 重复标签不加分，后页高分应排到首页，切回原榜名次不变。高分遇到暂停仍不能放行 |
| 分型、主升 | `backend/motion.py`、`backend/structure.py`、`backend/evidence.py`、`insights.js` | 中矿资源 2026-04-03 的局部低点最早 04-07 可见，04-10 周线风险仍独立。截断后结果一致 |
| 规则、仓位限制 | `rules.js`、`advice.js`、`backend/advice.py` | 单股上限允许时，最多持有五只与 50% 首仓可保存。上限 30% 时保留草稿、提示冲突，未成交的卖款不可再用 |
| 日更与归因 | `backend/daily_watch.py`、`backend/attribution.py`、`ledger.js` | 不开页面验证自动更新，失败保留旧日期。缺成交不能虚构盈亏，个人复盘页不读取模拟流水 |
| 对外研究 | `hub.js`、`backend/agent.py`、MCP 工具 | 同一日期、来源、参数比较公开事实，账户、星标顺序、笔记及未来收益不得混入 |

## 交付边界

在仓库根运行专项检查。打包使用 [build.py](build.py)，用 `python scripts/lint_weekly_desk.py --only lint --package <ZIP>` 核对将交付的文件。若最后又改了内容，重新构建并测试变动部分。页面验收看安装包运行后的 `/weekly-desk`，历史原型或教学样例只能说明各自覆盖的范围。
