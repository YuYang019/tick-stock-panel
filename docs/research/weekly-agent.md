# 外部金融 Agent 如何使用周线观察台

## 6.0.0 从个股与主线交接

安装 `weekly-desk-v6.0.0.zip` 后重启。个股页从「投资逻辑」整理研究问题，产业主线仍可按已选方向交给外部研究。对外工具、公开样本、权限和显式保存流程保持原契约。模拟试验已退出日常界面，持仓与私人笔记不会随公开任务发送。操作路径见[精简版说明](weekly-desk-600.md)。

下方按原版本保留历史记录。升级时以本节入口为准。

## 5.42.0 量价证据的使用边界

安装 `weekly-desk-v5.42.0.zip` 后重启。工作台从本机已完成周线、历史同行和实际公告日生成复核提示。个股量价、模拟流水与遗漏原因供页面内部核对。本次未扩展外部工具权限。对外继续用已授权的公开资料和原研究任务。不得把价量变化当作大股东身份、经营事实或交易指令。详见[使用与校验](weekly-supply-542.md)。

## 5.41.0 核对本机假设与公开依据

安装 `weekly-desk-v5.41.0.zip` 后重启。从股票的「投资逻辑」写下待核实的问题、什么事实会推翻判断、下一次核实项。选择「交给外部研究」仍走原有公开研究任务。手写假设和判断状态留在本浏览器，跟踪时与已授权保存的外部报告分开列出。系统不从量价自动推断经营兑现或机构交易。

[本周研判](weekly-guide-541.md)使用宿主内部只读接口，不新增对外工具或令牌权限。需要提供行业线索时从「主线变化 → 深研方向」自行复制或下载。授权读取服务端档案的客户端仍可访问对应研究，无法读取新建的本浏览器记录。

## 5.40.0 先选研究方式

**宿主 0.5.4 的 MCP 接入变化**　升级后为本机 MCP 客户端新建勾选「用于本机 MCP」的专用令牌，换入客户端配置后重启。仅接受回环地址直连本机后端。普通 HTTP 客户端仍使用原有 API 令牌，网页复制和文件方式无需令牌。

导入 `weekly-desk-v5.40.0.zip` 并重启。Stock 生成主线的可核对证据，外部金融 Agent 负责查原文和推演。初次使用可在「产业主线 → 主线变化 → 深研方向」直接复制问题。需要保存时，勾选附上回传模板再复制，或下载任务。让外部对话填好单份回传模板，再到页面预览和确认。没有客户端也能看同业对照和估值试算。

- 要独立研究，下载三方任务，给产业、估值和反方三个独立对话。只读接口用 `get_mainline_context` 选组和取任务，`get_mainline_changes` 查公开变化。
- 要比较上次判断，在「主线档案」打开增量复核。本次明确勾选才分享旧摘要。新工具需配套更新宿主和 MCP 0.3.3。外部 `get_research_delta` 需要单独的档案读取权限，`save_research_result` 需要独立写入授权。

