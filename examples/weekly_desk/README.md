# 独立扩展 · 周线观察台

[使用与研究说明](../../docs/research/weekly-desk.md) ｜ [日线三库资源](library/README.md) ｜ [宿主安装契约](../../docs/extension-packages.md)

保持本目录可单独复制。运行时通过宿主管理的包和三库资源接入，无需合并主导航、路由、内置策略、数据仓库或账户代码。单独的 `weekly_desk.js` 仍可作为仅有自选和详情的轻量页面使用。轻量版与完整扩展的 ID、路径一致，只启用其中一个。

## 构建和验证

在 stock 根目录运行，使用安装了后端依赖的 Python 环境。脚本使用标准库组装前后端 ZIP，资源包则通过宿主的正式导入与导出生成。两包可分别升级。前端测试仅需 Node.js，页面运行不依赖 Node.js。

```bash
export PYTHONPATH=.:backend:scripts
PY=backend/.venv/bin/python
"$PY" examples/weekly_desk/build.py /tmp/weekly-desk-v2.1.zip
"$PY" examples/weekly_desk/library/build_library.py /tmp/weekly-resources.zip
"$PY" -m pytest -q examples/weekly_desk backend/tests/test_extension_packages.py backend/tests/test_ext_pages.py backend/tests/test_resource_bundle.py
node --test examples/weekly_desk/*.test.mjs
```

## 同步上游时检查什么

| 接入点 | 本目录责任 | 升级检查 |
| --- | --- | --- |
| `extension.yaml`、`build.py` | Extension API v1 和 Page Pack v1。组合四个 JS 文件，唯一主路由为 `/weekly-desk` | 在临时数据目录安装、重启，确认配套页可用且没有同 ID 扩展。先核对兼容范围，再提升包版本 |
| `backend/extension.py` | 通过 `ExtensionContext.data_dir` 只读日线分区、P0 对象和最新同花顺快照。扫描按列裁剪、按交易周聚合 | 先查分区路径和列名。日线需要 date、symbol、close、high、volume、raw_close，停牌末日不填价。P0 依赖 features、index_member_all 的两个分区。行情来源变动仅改读取函数 |
| `hub.js`、`discovery.js` | 用 `extensionRequest` 获取周线，用 `screenerStrategies` 与 `screenerRunPreset` 运行同日股票日线策略 | 核对返回日期、行结构、用户参数和候选数量上限。引擎报错或日期不一致时取消交集，保留原候选。点击「按同日运行」可能更新宿主已有同日选股缓存 |
| `weekly_desk.js` | `watchlistList`、`watchlistGroups`、分批日线、个股详情 `stock-preview.side-panels` 与 `openStockPreview` | 核对批量上限、日期窗口和插槽属性。只在批量接口不存在时退回单票读取。单票副面板单独按日期范围读取 |
| `holdings.js` | `lotsList`、`paperAccounts`、`paperOverview`，每次只展示一个来源 | 核对原价与复权、总资产与现金字段。使用示例账户覆盖缺报价、重复批次、切换账户与晚于周线日的买入。不得把账户内容写入市场归档 |
| `library/resources` | 宿主 DSL 因子、自定义信号、按历史窗口过滤的两条日线策略 | 从空目录预检导入，验证依赖、重复导入、冷缓存选股和个人修改冲突。重算后再比较选股结果 |

周线接口为 `GET /api/extensions/research.weekly-desk/discover?as_of=YYYY-MM-DD`，日期可省略。按 `columns` 展开 `rows`，依赖列名而非列号。返回实际交易日、数据来源、样本数、13 周收益中位数、可用周数和滞后天数。增加行业来源时只需适配成员表，保留证券代码、名称和三级行业字段。增加形态时让 `indicators` 返回一列布尔值，并在 `discoveryRules` 增加说明。日线策略只要符合宿主已发布的股票日线契约就可加入下拉框，无需改观察台。

2.1 增加[退出复核与重新入场观察](../../docs/research/weekly-risk.md)。风险函数位于 `backend/risk.py`，与独立账户回放共享。按需读取 `GET /api/extensions/research.weekly-desk/risk?symbol=001309.SZ`，可附加公开截面日期 `as_of`。接口最多取 156 个完整周和本周已收盘日，在每个加速日预计算后续路径至本次截面，供浏览器选择观察起点。该历史路径只用于展示，禁止将从未来收盘得到的日期或峰值写回加速周用于信号。触发日期和均线分别使用当时可见数据。批次日、成本、数量及模拟账户信息不传入该接口。持仓及行业视图共用 `risk.js`，一次只展开一只。

缓存只保存市场截面。浏览器合并同一日期的进行中请求，后端按数据目录、确认周、P0 清单和行情文件版本合并并发计算，进程内最多保留四份序列化结果。文件大小或修改时间、清单变化会使旧键失效。计算期间源数据变化时拒绝发布该次结果。没有持久化副本、迁移脚本、增量调度或额外 OSS 上传。行情同步和恢复沿用宿主流程，恢复后重新扫描。保持 P0 按摘要寻址的对象不可变，更换版本时原子切换清单。

发布前在宽屏和窄屏检查行业过滤、日期切换、策略失败、空持仓、数据不完整以及退出页面后清理。离线演示不能覆盖真实部署的登录状态、可选模块启停和数据同步进度。
