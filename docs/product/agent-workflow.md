# Stock 项目协作指南

[根规范](../../AGENTS.md)保存长期约束和任务路由。[stock-mode](../../.agents/skills/stock-mode/SKILL.md)按阶段选择技能。跨文件约束由[专项检查](../../scripts/lint_weekly_desk.py)核对，行为由回归测试验证。设计取舍和模型行为仍需评审。

接手产品或研究方案时，先读[产品分工](principles.md)和[演进计划](stock-roadmap.md)的本轮决定、第六至八节。复查旧取舍再看[协作复盘](collaboration-retrospective.md)和[决策记录](decision-records/README.md)。当前行为用实际安装版本和数据核实。

## 新项目或重新初始化

把 Git 仓库作为工作目录打开。若终端在仓库父目录，可运行 `codex --cd ./tick-stock-panel`。进入项目后也可用 `$stock-mode` 显式选择。技能正文按需读取。不要在父目录的会话中假设子仓库已被扫描。已开会话发现指令过期时，在目标目录新建会话。不能更改启动目录的客户端，先让它读仓库中的 AGENTS.md 并按链接加载所需内容。

- [Codex 项目指令](https://developers.openai.com/codex/guides/agents-md/)沿项目根到启动目录的路径加载。根目录启动时不自动注入所有子目录的指令，因此根规范也显式指向[观察台约定](../../examples/weekly_desk/AGENTS.md)。
- [Codex 技能](https://developers.openai.com/codex/skills/)按目录发现。开发与投研技能均位于仓库根的 `.agents/skills/`。其他客户端从 [CLAUDE.md](../../CLAUDE.md) 或根规范进入。无需安装第三方工作流，不写入个人全局偏好。
- 如果找不到，依次核对仓库根、文件是否已跟踪、目录名称和大小写、指令覆盖文件、可见上下文上限、客户端版本、技能是否禁用及同名冲突。在受信任的项目中验证，避免用全局配置掩盖仓库问题。

## 本地检查

在仓库根使用后端开发环境中的 Python 和 Node 20 或更新版本，前端需要安装开发依赖。首次准备环境使用仓库已有的锁文件。下面用 uv 选择解释器，已有环境也可以直接运行 `python scripts/lint_weekly_desk.py`。

```bash
uv sync --project backend --extra dev --frozen
pnpm --dir frontend install --frozen-lockfile
uv run --project backend --no-sync python scripts/lint_weekly_desk.py
```

| 场景 | 命令或附加选项 |
| --- | --- |
| 只看技能目录、名称、触发说明及链接 | `python scripts/check_agent_skills.py` |
| 用支持 debug prompt-input 和 app-server 的 Codex CLI 检查两个新会话入口 | `python scripts/check_agent_skills.py --codex` |
| 只跑静态检查和构建契约 | `python scripts/lint_weekly_desk.py --only lint` |
| 安装前比对实际 ZIP 和源码 | `python scripts/lint_weekly_desk.py --only lint --package <文件路径>` |
| 拆分执行 | `--only backend` 包括 lint、Ruff 和 Python 回归，`--only frontend` 包括 Node 与 DOM 回归 |
| 检查主题覆盖和界面文案提示 | `python scripts/check_ui_contracts.py`，也由专项 lint 调用 |
| 验证实际安装和浏览器操作 | [运行说明](../../tests/e2e/weekly-desk/README.md)，需要生产前端构建及独立浏览器依赖 |
| 判断技能是否用对 | [新会话行为评测](agent-evals.md) |

专项检查会用本地受信任的源码构建临时 ZIP，读取本地前端模块的真实默认值并比对后端。传入的交付 ZIP 只读比对成员内容，不运行、不解压到项目。任何缺失或额外文件、内容变更、关键契约不一致、空测试集、失败或跳过都要核对。仓库内当前约定，观察台根目录的 JS 及 backend 下的 Python 是发布源码，测试用 .test.mjs 和根目录的 test_*.py。

常规 CI 复用后端和前端的依赖步骤。远端检查失败会显示失败状态。是否强制阻止合并取决于 GitHub 的分支保护配置。前端生产构建后还会安装测试 ZIP，运行 Chromium，留存 7 天截图和失败轨迹。界面是否好懂、重要策略回测、生产环境和模型输出仍需分别核对。

## 维护方式

- 重复纠偏从 [stock-retrospective](../../.agents/skills/stock-retrospective/SKILL.md) 开始，选能解决根因的最小改动。可复现问题加回归，主观取舍补正反例，长效决策记[原因和重审条件](decision-records/README.md)。
- 增加项目技能时让目录、name 和根路由对应，描述触发场景，正文写输入、判断、行为和完成条件。引用仓库内资料用相对 Markdown 链接。检查新增场景，也检查不会误触发的相邻任务。
- 通用偏好单独保存在[协作偏好](../../.agents/skills/stock-mode/references/user-preferences.md)。迁移其他仓库时只取适用部分。不要复制私人对话、账户、临时路径或未确认假设。

设计借鉴 [Superpowers 的技能验证](https://github.com/obra/superpowers/blob/main/skills/writing-skills/SKILL.md)、[Matt Pocock 的文档与触发条件](https://github.com/mattpocock/skills/blob/main/skills/productivity/writing-for-agents/SKILL.md)和 [pstack 的经验固化原则](https://github.com/cursor/plugins/blob/main/pstack/skills/principle-encode-lessons-in-structure/SKILL.md)。本项目按现有开发契约、用户授权和任务复杂度调整流程。
