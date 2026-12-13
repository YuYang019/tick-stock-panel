# OSS 行情归档与盘后同步

本指南适用于已获授权访问私有 OSS 归档 `market-data/v1/` 的用户。新装面板用 **面板恢复包**，研究和批量分析用 **原始分区**。两者分别发布，日期可能不同。

| 目录 | 内容 | 更新方式 |
| --- | --- | --- |
| `bootstrap/` | 恢复工具、说明和发布时的目录 | 按版本下载 |
| `panel/releases/`、`panel/chunks/` | 面板可直接读取的 Parquet 和校验清单 | 独立发布的初始化版本 |
| `tushare/`、`tickflow/`、`fuyao/` | 按来源、接口和时间分区保存的原始数据 | 每日任务只更新下文列出的 Tushare 数据 |
| `catalog/runs/` | 原始文件路径、行数、时间范围、查询参数和 SHA-256 | `raw.py` 自动读取最新清单 |

## 首次恢复面板

1. 从 OSS 的 `bootstrap/` 下载 `market-recovery-20261213.zip`，在仓库外解压。包内含 `recover.py` 和 `raw.py`。该版本 ZIP 的 SHA-256 为 `3b091291351789a57084cdcff4b08e6b3944217d73a408fd2fe7ab2c68615900`。
2. 安装 [uv](https://docs.astral.sh/uv/)，通过运行环境设置只读的 `ALI_OSS_AK`、`ALI_OSS_SK`，授予归档列举和读取权限。恢复无需行情源密钥。
3. 在解压目录执行以下命令，首次恢复使用新目录。

```sh
uv run recover.py ./market-seed
```

工具按最新面板清单恢复。中断后对同一目录重跑可续传同一版本。文件冲突或版本变化时请保留原目录，另选新目录。可在启动前运行 `uv run recover.py --check ./market-seed` 逐文件比对，会再次下载整包数据。面板更新行情后，文件与恢复包存在差异是正常的。

- **源码部署**在项目 `.env` 中把 `DATA_DIR` 指向刚恢复目录的绝对路径。
- **Docker Compose** 保持容器路径 `/app/data`，将 [Compose 配置](../docker-compose.yml) 中 `./data:/app/data` 的主机侧改为恢复目录，并重建容器。
- 启动后核对最新交易日，在设置中检查数据源能力，运行盘后管道补齐后续行情。可在[日 K 自检与修补](./configuration.md#日k自检与修补)中检查缺口。

恢复包只含市场数据，不含账号、自选、策略或个人设置。 个人交割单如需初始化，另走[私有交割单恢复流程](private-ledger-recovery.md)。迁移现有实例前请备份整个数据目录，避免直接覆盖使用中的文件。

## 按需下载原始分区

在工具解压目录执行。先用 `--list` 查看体积，去掉它后会下载并校验数据。用 `--dest` 指定独立缓存目录。

```sh
uv run raw.py daily daily_basic adj_factor --partition history --list
uv run raw.py moneyflow top_list top_inst fund_daily --partition history --dest ./market-cache
uv run raw.py income_vip balancesheet_vip cashflow_vip fina_indicator_vip --partition quarter
uv run raw.py cn_gdp cn_cpi cn_ppi cn_pmi cn_m sf_month --partition ten-year
uv run raw.py index_daily --partition symbol
```

同一接口可能同时包含样本、快照和历史分区。修订后的分区使用新的文件名，下载工具保留本地旧文件。分析时按最新清单取文件，或下载到新目录，避免累加不同版本。原始日线沿用供应商单位，面板的 Tushare 日线成交额已从千元转为元，成交量用手。历史回测应按当时可见的公告日选择财报版本。

## 定时同步原始数据

使用独立的[同步脚本](../scripts/sync_market_archive.py)，无须启动面板。脚本依赖已有的 v1 归档清单和历史分区。请为同一归档保留一个写入任务。

1. 在任务环境中设置 `ALI_OSS_BUCKET`、`ALI_OSS_REGION`、`ALI_OSS_AK`、`ALI_OSS_SK`。需要列举、读取归档，以及在 `tushare/` 和 `catalog/runs/` 新建对象的权限。
2. 设置 `TUSHARE_TOKEN`，或将 `TUSHARE_TOKEN_FILE` 指向只有任务用户可读的密钥文件。请勿把凭据写入仓库、调度命令或日志。
3. 在仓库根目录执行 `uv run scripts/sync_market_archive.py`。调度器可设为每天北京时间 22:00（UTC 14:00），包括周末。克隆仓库不会自动注册定时任务。补跑使用同一命令。

| 类别 | 同步规则 |
| --- | --- |
| A 股、场内基金 | 根据上交所交易日历检查日线、每日指标、股票复权因子、涨跌停价、资金流、龙虎榜两张表和场内基金日线，按缺失交易日回补，并复查最近两个交易日由任务新增的日分区 |
| ETF、主要指数、周月线 | 从归档基准日后补基金复权因子和主要指数日线，周五及月末后补已结束的股票、指数周月线，沿用历史清单中的指数范围 |
| 财务 | 补缺失报告期，重查最近两个已结束季度的利润表、资产负债表、现金流量表和财务指标 |
| 宏观与标的 | 检查 GDP、CPI、PPI、PMI、货币供应量、社融、Shibor、LPR 及股票和 ETF 标的表 |

脚本校验交易日和报告期，上传后回读比对 SHA-256，再发布新清单。部分接口失败时保留已验证的分区，输出待补项并以非零状态退出。检查任务日志中的接口、日期和错误类型，修复权限或等待数据发布后重跑。旧对象保留，避免丢失历史版本。未启用分钟线、海外衍生品及其他大表的定时下载。任务不会重建面板恢复包，也不会写入本地 `DATA_DIR`。

## 2026-12-13 初始版本

归档窗口从 2016-12-13 到 2026-12-13，最近交易日为 2026-12-11。不同接口的首个可用日期和披露时间有差异，工具包中的 `目录.md` 列出了初始覆盖情况。

- 面板恢复包约 1.20 GB，共 14,577 个文件。含 5,841 只历史股票、1,746 只 ETF、14 个主要指数，以及日线、指标、复权事件、标的表和四类财务数据。
- 原始归档约 5.44 GB，共 7,045 个文件。上述八类日频历史分区各覆盖 2,428 个交易日。四类财务表各 40 个报告期，GDP 40 季，CPI、PPI、PMI 各 120 个月。其他来源和接口可能只有快照或样本。
