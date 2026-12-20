# 独立扩展 · 周线观察台

## 5.25.0 日线收回前低

更新宿主前端后导入 `weekly-desk-v5.25.0.zip` 并重启。在「个股诊断 → 走势复核」点击「在日 K 上看」，回到确认日查看前低、跌破收回和后续失守。可前后逐日回放，也可返回原详情。仅在有符合条件的记录时出现，既有优先复核、名单和正式交易规则保留。旧宿主仍能显示节点，前低水平线需要配套前端。

## 5.24.0 历次回撤与风险复核

导入 `weekly-desk-v5.24.0.zip` 并重启。首页本周观察可筛选本页待复核股票，个股主图下可查看历次回撤与修复。诊断分开显示转强以来的涨跌和按现价重回参考位的幅度。证据仅用于复核，原榜、评分、交易规则与外部接口权限不变。


## 5.23.0 走势回放与同行对比

导入 `weekly-desk-v5.23.0.zip` 并重启。在个股主图下点已发生的节点，或选「逐日查看」。右侧诊断展示两段各 20 日的回撤、三日内修复比例、最近完整周的行业名次与四周前领涨股。原逐日回放、逐周复核和交易规则不变。新增证据限本机交互，未增加公开研究接口或账户动作。


[使用与研究说明](../../docs/research/weekly-desk.md) ｜ [日线三库资源](library/README.md) ｜ [宿主安装契约](../../docs/extension-packages.md)

保持本目录可单独复制。运行时通过宿主管理的包和三库资源接入，沿用主导航、路由、内置策略和数据仓库。5.7 的仅登记批次、全部历史及对数坐标需要配套的宿主代码。单独的 `weekly_desk.js` 仍可作为仅有自选和详情的轻量页面使用。轻量版与完整扩展的 ID、路径一致，只启用其中一个。

## 构建和验证

[本模块工作约定](AGENTS.md) · [技能与自动化检查](../../docs/product/agent-workflow.md)

在仓库根目录使用后端开发环境执行 `python scripts/lint_weekly_desk.py`。它会运行技能、前后端契约、安装包和两端专项测试。发布前加 `--only lint --package <ZIP路径>` 比对实际交付文件，不能省略升级和实机验证。

在 stock 根目录运行，使用安装了后端依赖的 Python 环境。脚本使用标准库组装前后端 ZIP，资源包则通过宿主的正式导入与导出生成。两包可分别升级。安装 frontend 依赖后使用 Node.js 运行前端和 DOM 集成测试，页面运行不依赖 Node.js。

```bash
export PYTHONPATH=.:backend:scripts
PY=backend/.venv/bin/python
"$PY" examples/weekly_desk/build.py /tmp/weekly-desk-v5.23.0.zip
"$PY" examples/weekly_desk/library/build_library.py /tmp/weekly-resources.zip
"$PY" -m pytest -q examples/weekly_desk backend/tests/test_extension_packages.py backend/tests/test_ext_pages.py backend/tests/test_resource_bundle.py
node --test examples/weekly_desk/*.test.mjs
```

## 5.23.0 行业变化与爆发力

导入 `weekly-desk-v5.23.0.zip` 并重启。行业事件与个股评分见[产品说明](../../docs/research/weekly-desk.md)。完整半年涨幅进入质量分，旧口径单独对照。优先名单升级为 priority-3，旧版仅供节点回看。更新 MCP 可查行业变化和爆发力。

## 5.22.1 首屏与行业对照

导入 `weekly-desk-v5.22.1.zip` 并重启。等待核对时沿用工作台布局，缺数时仍可查基础形态。行业对照按涨幅、扩散或抗跌排序，显示当前列表顺序和代表股。

## 5.22.0 观察日估值、产业主线与同行深研

导入 `weekly-desk-v5.22.0.zip` 后重启。K 线标题下显示完成周最后交易日的总市值、流通市值（亿元）、静态和滚动 PE、PB、滚动 PS。周中看图仍标明估值日期。取 P0 daily_basic 当日数据，缺项不跨日回填。行业对照和同行深研见[研究说明](../../docs/research/weekly-agent.md)。

## 5.21.1 Windows 指数读取与研究数据日期

已有实例导入 `weekly-desk-v5.21.1.zip` 并重启。修复 Windows 下中证全指路径匹配。研究归档落后时，当前周保留指数和基础形态，可切换至归档覆盖的历史周查看精选。

## 5.21.0 持续走强与周中动态十只

导入 `weekly-desk-v5.21.0.zip`，重启后核对日线、P0 和验证输入，首次补齐前可看原版名单。后端 momentum.py 归档公开量价与选位输入，momentum.js 复用原排序并应用研究偏好。对照与复盘使用独立的本机记录。见[配置和研究说明](../../docs/research/weekly-midweek-521.md)。

## 5.20.0 股性转强与三周观察