[完整操作、日期和权限](weekly-mainline-research-540.md) · [手头只有部分数据时](#按实际数据选择入口) · [MCP 连接方式](../../mcp-server/README.md)。下文按版本保留既有个股接口和变更记录。

## 5.39.0 从固定样本核对产业主线

安装 `weekly-desk-v5.39.0.zip` 后重启并刷新。在「产业主线 → 主线变化 → 导出依据」手动下载当前原组或交集的公开样本。先核对 `day`、`through`、`coverage` 和成员版本，再查 `joint` 的可比名单、同股放量突破与两日增减。旧批资料不足时保留空值。原样本不随个人隐藏名单、持仓或研究笔记改变。没有增加外发动作和工具权限。[字段口径](weekly-mainlines-539.md)

## 5.38.0 本周重点

安装 `weekly-desk-v5.38.0.zip` 后重启并刷新。个人重点在浏览器按偏好和持仓生成，周中确认依据来自现有主线内部接口。公开十只、对外评分及交易条件不变，外部使用者不能用公开名单推断用户实际看过什么。[查看名额说明](weekly-home-538.md)

## 5.37.0 导出细分方向

导入 `weekly-desk-v5.37.0.zip` 并重启。从「产业主线 → 主线变化 → 导出依据」查看公开样本和失效条件，可复制问题或下载 JSON。导出不应用个人过滤、不含账户。沿用内部只读路径，不改变对外接口。[使用说明](weekly-discovery-537.md)

## 5.36.0 周期依据与四周复核

安装 `weekly-desk-v5.36.0.zip` 后重启并刷新。周期证据和四周复核使用工作台已有内部只读路径与周收任务，未扩展外部接口或读取个人资料。[周期依据](weekly-cycle-536.md)只解释价格和同业结构，不证明产业逻辑或未来收益。

## 5.35.1 主线跟踪

安装 `weekly-desk-v5.35.1.zip` 后重启。新大盘周期与主线批次仅供周线页面核对，无新增公开服务、外部发送或账户访问。引用[行业和跟踪证据](weekly-mainlines-535.md)时区分当周留存、修订与历史重建，不能把价格领先当作公司在产业中的地位。

## 5.34.0 研究筛选与公开证据

安装 `weekly-desk-v5.34.0.zip` 后重启。筛选方式、个人持仓与账户限制只在本地参与展示。公开任务和原有接口保持不变。行情只能筛出价格领先和同业扩散，产业地位仍需用订单、财报等公开材料核实。

## 5.33.0 个股详情与研究问题

安装 `weekly-desk-v5.33.0.zip` 后重启。个股右栏把行情依据和需要查证的经营问题分开展示。沿用「整理研究问题」和原有公开接口，未增加外部权限。个人持仓、观察价提醒、本机判断和星标排序留在本地。没有研究回填时，行情、同业和历史节点仍可用。

## 5.32.0 默认趋势条件与复盘边界

本周的趋势候选可在本地核对，不要求外部研究回填。个人试算、模拟账本、先后触界、并行名单及其后续表现仅供本地复盘。新增加的内部页面请求不作为 Agent 工具发布。分析公司业务时仍按当时可见的价格和已公开资料提问，不能把后来涨跌放进原始论据。见[5.32 核对口径](weekly-reading-532.md)。

## 5.31.0 跨周观察和外部研究

导入 `weekly-desk-v5.31.0.zip`，保存并重启。沿用原有公开接口与权限。可在产业主线中选定起始周，点击「复制问题与数据」预览固定样本的延续情况和待查问题。外部金融 Agent 负责核实企业、催化和利润，工作台没有内置推演服务。未回填研究结果仍可用行情独立复核。

[跨周自动跟踪和复盘](weekly-continuity.md)把公开价位、个人记录和事后表现分开。本机首页顺序、筛选或排除原因、已看、静默、打开记录和个人成交不进入公开任务。扩展自己的 `cohort-review` 仅供复盘页面按周、按期限读历史行情，不接收个人名单，也没有注册成新的 MCP 工具。不得把后续结果拼回起始周的研究输入。

## 5.30.0 工作台与变化清单

导入 `weekly-desk-v5.30.0.zip` 并重启。更新后沿用现有公开数据接口、权限和外部协作方式。个股页的「整理研究问题」可以预览、复制或下载公开事实。业务、利润与催化剂由外部金融 Agent 核实。

[选股看图和本周变化](weekly-desk.md)中的已看状态、选中股票、个人持仓和关注来源仅用于页面展示。投资复盘单独读取历史结果，后续收益不进入选股证据和研究问题。账户试算中的“暂停开仓和加仓”只解释当周限制，接口字段及计算条件不变。

## 5.29.0+2 行情兼容与周中复核

导入 `weekly-desk-v5.29.0+2.zip` 后重启。指数分区新增可选字段时保留市场和背离数据。周中研究归档尚未覆盖日收时，回撤复核提示等待同步，保留原榜并支持重试。

## 5.29.0 统一个股评分

导入 `weekly-desk-v5.29.0.zip` 并重启。个股只展示综合研究分。趋势质量看上涨效率、守线与回撤，爆发力看本周和四周的实际涨跌、分位。分类、风险与周中异动仍可独立筛选和复核。名次只表示相应名单的顺序，正式交易条件不变。下方旧版本说明仅供查阅历史。

新生成的深研任务以 `subjects[].research_score` 传递默认综合研究分。短期涨幅和分位仍在 `quality_path.burst`，不再提供新旧分数对照。已有技术接口的趋势和异动数据仍可供外部客户端独立复核。

## 5.28.1 显示与隐藏日线形态

导入 `weekly-desk-v5.28.1.zip` 后重启。有记录时，点「隐藏形态」收起日线形态，点「显示形态」恢复。本周观察和重点机会共用一个选择，个股诊断可单独设置。形态或前低收回的日 K 回放里，点「隐藏标注」临时查看原走势，再点「显示标注」恢复。回放日期、成交量、原有指标和右侧证据保留。三项显示偏好由当前浏览器分别记住，不影响选股、计算与交易规则。

## 5.28.0 同周研究与路径复核

导入 `weekly-desk-v5.28.0.zip` 并重启。优先十只与机会发现可看位置、路径、强度和分期爆发，点击公司旁的加号对比 2–3 家。上涨效率先给高、一般、低或净下行，展开趋势质量查看数值。复核名单单独读取后续行情，评分实证为截至 2026-12-18 的固定历史报告。原榜和交易条件保持不变。

公开研究任务的 `quality_path.reading` 提供方向效率、效率分位、路径名次、年高与剔除自身的同行家数。缺项表示条件不足。同周对比下载的 `weekly.comparison.v1` 是供外部阅读的独立文件。事后复核仅限本地，不通过 MCP 或外部 Token 调用。详见[计算口径](weekly-reading.md)。

按[产品分工](../product/principles.md)，观察台提供数据、计算结果和待核实问题。外部客户端负责检索原文、核实产业关系和推演情景。可直接阅读回答，研究归档可选。

## 按实际数据选择入口

| 手头有什么 | 可以怎么做 | 需要留意 |
| --- | --- | --- |
| 部分股票的 K 线 | 复制公开行情片段，或通过 [MCP](../../mcp-server/README.md) 的 `read:market` 权限调用 `get_kline` | 核对日期、复权、缺口及是否收盘。参数 `days` 是自然日跨度。仅描述覆盖到的样本 |
| 能打开个股详情 | 复制研究问题给网页 AI。完整任务可用时也可下载公开文件 | 无需给网页 AI 本机访问权。不要上传账户、私人笔记或密钥 |
| 能打开主线变化 | 复制问题或下载[方向研究任务](weekly-mainline-research-540.md) | 先分开核对周收、盘后、成员与缺失资料。方向样本可能包含反例 |
| 已有完整周线归档和可信客户端 | 用 `read:weekly` 查询同一周的候选和研究上下文 | 完整周线接口会校验 P0 历史归档和市场截面。缺失时可返回 422，基础行情能打开不代表完整研究可用 |

先核实实际可用的证据，再决定外部要查什么。例如同行同步上涨时，可请外部核对是否有共同客户或新增订单。缺少事前预测时，盈利是否超预期仍未知。

## 5.27.0 日线形态

使用 `weekly-desk-v5.27.0.zip` 配套新版宿主前端。日线笔、区间和量价形态仅供工作台内部回放，未向外部研究 Token 或 MCP 开放新权限。原有周线结构、研究任务和导出字段保持原口径。

## 5.26.0 本周观察直达日 K

导入 `weekly-desk-v5.26.0.zip` 并重启。新增的前低收回汇总仅在工作台本地使用。内部批量接口不向外部 Token 或 MCP 开放。行业跟踪、公开研究交接与账户权限保持原范围。

## 5.23 行业变化与个股爆发力

安装 `weekly-desk-v5.23.0.zip` 后重启。使用配套 MCP 的 `get_market_mainlines` 或只读 `GET sectors?mainlines=true`，校验 `scope=mainlines` 和 meta 的日期与来源，默认 15 条，最多 50 条。旧端可能忽略新参数。跟踪中但当前行业覆盖不足的记录在第一页的 tracking_only 中。原 get_sector_rotation 保留事件口径。

同一接口不传 mainlines 仍只给轮动与集中事件。全榜的 gain1、gain4、gain13、prev4 和 excess 均为小数，week_rank 与 rank 分别按本周、十三周排序。weekly_strong 表示本周是否达标，fresh_known 表示是否可确认四周前史。event 为空时不要凭周排名推断首次启动。event.follow 的 gain 以启动周收为基准，base_gain 以启动前收为基准。缺后续样本时检查 state、valid 和 size。观察台导出的 weekly.directions.v1 为只读材料，不能用作个股结论回传。

`get_weekly_candidates(route="burst")` 返回正分爆发力榜，结果中 ranking 标识实际榜单，ranked_count 为过滤前上榜数。stock.quality 与研究任务的 quality_path 提供 burst（score、rank、total、gain1、gain4、pct1、pct4），分数和分位按 0–100，涨跌为小数。quality-v2 质量分使用完整 26 周涨幅。legacy_score、legacy_rank 是同截面按旧算法复算的对照。研究归档仍按原任务编号和权限核验。升级前未回传的旧任务若校验不匹配，请按原观察周重建。

## 5.25.0 日线收回前低

更新宿主前端后导入 `weekly-desk-v5.25.0.zip` 并重启。在「个股诊断 → 走势复核」点击「在日 K 上看」，回到确认日查看前低、跌破收回和后续失守。可前后逐日回放，也可返回原详情。仅在有符合条件的记录时出现，既有优先复核、名单和正式交易规则保留。旧宿主仍能显示节点，前低水平线需要配套前端。

## 5.24.0 历次回撤与风险复核

导入 `weekly-desk-v5.24.0.zip` 并重启。首页本周观察可筛选本页待复核股票，个股主图下可查看历次回撤与修复。诊断分开显示转强以来的涨跌和按现价重回参考位的幅度。证据仅用于复核，原榜、评分、交易规则与外部接口权限不变。


## 5.23.0 走势回放与同行对比

导入 `weekly-desk-v5.23.0.zip` 并重启。在个股主图下点已发生的节点，或选「逐日查看」。右侧诊断展示两段各 20 日的回撤、三日内修复比例、最近完整周的行业名次与四周前领涨股。原逐日回放、逐周复核和交易规则不变。新增证据限本机交互，未增加公开研究接口或账户动作。


## 5.22 产业主线与估值

`weekly-desk-v5.22.1.zip` 的「谁涨得多」「谁在普涨」「谁更抗跌」分别按 13 周涨幅中位数、剔除领涨股后的 4 周上涨比例、指数下跌周跑赢比例排序。用「对比 3 家公司」将领涨股带入同行深研。

「投资工作台 → 本周方向 → 产业主线」按观察周的申万三级成分比较。要求至少五家公司有连续十四个有效周收，覆盖行业至少 80%。扩散剔除十三周涨幅第一的股票。抗跌比较近十三周中证全指下跌时，行业涨跌中位数跑赢指数的周数占比，无下跌样本时不计算。四周中位涨幅为正且扩散至少 60% 标为多数同行走强。行业归属和价格联动都不能证明产业因果。

同行深研预选十三周涨幅前三，可手动调整。`research_task.subjects` 的 `direction` 为同周行业证据，`valuation` 为 P0 同交易日快照，市值单位亿元，非复权口径，缺值为 null。核对需求、利润归属、估值隐含条件、反证和下一检查点。未接入外部 Agent 时可复制或下载公开任务，研究结果由用户核实后归档。

## 5.21 公开盘后证据
单股 profile 与 MCP 的 get_stock_weekly_profile 在 include_evidence 为 true 时附加 sustained_strength。它独立标注 day（最近一次入围公开前二的交易日）、observed_through（归档覆盖日）与 as_of（请求日期上限），不晚于请求日和最近收盘。没有证据时为空。周收研究任务只取周收及以前的信号。页面研究文件在 candidates 上分开附带已核对的公开盘后信号，须按各自日期解读。

gain、market、spread 依次是五日涨幅、市场中位涨幅、超额，prior 与 percentile 为五日前的 65 日涨幅和分位，gap 是入围时的 50 日线偏离，changes 与 medians 为五个交易日的个股及市场涨幅。比率为小数，amount 为日均成交额（元）。high_deviation 为覆盖日偏离达到 30% 的标记。前二只表示盘面证据，不能据此推断个人持仓或推荐顺序。请核实产业逻辑及反证。见[策略口径](weekly-midweek-521.md)。

## 5.20 股性变化

`profile` 开启 `include_lifecycle` 可读 `lifecycle.shift`。深研任务同一标的的 `subjects[].shift` 也使用相同周收。无活动信号或证据未就绪时可为空。`signal` 是突破周，`as_of` 为观察截止周，`weeks` 为经过的完整周数 0 至 3。`state` 分为 new、watch、held、lost、shaken、incomplete。held 最早在第三个后续周收盘可见。历史事件名为 shift、shift_held、shift_lost 或 shift_shaken。

`rps_before` 与 `rps` 为四周前和信号周的强度百分位。`gain4`、`prior_range`、`initial_gap`、`gap` 为小数。`volume_peak` 为近四周最大周量比，`volume_after` 为后续各周日均量的平均值相对突破周日均量的倍数。`platform` 是原半年高点，`floor` 是观察线，`min_close` 是可核对的后续最低周收。价格按同一前复权基准。信号周不得填入随后三周数据。`quiet` 只说明此前价格区间与强势周数符合窄幅观察条件。核实新的行业逻辑时应同时列出短期资金、估值变化和替代路线的反证。

`quality_path.gain26` 为完整半年涨跌，`best_weeks` 为最多三个涨幅最大的正收益周及各自涨幅。缺乏长期分数不代表近期股价没有变化。

## 5.19 评分依据

`include_evidence` 下的 `evidence_v2.industry_breadth` 是实际用于研究评分的比例。`above` 与 `peers` 仍为三级行业实际守线数和有效数。`breadth_source` 取 `l3`、`l2`、`l1` 或 `neutral`。借用上级行业时，`breadth_fill` 给出补足权重 `weight`、参考比例 `reference` 及去掉已统计子行业后的 `above`、`peers`。中性补足没有参考公司。不要把补足后的比例当成实际行业样本统计。

深研任务中 `industry_above`、`industry_total` 保留原始统计，另附同名广度及来源字段。`quality_path` 提供剔除最强三周后的涨跌 `residual`、最大回撤 `drawdown`、拟合周涨幅 `weekly_rate` 和连续守线周数 `consecutive`。收益与广度为小数，周数为整数，无法计算时为 null。

## 5.18 公开线索

`profile` 开启 `include_evidence` 可读 `evidence_v2.position`，包括距十周线的 `gap`、四周涨幅 `gain4`、周实体 `body`（小数）及连阳、急涨、放量长上影。`include_lifecycle` 可读 `leadership`、`milestones` 和 `companions`。深研任务的 `subjects` 同步提供 `weekly_position` 及可用的强度与跨行业同伴。公开导出不携带个人成本、仓位或星标。

同伴需分属不同一级行业，两股当周都在十周线上、强度至少 80。每周按当时行业扣除周收益中位数，行业至少十只有效股票。用此前 13 个完整周计算相关性，达到 0.60 且同伴本周上涨、跑赢所属行业才计入。`count` 为匹配数，`peers` 最多三只，含代码、名称、行业、相关系数和本周涨幅。缺少可比数据或没有匹配时可能为空。同步价格不能证明共享客户或订单，应检查公开材料和风格共振等反例。

## 接入与权限

需要查整张趋势榜、跟踪概念或复核单只股票时，给 Agent 开通 `read:weekly` 即可。它可以从代码直接查一只落选股票，也可以先找行业，再展开当周全部候选。要算参考仓位，另行授予 `read:advice`，由调用方提供已核对的账户快照。两项权限默认关闭，均不允许读取账户、修改规则或下单。

只想分享几只股票时，在[周线观察台](weekly-desk.md)复制研究 Markdown 或下载研究 JSON。文件包含所选股票的公开证据，接收方无需连接工作台。复核历史时请保留当时导出的名单。

5.5 的「本周复盘」只调整前端展示。首页默认最多五个观察样本，可能因本页已核对的持仓去重。Agent 查全量仍用原来的路线和分页，无法由公开接口推断账户。分享单只时在复盘页点开个股 →「交给金融 Agent」→「下载研究文件」。不会自动对外发送，文件不含个人持仓和星标顺序。

## 5.17 三栏详情入口

在详情右栏的“投资逻辑”查看研究证据，底部可直接发起深研、对比持仓或打开档案。周中试排不写进原始周榜和公开任务。接口沿用前版，使用路径见[工作台说明](weekly-desk-517.md)。

## 5.16 页面提问

[新版个股抽屉](weekly-desk-516.md)先用当前页面公开行情生成可复制的研究问题。核对成功后可下载完整文件。服务不可用时页面提问仍供网页 AI 阅读，但不能用未核对的版本归档。原有 MCP 与 HTTP 任务接口不变。

## 5.15 市场叙事、路线对照与催化复核

[产品设计、计算口径和反例](weekly-desk-515.md)。原 get_research_context 与 get_stock_weekly_profile 的可选 research_task 附 narrative_questions、narrative_guide 和每家公司的 relative_windows。近四周与此前四周分别列出收益、同行中位数、差值和样本数。条件相同的任务在页面与 MCP 中保持一致。公开接口不读取私人判断。

使用 `read:weekly` 可以调用 `get_catalyst_reaction(symbol="688498.SH", event_at="2026-03-30T17:00:00+08:00", as_of="2026-04-10")`。此处是演示时刻，不代表真实公告。HTTP 用 GET research-context 同名参数，提供 event_at 时只返回事件窗口，URL 中的加号须编码为 %2B。没有明确首次发布时间时不要捏造。每个窗口的 status 可取 ok、pending 或 missing。窗口完成但 spread 为空表示不能比较同行。事件回报不能自动证明预期差。

按既有授权保存结论。findings 内可选填 narrative，不分析时留 null。以下为单家公司嵌套对象示例，演示内容不代表经营事实。

```json
{
  "phase": "待核实",
  "source_no": null,
  "story": "市场可能重新评估多种路线下的共同需求",
  "previous": "原先仅关注一种路线",
  "change": "据称出现新用途，仍缺独立客户确认",
  "leadership": "同类上市公司供给待核对",
  "substitute": "客户自研或第二供应商",
  "priced_in": "缺少同日市值，不能量化",
  "alternative": "行业整体反弹",
  "catalyst": "下次交付进度披露",
  "routes": [
    {"name":"路线甲","link":"功能相同","product":"规格待核","company":"客户认证待核","profit":"未知","bypass":"自研"},
    {"name":"路线乙","link":"需求可能保留","product":"用量可能降低","company":"可替代","profit":"可能集中于下游","bypass":"集成"}
  ]
}
```

source_no 指向该公司 sources 数组，从 1 开始。阶段非待核实时必须指定已通过时间校验的原文。格式校验无法验证原文的真实性和相关性。每项文字不超过 280 字，最多六条不同路线。无来源时整条研究优先级也只能待核实，并填缺口。前端与服务端保留旧记录，不把后填判断作为历史时点的预测。研究名单与变化接口返回最新判断、叙事和当周相对表现。外部 Agent 只写入研究，不能修改正式交易建议。

## 5.14 本地研究与开放主题

参阅[使用场景和技能安装](weekly-desk-514.md)。复制给网页 AI 时只要求中文报告，不必回填。旧版手动导入保留。已授权的本机 Agent 可走以下路径，接口前缀为 `/api/extensions/research.weekly-desk/v1/`。

| 工具 | HTTP 与权限 | 用法 |
| --- | --- | --- |
| get_research_universe | GET research-universe，read:weekly | q 搜行业、概念、名称或代码。按相对强度排序，limit、offset 翻页 |
| explore_research_theme | 本机组合调用 research-universe，read:weekly | theme 保留原词，clues 最多八个公开检索词。每词最多 30 条，保留零命中、截断与同周核验 |
| get_research_context | GET research-context，read:weekly | symbol、as_of、mode、compare 与 profile 一致。返回标准任务和候选研究方法 |
| get_research_history | GET research-history，read:research | 按可选 symbol、as_of 读取已保存的研究版本。比较报告会包含其他公司 |
| get_research_watchlist | GET research-watchlist，read:research | 查服务端最新版本中明确跟踪的公司 |
| get_research_changes | GET research-changes，read:research | 查归档后是否到期、触及上下限、十周线变化、同行广度和财报披露。可选 symbol |
| save_research_result | POST research-result，write:research | 查询参数 as_of 传原 meta.as_of，JSON 请求体包含 result 和 watch。前者填原 response_template，后者列需继续跟踪的本次代码。无删除权限 |

示例调用 `explore_research_theme(theme="量子科技", clues=["量子测量","光学仪器"], as_of="2026-04-10", limit=5)`。只命中行业或概念不证明经营关系。工具本身不联网做产业语义分析，外部金融检索由客户端提供。历史周必须隔离未来披露，未核实来源只能待核实。

写入时服务端按原观察周重建任务，核验公司、目的、任务编号与来源时点。相同请求重复提交不追加副本。更改判断追加版本，watch 只影响本次涉及的公司，空列表会停止这些公司的服务研究跟踪。以最新观察周为准，同周按写入先后。history 按观察周过滤，回填时间另查 when。不得把回填当作当时实际判断。接口权限对整个服务生效，请勿在研究记录中放入账户、交易数据或密钥。

## 5.13 研究任务和结论回传

在单股详情选“发起深研”或“对比持仓”，预览后手动复制提示词或下载 JSON。选中的公司会出现在文件中。不会注明哪只是实际持仓，也不分享成交、数量、资产、私人笔记或研究档案。完整文件沿用原来的 `candidates` 和可用的单股 `lifecycle`，附带页面研究阈值与评分权重。标准任务 `research_task` 使用公开默认参数。需要比较的公司必须明确选择。

### 公开读取

`read:weekly` 的 `GET /api/extensions/research.weekly-desk/v1/profile` 增加可选的 `include_research=true`，默认关闭。外部 MCP 和内网页面走同一任务生成器。以下两种方式分别获取单股和比较任务。

```text
GET /api/extensions/research.weekly-desk/v1/profile?symbol=301377.SZ&as_of=2026-04-10&include_research=true&include_history=false&mode=profit
get_stock_weekly_profile(symbol="301377.SZ", as_of="2026-04-10", include_research=true, include_history=false, mode="compare", compare="300476.SZ,002738.SZ")
```

- `mode` 支持 auto、discover、entry、conviction、risk、profit、reentry、compare、update。仅 compare 接受 1 至 4 个其他完整代码，以英文逗号分隔，禁止重复。页面根据本机情况可能选择不同目的。核对同一目的、截止周、主标的、公司范围和数据版本后再比较 `task_id`。
- `weekly.research.v1` 的 `subjects` 按主公司在前、对照代码排序。先读 `support`、`counter`、`restrictions` 和 `questions`，再按照 `instructions` 查原始资料。趋势榜、独立八只和原优先十只是不同名单。周线收盘时的日线阶段不含后续盘后提醒。
- 可另用 `read:market` 下的 `get_financial_history(symbol="301377.SZ", disclosed_before="2026-04-10", table="income")` 查询本机已披露财报。对应 `GET /api/core/v1/financial/history`，MCP 强制传入截止日期。按披露日期严格早于该日过滤，start 和 end 指报告期。table 支持 metrics、income、balance_sheet、cash_flow、shares。检查单位、缺失、修订和来源，不能据本机修订数据推定当时原始值。没有这项权限仍能生成研究任务。

### 让回答回到工作台

将 `response_template` 填为一个 `weekly.finding.v1` 对象，不要带 Markdown 围栏。保留 `task_id`、`symbol`、`mode`、`as_of`，填写 `conclusion`。每家公司在 `findings` 中恰好一次。以实际研究内容替换占位文字。

| 字段 | 填写要求 |
| --- | --- |
| symbol、priority | 完整代码。优先级为重点研究、继续跟踪、暂缓或待核实 |
| thesis、fact、counter、invalidate、next_check | 投资假设、已核实事实、最强反证、失效条件、下次检查。每项最多 700 字 |
| sources、missing | 每家公司最多 15 个出处，每项填 title、url 和带时区的 published_at。不得晚于任务周收盘。来源为空只能待核实，并说明缺什么 |
| review_on、price_above、price_below | 后续日期 YYYY-MM-DD、前复权周收上限及下限，可填 null。价格须为正数，上限高于下限 |

用户在个股“导入结论”或“我的投资 → 研究档案”粘贴 JSON 或选文件，先预览再保存。外部 MCP 无写入接口。若任务由外部直接创建，切回原观察周再导入。仅用公开标识重建任务，数据版本变化导致编号不匹配时，重新生成并核对回答。校验只检查格式、对象和截止时点，原文真实性与推断仍需人工确认。详见[产品设计与复核条件](weekly-desk-513.md)。

## 5.6 的可选证据

5.12 在 `GET /v1/profile` 和 MCP `get_stock_weekly_profile` 支持可选 `include_lifecycle=true`。例如 `get_stock_weekly_profile(symbol="301377.SZ", as_of="2026-04-10", include_history=false, include_lifecycle=true)`。返回 `lifecycle`，最近最多 52 个完整市场周，独立于 risk 的 weeks 参数。检查 day、source_id、archive_weeks、price_basis 后再读 weeks。每周含收盘、十周与二十周均线、相对强度、量比、涨幅、市场、公开综合榜名次和事件。archived=false 时名次未知。alert、trend、eligible、top100、short、lost10、lost20、recover、breakout、excess、reset 分别表示启动、趋势、市场及个股达标、综合前百、原优先十只、失守十周、失守二十周、收复十周、过四周高、涨幅超限和整理再突破。eligible 不包含个人资金许可，重建的入选不表示用户实际看过。不能从公开时间线推断私人成交或持仓。内部 /review-path 不对外开放。参见[复核说明](weekly-desk-512.md)。

`GET /v1/profile` 和 `GET /v1/risk` 增加 `include_evidence=true`。对应 MCP 工具为 `get_stock_weekly_profile` 和 `get_weekly_risk`。省略时沿用原有返回结构。先确认目标部署的 OpenAPI 声明支持该字段。公开接口按服务器默认研究参数生成，页面文件另附当前评分权重和研究阈值，比较时先核对版本与参数。

- `evidence_v2` 提供来源与修订标识、日周阶段、完整月线方向、行业排名与强势周、抗跌周数、原突破线、分歧区、日周量价事件、确认时间、评分分项、市场广度、支持和反证。事件中的 `observed_on` 为发生日，`confirmed_on` 为右侧可确认日。原始局部高低点只在 events 记录。signals 为用于解释的位置和风险标签。
- `scores` 里的 general、push、start、pull、repair 为不同口径的研究优先级，risk 为风险复核顺序。每组包括 total、coverage、parts，满分与覆盖率按 0–100 表达。行情涨跌、行业排名、账户权重仍为小数比例。查看[口径](weekly-desk-56.md)。
- `POST /v1/advice` 和 `get_trade_advice` 可额外接收 `pressure` 对象。示例 `{"enabled":false,"budget":0.01,"gap":0.05}`。仅在启用时收紧试算数量。持仓可传 `sellable` 股数。新增 `exposure`、逐只 `pressure` 和持仓 `scenarios`。可卖数未知时情景不表示可执行。禁止把个人账本传给公开研究接口。
- 盘后运行、个人归因、错过机会、页面评分及回放均为内部会话路由，未向 Token 开放。MCP 不持有用户浏览器规则，不能查询用户持仓。

联调可在配置好本机工作台和只读凭据后运行以下命令。未授予仓位试算时去掉最后一项。

```bash
uv run --project mcp-server --frozen python mcp-server/weekly_smoke.py --evidence --symbol 002738.SZ --as-of 2026-04-10 --demo-advice
```

## 首次接入

1. 更新本 fork 的工作台后端、前端和 `mcp-server`。按照[构建说明](../../examples/weekly_desk/README.md)生成并导入 `weekly-desk-v5.21.1.zip`，重启宿主。已有三库资源可继续使用。单独换 ZIP 不会给旧宿主增加授权项。
2. 同步全市场前复权和未复权行情、指数与 P0 历史成分、上市和风险警示、市值及交易日历。先在页面确认所选周可用。启动预警需要至少 53 个完整交易周，历史复核还取决于更早的可用数据。概念依赖东财 `dc_index` 与 `dc_member` 同日快照。
3. 进入「设置 → 开放接口」，为每个 Agent 独立新建 Token。通过 MCP 连接时另勾选「用于本机 MCP」。仅研究时只勾选「周线观察台（只读）」。需要仓位计算时增加「周线仓位试算」。保存在客户端密钥管理中，避免粘贴到提示词、仓库和日志。MCP 专用令牌仅限本机直连，不能复用普通 API 令牌。
4. 采用 [MCP stdio 配置](../../mcp-server/README.md)，启动命令为 `uv --directory /绝对路径/mcp-server run --frozen tsp-mcp-server`。设置 `TSP_BASE` 为本机回环地址，注入 `TSP_TOKEN`，并设置 `TSP_SCOPES=read:weekly` 或 `TSP_SCOPES=read:weekly,read:advice`。修改后重启 MCP 客户端。变量只控制展示，权限由网关裁决。建议客户端超时至少 200 秒，初次计算可能较慢。
5. 不使用 MCP 时直接走 HTTP，访问 `GET /api/openapi.json?tier=a` 检查当前安装实际公开的路径及入参。下列接口均需 `Authorization: Bearer <Token>`。内用的 `discover`、`swing`、`changes`、`plans`、`review`、`risk` 和页面试算路径都未开放给这些 Token。

### 先验证连接

在仓库根目录运行。以下命令假设已在环境中注入 `TSP_TOKEN`。自检从真实 MCP 子进程列出并调用七个研究工具，检查跨响应的日期和数据版本。加上 `--demo-advice` 再使用虚拟空仓校验第八个工具，需要两项权限。

```bash
export TSP_BASE=http://127.0.0.1:3018
uv --directory mcp-server run --frozen python weekly_smoke.py \
  --as-of 2025-12-26 --symbol 001309.SZ --concept 存储芯片
```

可直接交给 Agent 的任务如下。

> 用 2025-09-12 为截止日，按存储芯片筛选趋势候选，保留全市场原名次。另查德明利当周的周线与概念，即使落选也列出。再独立查询 2025-12-26。分别报告行情日期、概念快照日、排名、成交量与退出证据。区分重建和原始归档，不把后来才知道的涨跌写进当周判断。没有资料就写缺失。无需访问账户或试算。

## 工具与 HTTP 对照

统一前缀为 `/api/extensions/research.weekly-desk/v1/`。前七项使用 `read:weekly`，最后一项使用 `read:advice`。所有接口都接受可选查询参数 `as_of=YYYY-MM-DD`。POST 的其余字段在 JSON 请求体中。列表从 `page=1` 起，默认 `size=15`，范围 1 到 50。用 `total` 判断是否还需翻页。股票代码包含交易所后缀，例如 `001309.SZ`。

| MCP 工具 | HTTP | 关键参数与结果 |
|---|---|---|
| `get_weekly_candidates` | GET `candidates` | `route=all/trend/reversal/lead/picks/focus/quality/burst`。默认合并去重趋势、收复和背离，预警另查。支持 `q` 搜代码或名称，`industry` 和 `concept` 模糊过滤。保留原始名次，`pick` 与 `focus` 分别表示三只精选与独立八只。背离名次仅在 all 或 lead 路线加载。 |
| `get_early_alerts` | GET `alerts` | 同样支持三个过滤字段。默认 `alert_weeks=2`（2–8）、`trend_weeks=13`（4–26）。`fresh=true` 限此前四周未触发。排除正式趋势、收复和自定义趋势。 |
| `get_sector_rotation` | GET `sectors` | `industry` 按申万三级行业名或代码过滤。返回有轮动、背离或当周集中触发证据的行业及 `events`，查不到不能推断行业一定走弱。 |
| `get_stock_weekly_profile` | GET `profile` | 必填 `symbol`，`weeks=26`（1–104），可设 `include_history=false` 减小返回。含 `stock`、`lead`、`sector`、`risk.weeks` 中的周线量价，以及趋势与收复各最近五条重建记录。支持当周股票池内未入选标的。 |
| `get_signal_history` | GET `history` | `bucket=trend/reversal/picks/focus/lead`，`origin=rebuild/archive`。lead 只支持 archive。按 `q` 搜代码、名称或日期。可选 `outcome=all/mature/before/risk/neither/pending`。明细为 `rows`，其他列表为 `items`。 |
| `get_concept_members` | GET `concepts` | 必填 `concept`，精确匹配东财概念全名。限定当时上市非 ST 股票池，覆盖范围可能小于行情软件的当前成分。 |
| `get_weekly_risk` | GET `risk` | 必填 `symbol`，默认 `weeks=13`（1–104），`peak_drop=0.20`（0.05–0.50）。查看十周线破位、连续确认和加速后峰值回撤。 |
| `get_trade_advice` | POST `advice` | 只对本次传入的持仓和按优先级排列的关注代码计算。返回 `items`、`budget`、`blocked`、生效的 `rules` 和 `execution=next_open_review_only`。 |

### 5.4 查询趋势质量与量价

沿用 `read:weekly`。例如复核 2025 年末的短交易周，以周五 2026-01-02 为截止日，先核对 `meta.day` 为 2025-12-31。

```text
get_weekly_candidates(route="quality", as_of="2026-01-02", q="中矿资源")
get_stock_weekly_profile(symbol="688498.SH", as_of="2026-06-12", include_history=false)
```

HTTP 示例可直接复用上面的环境变量。

```bash
curl -fsSG "$TSP_BASE/api/extensions/research.weekly-desk/v1/candidates" \
  -H "Authorization: Bearer $TSP_TOKEN" \
  --data-urlencode route=quality --data-urlencode as_of=2026-01-02 \
  --data-urlencode q=中矿资源
```

- `route=quality` 返回所有参评股票，含已经失守十周线的标的。要复现页面默认结果，遍历分页后只取 `items[].quality.intact=true`。外层 `total` 是搜索后数量，`quality.total` 为当周全榜人数。`items[].quality.rank` 保留原名次。示例中中矿资源搜索后只有一行，仍为第 3 / 2,721。`quality.version=quality-v1`，`watch_only=true`。`days` 和 `industries[].counts` 按周对齐，缺失不能作零处理。缺少 P0 池时该路线不可用。
- 参评行提供 `score`、`fit`、`hold`、`residual`、`percentiles`、`gap`、`drawdown`、`top`、`new`、`intact` 和 `broken`。详见[评分和样本口径](weekly-desk.md#评分与行业)。未参评股票可从个股接口 `stock.quality.reason` 查看历史不足、价格异常或方向未满足。缺少历史池时可能没有 `quality` 字段。
- 个股接口 `stock.vol` 是周内日均量比。`stock.quality.candle` 包含上下影占比 `upper/lower`，长影标记 `long_upper/long_lower`，放量 `heavy`，触及此前 26 周高点 `high_test`，长上影且触及后未守住前高 `rejection`。比例用小数，未知为 `null`。量价与排名供观察，勿当成仓位指令或上涨概率。
- `route=all` 继续保持原合并范围。`outside_picks`、`evidence` 不适用于质量榜。内部 `quality-review` 不对 Token 开放，重建过往名次可逐周调用同一候选或个股接口。

### 5.3 查询精选之外及趋势线索

沿用原工具及 `read:weekly` 权限。候选与详情增加可选的 `include_context=true`，分别读取 `items[].context` 和 `stock.context`。默认不增加字段。非趋势标的该值为空。新 MCP 客户端连接旧扩展时，须先确认响应中的 `meta.context`，旧端可能忽略附加参数。

- `get_weekly_candidates` 的 `outside_picks=true` 只看当周未入精选三只的趋势股。按入选代码排除，保留筛选前的 `trend_rank`。
- `evidence` 选一项，并自动附带上下文。支持 `early` 转强前入池、`reentry` 破位后重入、`industry` 同行较强、`rs_lead` 相对强度先创新高。两种筛选只允许 `route=trend` 或 `all`，均以趋势池为范围，可叠加代码、行业和概念筛选。先筛选，再按页读取。
- 先核对 `meta.day`、`source_id`、`selection_revision`、`meta.context.revision` 和 `meta.context.ready`。证据不可用时原榜仍可查，显式要求按不可用证据过滤可能收到 422。单条记录中的未知值为 `null`，过滤只保留明确为真的记录，空结果不能证明其他股票一定不满足。
- `early.on_turn`、`early.recorded`、`early.day` 和 `early.state` 表示是否刚转强、是否提前出现、首次记录日期与当时市况。非转强周不判定提前记录。`reentry.seen` 为真时参考 `prior_day`、`first_observed_break`、`break_close`、`break_ma10` 和 `current_day`。缺周时 `complete=false`，只能确定首次可见的失守。`existing_return_watch` 是旧版独立观察条件。
- `industry.above_ma10 / industry.valid_peers` 与 `industry.market_share` 均为小数比例，`stronger` 只在有效同行足够时判断。`rs_lead.day` 严格早于观察周。`meta.context.watch_only=true`，请勿据此更改交易建议。[完整定义](weekly-desk.md#找到精选之外的趋势股)

```bash
base="${TSP_BASE}/api/extensions/research.weekly-desk/v1"
curl -fsS -G -H "Authorization: Bearer $TSP_TOKEN" "$base/candidates" \
  --data-urlencode 'as_of=2025-06-27' --data-urlencode 'route=trend' \
  --data-urlencode 'outside_picks=true' --data-urlencode 'evidence=early' \
  --data-urlencode 'q=源杰科技'
curl -fsS -H "Authorization: Bearer $TSP_TOKEN" \
  "$base/profile?as_of=2026-04-10&symbol=300604.SZ&include_context=true&include_history=false"
```

### 用 HTTP 取完整候选并按代码复核

```bash
base="${TSP_BASE}/api/extensions/research.weekly-desk/v1"
curl -fsS -G -H "Authorization: Bearer $TSP_TOKEN" "$base/candidates" \
  --data-urlencode 'as_of=2025-09-12' --data-urlencode 'route=trend' \
  --data-urlencode 'concept=存储芯片' --data-urlencode 'size=50'
curl -fsS -H "Authorization: Bearer $TSP_TOKEN" \
  "$base/profile?symbol=001309.SZ&as_of=2025-12-26&weeks=13"
```

### 日期、数据版本与历史解释

- 以北京时间周五 16 点为界。未指定时取最新完整周，指定日期会向前归到已完成周五。响应 `meta.as_of` 是该截止周五，`meta.day` 是真实行情日，短周可能早于周五。周中查询请勿把上周信号写成当日盘中信号。
- 每次先核对 `meta.schema=weekly-desk.v1`、扩展 `version`、`rule`、`day`、市场截面 `source_id` 和 P0 清单 `p0_sha256`。同一次研究的同周数据须一致。可用时保留 `selection_revision`、`rotation_revision` 和 `windows`。跨版本应整批重查。行情修订可能改变重建结果。
- `meta.coverage` 给出股票池数量、可用 13 周样本数及概念快照日 `concept_day`。无历史概念时标签为 null，不用今天的标签补历史。标签只能提示研究方向。若 `name_history=true`，优先按 P0 更名生效日和公告日确定简称，缺记录时回退到行业成分表。用代码识别证券，ST 以当日 P0 标记为准。背离、行业覆盖分别看 `lead_available` 和 `rotation_available`。
- `close` 和技术均线采用前复权，`raw_close`、仓位估值与股数使用未复权价。周线 `volume` 单位手，`amount` 单位元，`vol` 为日均量比。涨幅、仓位和回撤用小数，RPS 用 0–100。缺周、缺交易日看 `missing_weeks`、`missing_sessions`。缺价和缺均线不能当成确认安全。加速周的 `guard` 包含截至本次查询日的后续路径，历史决策必须按当时的截止日重新查询。
- `history` 默认按现有数据重建。核实当年真实发布名单须明确选 `archive`，结合 `summary.unavailable_weeks` 与 `conflict_weeks`。查询不会补写历史名单。`summary` 是未过滤整池统计，`total` 与 `rows` 才反映检索条件。26 周窗口内先涨 50%、先跌 20%、均未触及、观察未完成分别记为 before、risk、neither、pending。详见[研究口径](weekly-swing.md)。

## 可选的仓位试算

下面仅为虚拟账户。生产调用应先查 `profile`，回传该周 `meta.source_id` 以拒绝期间变化的报价。示例用 `jq` 提取摘要。

```bash
source_id=$(curl -fsS -H "Authorization: Bearer $TSP_TOKEN" \
  "$base/profile?symbol=001309.SZ&as_of=2025-12-26&weeks=1&include_history=false" | jq -er .meta.source_id)
curl -fsS -H "Authorization: Bearer $TSP_TOKEN" -H 'Content-Type: application/json' \
  "$base/advice?as_of=2025-12-26" --data-binary @- <<JSON
{
  "account_day":"2025-12-26", "source_id":"$source_id",
  "verified":true, "locked":false, "assets":420000, "cash":396100, "peak":420000,
  "positions":[{"symbol":"001309.SZ","qty":100,"cost":20000,"cycle":false}],
  "watch":["001309.SZ"], "rules":{"allowAdd":true,"stockCap":0.30,"slots":2}
}
JSON
```

- `account_day` 必须等于实际交易日 `meta.day`。仅在用户确认口径或明确使用虚拟数据后传 `verified=true`。缺失真实持仓、未复权估值或剔除出入金后的峰值时停止。现金加全部持仓市值必须等于总资产，单位元。空仓传 `positions=[]`。持仓和关注各限 100 条，分别去重。
- `qty` 为股数，`cost` 为当前持仓总成本，缺失则禁止追加。周期仓传 `cycle=true`。先复核已有持仓，再按 `watch` 顺序分配，卖出前不预支现金或空位。`target` 是建议总股数，`delta` 是增减量，`target_weight` 是目标占比。
- 默认最多 2 只，首次 20%、单股 30%、总仓 80%、过渡试仓 10%、追加 10% 且默认关闭。回撤 30% 暂停新增、40% 锁定。调用方自行保存并回传 `budget.lock` 至下次的 `locked`。交易规则的完整字段与范围见开放契约的 `Rules`，比例按 0.01 步长，窗口用整周。浏览器保存的个性化参数不会自动传给 Agent，需显式传入对应 `rules`，返回值包含合并后的默认值。核对同一账户、同周和同一组规则后再对比结果。
- 页面在确认账户后把必要的持仓、总成本、资金、星标、规则和报价版本发给自己的工作台。试算服务不保存这些请求，不读取券商、登记或模拟盘，不接收备注。外部 Agent 及代理可能另有日志，勿向不受信任的服务提供真实资产。结果只供下一交易日开盘复核，无法保证成交价或实际回撤。

## 排错

| 现象 | 处理 |
|---|---|
| 工具缺失或 404 | 核对 MCP 版本、环境变量、已启用扩展和 Tier A 路径。如果路径存在，检查代码是否属于当周股票池，概念名是否完整。 |
| 401 / 403 | 检查令牌是否有效、授权项和网络门禁。仅声明 `TSP_SCOPES` 不会授权。 |
| 409 | 行情、归档、日期或输入版本冲突。重新查同一周并核对账户，别沿用旧试算。 |
| 422 | 检查参数、估值、历史长度和 P0 覆盖。不要把缺数当成零候选。 |
| 429 / 503 | 降低并发、稍后重试，或检查扩展是否完成启动。 |

桥接层沿用现有 MCP 文本返回格式。成功时解析 JSON，遇到 `HTTP 4xx`、`HTTP 5xx` 或连接错误文本就停止本次分析，保留错误原因。

## 突破前的任务

2.3 的「突破前观察」使用独立的 `weekly-desk.lead.v1`。先看 `mode` 和 `benchmark`，个股底背离用中证全指，行业用当周股票池归一价格中位数。对照 `observation` 中的两次低点日期、低点股价与相对强度变化、行业成交占比、超额变化及 `gap`。同日找涨幅和距离前高相似的反例。`avg_amount4` 是个股近四周周均成交额，单位元。缺失不等于零。不要把这份任务当成已触发的集中事件或可导入的研究清单。

复核时另开当周的「四周突破」或「十三周结果」，用原名单核对后续。避免把后验结果混入原时点结论。任务不含持仓、交易指令或外部服务凭据。

## 如何复核 2.4 的公开形态

个股提前观察的 `observation.phase_v1` 只含当时已知事实。用 `day` 核对任务日期，分别比较 `close` 与 `c4`、`h4`。要求研究者解释前期涨幅、已确认的峰谷和量价证据，提出反证及下一次复核条件。不要把盘中越线当作周收确认。历史名单中的 `track_v1` 不进这份任务。

集中事件的 `weekly-desk.task.v1` 允许对照两天。原成员的 `phase_v1` 属于事件日，`latest.phase_v1` 和新增成员的形态属于观察日。两处只保留所选路线的分位。无字段、空值或日期不匹配时不得从其他日期补齐。既有任务仍可读取。

## 补充行情与财务数据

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

在仓库根目录运行以下离线契约测试。第一条核对真实网关、试算和开放清单。后两条用锁定的 MCP 依赖，模拟 HTTP 校验四个通用工具和八个周线工具的路径、参数、请求体和权限。实际接入请再运行本文开头的 weekly_smoke.py。

```bash
PYTHONPATH=.:backend:scripts backend/.venv/bin/python -m pytest -q examples/weekly_desk/test_agent_contract.py examples/weekly_desk/test_weekly_api.py
uv --directory mcp-server sync --frozen --no-install-project
uv --directory mcp-server run --no-sync python ../examples/weekly_desk/test_agent_contract.py
```
