# 情景工具的单位和边界

进入此 Skill 目录，执行 `python scripts/scenarios.py < cases.json`。仅依赖标准库，不发起网络请求。cases.json 是 Agent 按已经核实的输入或明确假设准备的本地临时文件，无需用户填表。示例以亿元计，实际应统一时间、币种和股本。

```json
{"method":"reverse","cases":{"下行":{"market_cap":300,"return_rate":0.10,"years":3,"terminal_pe":15,"net_margin":0.15},"基准":{"market_cap":300,"return_rate":0.10,"years":3,"terminal_pe":25,"net_margin":0.20},"上行":{"market_cap":300,"return_rate":0.10,"years":3,"terminal_pe":35,"net_margin":0.25}}}
```

| 方法 | 字段与适用口径 |
| --- | --- |
| reverse | 市值、年回报要求、年数、终值 PE、净利率。输出必须兑现的利润与收入。未计分红及增发 |
| growth | market_units、share、capacity、utilization、yield_rate、unit_price、net_margin。名义产能与市场用量同单位，合格销量取供需较低值 |
| resource | equity_volume、hedged、realized_delta。权益销量、套保比例、未套保部分单位实现价差，输出税前毛利变动 |
| bank | average_assets、nim_change_bp。平均生息资产和息差变化基点，其他条件不变 |
| tender | old_price、new_price、variable_cost。单位变动成本不变，输出贡献持平所需销量倍数 |
| milestone | cash_flow、probability、rights、expected_cost、discount、years。单节点现金流、到达概率、保留权益、同一时点已加权成本、折现率、年数。多节点分算再加，不重复折算成功率 |

比例填小数，基点除外。只核算假设的算术后果，不能预测未来。
