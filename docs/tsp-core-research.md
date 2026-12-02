# 用 TSP Core 做可复现的研究

本机的 Claude Code、Codex 和 Alma 从各自的全局技能目录加载 `tsp-core`。三个入口通过软链接指向 `~/.config/magpie/library/skills/tsp-core/SKILL.md`。开启新会话后，可从任意目录提示「使用 tsp-core 查 Core 数据目录」。

按 [CLI 文档](../cli/README.md) 安装 `tsp`，可用 [合成样例](../examples/tsp-core/synthetic_research.py) 验证查询流程。

## 确定数据和权限边界

- 没有数据所有者的明确授权，只使用合成数据。不要读取账本文件、扫描数据目录、检查 `.env` 或试用已有凭据。
- 匿名请求不发送认证头，不等于服务返回的数据已经匿名化。只查询服务明确公开的数据集。遇到 `401` 或 `403` 就停止，不换接口、账号或凭据绕过限制。
- 本机源码仓库中，`tsp` 默认直连后端并自动使用本机管理员凭据，不需要再创建 scope Token。能力仍不等于任务授权，只查询操作者允许的数据。远程研究由服务管理员授予所需 scope；`read:ledger` 可读取脱敏后的全部账本，账户与日期参数只是筛选。只授权某个账户或时间窗时，请使用单独提供的脱敏数据或隔离服务。
- `snapshot create` 是 POST，可能创建服务端快照。它不是账本写入命令，但仍须先确认有创建快照的权限。未授权时只复用获准的 `snapshot_id`，不自动创建。
- 脱敏不等于匿名。账户别名、精确时间、成交量、价格或小分组也可能识别个人。不要把行级真实数据、私有快照 ID 或可重识别的分组发送到聊天、外部模型、日志或报告。只发布经授权且经过小样本检查的汇总。

## 固定同一批数据

1. 跑 `tsp catalog list`。对研究涉及的每个数据集跑 `tsp schema show DATASET`，使用 catalog 返回的标识符。记录 schema 版本（若有）、时间字段、时区、单位、币种、空值含义和复权方式。不要从列名推断口径。
2. 用合成服务练习时，运行 `python examples/tsp-core/synthetic_research.py`。它展示从 `/snapshots` 取得 ID，使用同一 ID 查询汇总、质量缺口和两页已平仓记录的过程。
3. 在获准的服务上，先确定日期和账户范围。若明确允许创建快照，运行 `tsp snapshot create --start 2024-01-01 --end 2024-12-31 --account-id demo`，把 `demo` 换成获准的账户标识。后续账本查询使用返回的 `snapshot_id`。如果服务没有提供固定快照，不要把跨时点查询描述成可重现的同一批数据。

查看已有快照用 `tsp snapshot list`，核对范围和数据集指纹用 `tsp snapshot show ID`。快照不会自动删除。账本补录或行情修复后，旧快照保持原值；获准时创建新快照，不覆盖原快照。

## 先查缺口，再解释结果

以下命令中的 `synthetic-v1` 和 `DEMO` 是合成标识，仅在匹配的合成或获准测试环境中使用。市场和质量端点的可用筛选项以服务 schema 为准。

```sh
tsp quality gaps --snapshot-id synthetic-v1
tsp ledger summary --snapshot-id synthetic-v1 --group-by close_quarter
tsp ledger cycles --snapshot-id synthetic-v1 --closed true --limit 20
tsp ledger fills --snapshot-id synthetic-v1 --limit 20
tsp market align --snapshot-id synthetic-v1
tsp instruments --symbol DEMO
tsp bars daily --symbol DEMO --start 2024-01-01 --end 2024-12-31
```

- 用 `quality gaps` 区分缺失、过滤后无样本和真实零值。缺失值不要补零。先看一页 JSON，验证筛选是否生效，再决定是否扩大范围。
- 按平仓时点解释 `close_year` 和 `close_quarter` 汇总。不要把成交次数当成交易周期数，也不要把未平仓记录混进已平仓分组。
- 用 `instruments` 核对标的和市场，用 `market align` 核对可匹配的交易日。对照 `bars daily` 时检查时区和复权口径。不要用自然日代替交易日或用未来价格解释当时可得的结果。
- 先用默认 JSON 检查 `next_cursor` 和元数据。需要逐行处理时再加 `--jsonl --all-pages`。一旦退出码非零，就不要把已写出的部分行当作完整结果。
- 账本、行情对齐、证券主表和自检结果可以从同一个研究快照读取。创建快照时返回 `dataset_revisions`，相同范围的两次快照可逐数据集比较内容指纹。独立日线、财务历史和行业归档查询使用当前本机数据。财务披露日来自本地存档，财务值可能包含后续修订。行业记录只代表归档日观察。
- 质量状态 `not_checked` 表示尚无本机日线自检报告。`scan_revision_changed` 表示自检之后数据已更改。扫描与修复使用看板的数据管理入口。

## 保存复现说明

记录研究问题、获准的数据范围、schema 版本、快照引用、筛选条件、覆盖日期、样本量和已知缺口。在受控环境中保留必要的私有引用；共享报告只保留获准公开的统计量和口径。把服务原始字段、研究中的派生量和解释区分开。没有足够样本或质量证据时，结论写为“不足以判断”。

## 会话任务模板

> 只使用 `tsp` 和事先批准的合成或匿名数据源。不读取本地账本，不读取或输出凭据，不创建新快照，除非我明确授权。先列出数据集并检查 schema，再检查质量缺口。复用我给出的快照 ID。先小页试查；若出现权限错误或无法核对的数据口径，停止并报告。只输出获准的汇总、查询参数与局限，不输出真实逐笔记录，也不启动其他会话。
