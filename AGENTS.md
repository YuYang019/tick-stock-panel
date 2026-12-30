# AI 开发入口

## 先确认 Stock 的职责

**Stock 是 A 股研究的数据基座。** 本地提供可核对的行情、信号和变化记录。产业核实与未来情景推演交给外部金融 Agent，投资者做决定。周线观察台不内置金融 Agent，不依赖研究回填，不自动下单。

- 讨论产品定位、数据建设、主线推演或 Agent 协作时，即使只写方案，也先读[产品原则](docs/product/principles.md)和[演进计划](docs/product/stock-roadmap.md)的「本轮决定与下一步」及第六至八节。先核实用户实际有哪些数据，再提方案。
- 涉及周线观察台，从仓库根启动也要读[扩展约定](examples/weekly_desk/AGENTS.md)。接口存在、示例有数据、用户环境可用，三者分别核实。
- 交付研究方案前，用“只有部分 K 线、没有外部研究回填”检验一遍。说清 Stock 仍能提供哪些证据，哪些问题留给外部核实，哪些结论暂时无法判断。

## 开发前

修改、调试或审查本仓库前，必须完整阅读并遵循 [CONTRIBUTING.md](CONTRIBUTING.md)。先理解调用链和测试，只改相关部分，保留工作区已有修改。

涉及二次开发、前端插槽、后端可替换策略、扩展注册或上游升级兼容时，还必须阅读 [二次开发指南](docs/secondary-development.md)。以已实现的接口为准，不把设计示例当成可用 API。

不得把原始对话、凭据或私人交易信息写入仓库。未经授权不对外发布。

## 按用户目标工作

- 先讨论、看清单或看原型时，交付到用户指定的阶段。确认实施后沿用已定范围，后续反馈只改变它指向的部分。
- 接手多轮产品迭代或复查反复出现的问题时，先对照[协作复盘](docs/product/collaboration-retrospective.md)，核实仍然有效的决定、保留项和反例。
- 被问及理由或受到质疑时，核对当时可用的事实和反例。说明判断依据，有误就指出具体错误并纠正。解释请求本身不授权改动。
- 方法受阻时在授权范围内换方法，继续完成独立部分。查得到的事实自己查。需要改变交付目标或存在影响方向的取舍时，先说明影响和建议，等用户决定。
- 用实际证据回答用户关心的结果，说明影响使用的限制和未完成项。不能用已推送推断已部署。为他人撰写内容时只保留受众需要的信息。

## 产品改动的底线

- 从已认可的页面和宿主能力出发。局部反馈只改变相关操作，先说明保留项，避免重复建设图表、主题和数据计算。
- 让用户直接看到已有数据能支持的结论。额外输入只限制依赖它的结果，解释为什么需要、留空会怎样。研究偏好与正式交易规则分开。
- 可写数据要有纠错路径。检查首次使用、修改、撤销或删除、关联影响、失败与重载。只读来源和不可撤销的业务另列边界。
- 功能通过后走一遍真实使用路径。看用户能否开始、读懂、返回和纠错，再对照宿主检查视觉及既有能力。机器检查和人工判断分别记录。

## 按需选择技能

简单查询、仅同步代码等常规操作直接处理。单一专业任务直接用对应技能，跨阶段再补读。没有技能选择器时打开表中链接。

| 触发条件 | 项目技能 |
| --- | --- |
| 恢复未完成工作、协调跨阶段任务 | [stock-mode](.agents/skills/stock-mode/SKILL.md) |
| 合并多轮需求、澄清冲突、核对遗漏 | [stock-requirements](.agents/skills/stock-requirements/SKILL.md) |
| 设计或评审页面、图表、原型和交互 | [stock-product-design](.agents/skills/stock-product-design/SKILL.md) |
| 新页面、主题字体、标签层次、间距、图表样式、桌面或窄屏视觉验收 | [stock-ui-consistency](.agents/skills/stock-ui-consistency/SKILL.md) |
| 龙头、试错、盈亏比、持仓与买卖取舍 | [stock-investment](.agents/skills/stock-investment/SKILL.md) |
| 量价、分型、主升、分歧和多周期结构 | [stock-market-structure](.agents/skills/stock-market-structure/SKILL.md) |
| 策略研究、回测、交易复盘与归因、是否改交易规则 | [stock-research](.agents/skills/stock-research/SKILL.md) |
| 代码设计、接口、数据、扩展与调度 | [stock-engineering](.agents/skills/stock-engineering/SKILL.md) |
| 验收实际变更、核实交付状态、提交推送或部署 | [stock-verification](.agents/skills/stock-verification/SKILL.md) |
| 复盘 Agent 的反复误解、交付遗漏或协作偏好 | [stock-retrospective](.agents/skills/stock-retrospective/SKILL.md) |

