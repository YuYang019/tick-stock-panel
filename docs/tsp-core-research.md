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

## 实盘复盘与交易研究

从侧栏「实盘复盘」应用筛选，点击「研究快照」可保存当前筛选下最新的账本投影。批次筛选和明细下钻属于页面内查看范围，需先退出。快照保存在本地，未捕获绩效、行为或交易特征的旧快照会返回 422，不会回退到当前账本。按需创建新快照。快照不含敏感逐笔价格和数量。

| REST 路径（前缀 `/api/core/v1`） | 返回内容 | 权限 |
| --- | --- | --- |
| `GET /ledger/performance` | `performance` 中的指标、每日累计、月度、标的贡献 | `read:ledger` |
| `GET /ledger/behaviors` | `rows` 中的规则、命中、对照、样本周期和账户分组 | `read:ledger` |
| `GET /ledger/equity` | 账户日终现金、总资产、净值与回撤，按账户分别计算 | `read:equity` |
| `GET /ledger/strategy-matches` | 入场参考规则或已存策略重放的命中组与对照组 | `read:ledger` |
| `GET /ledger/features` | 入场前特征、持仓区间、买卖后表现与超额，按周期分页 | `read:ledger` |
| `GET /ledger/summary` | 按 `group_by` 分组，按平仓日期汇总时分列日期依据 | `read:ledger` |
| `GET /ledger/cycles`、`GET /ledger/fills` | 脱敏周期、范围内成交标记 | `read:ledger` |
| `GET /ledger/executions` | 实时逐笔成交，价格、数量、费用、带方向的净收付和顺序核验标记 | `read:executions` |

三种权限相互独立，各自覆盖全部账户。只授予受信任的研究客户端。每日现金和总资产需要单独的 `read:equity` 权限，读取快照中的净值也需要该权限。逐笔明细需要 `read:executions`，不能与快照混用。成交价格是券商记录价，数量按券商成交单位，费用与净收付使用结算币种，未知币种为空。港股价格与结算币种可能不同。逐笔净收付已经扣费。

除账户净值外，实时账本查询和 `POST /snapshots` 共用 `account_id`、`start`、`end`、`symbol`（可省交易所后缀）、`market`（SH/SZ/BJ/HK）、`status`（closed/open/unknown）、`outcome`（win/loss/flat）。日期包含两端，按券商记录日筛选。先用截止日及以前的历史重建周期，再选范围内有成交的周期，保留此前建仓成本。成交标记和逐笔明细只返回范围内的记录。使用 `snapshot_id` 时不能再加上述实时条件。周期、特征与成交查询均可用 `cycle_id` 下钻，分页用 `limit` 和 `cursor`。`closed=true` 仅表示仓位归零，仍可能成本未知。

```bash
curl -fsS -H "Authorization: Bearer ${TSP_TOKEN}" \
  "${TSP_BASE}/api/core/v1/ledger/performance?market=SH&start=2025-01-01&compact=true"
tsp ledger performance --snapshot-id "$SNAPSHOT_ID" --compact
tsp ledger behaviors --snapshot-id "$SNAPSHOT_ID"
tsp ledger features --snapshot-id "$SNAPSHOT_ID" --limit 10
tsp ledger cycles --snapshot-id "$SNAPSHOT_ID" --cycle-id "$CYCLE_ID"
tsp ledger fills --snapshot-id "$SNAPSHOT_ID" --cycle-id "$CYCLE_ID"
```

`compact=true` 省略绩效的长序列和标的排名，或省略行为的账户与周期列表。完整行为响应中的 `cycle_ids` 关联周期和成交。命中组与对照组都在当前筛选内，历史组取起始日之前已结束的同条件周期。样本不足及按盈亏筛选后的对照不能解释行为因果。

### 绩效口径