安装 `weekly-desk-v5.20.0.zip` 后重启。`backend/shift.py` 复用周线截面、历史强度和量比，输出信号日期、跟踪进度和已确认节点。使用 `research/weekly-waves/v6` 独立缓存，旧版文件保留。无需重配账户，原综合榜权重和交易条件不变。[规则与研究依据](../../docs/research/weekly-desk.md)

## 5.19.0 行业广度与分数变化

从 5.18.0 升级时导入 `weekly-desk-v5.19.0.zip` 并重启宿主。首次访问按新算法重建近期周榜，评分与排名保存在 `research/weekly-priority/priority-2/`。旧文件保留供回看或回滚。诊断中的综合排名可展开比较分项，趋势质量补充连续守线和拟合周涨幅。[算法、复算与边界](../../docs/research/weekly-desk.md)

## 5.18.0 强势跟踪与高位风险

导入 `weekly-desk-v5.18.0.zip` 并重启宿主。沿用既有周选和验证账户。强势跟踪从周行情、当周股票池与已归档的综合排名重建。首次扫描生成 `weekly-waves/v5` 缓存，旧版缓存保留供回退。新增 `backend/strength.py` 负责周线位置、强势持续性和跨行业同步证据。页面不自行计算新的交易许可。[使用说明与历史验证](../../docs/research/weekly-desk.md)

## 5.17.1 本周观察紧凑布局

从 5.17.0 升级时导入 `weekly-desk-v5.17.1.zip` 并重启宿主。日期与预警合并到标题行，分类、去重开关与原榜对照共用下方一行。保留原有筛选、排序、研究偏好及交易规则。无需更新 MCP、Skills 或三库。

## 5.17.0 周中异动与三栏详情

同步安装 `weekly-desk-v5.17.0.zip` 并重启。复用 5.16 宿主原生图表和既有金融 Agent 能力，入口和试排口径见[使用说明](../../docs/research/weekly-desk-517.md)。

## 5.16.0 周中使用与深研

在 5.15 配套宿主导入 `weekly-desk-v5.16.0.zip` 后重启。参阅[两种日期、研究偏好与复制故障处理](../../docs/research/weekly-desk-516.md)。旧版 MCP 和投研 Skills 可继续使用。

## 5.15.0 市场叙事与催化

在 5.14 配套宿主上导入 `weekly-desk-v5.15.0.zip`，重启并同步本机 MCP 和投研 Skills。见[设计与复核说明](../../docs/research/weekly-desk-515.md)。本次复用原有权限，不修改宿主、排序和交易规则。

## 5.14.0 行业研究和本地 Agent

[产品与安装说明](../../docs/research/weekly-desk-514.md)。同步宿主权限网关、设置页与 MCP 服务，导入 `weekly-desk-v5.14.0.zip`。Skills 独立安装。复制问题给网页 AI 即可，不要求手动归档。原有浏览器记录仍在本机。

## 5.13.0 金融 Agent 研究与个人复盘

导入 `weekly-desk-v5.13.0.zip` 后重启宿主。见[页面设计、证据和使用边界](../../docs/research/weekly-desk-513.md)及[金融 Agent 接入](../../docs/research/weekly-agent.md)。研究任务和比较使用公开快照，研究档案仅在本机浏览器保存。MCP 工具需同步更新。升级不改变正式交易规则。研究中心仍可查模拟名额和减仓对照。

## 5.12.0 双均线、信号时间线与资金路径

[使用说明与验证口径](../../docs/research/weekly-desk-512.md)。导入 `weekly-desk-v5.12.0.zip` 后重启宿主，多日期图表标记需同步本提交的宿主前端。单股研究包增加可选生命周期，MCP 需更新至配套版本。账户成交与公开证据分别读取。

每次检查默认为缺档时补一个历史名单块，完整回放按归档覆盖标明缺项。研究中心重建历史后可查看首破、半仓、二十周和两种卖后再入的资金路径。前瞻从新版启用后重新积累，原账本与旧设置保留。

## 5.11.0 投资工作台、跟踪与决策复盘

[新版入口、使用方法和研究边界](../../docs/research/weekly-desk-511.md)。四个工作区共用个股图表和证据。关注表支持跨来源去重和相对强度排序。登记删除不触发清仓。自动跟踪个人历史需要用户明确选择经核对的完整趋势仓成交文件。公共轮次依赖完整交易日、停牌和限价资料，缺档时不生成虚构的退出。

导入 `weekly-desk-v5.11.0.zip` 后重启宿主。首次升级可在研究中心重建历史。旧前瞻记录保持原样，新前瞻从新版本的完整收盘开始。安装包不含账户、行情和研究样本。

## 5.10.0 研究轮换、动态持仓与策略验证

[使用说明与模拟规则](../../docs/research/weekly-desk-510.md) · [验收矩阵](../../docs/research/weekly-desk-510-checklist.md) · [回补对照](../../docs/research/weekly-reentry-510.md)

