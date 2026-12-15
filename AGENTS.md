# AI 开发入口

修改、调试或审查本仓库前，必须完整阅读并遵循根目录的 [`CONTRIBUTING.md`](CONTRIBUTING.md)。其中定义了项目架构、数据契约、数据源插件化、缓存与性能要求、测试矩阵以及 PR 复审和合并标准。

涉及代码二次开发、前端插槽、后端可替换策略、扩展注册或上游升级兼容时，还必须阅读 [`docs/secondary-development.md`](docs/secondary-development.md)。该文档区分当前已实现能力与目标扩展契约；不得根据设计示例虚构尚不存在的 API。

同时遵守以下规则：

- 先理解调用链和现有测试，再进行修改。
- 保持实现简单、改动范围最小，不处理无关问题。
- 不覆盖工作区已有修改，不虚构测试或审查结果。
- 以实际验证结果作为完成标准。

## 工作方式与技能选择

这个 fork 的 Stock 工作围绕 A 股研究、周线复盘和个人决策辅助，保留用户最终判断，不自动下单。沿用宿主扩展边界。其他模块只应用与任务相关的规则。

- 先判断这轮是咨询、方案、实施、核验还是交接。“先看清单 / 先讨论”只交付相应材料。已经确认的范围直接按约定执行。查得到的事实自己查，只有影响方向的未决取舍才问，给出推荐理由。
- 同一任务的后续消息默认补充原目标。保留此前已确认而未被推翻的要求。记录涉及多模块的承诺和验证证据，不能把遗漏改名为下一阶段。
- 用户提出质疑时，先核对依据再给判断。结论靠前，指出关键反证、限制和下一次复核条件。避免把进度、猜测和未经验证的演示当成交付。
- 非简单的 Stock 任务先读下表的总入口，再只读命中的专业技能。没有技能选择器时，直接打开链接里的文件。任务跨阶段时补读下一步需要的技能。简单事实查询、单一命令不走整套流程。

| 触发条件 | 项目技能 |
| --- | --- |
| 新会话接手、非简单需求、修复或跨阶段工作 | [stock-mode](.agents/skills/stock-mode/SKILL.md) |
| 需求澄清、局部反馈、确认范围、检查是否遗漏 | [stock-requirements](.agents/skills/stock-requirements/SKILL.md) |
| 页面、图表、排序、原型、规则编辑体验 | [stock-product-design](.agents/skills/stock-product-design/SKILL.md) |
| 龙头、试错、盈亏比、持仓与买卖取舍 | [stock-investment](.agents/skills/stock-investment/SKILL.md) |
| 量价、分型、主升、分歧和多周期结构 | [stock-market-structure](.agents/skills/stock-market-structure/SKILL.md) |
| 策略研究、回测、归因、是否改交易规则 | [stock-research](.agents/skills/stock-research/SKILL.md) |
| 代码设计、接口、数据、扩展与调度 | [stock-engineering](.agents/skills/stock-engineering/SKILL.md) |
| 测试、验收、发布、交接或声称已完成之前 | [stock-verification](.agents/skills/stock-verification/SKILL.md) |
| 用户指出重复错误、复盘、提炼长期偏好 | [stock-retrospective](.agents/skills/stock-retrospective/SKILL.md) |

处理周线观察台时，即使从仓库根目录启动，也要读取[扩展局部约定](examples/weekly_desk/AGENTS.md)。新环境的启动、检测与评测方法见[项目指南](docs/product/agent-workflow.md)。

## 处理产品反馈与原型迭代

- 先对照用户认可的版本、现行实现和测试，明确本次要改变的操作、需要保留的信息和不应改变的行为。后续反馈只覆盖它指向的部分。不要把局部偏好扩大为整页重设计。
- 区分用户举例、默认值、快捷选项和实际限制。先查前后端契约与已有配置。快捷选项应保留自定义输入，不能缩小原有合法范围。关联限制冲突时指出具体字段、原因和解决办法，禁止静默截断或改写其他偏好。
- 原型也要遵守这些约定。交付前用同一场景对照新旧页面，在桌面和窄屏检查原有信息、图表、交互入口和配置是否仍可用。把用户给出的反例加入行为测试，验证输入、保存、重载和实际生效。单测通过不代替对交付原型的检查。

### 周线观察台

- “直接给结论、免手工试算”只简化决策操作。系统自动核算，在原有证据旁显示动作、原因和复核条件。保留大盘走势与量能、持仓、行业方向、候选走势、量价与原榜名次、分类切换和完整榜单入口。预算和计算细节按需展开，参数集中到交易规则。
- 修改交易规则时，在 `examples/weekly_desk/` 下对照 `rules.js` 和 `backend/advice.py`。验收至少覆盖最多持有 5 只、首次建仓 50% 且单股上限允许，以及单股上限仍为 30% 时的冲突提示。区分配置额度与受现金、总仓、行业、流动性等约束后的参考数量。
- 重要产品改动先交付方案和可核对的原型截图，确认后再实施。展示层调整不改变正式策略，策略变化须单独做历史验证。

## 质量与交付

- Stock 规范、技能、观察台实现或构建变化时，运行 `python scripts/lint_weekly_desk.py`（使用后端开发环境）。单独核对技能用 `python scripts/check_agent_skills.py`。这两项不代替受影响宿主、接口、实机和历史验证。
- 能稳定复现的错误补行为测试或脚本。需要判断的，补有适用范围的正反例。长期决策写明为何选择、何时重审，禁止存放原始对话、凭据和私人交易信息。
- 按实际证据分别说明设计、实现、验证、推送、部署。核对待交付包、分支和远端提交。无授权不对外发布。

## 按任务找现行契约

- 对接已部署的 TSP、选择 MCP 或调用 Open API，先读 [AI 接入指南](docs/ai-integration.md)。
- 编写可导入的配置、指标、资源或插件，先查 [文档导航](docs/README.md) 和 [统一导入](docs/extension-packages.md)，再读对应契约。
- 运行策略回测或引擎研究，先核对 [回测证据](docs/backtest-evidence.md) 与 [引擎研究](docs/engine-platform/workbench-research-jobs.md)。配置、包版本和验收结果按目标部署实际返回值记录。