- 金额单位为人民币元，比例为小数。绩效只计成本可核算的人民币平仓周期。无样本、比值分母为零时返回 `null`。胜率分母含打平，盈亏比为平均盈利除以平均亏损绝对值，利润因子为总盈利除以总亏损绝对值，单笔期望为每周期平均净盈亏。
- `fees` 仅计上述周期，`all_cycle_fees` 包含所选人民币未平仓和待核算周期。毛利为净盈亏加费用，非正时费用占比为空。最大单笔盈利占比的分母为总盈利。
- 累计和月度盈亏按平仓记录日归期，不是账户净值。缺成交日时用交收日代理。`proxy_cycles` 统计至少含一笔代理日期的核算周期。持仓天数为首尾自然日差，混合口径周期不计入中位数。最长连续亏损遇打平或盈利中断，同日以平仓记录编号排序，不推断日内成交先后。
- `realized_ratio` 表示所选周期中可核算平仓的比例，不能证明券商原始流水完整。可结合 `unknown_cycles`、`unverified_currency_cycles` 和周期的 `cost_flags` 检查缺口。

### 交易特征、观察期与基准

「交易特征」、`tsp ledger features` 和 MCP 的 `get_trade_features` 共享同一个后端计算。用 `cycle_id` 关联 `ledger.cycles`，用 `snapshot_id` 固定账本和行情计算结果。快照不包含逐笔成交价、数量或整段日线。

| 字段 | 用法和口径 |
| --- | --- |
| `entry_context` | 只用首买日前的日线。`as_of` 为前一交易日，`momentum_5d` 为该日收盘相对 5 个交易日前的涨跌，`volume_ratio_5d` 为该日成交量除以此前 5 日均量。`ma20_deviation` 和 `benchmark_ma20_deviation` 各为收盘价除以截至该日的 20 日收盘均值再减 1。 |
| `holding` | 仅已核算的平仓周期。首买收盘到清仓收盘的涨跌与同期基准。`mfe` 和 `mae` 为相对首买日收盘的最大有利和不利变动，取两端收盘与中间完整日线的高低点，包含零。边界日的日内极值不计入。中间缺日线时极值留空，端点涨跌可独立计算。 |
| `post_entry`、`post_exit` | 从首买或清仓当日收盘到之后第 1、3、5、10 个本地交易日收盘。`sessions` 是交易日数，`date` 为目标日。仍持仓时仅有首买后表现。首买后观察可以跨过清仓日。 |
| `asset_return`、`benchmark_return`、`excess_return` | 标的涨跌、相同端点的基准涨跌和两者之差。均为不复权小数，未模拟仓位、交易成本或分红送转。基准缺失时保留标的涨跌，超额为空。 |
| `coverage.summary` | 整个筛选结果在分页前的周期等权统计。`samples` 和 `mean_return` 只计标的端点齐全的周期，`paired_samples` 和 `mean_excess` 只计标的与基准均可比较的周期。`holding_samples` 为可估算极值的样本数，`excluded` 按原因统计整行不可用的周期。 |

- 上证、科创板、深证和创业板沿用行情对齐的基准映射，可从 `benchmark_symbol` 查看。北交所未配置基准。港股、成本或顺序待核、缺少完整成交日的周期保留行和 `reason`，不计算特征。
- `start` 用于选周期，允许回看建仓历史。`end` 同时限制账本和行情，超出可观察范围返回 `beyond_coverage`。基于本机股票、指数日线分区日期计数。缺标的日线不顺延，缺整个市场的分区可能改变日期序列。请检查 `last_session`、`reason`、`benchmark_reason` 和行情自检结果。
- 只有 `entry_context` 取自入场之前，仍可能受数据修订影响。其余字段是事后观察，按平仓状态或盈亏筛选也会引入未来信息。训练时先按时间切分，并保证标签观察期已结束。

### 账户净值与回撤

