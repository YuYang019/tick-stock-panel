# OSS 行情发布、增量同步与恢复

本项目在私有 OSS 上保留两套相互独立的发布记录。面板部署和标准行情分析优先使用 `market-data/v2/`。按供应商原始字段研究、继续执行 Tushare 定时采集或恢复旧基线时使用 [v1 归档](#v1-原始分区和旧面板恢复包)。

半年线策略的历史股票池、行业、估值分位和财报使用独立的 [P0 研究清单](research/market-p0.md)，其中引用的 v1 对象需随版本保留。

## 在新环境初始化

在仓库根目录安装并使用 [uv](https://docs.astral.sh/uv/)。运行环境需提供 `ALI_OSS_BUCKET`、`ALI_OSS_REGION`（深圳为 `cn-shenzhen`）、`ALI_OSS_AK` 和 `ALI_OSS_SK`。脚本直接读取进程环境。读取端只需列举 v2 前缀和读取对象的权限，无需提供行情源密钥。请通过运行环境注入密钥，不要粘贴到命令、日志或仓库。

以下示例使用仓库外的空目录。运行时保持数据目录无人写入。

```sh
uv run scripts/market.py versions
uv run scripts/market.py status
uv run scripts/market.py init ../market-seed
uv run scripts/market.py verify ../market-seed
```

1. `status` 输出每张表的名称、文件数、行数、原文件字节数和日期分区范围。`-` 表示未按日期分区。日期范围不保证中间每个交易日都有数据。
2. `init` 先下载到目标同级的隐藏暂存目录，核对分块和原文件的 SHA-256 并检查 Parquet 后再整体改名。中断后重跑同一命令可复用完整文件。若期间已有新版本，可用 `restore --version` 固定原版本。网络慢或内存有限时加 `--workers 2`，默认并发 6。
3. 验证通过后按[部署指南](deployment.md)将 `DATA_DIR` 设为新目录的绝对路径，或修改 Compose 的 `/app/data` 主机卷映射，再启动服务。新目录首次启动会由面板创建行业和概念的内置配置。实时刷新仍需配置行情源和对应权限。

恢复包不包含账号、策略、自选、访问密码、密钥、调度配置、交易记录或个人设置。**替换已有实例的整个数据目录前，请单独备份个人数据并规划迁移。** 个人交割单见[私有交割单恢复流程](private-ledger-recovery.md)。

## 更新、修复和回滚

```sh
# 更新已初始化的副本，再检查文件差异
uv run scripts/market.py sync ../market-seed
uv run scripts/market.py verify ../market-seed

# 只还原一组数据至新目录
uv run scripts/market.py restore ../classifications --datasets industry,industry_history,concept,concept_history
uv run scripts/market.py verify ../classifications --datasets industry,industry_history,concept,concept_history --remote

# 指定历史版本，或选择北京时间当天结束前的最后一次发布
uv run scripts/market.py restore ../replay-1 --version 1
uv run scripts/market.py restore ../replay-by-day --date 2026-12-14
uv run scripts/market.py verify ../replay-1 --version 1
```

- **日常同步**。先停止目标面板和写入任务，同一目录一次只运行一个工具。以 `.market-versions.json` 记录的各表版本为基准，`sync` 检查本地散列并只下载有差异的分组。遇到未受管的冲突文件、本地自行修改或清单外的受管行情文件会停止。只同步部分表可加 `--datasets`，需自行保证业务上相互依赖的表版本一致。同步成功后重启面板加载视图和缓存。
- **损坏修复**。先按本地标记确认版本。假如已安装第 2 版，运行 `uv run scripts/market.py verify ../market-seed --version 2`。确认差异确为损坏后再运行 `uv run scripts/market.py repair ../market-seed --version 2`。修复会替换所选表的差异文件，不能区分用户编辑与损坏。工具会将旧文件保存在同级的隐藏 `.previous-` 备份目录中并打印位置。不要把独立采集的生产目录当作只读副本修复。
- **失败处理**。增量安装先完成全部下载和校验，再逐文件替换，最后更新版本标记。普通写入异常会尝试逆序回滚。断电或强制终止可能留下混合版本，此时应保留旧文件，另选空目录恢复并验证后再切换。遇到暂存目录中未知文件时，检查其来源或改用新目录。
- **版本回退**。用 `restore` 恢复到另一目录，校验后切换数据目录。旧版恢复无需重放历次增量。`--date` 按发布记录的北京时间选版本，不代表该交易日收盘时已知的全部信息。精确复现应记下版本号。
- **远端巡检**。`verify` 默认只读取版本和清单并检查本地文件。加 `--remote` 会额外回读全部选中对象，可能产生较多下载流量。任何验证失败都应停止后续部署。

## 从面板发布

使用唯一的权威采集实例。为发布账户另授予 v2 前缀的新增对象权限。使用私有、未开启版本控制的独立桶或适用前缀，并确认 OSS 的 `x-oss-forbid-overwrite` 生效。不要让多个任务并发发布，也不要给归档前缀配置直接按对象年龄删除的规则，老对象可能仍被新版本引用。

1. 用面板原有盘后管道完成股票、ETF、指数、复权因子和指标同步，按需更新财务、行业和概念。确认面板数据页的交易日和同步结果。v1 原始数据采集不会自动转成面板数据。
2. 如需归档 Fuyao 全市场快照，在已安装后端依赖并配置凭据的环境中运行下列可选命令。目录参数应与发布目录对应。每次采集保留独立的毫秒时间戳，非交易时段也可能返回上次价格。
3. 等待相关写入结束，停止写入任务后发布。示例中的本地源是仓库的 `data/`。

```sh
(cd backend && uv run --frozen python -m scripts.capture_fuyao ../data)
uv run scripts/market.py publish ./data
uv run scripts/market.py verify ./data
uv run scripts/market.py status
```

发布会读取两次本地受管文件，检查源目录在归档期间是否改变。只上传新增或变化的对象。缺少以前已备份的文件、财务表行数减少、日 K 与对应指标分区或行数不一致都会阻止发布。检查失败时保留此前版本，先排查上游同步结果再重试。不要用残缺的采集目录首次建库，工具无法推断本来应该覆盖哪些证券和交易日。

调度时将上述发布步骤接在成功的盘后数据任务之后，失败时保留退出码和任务日志。代码不会自动安装定时器，亦不会自动清理本地快照或 OSS 旧版本。升级旧实例可先用原有流程还原 v1 基线并补齐最新数据，再首次发布到空的 v2 前缀。已有 v2 版本时应优先直接初始化 v2 副本。

## 数据布局与分析

| v2 相对路径 | 内容 |
| --- | --- |
| `warehouse/<表名>/` | 标准化日 K、标的表、复权事件、财务、行业、概念、时间戳行情快照 |
| `derived/<表名>/` | 已计算的前复权日线和指标 |
| `backup/objects/` | 按 SHA-256 命名的原文件字节块，用于逐字节恢复合并前的数据 |
| `backup/manifests/` | 压缩 JSON 全量清单，记录文件路径、行数、长度、散列及对应的分析分区和恢复块 |
| `backup/commits/` | 按序号只新增的发布记录。最高已提交序号指向最新清单 |

当月日 K 按 `date=YYYY-MM-DD` 保存，跨月后首次发布按 `year=YYYY/month=MM` 合并旧月。分析对象和恢复块上限均为 8 MiB。单个小文件同时供分析与恢复使用。合并和拆分后的分析 Parquet 另保留原始字节块，换取原文件的精确恢复。历史改动可能重写所在月或整张财务表对应的分组。新对象回读校验后才提交新版本，内容不变的重复发布复用原版本。

**查询时以指定版本的文件清单为准。** 直接扫描整个前缀会混入旧版本和合并前的日分区。以下命令列出第 2 版股票日 K 的分析对象 URI。可交给配置了 OSS 访问能力的读取器，或先恢复到本地再用 DuckDB。输出 URI 不含凭据。

```sh
uv run scripts/market.py files --version 2 --datasets kline_daily
```

- 行业与概念表分别是 `industry` 和 `concept`。成功写入快照后，按当次实际收到的标的记录 `industry_history`、`concept_history`，同日多次采集以最后一次为准。历史归档写失败会记录告警，请在发布前检查历史分区。观测日不代表成分变动生效日，不应将当前归属回填到早期回测。
- `realtime` 保留 `cache/fuyao/snapshot_<毫秒>.parquet`，时间戳表示快照时间，不保证当天已有成交。行情服务不会自动播放这些文件。
- 当前白名单排除分钟线、五档盘口、自定义扩展、用户配置及其他缓存。备份前请核对 `status` 和本地需求。财务修订按发布版本保存，回测仍需使用当时可见的公告日期。
- 初始演练中，第 1 版含 14,581 个面板文件，覆盖到 2026-12-11 的日 K。第 2 版增加一次 Fuyao 盘中快照和一个概念历史分区。两版均在北京时间 2026-12-14 发布。

离线存储回归测试可在安装后端依赖后执行，测试不需要 OSS 凭据。

```sh
(cd backend && uv run --no-sync python -m unittest discover -s ../scripts -p 'test*market*.py')
```

## v1 原始分区和旧面板恢复包

本指南适用于已获授权访问私有 OSS 归档 `market-data/v1/` 的用户。新装面板用 **面板恢复包**，研究和批量分析用 **原始分区**。两者分别发布，日期可能不同。

| 目录 | 内容 | 更新方式 |
| --- | --- | --- |
| `bootstrap/` | 恢复工具、说明和发布时的目录 | 按版本下载 |
| `panel/releases/`、`panel/chunks/` | 面板可直接读取的 Parquet 和校验清单 | 独立发布的初始化版本 |
| `tushare/`、`tickflow/`、`fuyao/` | 按来源、接口和时间分区保存的原始数据 | 每日任务只更新下文列出的 Tushare 数据 |
| `catalog/runs/` | 原始文件路径、行数、时间范围、查询参数和 SHA-256 | `raw.py` 自动读取最新清单 |

### 旧版面板恢复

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

### 按需下载原始分区

在工具解压目录执行。先用 `--list` 查看体积，去掉它后会下载并校验数据。用 `--dest` 指定独立缓存目录。

```sh
uv run raw.py daily daily_basic adj_factor --partition history --list
uv run raw.py moneyflow top_list top_inst fund_daily --partition history --dest ./market-cache
uv run raw.py income_vip balancesheet_vip cashflow_vip fina_indicator_vip --partition quarter
uv run raw.py cn_gdp cn_cpi cn_ppi cn_pmi cn_m sf_month --partition ten-year
uv run raw.py index_daily --partition symbol
```

同一接口可能同时包含样本、快照和历史分区。修订后的分区使用新的文件名，下载工具保留本地旧文件。分析时按最新清单取文件，或下载到新目录，避免累加不同版本。原始日线沿用供应商单位，面板的 Tushare 日线成交额已从千元转为元，成交量用手。历史回测应按当时可见的公告日选择财报版本。

### 定时同步原始数据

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

### 2026-12-13 初始版本

归档窗口从 2016-12-13 到 2026-12-13，最近交易日为 2026-12-11。不同接口的首个可用日期和披露时间有差异，工具包中的 `目录.md` 列出了初始覆盖情况。

- 面板恢复包约 1.20 GB，共 14,577 个文件。含 5,841 只历史股票、1,746 只 ETF、14 个主要指数，以及日线、指标、复权事件、标的表和四类财务数据。
- 原始归档约 5.44 GB，共 7,045 个文件。上述八类日频历史分区各覆盖 2,428 个交易日。四类财务表各 40 个报告期，GDP 40 季，CPI、PPI、PMI 各 120 个月。其他来源和接口可能只有快照或样本。