金融研究按下面的场景加载。只做软件维护时无需执行投研流程。行情线索须经公开资料核实，用户明确授权后才可自动归档。

| 投研场景 | 技能 |
| --- | --- |
| 市场叙事与竞争解释 | [stock-narrative](.agents/skills/stock-narrative/SKILL.md) |
| 叙事阶段与演化 | [stock-narrative-cycle](.agents/skills/stock-narrative-cycle/SKILL.md) |
| 预期差与选择权代价 | [stock-expectation-gap](.agents/skills/stock-expectation-gap/SKILL.md) |
| 跨路线受益与绕过风险 | [stock-route-robustness](.agents/skills/stock-route-robustness/SKILL.md) |
| 叙事核心与标的稀缺性 | [stock-narrative-leader](.agents/skills/stock-narrative-leader/SKILL.md) |
| 催化与价格反应 | [stock-catalyst](.agents/skills/stock-catalyst/SKILL.md) |
| 叙事失效与再入复核 | [stock-narrative-failure](.agents/skills/stock-narrative-failure/SKILL.md) |
| 新产业、新概念或现有行业框架解释不了的异动 | [stock-new-theme](.agents/skills/stock-new-theme/SKILL.md) |
| A 股投研入口 | [stock-equity-research](.agents/skills/stock-equity-research/SKILL.md) |
| 盈利情景与价格反推 | [stock-valuation-cases](.agents/skills/stock-valuation-cases/SKILL.md) |
| 反方审查、比较与复核 | [stock-thesis-review](.agents/skills/stock-thesis-review/SKILL.md) |
| 高科技与供应瓶颈 | [stock-tech-growth](.agents/skills/stock-tech-growth/SKILL.md) |
| 有色金属与周期反转 | [stock-metals-cycle](.agents/skills/stock-metals-cycle/SKILL.md) |
| 医疗与医药 | [stock-healthcare](.agents/skills/stock-healthcare/SKILL.md) |
| 银行、保险与券商 | [stock-financials](.agents/skills/stock-financials/SKILL.md) |
| 先进制造、能源与汽车 | [stock-industrial](.agents/skills/stock-industrial/SKILL.md) |
| 消费、农业与服务 | [stock-consumer](.agents/skills/stock-consumer/SKILL.md) |
| 基建、地产与交通 | [stock-assets](.agents/skills/stock-assets/SKILL.md) |

新环境的启动、检测与评测方法见[项目指南](docs/product/agent-workflow.md)。

## 质量与交付

- 仅同步代码时，保护本地修改并核对分支、提交与工作区。用户还要求更新服务时，验证目标版本和实际运行结果。
- 本次修改或验收 Stock 规范、技能、观察台实现或构建时，用后端开发环境运行 `python scripts/lint_weekly_desk.py`。按影响补充宿主、接口或实机验证。仅检查技能目录和引用用 `python scripts/check_agent_skills.py`。
- 重要产品变化先给方案和可核对的原型截图，确认后实施。展示调整不改变正式策略，策略变更须单独做历史验证。
- 可复现错误补行为测试。修改技能时用[行为评测](docs/product/agent-evals.md)对照应触发和不应触发的场景。长期决策记录选择原因和重审条件。

## 按任务找现行契约

- 对接已部署的 TSP、选择 MCP 或调用 Open API，先读 [AI 接入指南](docs/ai-integration.md)。
- 编写可导入的配置、指标、资源或插件，先查 [文档导航](docs/README.md) 和 [统一导入](docs/extension-packages.md)，再读对应契约。
- 运行策略回测或引擎研究，先核对 [回测证据](docs/backtest-evidence.md) 与 [引擎研究](docs/engine-platform/workbench-research-jobs.md)。配置、包版本和验收结果按目标部署实际返回值记录。

## 离线研究与外部数据接入约定

- 离线策略或因子研究默认直接读取本地 `data/` 已有基础库（`kline_daily*`、`kline_minute`、`depth5`、`dragon_tiger`、`financials`、`ext_data`、`adj_factor`），禁止重复拷贝或重拉已有日线/分钟线。
- 中间衍生宽表（`.parquet` / `.ipc`）属于临时计算缓存，优先放到 `/tmp` 或在产出 `.md` 报告后及时清理；研究目录只保留 `.md` 结论、可复现脚本与轻量 JSON 指标。
- 外部原始数据采用「先小样本验证、有效再转正」流程：标准行情走自定义数据源 YAML / `plugin.yaml` 插件；个股或市场级扩展维度走 `ext_data`（支持 CSV / Excel / Parquet 及 `date_col` 多日拆分区导入、定时拉取或 `ExtCollector`）。
- `data/research/engine`、`data/research/mining`、`data/research/guardian` 为工作台系统运行目录，严禁当作临时研究目录删除。
