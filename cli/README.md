# TSP Core CLI

`tsp` 调用 Tick Stock Panel Core v1 HTTP API。它不读取本地账本，不计算财务指标，不调用模型。CLI 与后端独立安装。分析进程应通过 Core API 读取数据，不直接打开账本或行情文件。

## 安装与运行

在仓库根目录运行。需要 Python 3.11 或更新版本；CLI 无第三方运行时依赖。

```sh
python3 -m venv .venv-tsp
. .venv-tsp/bin/activate
python -m pip install ./cli
tsp --help
python examples/tsp-core/synthetic_research.py
```

最后一条只使用临时回环端口和合成数据。已从源码运行本地看板时，也可以在仓库根目录直接检查数据目录：

```sh
PYTHONPATH=cli/src backend/.venv/bin/python -m tsp_cli catalog list
```

### 本机管理员

CLI 默认直连 `http://127.0.0.1:3018`，不是前端预览端口 `3011`。POSIX 后端首次启动时自动创建并复用 `DATA_DIR/user_data/local-admin.token`，文件仅当前用户可读写（`0600`）。在源码仓库内使用默认后端地址，CLI 会自动读取这份凭据，无需手动生成 Token。自定义数据目录时可传 `DATA_DIR`；在仓库之外或使用自定义回环端口时，可用 `TSP_LOCAL_ADMIN_FILE` 指向该文件。

本机管理员凭据只用于直连回环后端，不接受代理转发或浏览器请求。它不受普通 API Token 的 scope 限制；要求浏览器会话的专用管理端点仍保持原限制。可以给服务器设置 `LOCAL_ADMIN_ENABLED=false` 并重启来关闭这项功能。Windows 暂不自动创建这份凭据。不要打印、提交或传输文件内容。

### 其他服务

设置 `TSP_BASE_URL` 为你确认的服务 origin，不附带 `/api/core/v1`、查询参数或凭据。远程服务仍用带 scope 的 `TSP_TOKEN`，由受控环境注入。显式设置 `TSP_TOKEN` 优先于本机凭据，设置为空则明确匿名。CLI 不使用环境代理，不跟随重定向；远程 Bearer 请求必须使用 HTTPS，本机管理员凭据绝不会发往非回环地址。

## 命令参考

下表的 API 路径省略统一前缀 `/api/core/v1`。除 `snapshot create` 外均为 GET。不传的参数不发送，日期值按原样传送；单位、交易日、日期范围是否包含端点等由服务 schema 定义。

