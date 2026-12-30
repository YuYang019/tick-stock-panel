# tick-stock-panel MCP 服务器

通过 stdio MCP 将工作台的公开接口交给 AI 客户端，用于查行情、读扩展表和策略、核对告警及运行回测。这份指南对应当前 TSP 候选工作区。

```
AI 客户端 ⇄ MCP stdio (本服务器) ⇄ HTTP + Bearer Token ⇄ 面板开放网关
```

权限、限流、契约全部复用面板的开放接口层 — 本服务器只是一层薄桥, 面板侧的 Token scope 是最终权威。

## 准备

1. 启动工作台，按需同步数据。打开「设置 → 开放接口 → 新建 Token」，勾选「用于本机 MCP」和任务所需权限。
2. 保存仅显示一次的 Token 到客户端环境。准备 Python 3.11+、uv 和本项目的 `mcp-server` 目录。

## 配置到 MCP 客户端

下面是采用 `mcpServers` 配置的 stdio 客户端示例。将目录替换为本机的实际绝对路径。

```json
{
  "mcpServers": {
    "tick-stock-panel": {
      "command": "uv",
      "args": ["--directory", "/absolute/path/to/tick-stock-panel/mcp-server", "run", "--frozen", "tsp-mcp-server"],
      "env": {
        "TSP_BASE": "http://127.0.0.1:3018",
        "TSP_TOKEN": "tspmcp_xxxx",
        "TSP_SCOPES": "read:market,read:ext,read:analysis"
      }
    }
  }
}
```

- `TSP_BASE` 默认为 `http://127.0.0.1:3018`。只能直连后端的 HTTP 或 HTTPS 端口，允许 `127.0.0.1`、`[::1]` 和 `localhost`（固定为 `127.0.0.1`）。不要填写开发前端端口、代理地址或路径。请求不使用环境代理，也不跟随重定向。
- `TSP_TOKEN` 使用以 `tspmcp_` 开头的本机专用令牌。升级时请替换原来的普通令牌并重启 MCP 客户端。旧令牌仍可供普通脚本使用，不再使用的令牌可在面板吊销。
- `TSP_SCOPES`: 逗号分隔, 决定暴露哪些工具 (默认只读三档)。**真正的权限裁决在面板网关** — 声明了没授权的 scope, 调用会得到 403, AI 能看到错误并停止

### 本机访问边界

MCP 只使用 stdio，不监听网络端口。后端要求专用令牌从回环地址直接访问本机地址，拒绝带转发标记的请求，也不签发事件流票据。`API_TOKEN_LOCAL_ONLY=0` 不能解除此限制。普通 API 令牌和网页会话仍沿用原有规则。

Docker 部署时，MCP 进程需要与面板共享网络命名空间才能通过回环地址直连。可在同一容器中运行，或在本机通过 `--network container:TickFlow_Stock_Panel` 启动独立的 MCP 容器。宿主机通过映射端口访问时，后端可能看到网桥地址并拒绝请求。

请勿通过隧道或隐藏来源的代理转发本机接口。后端无法区分这类本机中转和直连，也无法限制客户端拿到结果后是否发送给云端模型。

### 验证连接

在仓库根目录执行。终端先配置 `TSP_TOKEN`，必要时设置 `TSP_BASE`。使用只读权限验证时，Token 应包含 `read:market` 和 `read:analysis`。

```bash
uv --directory mcp-server run --frozen python smoke_test.py
```

冒烟会进行握手、列出工具，并查询标的、市场总览和市场环境。查询示例使用已同步的本地数据。单独运行 `tsp-mcp-server` 时，进程等待客户端在标准输入上发 JSON-RPC 消息。

### 可选的周线观察台

0.3.3 配合本次更新的宿主网关和周线观察台 5.40.0，支持[主线深研与增量复核](../docs/research/weekly-mainline-research-540.md)。建议给新任务或独立反方单独配置 `read:weekly` 令牌。用 `get_mainline_context(q=...)` 检索方向，再按 `scope_id` 和相同的 `as_of` 取任务。复核基准另授 `read:research`，会开放研究档案。明确授权追加时才授 `write:research`。主线提交使用 `research_task.as_of` 和空 `watch`，不改个股观察名单。页面复制和下载不依赖这些授权。

已配置只读环境变量后，以下命令验证五种分工、相同样本和独立回传模板。按本地行情替换日期、股票和方向关键词。

```bash
uv --directory mcp-server run --frozen python weekly_smoke.py --as-of 2026-12-29 --symbol 300454.SZ --mainline 网络安全
```

5.23 的 `read:weekly` 支持 `get_market_mainlines` 行业全榜与启动跟踪（核对返回的 scope 为 mainlines），以及 `get_weekly_candidates(route="burst")` 爆发力榜。使用[对应版本的扩展](../docs/research/weekly-agent.md)，更新客户端代码后重启 MCP。原轮动接口仍只返回部分事件。

5.15 沿用 `read:weekly`，可传有时区的首发时间给 `get_catalyst_reaction` 核对事件后 1 和 5 个收盘。行业研究增加相对表现、市场预期与路线问题。见[口径和使用流程](../docs/research/weekly-desk-515.md)。

5.14 新增[行业研究与本地 Agent 工作流](../docs/research/weekly-desk-514.md)。仅用 `read:weekly` 即可调用 `get_research_context`、`get_research_universe` 和 `explore_research_theme`。服务档案的读取与追加权限分别为 `read:research`、`write:research`，需配套更新宿主和观察台。详见[接口和隐私边界](../docs/research/weekly-agent.md)。

