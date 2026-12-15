# 新功能与改版

1. 用 [stock-requirements](../../stock-requirements/SKILL.md) 把各轮要求合为一份范围。找到原有入口、最相邻的实现和用户需要做的决定。
2. 涉及重要页面改动时，用 [stock-product-design](../../stock-product-design/SKILL.md) 提供同场景原型和保留项。已有确认则直接核对差异。页面和图表的视觉还需 [stock-ui-consistency](../../stock-ui-consistency/SKILL.md)。涉及资金动作时另走 [stock-research](../../stock-research/SKILL.md)。
3. 按 [stock-engineering](../../stock-engineering/SKILL.md) 设计最小改动。先写关键反例，再实现一个能从输入走到用户结果的完整场景，接着覆盖其他场景。
4. 从真实入口验收。新增字段必须有消费方，新增交互必须处理无数据和错误状态。按范围交付并报告仍有风险的部分。
