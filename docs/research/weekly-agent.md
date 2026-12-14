# 用金融 Agent 复核周线观察台

**先固定当时看到的名单，再请 Agent 找反证。** 在[周线观察台](weekly-desk.md)选行业事件或单只股票，复制研究用 Markdown，或下载研究 JSON。先核对事件日期、复核截止日、市场环境、股票代码和筛选规则，再把选中的材料交给自己的研究工具。文件即可完成交接。无需提供账户、持仓、交易明细或密钥。

## 突破前的任务

2.3 的「突破前观察」使用独立的 `weekly-desk.lead.v1`。先看 `mode` 和 `benchmark`，个股底背离用中证全指，行业用当周股票池归一价格中位数。对照 `observation` 中的两次低点日期、低点股价与相对强度变化、行业成交占比、超额变化及 `gap`。同日找涨幅和距离前高相似的反例。`avg_amount4` 是个股近四周周均成交额，单位元。缺失不等于零。不要把这份任务当成已触发的集中事件或可导入的研究清单。

复核时另开当周的「四周突破」或「十三周结果」，用原名单核对后续。避免把后验结果混入原时点结论。任务不含持仓、交易指令或外部服务凭据。

## 如何复核 2.4 的公开形态

个股提前观察的 `observation.phase_v1` 只含当时已知事实。用 `day` 核对任务日期，分别比较 `close` 与 `c4`、`h4`。要求研究者解释前期涨幅、已确认的峰谷和量价证据，提出反证及下一次复核条件。不要把盘中越线当作周收确认。历史名单中的 `track_v1` 不进这份任务。

集中事件的 `weekly-desk.task.v1` 允许对照两天。原成员的 `phase_v1` 属于事件日，`latest.phase_v1` 和新增成员的形态属于观察日。两处只保留所选路线的分位。无字段、空值或日期不匹配时不得从其他日期补齐。既有任务仍可读取。

## 能直接查询什么

当前版本的 `discover`、`changes`、`risk` 是工作台内部扩展路由，均不在 Tier A 开放清单。仓库自带 MCP 没有直接读取周线名单的工具。扩展数据表与页面扩展是两种资源，`query_ext_table` 不能读取观察台页面或研究文件。

若 Agent 已连接[本机 MCP](../../mcp-server/README.md)或[开放接口](../ai-integration.md)，先看实际工具清单及 `GET /api/openapi.json?tier=a`，按需只授予下表的读取权限。没有这些连接时，以导出内容和可核验的公开材料为准。

| MCP 工具 | 权限 | 复盘时怎样使用对应的 Open API |
| --- | --- | --- |
| `search_instrument` → `get_kline` | `read:market` | MCP 的 `days` 是回看自然日，末根可能未收盘。用 `GET /api/kline/daily?symbol=603236.SH&start_date=2026-04-01&end_date=2026-10-23` 限定前复权日线区间，核对实际日期 |
| `get_market_overview` | `read:market` | MCP 查询最新总览。历史复盘用 `GET /api/overview/market?as_of=2026-10-23` 对照市场宽度，行业归属仍以导出事件口径为准 |
| `get_regime_state` | `read:analysis` | MCP 查询最新环境，`row` 可能为空。历史用 `GET /api/regime/history?start=2026-10-23&end=2026-10-23`，无记录就标缺失 |
| `list_ext_tables` → `query_ext_table` | `read:ext` | 先确认表 ID 和字段。MCP 只传 `table`、单个 `filter` 和 `limit`，时序表默认最新分区。指定日期用 `GET /api/ext-data/{config_id}/rows?date=2026-10-23`，快照表没有历史分区 |

**财报先看何时公开。** 以下两个只读接口使用 `read:market`，需由支持 Open API 的客户端调用。示例以移远通信 2026-10-23 收盘为截止点。

- `GET /api/core/v1/financial/history?symbol=603236.SH&table=metrics&start=2025-01-01&disclosed_before=2026-10-23`。起止日按报告期，披露截止日严格排除当天及以后，也排除披露日缺失或无效的记录。继续查 `income`、`balance_sheet` 和 `cash_flow`。按 `next_cursor` 翻页并检查 `coverage`。本地值可能含后续修订，来源和单位须查原文。同日公告只有证实在决策前已发布才能单列使用。
- `GET /api/core/v1/industry/history?symbol=603236.SH&start=2025-01-01&end=2026-10-23`。只返回实际归档的同花顺分类观测，无法重建申万成分生效区间。缺档时保留空值。

本地只读抽查中，上述四张财务表各返回 7 期，最新报告期为 2026-09-30，库内披露日为 2026-10-20。同期行业查询无匹配观测。这只验证本机数据覆盖，尚未核对公告原件。

## 可直接复制的深研提示词

> 按附件的事件日期、原始名单和规则复核，另列截至复核日的变化。时间统一为北京时间。把事后才知道的材料放进单独一栏。只用已授权的只读工具和公开资料，不回写、不交易。
>
> 先判断行业强度是多数成分共同改善，还是少数龙头拉动。对照大盘、同业和一只走弱的同类股，分清价格相对强度与经营改善。缺少完整成分、停牌或样本不足时说明限制。单股任务只深挖指定公司。
>
> 优先查上交所、深交所、北交所或巨潮资讯的原始公告与定期报告。逐条列标题、原文链接、首次发布时间、报告期、币种单位及原版或更正版本。区分单季和年初累计，交叉核对收入、毛利率、经营现金流、应收和库存。公司交流纪要及媒体消息只作线索。找不到来源就标待核实。
>
> 针对最有力的看多理由，主动寻找两条可能推翻它的证据，例如订单未兑现、回款恶化、同行扩产压价，或行业多数股票先于龙头转弱。分列已证实事实、推断、反证和仍缺的数据。最后给出下一周要看的量价变化、下一次披露要核对的数字，以及什么变化会使原假设失效。不要根据图形断言主力意图。

## 复验接口

在仓库根目录运行。第一条核对挂载后的开放清单，后两条准备并在仓库锁定的 MCP 环境里实际调度四个工具，以模拟 HTTP 验证 GET 路径和参数。均无需真实凭据，未测试第三方客户端的实际连接。

```bash
PYTHONPATH=.:backend:scripts backend/.venv/bin/python -m pytest -q examples/weekly_desk/test_agent_contract.py
uv --directory mcp-server sync --frozen --no-install-project
uv --directory mcp-server run --no-sync python ../examples/weekly_desk/test_agent_contract.py
```
