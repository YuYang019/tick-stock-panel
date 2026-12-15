---
name: stock-mode
description: 接手 Stock 项目、合并多轮反馈或启动跨阶段工作时使用。识别本轮交付范围并选择对应技能。简单查询和单条明确命令可直接处理。
---

# Stock 工作入口

读[用户协作偏好](references/user-preferences.md)和[判断原则](references/decision-principles.md)。先识别本轮要求的交付物，再决定工作量。直接回答可以解决的事情不要扩展成项目。

1. 看仓库状态、当前请求和已有确认。保留还有效的历史要求，分清新增、替换、暂停和取消。新会话只能使用实际可见的记录。
2. 根据[根目录路由](../../../AGENTS.md)选相关技能。不要为展示流程而逐个加载。一个请求同时涉及页面和持仓时，两类约束都要考虑。
3. 新功能或调整走[功能流程](playbooks/feature.md)，结果不符走[排错流程](playbooks/bugfix.md)，接手或重新初始化走[交接流程](playbooks/handoff.md)。纯研究直接走 [stock-research](../stock-research/SKILL.md)。
4. 先给最有用的结论。涉及实际变更时，按 [stock-verification](../stock-verification/SKILL.md) 对照原承诺，指出证据、限制和真正未完成的部分。

如果用户这轮只想看设计，到方案为止。若用户已明确同意按该设计实施，沿用确认范围，不再逐项申请同样的授权。