导入 `weekly-desk-v5.10.0.zip` 后重启，刷新 `/weekly-desk`。5.9 配套宿主可继续使用。已有登记、观察组、规则与私人记录保留各自原有的存储范围。回退用扩展管理的回退按钮，再重启。旧版忽略新建的模拟和名单目录。

### 补齐模拟输入

机会发现、持仓与组合风险沿用已有行情和 P0。为独立模拟另准备交易日历、涨跌停价和停牌表。先按[行情归档](../../docs/market-archive.md)与 [P0](../../docs/research/market-p0.md) 同步行情，再把以下命令接到现有数据同步流程末尾。使用宿主实际数据目录。不要在代码或日志中填写令牌。

```bash
uv run scripts/sync_weekly_validation.py "$DATA_DIR"
```

该命令只读现有 OSS 原始清单及相应的限价和停牌对象，复用本地校验通过的缓存。Tushare 补日历及停牌尾部。沿用 ALI_OSS_REGION、ALI_OSS_BUCKET、ALI_OSS_AK、ALI_OSS_SK 和 TUSHARE_TOKEN 环境变量。无需给运行时扩展分配凭据。也可离线导入已恢复的同一归档副本。

```bash
backend/.venv/bin/python scripts/sync_weekly_validation.py "$DATA_DIR" --local "$RAW_DIR" --through "$LAST_VERIFIED_DATE"
```

RAW_DIR 下应有 SSE 逐自然日 `cal.parquet`、`stk_limit/*.parquet` 和 `suspend_d/*.parquet`，字段采用原始 Tushare 命名。停牌可能为空，须按归档完整覆盖日声明 LAST_VERIFIED_DATE（YYYY-MM-DD），不能把最后一条停牌记录当成数据已覆盖的证明。日历覆盖到当周周五才能提前识别节假日短周。校验成功才切换 `research/weekly-validation-inputs/current.json`。旧输入、回测历史与修订记录不自动清理，请监控磁盘。

宿主每 15 分钟独立检查盘后数据、研究名单和模拟输入。首次计算较慢，旧结果会保留到新版本通过核账。缺日历、限价、停牌或 P0 时只暂停依赖它们的验证。可在“往期追踪 → 策略验证”查看状态、重建历史。前瞻从资料齐备的实际交易日收盘开始，历史重建不能修改前瞻记录。

## 5.9.0 个股诊断与长期观察

[完整使用说明](../../docs/research/weekly-desk-59.md) · [浏览器验收](../../tests/e2e/weekly-desk/README.md)

- 在已使用 5.8 配套宿主的环境导入 `weekly-desk-v5.9.0.zip`，重启后刷新 `/weekly-desk`。本次没有变更正式信号、交易参数、Agent 授权或宿主数据库结构。
- `diagnosis.js` 从已加载的当周股票池检索，复用原详情、评分、仓位建议和已发布的盘后跟踪。可直接输入榜外股票，不改动榜单或排序。
- 最新周使用宿主自选分组「周线长期观察」。文件导入先解析和预览，再确认写入。移出仅摘除分组标签。私人摘要默认不落盘，可按股票选择保留在本浏览器。旧版扩展不显示这个入口，回退不删除宿主分组或本机摘要。

## 5.8.1 键盘导航与实机回归

从个股退出逐日回放或切换股票后，焦点回到观察台，方向键可以继续切股，Esc 可返回原榜。已有 5.8 宿主只需更新扩展包并重启。发布前执行[浏览器验收](../../tests/e2e/weekly-desk/README.md)，使用临时行情和真实安装包。

## 5.8.0 主题、持仓管理与可选资金试算

[操作说明与验收要点](../../docs/research/weekly-desk-58.md)

- 已使用 5.7 配套宿主的环境，可直接导入相应版本的扩展 ZIP，重启宿主并刷新 `/weekly-desk`。更早版本请先同步本 fork 的宿主前后端。无需重导三库或更改 Agent 权限。
- `desk-style.js` 在 Shadow DOM 内继承宿主字体和 HSL 主题变量。主色走蓝色，入选原因的图标和文本来自同一分类。完整榜单、行情图和交易规则均保留。
- `holdings.js` 复用持仓批次的读写和删除接口，`book.js` 展示合并持仓、单股走势、下跌情景和可选资金试算。模拟盘只读，历史周不读取实时账户。删除批次会同步删除其提醒，不触发交易，回退扩展无法还原已删除的记录。
- 交付前验证空白安装、5.7 升级、跨主题与窄屏，尤其要验证只删同一股票的一笔、取消删除、清空最后一笔、重载、缺行情以及不填最高金额时不生成交易数量。

## 5.7.0 导航、单图回放与持仓登记

[操作、数据边界与验收](../../docs/research/weekly-desk-57.md)