| 命令 | API 路径 | 参数 |
| --- | --- | --- |
| `tsp catalog list` | `/catalog` | 无 |
| `tsp schema show DATASET` | `/schema/{dataset}` | `DATASET` 为 catalog 中的标识符，如 `ledger.cycles` |
| `tsp snapshot create` | `/snapshots` | POST JSON：`--start`、`--end`、`--account-id` 均可省略；成功返回 `snapshot_id` |
| `tsp snapshot list` | `/snapshots` | 只读分页，查看已有快照的范围和状态 |
| `tsp snapshot show ID` | `/snapshots/{snapshot_id}` | 只读元数据与数据集指纹，不输出账本明细 |
| `tsp ledger performance` | `/ledger/performance` | 绩效、按日累计、月度盈亏与标的贡献，可选 `--compact` 仅查看指标 |
| `tsp ledger behaviors` | `/ledger/behaviors` | 规则分组与对照，可选 `--compact` 省略账户与样本清单 |
| `tsp ledger executions` | `/ledger/executions` | 单独授予 `read:executions` 后读取成交价、数量、费用、净收付。仅实时，支持分页 |
| `tsp ledger summary` | `/ledger/summary` | 必填 `--group-by`，取 `close_year`、`close_quarter`、`account`、`market` 或 `symbol`；可选 `--snapshot-id` |
| `tsp ledger equity` | `/ledger/equity` | 单独授予 `read:equity` 后读取账户现金、净值和回撤，支持分页，只接受账户与日期或整账户快照 |
| `tsp ledger strategy-matches` | `/ledger/strategy-matches` | 入场匹配与对照，支持 `--strategy-id`、`--compact` 和快照 |
| `tsp ledger features` | `/ledger/features` | 入场前特征、持仓极值与买卖后涨跌，支持快照、周期筛选和分页。见[计算口径](../docs/tsp-core-research.md#交易特征观察期与基准) |
| `tsp ledger cycles` | `/ledger/cycles` | `--snapshot-id`、`--closed [true\|false]`、分页；省略 `--closed` 则不发送该筛选项 |
| `tsp ledger fills` | `/ledger/fills` | `--snapshot-id`、`--closed [true\|false]`、分页 |
| `tsp market align` | `/market/align` | `--snapshot-id`、分页 |
| `tsp quality gaps` | `/quality/gaps` | `--snapshot-id`、`--dataset bars.daily`、分页 |
| `tsp instruments` | `/instruments` | `--symbol`、`--asset-type`、`--snapshot-id`、分页 |
| `tsp bars daily` | `/bars/daily` | `--symbol`、`--asset-type`、`--start`、`--end`、分页；只读当前行情，不随研究快照冻结 |
| `tsp financial history` | `/financial/history` | `--symbol`、`--table`、`--start`、`--end`、`--disclosed-before`、分页；披露日期为本地存档字段，财务值不代表该历史时点已知 |
| `tsp industry history` | `/industry/history` | `--symbol`、`--start`、`--end`、分页；查询实际归档的分类观察，不推定归档日之间的成分 |

除 `ledger equity` 外，`ledger` 实时查询及 `snapshot create` 共用 `--account-id`、`--start`、`--end`、`--symbol`、`--market SH|SZ|BJ|HK`、`--status closed|open|unknown`、`--outcome win|loss|flat`。读取既有快照时只传 `--snapshot-id`，不再附加这些条件。`cycles`、`features`、`fills`、`executions` 支持 `--cycle-id` 和 `--closed`。详见[绩效口径与示例](../docs/tsp-core-research.md#实盘复盘与交易研究)。

在「设置 → 开放接口」为研究进程授予 `read:ledger`；如需读公开行情、证券主表或质量报告，同时授予 `read:market`。`read:ledger` 可创建研究快照，不能修改原始账本。Token scope 不是账户级权限；`--account-id` 只是查询筛选。

## 输出和分页

- 默认 `--format json`：stdout 写一个 JSON 值，保留 API 对象、数组和分页元数据，不重算结果。
- `--format jsonl` 或 `--jsonl`：响应数组或 `rows` 中的每条记录独占一行，兼容旧样例的 `items`。不带分页元数据的单个对象写一行；空列表无输出。
- `--limit N` 请求一页大小，`--cursor CURSOR` 从指定游标读取一页。用默认 JSON 读取 `next_cursor`，再把原值作为参数。换页时保持 `snapshot_id`、筛选条件和页大小不变。
- `--all-pages` 自动跟随 `next_cursor`；游标只作为查询参数发送，不作为 URL 访问。Core v1 返回顶层 `{"rows":[...],"next_cursor":"..."}`，以 `null` 或空字符串表示结束；裸数组视为完整单页。分页对象缺少 `next_cursor` 或返回重复游标时，自动分页报错。默认 JSON 输出页面数组，保留每页元数据；JSONL 按页输出记录。JSONL 后续页失败时，stdout 可能已经含有效的前几页，脚本必须检查退出码。
- 请求不自动重试。每次请求的网络 I/O 超时为 30 秒，每个响应上限为 32 MiB。大结果优先用小页和 JSONL。

查询错误时，stderr 写一行 JSON 诊断，例如 `{"error":{"code":"FORBIDDEN","message":"The API denied access.","http_status":403}}`。不要解析 `message` 文案。HTTP 状态仅在收到 HTTP 错误响应时出现；CLI 不回显错误响应正文、请求 URL 或认证头。`--help` 是显式的人读输出，不调用 API。

| 退出码 | 稳定错误码 |
| --- | --- |
| 0 | 成功 |
| 2 | `USAGE` |
| 3 | `CONFIG` |
| 4 | `TIMEOUT`、`TRANSPORT` |
| 5 | `REDIRECT_BLOCKED`、`BAD_REQUEST`、`UNAUTHENTICATED`、`FORBIDDEN`、`NOT_FOUND`、`CONFLICT`、`RATE_LIMITED`、`HTTP_ERROR` |
| 6 | `INVALID_RESPONSE` |
| 7 | `OUTPUT` |
| 130 | `INTERRUPTED` |

## 研究与验证

- [Claude Code 与 Codex 共用研究指南](../docs/tsp-core-research.md)：权限边界、查询顺序、质量检查和可复现记录。
- [可运行合成样例](../examples/tsp-core/synthetic_research.py)：目录、schema、快照、汇总、质量缺口和 JSONL 分页。
- 从仓库根目录运行测试：`python -m unittest discover -s cli/tests -v`。测试子进程只连接临时回环 HTTP 服务。
