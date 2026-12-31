# 开发前复用索引

这里列出检索起点。改动时核对当前版本、参数、权限及相邻测试。宿主内部组件不一定暴露给运行时扩展，先查[二次开发契约](../secondary-development.md)和[运行时桥接](../../frontend/src/extensions/runtime.tsx)。

| 目标 | 入口 | 复用和边界 |
| --- | --- | --- |
| 主题、页面标题、弹窗 | [主题](../../frontend/src/lib/theme.ts)、[PageHeader](../../frontend/src/components/PageHeader.tsx)、[Modal](../../frontend/src/components/Modal.tsx) | 宿主 React 页面优先使用已有控件。扩展复用样式变量和既有抽屉、原生 dialog，检查键盘返回与初始焦点 |
| 股票搜索 | [宿主 API](../../frontend/src/lib/api.ts) 的 instrumentSearch、[当周检索](../../examples/weekly_desk/research.js) | 查当前标的用已有搜索。历史检索使用当周股票池和当时名称，不能回填未来概念 |
| 个股详情右栏 | [同一张主图和四个标签](../../examples/weekly_desk/viewer.js)、[价格依据与持仓展示](../../examples/weekly_desk/viewer-read.js)、[实机验证](../../tests/e2e/weekly-desk/viewer.spec.js) | 结论复用工作台的持仓和初筛结果，日线只读已校验的当前标的走势，原观察位绑定记录周。查看价位不修改持仓或推荐顺序 |
| 个股诊断和长期观察 | [搜索和观察名单](../../examples/weekly_desk/diagnosis.js)、[宿主分组](../../backend/app/services/watchlist.py) | 用当周快照单股查询，已有自选追加分组防止覆盖备注。长期观察独立于试算星标，历史回看不读取当前名单 |
| 走势回放与股性 | [逐日计算](../../examples/weekly_desk/backend/journey.py)、[诊断与回放](../../examples/weekly_desk/journey.js)、[浏览器用例](../../tests/e2e/weekly-desk/journey.spec.js) | 个股按交易日截断，本周观察按当前页批量复核，保留原榜。同行用当时完整周，和个人持仓、评分、试算隔离 |
| 主图与缩略图 | [挂载契约](../../frontend/src/extensions/stockChart.tsx)、[内嵌图表](../../frontend/src/extensions/EmbeddedStockChart.tsx)、[原生主图](../../frontend/src/components/StockDailyKChart.tsx)、[缩略图](../../frontend/src/components/stock-table/MiniCandlestick.tsx) | 扩展通过 ctx.ui.mountStockChart 使用 detail 或 mini。切日周月复用主图，按 asOf 截断，回放用 update，退出用 unmount，保留宿主清理 portal 的时机 |
| 批次与模拟盘 | [批次接口](../../backend/app/api/lots.py)、[持仓视图](../../examples/weekly_desk/holdings.js)、[账户摘要](../../examples/weekly_desk/book.js) | lotsList、lotSave、lotDelete 操作登记批次。删除按 ID 连带关联提醒。paperAccounts、paperOverview 在观察台只读 |
| 行情、时效、预警 | [周快照](../../examples/weekly_desk/backend/extension.py)、[盘后任务](../../examples/weekly_desk/backend/daily_watch.py)、[证据](../../examples/weekly_desk/backend/evidence.py) | 展示完成周、最新成功日、缺数与滞后。对照图表、列表与导出的量比基准，禁止把日线修复当作周线放行 |
| 排序、交易规则 | [分类与顺序](../../examples/weekly_desk/priority.js)、[分值](../../examples/weekly_desk/backend/scores.py)、[规则](../../examples/weekly_desk/rules.js)、[试算](../../examples/weekly_desk/backend/advice.py) | 研究分按全池排序，个人偏好仅作用于目标展示。参考股数遵守资金约束，参数可选范围检查前后端契约 |
| 全市场按目的筛选 | [目的与证据](../../examples/weekly_desk/screening.js)、[当周与跨周条件](../../examples/weekly_desk/backend/participation.py)、[宿主验证](../../tests/e2e/weekly-desk/screening.spec.js) | 区分默认趋势条件和个人参数。筛选从全市场读取副本，保留原榜外候选。上周十周线、原记录价位和下周参考分别核实，缺资料不报确认 |
| 选股看图与本周变化 | [选中股与变化](../../examples/weekly_desk/focus.js)、[布局](../../examples/weekly_desk/focus.css.js)、[导航和卸载](../../examples/weekly_desk/desk.js) | 复用宿主行情，单一主图按日期和价格核对，窄屏卸载。已看按周和事件保留，个人风险优先，同一股票只报一行 |
| 跨周自动跟踪 | [固定价位和历史价格](../../examples/weekly_desk/backend/continuity.py)、[浏览器记录与看图](../../examples/weekly_desk/carry.js)、[样式](../../examples/weekly_desk/carry.css.js) | 一股多周分开记录，日收待确认，缺价不猜，静默不改持仓风险或自选 |
| 名单表现与遗漏 | [名单和经过](../../examples/weekly_desk/cohort.js)、[成交归因](../../examples/weekly_desk/ledger.js)、[跨周验收](../../tests/e2e/weekly-desk/continuity.spec.js) | 起始周全池固定，首次展示与主动打开分开。关联成交仅在当前页面会话，历史与公开任务不读 |
| 阅读和复盘 | [排序与对比](../../examples/weekly_desk/reading.js)、[上期表现与评分回测](../../examples/weekly_desk/study.js) | 先排全榜再分页，恢复排序不清筛选。公开固定名单与个人成交分开 |
| 优先研究 | [默认队列](../../examples/weekly_desk/backend/priority_snapshot.py)、[跟踪视图](../../examples/weekly_desk/shortlist.js) | 冻结周截面、四周去重，个人偏好仅过滤首页 |
| 组合风险 | [分项](../../examples/weekly_desk/backend/portfolio_risk.py)、[判断](../../examples/weekly_desk/backend/review_decision.py)、[账户页](../../examples/weekly_desk/portfolio.js) | 缺资金只限制依赖资金的结果。当前仓不写入公共名单或模拟 |
| 同周研究与后续复核 | [名单与对比](../../examples/weekly_desk/reading.js)、[路径及复核](../../examples/weekly_desk/backend/reading.py)、[固定研究结果](../../examples/weekly_desk/study.js) | 原周快照只含当时可见数据。后续周收独立请求，公开包不含复核结果或私人顺序 |
| 突破前、超限、分歧与复盘 | [候选与自动跟踪](../../examples/weekly_desk/backend/supply.py)、[量价口径](../../examples/weekly_desk/backend/supply_signals.py)、[个股与行业](../../examples/weekly_desk/supply-details.js)、[模拟对照](../../examples/weekly_desk/supply-lab.js) | 复用参与观察、本周变化、原生主图与策略模拟。固定批次及分歧价位，个人规则优先。见[说明](../research/weekly-supply-542.md) |
| 行业变化、趋势质量与爆发力 | [行业事件](../../examples/weekly_desk/backend/mainlines.py)、[行业视图](../../examples/weekly_desk/mainlines.js)、[评分](../../examples/weekly_desk/backend/quality.py) | 当周市场横截面与启动周固定样本分开。旧版质量只作同周对照，爆发力不重复加分。主线全榜与原轮动接口分别查询 |
| 本周研判与个股复核 | [内部读接口](../../examples/weekly_desk/backend/guide.py)、[原批回放](../../examples/weekly_desk/backend/guide_cohort.py)、[入口和导航](../../examples/weekly_desk/guide-panel.js)、[本机逻辑](../../examples/weekly_desk/guide-tracks.js) | 既有风险规则优先，周收事实、相似样本和私人判断分开。公开接口不读个人记录 |
| 主线深研与复核 | [公开投影](../../examples/weekly_desk/backend/mainline_context.py)、[归档与对照](../../examples/weekly_desk/backend/mainline_archive.py)、[分工与预览](../../examples/weekly_desk/mainline-study.js)、[回传与摘要](../../examples/weekly_desk/mainline-report.js) | 公共任务与私人研究分开，三方共用样本，不改变推荐与个股跟踪 |
| 金融 Agent 深研 | [公开任务](../../examples/weekly_desk/backend/research_task.py)、[预览和本机档案](../../examples/weekly_desk/deep_research.js)、[同周证据](../../examples/weekly_desk/backend/evidence.py) | 默认公开参数。带回结论时检查任务、公司与时间。档案不进入正式规则和个人交易 |
| 趋势候选与限制 | [默认条件](../../examples/weekly_desk/backend/participation.py)、[图旁结论与切换](../../examples/weekly_desk/participation.js) | 先取完整默认趋势池，再比对公开十只。沿用单一主图，分类、翻页和个人试算相互隔离。 |
| 阅读名额与首达次序 | [按时点比较](../../examples/weekly_desk/backend/reading_lab.py)、[名单对照](../../examples/weekly_desk/comparison.js) | 每种方法独立排除过去四周，换入与挤出同时列。结果只进复盘，补算不能充当前瞻。 |
| 模拟敏感性与试验记录 | [重放](../../examples/weekly_desk/backend/fragility.py)、[留存](../../examples/weekly_desk/backend/trialbook.py)、[试验簿](../../examples/weekly_desk/trials.js) | 观察期按同一截止日确认，试验与真实仓位无关。旧包可忽略新增字段。 |
| 策略验证 | [运行与发布](../../examples/weekly_desk/backend/validation.py)、[模拟引擎](../../examples/weekly_desk/backend/validation_engine.py)、[对照页](../../examples/weekly_desk/validation.js) | 三组两种名额分开核账，前瞻仅新收盘数据；同一持有期减半至多一次 |
| 偏好、隐私、导出 | [宿主偏好](../../frontend/src/lib/uiPrefs.ts)、[首页偏好](../../examples/weekly_desk/recap.js)、[公开研究](../../examples/weekly_desk/hub.js) | 区分持久化设置、当前会话和真实批次。公开研究文件不能混入私人数据和星标顺序 |
| 路由与历史 | [观察台](../../examples/weekly_desk/desk.js)、[往期](../../examples/weekly_desk/review.js)、[逐日回放](../../examples/weekly_desk/insights.js) | 同一研究任务原地筛选，详情返回原行。切周或更换来源后旧请求不能重写新视图 |

需要新增能力时，先写下已有入口满足什么、缺什么，以及最小改动的兼容与回退路径。修改入口的同一次提交更新索引和对应测试。
