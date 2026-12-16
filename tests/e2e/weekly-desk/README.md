# 周线观察台浏览器验收

5.12 的 `lifecycle.spec.js` 核对四周去重的保留席位、单股公开包白名单、回放截止日和二十周线重算。另查模拟路径与名额，持仓测试涉及股数折算。多日期图标在宿主中用 `frontend/src/extensions/stockChart.test.tsx` 验证同周合并和未来过滤。扩展及宿主前端同时变更时先重新构建前端。

5.11 的 `workbench.spec.js` 覆盖默认优先十只、关注合并、过滤与排序、键盘切股、跨视口、清仓补记和移出后恢复。全套测试保留前面场景写入的演示长期组，因此分别核对合并后的唯一性、单独的星标数和旧仓数。旧的分类和主题检查会主动选取原五只观察。研究中心新增四种入口的账本切换测试。

5.10 新增 `upgrade.spec.js` 和 `portfolio.spec.js`。前者覆盖十只与前百分页、历史返回、三组账户生成、回补复核和前瞻隔离。后者覆盖仓位类型、缺资金、压力临界点、清除、锁定和历史周。夹具还在私有临时目录生成合成交易日历、原价、限价、空停牌和退市表，不访问线上账户或行情。

从仓库根目录运行。Python 3.12 环境沿用后端锁文件，前端沿用 pnpm。Playwright 单独锁在这个目录，不把浏览器依赖打进宿主或扩展。

```bash
uv sync --project backend --extra dev --frozen --python 3.12
pnpm --dir frontend install --frozen-lockfile
pnpm --dir frontend build
npm ci --prefix tests/e2e/weekly-desk --ignore-scripts
(cd tests/e2e/weekly-desk && npx --no-install playwright install --with-deps --only-shell chromium)
uv run --project backend --no-sync python tests/e2e/weekly-desk/run.py
```

CI 前端任务固定使用 Ubuntu 24.04。升级 Playwright 或运行器时，先验证对应系统的依赖和浏览器安装。Linux 的系统依赖安装可能需要管理员权限。中文截图请安装 Noto Sans CJK。已有兼容 Chromium 可在最后一条命令前设置 `CHROMIUM_PATH` 为浏览器绝对路径。只复现一个场景时，在命令末尾传入 `holdings.spec.js` 等文件名。交付前仍需运行整套。

## 实际执行路径

1. [启动器](run.py)为本次进程创建临时数据目录，隔离环境文件，过滤继承的凭据，限制宿主联网。用[行情生成器](market.py)写入 100 个模拟代码、86 周合成日线、指数及行业成分，交易日按最近完成周相对生成。仅用于界面和契约验收，不代表真实市场或回测证据。
2. 按仓库源码构建 ZIP，交给 ExtensionPackageStore 检查、安装。真实宿主启动时读取这个版本，使用 frontend/dist 提供页面。浏览器时间固定在该周五收盘后，生产的选股、持仓、图表和试算接口照常工作。三日一周的合成日历可能触发宿主的市场完整性提示。完整归档和真实外部数据源需另验。
3. 在随机的回环地址打开 `/weekly-desk`。套件没有用户指定服务器或账户的入口。校验测试实例标识、初始空仓后再操作。每个用例使用独立浏览器上下文，串行访问临时宿主。失败也清理测试批次，结束时停止服务并回收数据目录。
4. [主题](theme.spec.js)检查字体继承、真实主题按钮、四类标签及启动预警、透明背景对比度和三行文字留白。[布局](responsive.spec.js)检查 320、390、768、940、1280 像素视口，桌面基线 1600。等每一行缩略图都加载后测量图文相交及横向溢出。
5. [导航](navigation.spec.js)覆盖搜索、排序、行业、翻页、分项、跨栏目返回，以及个人偏好保存、重载、原榜与恢复推荐。[图表](charts.spec.js)从首页和往期进入主图，检查日周月切换、历史、对数、回放数据截止、退出清理、方向键、Esc 和原行定位。[持仓](holdings.spec.js)走完无资金、只填总资产、完整试算、分批登记、修改、取消删除、确认删除、关联提醒、重载与空仓。
6. [个股诊断](diagnosis.spec.js)从榜外检索到同股记录、公开文件隔离、长期观察、粘贴和文件导入、返回与历史回看。使用独立临时宿主和模拟自选分组。
7. 失败先查看 test-results 中对应场景的截图、错误上下文和 trace.zip。可在本目录执行 `npx --no-install playwright show-trace <轨迹路径>`。成功后测试目录中还会留下实际安装的扩展 ZIP。成功截图也要打开检查。自动几何检查只覆盖约定的区域，不判定主观审美、投资结论正确性或所有无障碍要求。

## CI 与维护

[CI](../../../.github/workflows/ci.yml)在 main 的推送及目标为 main 的拉取请求触发，在前端生产构建后运行。截图和失败轨迹作为 weekly-desk-browser 保存 7 天。test-results 是可清理的输出，不放源码或真实账户资料。不得上传临时数据库、密钥或运行目录。

新增用例优先使用可访问名称、稳定数据属性和真实页面结果，避免固定等待和依赖旧截图。覆盖一个成功路径及一个容易误判的反例。需要不同市场条件时扩展合成行情，不通过伪造成功接口、关闭检查或自动重试掩盖失败。DOM 行为和交易边界测试仍由[专项检查](../../../scripts/lint_weekly_desk.py)负责。
