# TSP 文档导航

本页对应 `v0.5.4`，收录这一版本的使用与扩展说明。桌面安装包见 [GitHub Releases](https://github.com/shy3130/tick-stock-panel/releases)。

## Stock 从哪里读起

| 想确认什么 | 阅读顺序 |
| --- | --- |
| 系统负责什么，哪些工作交给外部 | [产品原则与数据边界](./product/principles.md) → [外部研究接入](./research/weekly-agent.md) |
| 周线观察台从哪里用起 | [6.0 使用与升级](./research/weekly-desk-600.md) · [四周跟踪与原始信号口径](./research/weekly-supply-542.md) |
| 如何复核本周市场、参与方式与持有风险 | [5.41 本周研判和操作案例](./research/weekly-guide-541.md) · [参与与持有试验](./research/weekly-entry-hold-541.md) |
| 如何把一个方向交给外部研究 | [主线深研与复核](./research/weekly-mainline-research-540.md) · [MCP 客户端权限](../mcp-server/README.md) |
| 下一步做什么，哪些仍在验证 | [演进计划](./product/stock-roadmap.md) → [主线研究与反例](./research/stock-p0-mainline.md) → [逐周行业对照](./research/stock-p0-weeks.csv) |
| 怎样接手项目和核对旧决定 | [新会话与技能自检](./product/agent-workflow.md) · [领域词表](./product/glossary.md) · [决策记录](./product/decision-records/README.md) |
| 如何回看个股信号 | [牛股生命周期与买点研究](./research/weekly-journey-study.md) · [5.23 实施与验收记录](./product/decision-records/005-journey.md) · [日线收回前低](./research/weekly-daily-repair.md) |

## 使用工作台

| 要完成的任务 | 文档 |
| :--- | :--- |
| 首次部署、升级、保留原数据 | [0.5.4 版本说明](./release-v0.5.4.md) · [部署指南](./deployment.md) · [访问密码](./deploy-password.md) · [环境和数据配置](./configuration.md) |
| 初始化行情、发布面板数据、增量同步和回滚 | [OSS 行情仓库](./market-archive.md) |
| 使用自选、看板、监控、模拟盘等页面 | [操作说明书](../操作说明书.md) · [功能手册](./features.md) · [自定义列规则](./features.md#自定义列显示规则与合成列) · [截图索引](../screenshots/README.md) |
| 在个股详情配置字段、日 K 显示范围和指标 | [个股详情与自定义图表指标](./custom-chart-indicators.md) |
| 自建策略、因子、信号或导入资源 | [策略指南](./strategy.md) · [导入与备份](./extension-packages.md) |
| 分析市场阶段、挖掘因子与验证结果 | [市场环境](./market-phase.md) · [因子与策略挖掘](./mining.md) · [回测证据](./backtest-evidence.md) |
| 周线选方向、追踪原始名单和复核持仓 | [周线观察台与个股详情](./research/weekly-desk.md) · [5.39 行业内谁在跟上](./research/weekly-mainlines-539.md) · [5.38 本周重点](./research/weekly-home-538.md) · [5.37 主线变化](./research/weekly-discovery-537.md) · [5.36 周期依据与四周复核](./research/weekly-cycle-536.md) · [5.35 大周期与主线跟踪](./research/weekly-mainlines-535.md) · [5.34 筛选与评分研究](./research/weekly-screening-534.md) · [5.32 趋势候选与名单对照](./research/weekly-reading-532.md) · [5.6 评分与归因](./research/weekly-desk-56.md) · [2.4 验收](./research/weekly-phase-validation.md) · [阶段风险研究](./research/weekly-phase-evidence.md) · [突破前观察和退出检验](./research/weekly-evidence-v23.md) · [行业发现回放](./research/weekly-discovery-replay.md) · [交给金融 Agent](./research/weekly-agent.md) |
| 复盘半年线试探与反转，推演均线走平时间 | [东鹏饮料与新易盛研究笔记](./research/ma120-reversal.md) |
| 选择前复权、后复权或动态复权，运行归档研究任务 | [策略回测](./features.md#-回测引擎backtest) · [动态复权](./engine-platform/workbench-research-jobs.md#动态复权扩展) · [引擎研究](./engine-platform/workbench-research-jobs.md) |

## 让 AI 接入或开发

| 要完成的任务 | 文档 |
| :--- | :--- |
| 选择内置助手、外部 MCP、REST 或扩展开发 | [AI 接入与二次开发](./ai-integration.md) |
| 连接外部 AI 客户端、脚本或工具 | [MCP 客户端配置](../mcp-server/README.md) · [Open API 可运行示例](../examples/open-api/README.md) |
| 让 AI 生成和迭代策略 | [策略写法](./strategy.md) · [迭代、台账与验证](./strategy-iteration.md) |
| 让 AI 改源码、接入插槽或注册后端能力 | [AI 开发入口](../AGENTS.md) · [二次开发与任务模板](./secondary-development.md) · [贡献指南](../CONTRIBUTING.md) |
| 评估依赖更新、Python 新版本和回测结果变化 | [依赖升级与回测验收](./dependency-upgrades.md) |

## 扩展契约与示例

| 扩展类型 | 开发与试装 |
| :--- | :--- |
| 自定义 HTTP 数据源 | [YAML 格式](./custom-data-source.md) · [示例与 mock 联调](./examples/custom-data-source/README.md) |
| Python 数据源插件 | [Provider 契约](./plugin-development.md) · [ZIP 模板](../examples/data-source-plugin/README.md) · [外部 ZIP 安装](./external-data-source-packages.md) · [双端数据源示例](../examples/dual-host-data-source/README.md) |
| 自定义数据表、页面与菜单 | [单表配置分享](./extension-packages.md#单个扩展数据配置分享) · [Page Pack SDK](./page-sdk.md) · [页面模板](../frontend/page-pack-template/README.md) · [源码页面目录](../frontend/src/custom/README.md) |
| 给个股详情添加顶部标签、副面板或底部内容 | [个股详情扩展契约](./secondary-development.md#个股详情扩展契约) · [可直接导入的页面包示例](./page-sdk.md#给个股详情添加运行时插槽) |
| 后端能力、通知、仓位和模拟盘 | [后端注册入口](../backend/app/custom/README.md) · [外部扩展包](./extension-packages.md#后端--前后端完整包) · [模拟盘执行契约](../backend/app/custom/paper_execution/README.md) |
| 指标公式与图表宿主 | [指标公式与适用范围](./custom-chart-indicators.md) · [模块边界与接入记录](./custom-chart-indicators-integration.md) |
| 引擎数据、规则、扩展和更新 | [数据与市场契约](./engine-platform/data-and-market-contracts.md) · [发行、授权及回退](./engine-platform/extensions-and-releases.md) |
| 独立组件接口 | [Tivelo Data](../packages/tivelo-data/README.md) · [Tivelo Backtest](https://github.com/Tivelo/tivelo-backtest/blob/v0.1.0a9/README.md) · [Contracts](../packages/tivelo-contracts/README.md) · [Extensions](../packages/tivelo-extensions/README.md) · [A 股规则](../packages/tivelo-market-cn/README.md) |
| 维护品牌资源与应用图标 | [品牌资产](../brand/README.md) |

## 设计和历史记录

接口、UI 操作和安装步骤以上面的使用及开发文档为准。以下材料保留设计取舍和当时的验证条件。

- [扩展分层设计](./ext-architecture-plan.md) · [开放接口路线图](./open-platform-plan.md)
- [因子系统设计](./factor-system-design.md) · [因子平台规划](./factor-platform-plan.md) · [自动策略实验室](./auto-strategy-lab-plan.md) · [稳健优化设计](./robust-optimizer-plan.md)
- [模拟盘设计](./paper-trading-plan.md) · [个股图表技术设计](./stock-detail-lightweight-charts-plan.md) · [后端性能计划](./backend-data-performance-plan.md)
- [TickFlow 早期探测](./tickflow-pro-phase1-probe.md) · [共享限流设计](./tickflow-pro-shared-rate-limit.md)

应用运行时使用的策略提示词见 [策略模板与编写规范](../backend/app/strategy/prompts/strategy-guide.md)。它们随代码使用，外部 AI 任务从 [AI 接入指南](./ai-integration.md)开始。