`GET /api/core/v1/ledger/equity`、`tsp ledger equity`、MCP 的 `get_ledger_equity` 返回按账户、日期排列的估算结果。只接受账户与日期条件，或未做标的、市场、周期状态及盈亏筛选的快照。筛选起始日前的成交和上一期估值仍参与核算。多账户各自成序列，不能直接拼接净值。分页的每一页均附带全区间的 `coverage.accounts`。

- 期初现金取手动填写值，或从券商本次资金余额及当日流水反推。导入器新增的可选余额列不改变去重键。已有旧流水若缺余额，可在「账户净值 → 补录资产」填写首条记录前的现金。补入更早记录后，旧期初金额失效。估值假设没有未记录的期初持仓，券商余额不连续、无法核对的持仓变动和日期代理会标明缺口。
- 观察日期为本地市场日线与账户记录日期的并集。默认止于最后一条账户记录。将截止日设得更晚时，按已知仓位继续计价至本地可用日期。估算依赖已入账记录，需自行核对漏导、待确认行和全市场行情分区缺失。
- `equity` 为人民币现金加每日不复权收盘市值。`exposure` 为持仓市值占总资产的比例，`largest_weight` 为最大单一标的市值占比。缺日线或港股缺人民币估值时，不以零或前收代替。可从首条流水当日开始补录券商日终总资产，此时 `valuation_source=reported`，该日市值和仓位留空。补录不改动交割单，不补录银证转账。
- `net_flow` 为当日银证净入金。`pnl` 为期末总资产减上期总资产再减净入金。按入金在日初、出金在日末的约定，日收益率为当日盈亏除以上期资产与当日入金之和。净值从 1 逐日连乘，回撤为净值除以运行峰值再减 1，最大回撤取最小值。峰值在期初时 `peak_date` 留空。
- 检查 `valued_days` 和 `issues`。总资产可用但上期总资产未知时，当日收益率仍为空。缺口后从新的连续区间起算。缺口所在查询的整段总收益率、净盈亏和最大回撤为 `null`。缩短至连续区间后再比较。

### 策略匹配

`GET /api/core/v1/ledger/strategy-matches`、`tsp ledger strategy-matches` 和 `get_strategy_matches` 使用相同的入场前观察。可按 `strategy_id` 选择一项，`compact=true` 省略两组的周期 ID。每条规则单独比较能判断的命中组和未命中组，`excluded` 列出无法判断的原因。参考规则只依赖首买日前的量价数据。

| strategy_id | 条件 |
| --- | --- |
| `trend` | 前收高于 20 日均线，近 5 日涨跌为正 |
| `pullback` | 前收高于 20 日均线，近 5 日涨跌为负 |
| `volume_momentum` | 前一日量比至少 1.5，近 5 日涨跌为正 |
| `relative_strength` | 标的前收在自身 20 日均线上方，基准在自身 20 日均线下方 |
| `library_entry` | 仅见于用户在「策略匹配」中主动重放的快照。采用当前已发布的股票日线策略、已保存参数及引擎入场信号，按首买前一个本地交易日的全市场截面运行。同日复用一次策略执行。 |

使用「重放并保存快照」后，复制该处显示的 ID。普通研究快照只含参考规则。重放结果不含策略源码和参数，账本 Token 不能触发重放、导入、修改期初现金或补录资产。行情可能有修订，当前策略可能与当时的策略不同。只比较实际发生的交易，不估算未买入标的的收益，不代表信号当时可用或策略有因果效果。

`matched` 和 `control` 分别给出匹配与对照的样本量、可核算人民币平仓样本、胜率、净盈亏、单笔期望及买后 5 日平均超额。超额只计配对样本 `paired_5d`。用 `cycle_ids` 关联 `ledger.cycles` 和 `ledger.features`。

```sh
tsp ledger equity --snapshot-id "$SNAPSHOT_ID" --limit 10
tsp ledger strategy-matches --snapshot-id "$SNAPSHOT_ID" --compact
tsp ledger strategy-matches --snapshot-id "$REPLAY_ID" --strategy-id library_entry
```