5.13 的 `get_stock_weekly_profile` 可传 `include_research=true`。同时传 `mode="compare", compare="600000.SH"` 可加入对照公司。研究结论由用户在页面预览并导入。单独使用财报工具需要 `read:market`，详见[任务格式和披露时点](../docs/research/weekly-agent.md)。

按需安装本 fork 的工作台和兼容的周线观察台，设置 `TSP_SCOPES=read:weekly` 启用周线查询。加上 `,read:advice` 启用试算。需同步给实际 Token 授权。默认配置保持原样。只查周线时使用专门的真实连接测试，避免通用冒烟脚本因跳过无关工具而误判成功。

```bash
uv --directory mcp-server run --frozen python weekly_smoke.py --as-of 2025-12-26 --symbol 001309.SZ --concept 存储芯片
```

附加 `--demo-advice` 可试算 42 万元的虚拟空仓。参阅[接入指南和 HTTP 示例](../docs/research/weekly-agent.md)核对时间、概念覆盖、排名与个人规则。

## 工具清单 (按 scope)

| scope | 工具 | 说明 |
| :--- | :--- | :--- |
| `read:market` | `search_instrument` | 代码/名称/拼音搜标的 |
| | `get_kline` | 标的日K (前复权) |
| | `get_index_kline` | 指数日K |
| | `get_financial_history` | 财报历史，必传 disclosed_before，严格按此前披露过滤 |
| | `get_market_overview` | 涨跌家数/成交额/涨停连板/情绪 |
| `read:ledger`、`read:equity` 或 `read:executions` | `get_ledger_catalog` | 查询字段、口径与权限 |
| `read:ledger` | `get_trade_performance` / `get_ledger_summary` | 复盘绩效与分组统计 |
| | `get_behavior_analysis` | 行为规则、命中样本与对照 |
| | `get_strategy_matches` | 入场参考规则与对照。使用重放快照可查 library_entry |
| | `get_trade_features` | 入场前特征、持仓极值与买卖后表现，按 cycle_id 下钻，支持快照 |
| | `get_trade_cycles` / `get_trade_fills` | 脱敏周期与成交标记，支持按 cycle_id 下钻 |
| | `get_trade_market_context` / `list_ledger_snapshots` | 行情对齐与已有研究快照 |
| `read:equity` | `get_ledger_equity` | 全部账户每日现金、资产、净值与回撤，支持分页。敏感，默认关闭 |
| `read:executions` | `get_trade_executions` | 所有账户的逐笔价格、数量、费用、净收付。敏感，默认关闭 |
| `read:analysis` | `get_regime_state` | 最新市场环境阶段 |
| | `list_strategies` / `get_strategy_detail` | 策略清单与定义 |
| | `get_recent_alerts` | 最近告警 |
| `read:weekly` | `get_weekly_candidates` / `get_early_alerts` / `get_sector_rotation` | 完整候选、启动预警、行业轮动 |
| | `get_stock_weekly_profile` / `get_signal_history` / `get_concept_members` / `get_weekly_risk` | 个股量价、信号历史、概念和风险。5.12 可对 get_stock_weekly_profile 设置 include_lifecycle=true 查询最近 52 周公开节点和归档覆盖 |
| | `get_mainline_context` / `get_mainline_changes` | 主线公开样本、分工和变化 |
| `read:research` | `get_research_delta` | 有授权时读取已存判断与新事实 |
| `write:research` | `save_research_result` | 追加个股或主线研究版本 |
| `read:advice` | `get_trade_advice` | 只按传入的已核对账户试算，无权读取账户或下单 |
| `read:ext` | `list_ext_tables` / `query_ext_table` | 自有数据表查询 |
| `write:ext` | `write_ext_rows` | 写入扩展表 (进入策略数据面, 慎授) |
| `run:backtest` | `run_backtest` | 通过 Tivelo 运行普通策略回测，沿用默认前复权 |

先让客户端成功调用 `search_instrument`，再把返回的代码交给 `get_kline`。需要回测时从 `list_strategies` 获取本机策略 ID。MCP 回测使用默认前复权。要使用后复权或动态复权，可在面板的「复权方式」选择，或通过 [Open API](../examples/open-api/README.md) 的 `price_basis` 指定。

### 实盘复盘

为客户端单独创建勾选「用于本机 MCP」的 `read:ledger` Token，配置 `TSP_SCOPES=read:ledger` 后重启 MCP。先调用 `get_ledger_catalog`，再用 `get_trade_performance(compact=true)` 检查样本量。用 `get_behavior_analysis` 返回的 `cycle_ids` 查询 `get_trade_cycles`、`get_trade_fills`。需要固定范围时，先在「实盘复盘」页面应用筛选并创建研究快照，再将同一个 `snapshot_id` 传给各工具。授权覆盖所有账户，快照 ID 和账户筛选不能缩小权限。查询每日资金和净值另需 `read:equity`，读取快照中的净值也需要该权限。只有在信任客户端且确需原始成交经济信息时，才另行授予 `read:executions` 并加入 `TSP_SCOPES`。见[口径说明](../docs/tsp-core-research.md#实盘复盘与交易研究)。

## 设计说明

- **薄桥原则**: 所有权限/限流/契约由面板网关裁决, 本服务器不持有任何业务逻辑, 面板升级自动受益
- 工具返回原文 JSON, 错误以可读文本返回 — LLM 可据此自行纠正参数
- 更底层的 REST 契约与示例见 [examples/open-api](../examples/open-api/README.md) 与 [docs/features.md → 开放接口](../docs/features.md)

如果工具可见但返回 403，分别核对 Token scope、`TSP_BASE` 和开放接口网络门禁。部署问题或要让 AI 开发扩展，见 [AI 接入指南](../docs/ai-integration.md)。
