# Worthline · v0.1.0

Windows 本机运行的个人财务管理工具。你按日期填写账户余额或持仓数量，Worthline 查询公开汇率与数字资产价格，按人民币重估，保存每一次确认的盘点。

**从这里开始**　[使用说明](docs/使用说明.md) · [左侧功能栏](docs/使用说明.md#左侧功能栏) · [本地开发](#本地开发) · [测试与打包](#测试与打包) · [版本范围与验证记录](docs/RELEASE.md)

1. 双击项目文件夹里的 `Worthline启动器.exe`，浏览器会自动打开。再次双击可重新打开网页。要结束服务，从任务栏打开启动器，点「退出程序」。命令行版 `Worthline.exe` 仍可单独使用，两版共用默认账库。
2. 创建口令后，左上角可切换「个人」「教育基金」「合并」。同一笔持仓在「合并」中只计一次。可先选「体验演示账本」，对照[左侧功能栏说明](docs/使用说明.md#左侧功能栏)逐项体验。演示数据独立保存在内存中。
3. 手动添加账户，或在「数据与行情 → 数据管理 → 导入表格」下载原科目空白表或精简模板，核对单位并填 D 列，再从同一入口导入。原始工作簿不会自动读取。
4. 在「数据与行情 → 行情中心」查看 5 种外汇、10 种数字资产的来源和时效。在「盘点与分析 → 财务盘点」确认首份基准后，导出并验证一份独立加密备份。

日常用「账户与资产 → 更新余额」填当日全额，无需补齐流水。信用卡、借款、应付填未偿金额的正数。「专项资产 → 球星卡账户」手动登记 Card Vault 总估值。专项账户估值按所属账本计入总资产。「盘点与分析 → 重大资产变动」按账本、期间和类型独立统计，不改余额与报表。旧版已入账流水继续保留。

每月从「财务总览 → 月度核对清单」一次核对所有账户，支持整列粘贴、暂存和分批提交。总览同时显示独立备份生成与成功验证距今多久。「数据与行情 → 数据管理 → 独立备份」可导出和验证副本。详见[月度资产核对清单](docs/使用说明.md#月度资产核对清单)和[独立备份提醒](docs/使用说明.md#独立备份提醒)。

「专项资产 → 球星卡预算与消费」按月填人民币预算和已消费总额，随时用新总额替换旧数。各月超支分别累加，抵扣节余后的净额另列。记录随加密账库备份，单独导出，不改变账户、估值、负债或报表。详见[预算与消费说明](docs/使用说明.md#球星卡预算与消费)。

数据默认保存在 `%LOCALAPPDATA%\Worthline`。应用只监听本机，默认不使用云账户，不同步银行、券商或钱包余额。行情请求只携带固定公开品种和查询参数。备份、实填表格、口令和行情密钥请单独保管，勿放入源码目录。发布包为本机生成的未签名便携版。

在「盘点与分析 → 资产分析」按机构、地区、托管方式、币种、流动性与用途查看分布。数字资产支持总估值或持币明细。默认使用当前行情，另有固定汇率对照和冻结版本可选。详见[资产分析](docs/使用说明.md#资产分析)。

「账户与资产」提供树状视图。月度清单支持对比上月末、按原币识别变化、带入独立变动记录。「专项资产」可以设置教育阶段目标并查看门店经营回报。累计金额直接覆盖，无需逐笔登记。

## 本地开发

使用 Python 3.13、uv、Node.js 22.12+ 和 npm。锁定依赖分别记录在 `uv.lock` 与 `package-lock.json`。在本项目根目录的 PowerShell 中执行。

```powershell
uv sync --frozen --python 3.13
npm.cmd ci
npm.cmd run build
.\.venv\Scripts\python.exe -m worthline --data .\.local\development --no-browser
```

打开 `http://127.0.0.1:8765`。只调界面时，可在服务命令末尾加 `--dev`，另开终端运行 `npm.cmd run dev`，访问 `http://127.0.0.1:5173`。使用 `--offline` 可禁用所有外部取价。调试请使用独立测试目录。

### 测试与打包

浏览器测试使用系统 Chrome / Edge，也可通过 `CHROME_PATH` 指定兼容浏览器。自动创建独立临时账本。常规测试离线执行，联网测试需要主动启用。

```powershell
.\.venv\Scripts\ruff.exe check worthline tests tools
.\.venv\Scripts\python.exe -m pytest -q --basetemp "tmp/pytest-$([guid]::NewGuid().ToString('N'))" --cov=worthline
npm.cmd run build
npm.cmd run e2e
.\.venv\Scripts\python.exe tools/build_windows.py
.\.venv\Scripts\python.exe tools/build_windows.py --launcher
.\.venv\Scripts\python.exe tools/verify_release.py --browser
$env:WL_E2E_EXE = "1"
npm.cmd run e2e
$env:WL_E2E_LIVE = "1"
npm.cmd run e2e
Remove-Item Env:\WL_E2E_LIVE
Remove-Item Env:\WL_E2E_EXE
```

默认的 Windows x64 构建会生成命令行版单文件应用、两份空白模板、第三方声明、压缩包和校验文件。使用 `--launcher` 单独构建图形启动器及配套压缩包，需要构建环境带有 Tkinter。两个版本均在 `release/` 中。联网验收会等待下一轮定时请求，并核对过去日期的报价。提供方限流或网络不可达时可在行情中心检查来源状态。

启动器、压缩包和预览文件只在本地生成，Git 不跟踪这些文件。更新启动器时，先在任务栏退出旧版，再将验证后的 `release/Worthline启动器.exe` 同步到项目文件夹内原有的启动器位置。账库保存在独立目录，无需随程序搬移。

### 项目结构

- `worthline/` 包含本机服务、加密存储、账户、报价、盘点、导入导出和演示数据。
- `ui/` 是 React 与 TypeScript 客户端。图表和字体样式本地加载。
- `tests/` 与 `browser-tests/` 使用合成数据复核计算、导入、恢复、界面和 PDF。
- `tools/` 负责 Windows 图标、依赖声明和发布文件组装。`release/` 存放可直接运行的交付物。
- 运行 `tools/verify_release.py --browser` 时，离线演示账本会生成独立的 `release/Worthline-preview.html` 和 `release/Worthline-preview.jpg`。预览包含创建账本和 9 个主页面，不读取正式账本。

## 设计与开发规划

[产品需求](docs/PRD.md) · [原开发规划](docs/DEVELOPMENT.md) · [迁移核对](docs/MIGRATION.md) · [24 项验收设计](docs/ACCEPTANCE.md) · [170 格结构索引](docs/legacy-cells.csv) · [离线阅读版](Worthline-v1.0.html)

原规划来自「闲话」的个人财务系统讨论、原设计方案及 Excel 映射清单。v1.0 是原规划基线。应用从 v0.1.0 起独立编号，实际行为以当前[使用说明](docs/使用说明.md)为准。
