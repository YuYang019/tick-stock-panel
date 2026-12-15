---
name: stock-mode
description: 在 Stock 项目接续未完成的工作，或协调从方案、排错到实施和验收的多个阶段。单一专业任务直接使用对应技能。
---

# Stock 工作入口

先从当前请求和可见记录恢复目标、已确认范围、尚未验证的结果和授权边界。区分新增、替换、暂停和取消。缺失的历史不能当作已确认。

只查阅当前阶段需要的资料，已完成的阶段无需重走。

- 换环境或接手未完成工作，按[交接流程](playbooks/handoff.md)核对状态。
- 结果与预期不符，按[排错流程](playbooks/bugfix.md)定位差异。已有修复授权时继续修复和验证。
- 新功能或改版跨阶段时，按[功能流程](playbooks/feature.md)衔接[相关技能](../../../AGENTS.md)。交付前按[验收范围](../stock-verification/SKILL.md)核对原承诺。
- 用户措辞有多种理解时查[协作偏好](references/user-preferences.md)，证据冲突或方案难以取舍时查[判断原则](references/decision-principles.md)。