1. 先同步本次提交的宿主后端和前端，在 frontend 运行 `pnpm build`。导入对应版本的扩展 ZIP，重启宿主并刷新 `/weekly-desk`。单独安装扩展不会升级宿主。旧宿主可能拒绝无提醒批次，无需填入虚假的提醒条件。
2. 首页观察位默认让出银行、保险与长江电力。偏好只存当前浏览器。机会发现按行业就地筛选，点击分数查看依据。详情和逐日回放通过宿主的 `mountStockChart` 显示同一张图。匿名盲测仍只展示相对价格。
3. 最新周的持仓与决策页可登记和修改批次。现有批次和模拟盘继续使用原来源。总资产、历史高点与试算只在当前会话中使用。当前页登记批次会持久化到宿主，绝不自动下单。
4. 同步个股和指数日线后，定时任务生成独立的价格跟踪文件。P0 未更新时全市场事件仍标为滞后。日线跟踪不参与周线选股、评分、正式交易动作及公开证据导出。

## 5.6.0 评分与日周证据

[功能和使用说明](../../docs/research/weekly-desk-56.md) · [Agent 与 MCP](../../docs/research/weekly-agent.md)

1. 同步本 fork 的前端、后端和 MCP 客户端。在前端运行 `pnpm build`，保证 Page Pack SDK 支持 `extensionRequest`。在相应版本源码上生成 5.6.0 ZIP，在设置中预览、升级并重启。扩展 ID 和四个主入口不变，沿用旧三库。旧宿主缺少安装包定时钩子时，盘后区域仅手动运行。
2. 新增 `backend/motion.py` 和 `structure.py` 做逐日推进、严格三柱分型以及周线峰谷、区间、回试和力度。通过 `evidence.py` 的日周月证据与 `scores.py` 的六类权重提供只读观察。一次读取全池，单股日周图按需取数。复用原有截面、价格数组、质量、交易日和 P0。独立证据键包含市场来源、P0、行情分区时间和大小、算法与研究参数，计算前后核对输入。账户不进入共享缓存。
3. 会话路由沿用 `/api/extensions/research.weekly-desk` 前缀。POST insights 仅传阈值与权重，GET timeline 传 symbol 和 as_of。周线以北京时间周五 16 点为界，短周用历史日历核对。GET after-close 查询状态，POST after-close 补跑。attribution 和 missed 只接收调用者主动核对的成交输入，禁止落盘或加入公共快照。缺指标时保留原榜，无法验证账户版本时暂停输出数量。
4. `register_scheduled_jobs` 在宿主定时器就绪后注册 15 分钟检查。它读取已成功同步的日线、指数与 P0，不负责上游拉取。首轮约 30 秒后触发。按当日 16 点前后的可见交易日确定截止，行情未到、假期延迟或缺口时显示日期和状态。来源无变化复用归档，修订按摘要保留多版。公开文件位于数据目录下 `research/weekly-daily/<日期>/<版本>.json`，单写者校验后原子更新 status.json。旧版本仍可核查，失败不覆盖已成功记录。手动补跑与定时回调互斥。
5. 规则使用本机浏览器存储，首次读取回退到 v1，保存到独立 v2 键并保留五版。旧文件可导入，含高级设置的导出为 v2。回退时停用新包并恢复旧宿主与 5.5.0 包，旧存储键不变。旧版不会识别新权重。公开证据文件不含持仓或成交。
6. 验收从未打开观察台的状态开始，核对宿主启动、自动归档、版本和失败恢复，再看本周复盘和原榜。复核 5 只与 50% 首仓、涨幅超限、同分、缺数据、日线提前预警、首破优先、切周不读私有账户、重载、错误日期和分批交易。单包代码与前后端分片均在 build.py 显式列出。

## 5.5.0 本周复盘

- 从市场、持仓、三个行业方向看到最多五只观察样本。「全部榜单」保留精选三只与扩展、完整候选、背离与轮动等原有入口。详见[每周怎么用](../../docs/research/weekly-desk.md#本周复盘)。
- `recap.js` 从同一份公开周快照取样。`holdings.js` 核对成功后，才在当前页面保留本周持仓摘要。切周、刷新、修改交易规则或重新核对会使原摘要失效。研究导出使用原有公开字段。
- 「回踩观察」和质量榜共用一个筛选条件。独立脚本 `study_pullback.py` 复用历史股票池、质量打分和市场状态，不打包进运行时。参见[回踩研究与复现命令](../../docs/research/weekly-pullback.md)。
- 从 5.4 升级只需更新扩展 ZIP、重启并刷新。沿用已有三库、仓位规则及 Agent 授权。

## 5.4.0 趋势质量与量价复核

[使用与事件统计](../../docs/research/weekly-desk.md#用趋势质量榜看上涨路径) · [Agent 取数](../../docs/research/weekly-agent.md#54-查询趋势质量与量价)

- `backend/quality.py` 按当周成分计算独立质量榜、行业分布和周 K 量价。`quality.js` 复用现有详情、筛选、星标和研究导出。历史对照和匿名周线按需加载。无需修改三库、选股、仓位和交易参数。
- 安装 5.4.0 包并重启，已有 `read:weekly` 可查 `route=quality`。使用 MCP 还需同步相应工具参数。缺少 P0 历史池时保留原路线。
- 研究脚本不打入运行包。需使用带有全市场 P0、交易日历和行情的本地数据目录。在仓库根目录按下列命令重跑历史量价统计，替换最后的目录和日期即可。

```bash
PYTHONPATH=.:backend backend/.venv/bin/python -m examples.weekly_desk.study_volume data --as-of 2026-12-11
```

输出按观察年份分组，依次列出形态、是否放量、有效样本、未来缺失数、触发跌幅的次数及比例和八周收益中位数。最后三行统计触及前高、事后阶段顶及其余触高样本的放量比例。

## 5.3.0 精选之外的趋势线索

[使用与定义](../../docs/research/weekly-desk.md#找到精选之外的趋势股) · [Agent 取数](../../docs/research/weekly-agent.md#53-查询精选之外及趋势线索)

- 页面在原 `swing` 请求中启用 `include_context`。同一次回放保留最近 27 个趋势集合，按候选批量核对 37 个交易周的收盘与基准，按当周截面计算同行广度。无逐股查询。缓存区分是否启用及历史指数分区。同日的原榜摘要与证据摘要独立。
- 复用原 13 周排序、行业去重、提醒间隔、星标、三库与持仓建议。只读证据跟随手动研究导出。旧包、旧归档及不带参数的旧调用仍可按原有字段读取。
- 如需记录后续对照，在原周末归档命令上加 `--context`，会一并执行 `--swing`。详见[归档口径](../../docs/research/weekly-swing.md#趋势线索与模拟顺位)。默认不新增写入任务。

## 5.2.0 第三方 Agent 接入

[接入指南、权限与可执行示例](../../docs/research/weekly-agent.md)涵盖完整候选、启动预警、轮动、个股、历史、概念、风险和可选仓位试算。页面沿用原路径和扩展 ID。升级包后重启工作台。没有开放权限的用户仍可在页面使用。

- `backend/agent.py` 从已有截面、历史和风险引擎生成 `v1` 响应。页面与 Agent 共用 `backend/advice.py` 计算参考仓位，前端负责核对账户、检查返回版本和渲染。勾选确认后会向工作台发送本次试算需要的持仓、总成本、资金、星标、规则和版本。后端不持久化试算请求。
- 合并上游时，宿主仅需保留 `api_tokens.py` 的两个可选 scope、`api_gateway.py` 的八条精确授权及设置页对应两项。MCP 在 `server.py` 按需注册独立模块 `weekly.py`。未配置周线 scope 时维持原有工具集。只导入扩展不能为旧宿主开放 Token 接口。
- 名称优先用 P0 更名有效期，上市与风险标记仍用交易日截面。对外查轮动不写原始名单归档。复核历史时区分当前重建和当时实际保存的版本。
- 复验宿主时在上述 pytest 命令末尾增加 `backend/tests/test_api_gateway.py`。真实 MCP 自检入口是 `mcp-server/weekly_smoke.py`，按接入指南注入所需的最小权限。

## 5.1.0 启动预警与交易规则

四个工作区和原来的三库资源沿用。将新 ZIP 安装到原扩展 ID，重启宿主并刷新。原始归档和排名的定义不变。

「机会发现」支持概念筛选和完整名称或代码跨名单查股，点击「查往期趋势」复用往期追踪。可选的 P0 东财概念取所选周末及以前最近一期，缺失时保留行情和信号。

- `GET /api/extensions/research.weekly-desk/plans` 接受 `as_of` 与四个周数参数。默认 `alert_weeks=2`（2–8）、`trend_weeks=13`（4–26）、`exit_weeks=10`（5–20）、`cycle_weeks=24`（12–30）。`history.py` 从过去 53 个交易周中重建最后 5 个当时股票池，缓存价格矩阵。交易周、输入版本或窗口不一致时，前端停用预警与建议，仍可查看原名单。
- `alerts.js` 和 `research.js` 复用原筛选、星标、主图和公开任务。5.1 的 `advice.js` 按已核对的账户和星标计算参考数量，5.2 起改为调用共享试算服务，`trade-panel.js` 复用图表队列。账户只在最新周的持仓页读取。`risk?symbol=…` 可选 `peak_drop` 为 0.05 至 0.50，默认 0.20。买入日和交易金额不传给行情接口。
- `rules.js` 将同源浏览器的个人参数存为 `weekly-desk.rules.v1`，仅可导入受支持版本的完整规则文件。账户、股数、星标、逐股退出依据和净值输入不写入此键。跨浏览器迁移请手动导出规则。
- 变更前端模块要同步更新 `build.py` 和 `desk.test.mjs`。回归命令见上。真实账户与假设成交均不进入名单回放。详见[用户指南](../../docs/research/weekly-desk.md)。

## 5.0.0 统一工作区

仅有一个侧栏入口 `/weekly-desk`。旧地址 `/weekly-desk-classic` 只负责跳转。升级前先导出个人记录，再导入新包、重启服务并刷新。下文 3.x 与更早版本的说明是历史记录，最新操作见[使用指南](../../docs/research/weekly-desk.md)。

- `desk.js` 管理日期、导航、请求失效与组件释放。`hub.js` 按同周代码合并三条路线并限制公开字段。`layout.js`、`research.js` 负责导航、发现、同行和个股详情。趋势突破页可展开原三只，再补最多五只。原始独立八只不随展示改变。
- `discover` 先返回市场和基础形态。`swing` 通过日期与 source_id 校验后显示历史排名。`changes` 单独核对背离与行业，缺失显示未知并可重试。`candles.js` 最多四个并发请求，复用宿主周 K。`relative.js` 按交易周对齐中证全指，数据不匹配时隐藏 RS 并提示。
- `holdings.js` 仅在最新周进入持仓时读取账户。`decisions.js` 与 `watch-research.js` 管理私有文件。当前页面的锁定状态在切换标签时保留。公开导出不读取私有模块。
- `review.js` 通过 `GET /api/extensions/research.weekly-desk/review` 分页调取名单。`backend/review.py` 与 `scripts/weekly_swing_review.py` 共用复核逻辑。原始归档、当前版本重建和私人判断分开。详见[名单和研究口径](../../docs/research/weekly-swing.md)。

## 3.0.1 本周新发现与往期追踪

进入观察台即可看最多八只股票。点击一行或用上下方向键切股。点「往期追踪」可查找以前入选的股票，点「更多工具」进入行业、全市场筛选、自选、持仓和决策页面。页面按打开、刷新或切换日期时的已完成交易周复核，不发后台通知。

- `/swing` 新增 `focus_picks`、候选的 `focus_reason` 和 `tracking`。独立回放八个名额，旧 `picks`、`cap_picks` 和 `shortlist` 仍保留。追踪按代码返回历次入选日期、当周前复权收盘和固定前高，以及最近 26 周的收盘、十周线和变化。首次计算批量读取价格，切股不再请求历史。详见[复核条件](../../docs/research/weekly-swing.md)。
- 私人决策按八只原名单记录，仍须导出。旧文件沿用原始名单。公开研究任务增加 `focus_picks` 和 `focus_reason`，不带私人决策。升级后需重启宿主并刷新观察台。可从已安装扩展回退 2.5.1 后重启，无需更改行情或自选。

## 2.5.1 周线观察台

「本周重点」「行业变化」「全市场榜单」共享一次行情扫描。顶部日期为回看上限，左右箭头切换到相邻周五，「最新」恢复到最新可用的日线截止日。选中持续强度原名单里的股票后，点「记录判断」可直接定位对应名额，仍需手动保存和导出。

市场环境新增可选的 `market.weekly`，取自原有 24 周指数计算中的交易日期和收盘价。它参与当周数据摘要，不新增读盘或缓存。旧数据缺少完整序列时不绘图。筛选规则、持仓权限和决策文件格式不变。

## 2.5 发现、决策与复核

- 继续用原路由 `/weekly-desk`。新增内容均在独立扩展中。公开数据读接口保留原字段，发现页先加载榜单与大盘，再异步载入精选和原有轮动交集。曾经的研究包和演示页缺少新字段时仍能阅读原名单。
- `GET /api/extensions/research.weekly-desk/discover` 的 `swing` 只提供同周大盘、基础数据状态、收复代码和关联标识。`GET /api/extensions/research.weekly-desk/swing` 提供趋势与收复、两种前三、去重三十只、行业组、提醒历史与排序原因。都可使用 `?as_of=YYYY-MM-DD`，按中国时间最后完成周取数。用 `day` 和 `source_id` 验证两份结果一致。原 `changes` 中的 `lead.stocks.items` 仅在同周加入。保持原扩展访问边界，不增加公开 MCP 工具。
- `backend/swing.py` 在历史时点的有效成分里计算。每 52 个信号周配 48 周预热，缓存 24 块紧凑记录，输入按分区时间、大小及 P0 内容寻址对象识别。缺少历史市值、周末状态或复权日线时不能用当前股票池代替。进程首次扫描十年历史需要较长时间，原榜单可先操作。
- `decisions.js` 保存当前页面内存中的人工选择。导出私人决策和交给金融 Agent 的公开研究任务使用独立文件与字段。持仓仅在该标签打开时加载，回撤锁定标志按账户保留至观察台卸载。
- [完整口径、历史检查与复核说明](../../docs/research/weekly-swing.md)。周末同步日线、指数与 P0 后，可以在原定时归档命令增加 `--swing`。不加该参数仍按旧流程运行。

```bash
"$PY" -m examples.weekly_desk.archive data --swing --as-of 2025-06-20
"$PY" scripts/weekly_swing_review.py data /tmp/weekly-review --as-of 2026-12-11
"$PY" -m pytest -q examples/weekly_desk scripts/test_weekly_swing_review.py
```

## 2.4 阶段证据和原名单复核

[使用与验收](../../docs/research/weekly-phase-validation.md) · [研究证据](../../docs/research/weekly-phase-evidence.md)

- `backend/phase.py` 只接收截至观察周的价格与日均量矩阵，`phase.js` 统一展示、校验日期和导出字段。发现、事件、自选和退出复核共用这组事实。按交易周聚合，当前未完成周的日线只参与既有日线风险检查。
- `/discover` 旧表保持原样，新增同序的 `phase_v1.{columns,rows}` 表。消费时核对行数、代码和交易日。`/risk` 只返回公开单股证据，不计算跨股分位。`/changes` 的 `lead` 新增 `prior/second/third/mature`，个股可含 `phase_v1`、`track_v1`，名单附 `comparison_v1`。顶层 `cycle_v1` 单独跟踪去重反转组。归档按内容摘要区分修订。
- 日线聚合最多 78 周，预热 48 周，最多计算 30 个截面。历史不足时依次尝试 26 和 18 个截面。额外依赖的周低缺失时对应项为空。原集中事件仍取最后 18 个截面，三库无迁移。
- 将宿主进程环境变量 `WEEKLY_DESK_PHASE=0` 并重启，可关闭新增证据及对照表，保留修正后的中文名称。开关参与缓存键。需要完整还原旧页面时用宿主回退到 2.3 并重启。无需重建行情、账户或自选。

## 2.3 突破前观察

基线 `d2ffc80a`。沿用 2.2 的接口和集中事件 ID。扩展的 `changes.lead` 通过 `rotation.py`、`stock_lead.py` 复用研究筛选。`lead.py` 从不含后续周的输入重建四、十三周前的名单，随后按原成分计价。缺指数时个股观察为空，行业仍可用。最多一次聚合 74 周日线，预热 48 周后最多取 26 个截面。旧集中窗口仍只用最后 18 帧。在额外历史月份不够时尝试保留原窗口。中证全指来自 `kline_index_enriched` 中的 000985.CSI 或 000985.SH，分区版本计入缓存，缺价不沿用上期。

`risk.weeks` 增加各周自己的 `ma24`。浏览器按用户输入的观察起点复核，比较均线的数值容差为 1e-12。原持仓数据仍然留在页面。导出的提前观察任务使用 `weekly-desk.lead.v1`。主页面、因子库和日线策略定义无需变更。复算详见[研究索引](../../docs/research/weekly-evidence-v23.md)。回退至 2.2 并重启后，新字段不会进入旧版显示。

## 2.2 的同一份公开证据

基线为 `ab5be1df`。通过已有 Page Pack v1 和 Extension API v1 接入，无宿主补丁。用 `ctx.api.extensionRequest` 请求 `GET /api/extensions/research.weekly-desk/changes?as_of=YYYY-MM-DD`。响应给出实际末日、规则确认时间下限（并非历史采集时间）、规则版本、复权口径、内容摘要及事件。日期省略时读最新完整周。接口未列入外部 Tier A。对外分享按[金融 Agent 复核指南](../../docs/research/weekly-agent.md)导出。

- `backend/history.py` 使用宿主已加工行情和 P0 清单，最多读取 66 周，49 周指标预热，另需四周集中对照。历史不足 53 周、交易日对不上或缺 P0 时拒绝产生新事件，保留独立的发现页。行情字段增加周成交额及可选停牌标志。无停牌列时返回空值，不凭少一根 K 线断言停牌。
- `backend/changes.py` 只处理公开市场数据。按规则、日期、行业代码和路线构造稳定事件 ID。由本次响应中的市场指标与事件计算 SHA-256，计算时不含 revision 和 archived 两个字段。实际数据有修订时保留旧文件。四份响应缓存与原发现页共用，含 P0 清单、日线和指数分区的大小及时间戳，不改宿主策略缓存。文件写入失败保留页面结果并提示。回退 2.1 后旧版忽略这些文件。
- 在行情与 P0 同步后，打开页面即可生成最新记录。无人打开页面时也可用以下命令，省略日期即按最新完整周运行。为避免定时补算无意共用个人数据，命令只读取市场数据。指定日期可重复传入。整周休市或滞后一周会提示人工核对。存档在 `data/research/weekly-desk/<交易日>/<摘要>.json`，只含该周及此前证据。存储介质故障后可从原始归档重算，若要留住修订前版本需单独备份该目录。
- `changes.js` 在原发现页上方提供周度跟踪。 `watch-research.js` 只负责当前页面实例内的研究状态和手动导入导出，宿主登录态不提供用户隔离的扩展持久存储。研究清单与任务使用不同的文件契约。停用或刷新前先导出个人清单。

```bash
"$PY" -m examples.weekly_desk.archive data --as-of 2025-06-27 --as-of 2025-07-04
"$PY" -m pytest -q examples/weekly_desk scripts/test_weekly_discovery_replay.py
```

[基线对照与逐周验证](../../docs/research/weekly-discovery-replay.md)使用当周股票池重算，未来标签仅用于离线验收。扩展可独立停用，在已安装扩展选择回退后重启。2.2 的本地存档无需迁移。

## 同步上游时检查什么

| 接入点 | 本目录责任 | 升级检查 |
| --- | --- | --- |
| `extension.yaml`、`build.py` | Extension API v1 和 Page Pack v1。组合页面模块，唯一主路由为 `/weekly-desk` | 在临时数据目录安装、重启，确认配套页可用且没有同 ID 扩展。先核对兼容范围，再提升包版本 |
| `backend/extension.py` | 通过 `ExtensionContext.data_dir` 只读日线分区、P0 对象和最新同花顺快照。扫描按列裁剪、按交易周聚合 | 先查分区路径和列名。日线需要 date、symbol、close、high、volume、raw_close，停牌末日不填价。P0 依赖 features、index_member_all 的两个分区。行情来源变动仅改读取函数 |
| `hub.js`、`discovery.js` | 用 `extensionRequest` 获取周线，用 `screenerStrategies` 与 `screenerRunPreset` 运行同日股票日线策略 | 核对返回日期、行结构、用户参数和候选数量上限。引擎报错或日期不一致时取消交集，保留原候选。点击「按同日运行」可能更新宿主已有同日选股缓存 |
| `weekly_desk.js` | `watchlistList`、`watchlistGroups`、分批日线、个股详情 `stock-preview.side-panels` 与 `openStockPreview` | 核对批量上限、日期窗口和插槽属性。只在批量接口不存在时退回单票读取。单票副面板单独按日期范围读取 |
| `holdings.js` | `lotsList`、`paperAccounts`、`paperOverview`，每次只展示一个来源 | 核对原价与复权、总资产与现金字段。使用示例账户覆盖缺报价、重复批次、切换账户与晚于周线日的买入。不得把账户内容写入市场归档 |
| `library/resources` | 宿主 DSL 因子、自定义信号、按历史窗口过滤的两条日线策略 | 从空目录预检导入，验证依赖、重复导入、冷缓存选股和个人修改冲突。重算后再比较选股结果 |

周线接口为 `GET /api/extensions/research.weekly-desk/discover?as_of=YYYY-MM-DD`，日期可省略。按 `columns` 展开 `rows`，依赖列名而非列号。返回实际交易日、数据来源、样本数、13 周收益中位数、可用周数和滞后天数。增加行业来源时只需适配成员表，保留证券代码、名称和三级行业字段。增加形态时让 `indicators` 返回一列布尔值，并在 `discoveryRules` 增加说明。日线策略只要符合宿主已发布的股票日线契约就可加入下拉框，无需改观察台。

2.1 增加[退出复核与重新入场观察](../../docs/research/weekly-risk.md)。风险函数位于 `backend/risk.py`，与独立账户回放共享。按需读取 `GET /api/extensions/research.weekly-desk/risk?symbol=001309.SZ`，可附加公开截面日期 `as_of`。接口最多取 156 个完整周和本周已收盘日，在每个加速日预计算后续路径至本次截面，供浏览器选择观察起点。该历史路径只用于展示，禁止将从未来收盘得到的日期或峰值写回加速周用于信号。触发日期和均线分别使用当时可见数据。批次日、成本、数量及模拟账户信息不传入该接口。持仓及行业视图共用 `risk.js`，一次只展开一只。

缓存只保存市场截面。浏览器合并同一日期的进行中请求，后端按数据目录、确认周、P0 清单和行情文件版本合并并发计算，进程内最多保留四份序列化结果。文件大小或修改时间、清单变化会使旧键失效。计算期间源数据变化时拒绝发布该次结果。2.2 仅新增公开证据本地存档，不另行创建调度或上传 OSS。行情同步和恢复沿用宿主流程，恢复后重新扫描。保持 P0 按摘要寻址的对象不可变，更换版本时原子切换清单。

发布前在宽屏和窄屏检查行业过滤、日期切换、策略失败、空持仓、数据不完整以及退出页面后清理。离线演示不能覆盖真实部署的登录状态、可选模块启停和数据同步进度。
