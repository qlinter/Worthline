# Worthline

v0.1.1 · Windows x64 · 本机个人资产管理

按原币余额或数量记账，查看人民币净资产、自由现金和收支预测，月底核对并保存月报。Crypto 组合单独按美元核算，交易记录不会重复计入净资产。

[中文手册](docs/使用说明.md) · [English guide](docs/UserGuide.md) · [启动与升级](docs/使用说明.md#启动与升级) · [备份与恢复](docs/使用说明.md#备份与恢复)

v0.1.1 支持[中英文切换](docs/使用说明.md#语言与显示)、[新增法币与代币](docs/使用说明.md#币种管理)、[结构与风险](docs/使用说明.md#结构与风险)、[情景模拟](docs/使用说明.md#情景模拟)及[配置变化与归因](docs/使用说明.md#历史分析)。

## 从这里开始

| 使用方式 | 如何开始 |
| --- | --- |
| 已配置的项目目录 | 双击根目录的 `Worthline启动器.exe`。同步源码后保存编辑、退出并重新启动。 |
| Windows 便携包 | 从[正式发布页](https://github.com/qlinter/Worthline/releases/latest)下载 `Worthline-Desktop` 开头的 ZIP，解压后按包内 `RELEASE.md` 启动。升级前请创建并验证备份。 |
| 新下载的源码 | 按[本地开发](#本地开发)配置。需要桌面窗口时安装[项目启动器](#项目启动器)。 |

[首次使用](docs/使用说明.md#第一次使用) · [Excel 回填](docs/使用说明.md#excel-回填) · [导入 Crypto 交易](docs/使用说明.md#导入-crypto-交易表) · [月度对账](docs/使用说明.md#月度对账) · [AI 分析](docs/使用说明.md#ai-分析)

个人账本、凭证、备份、实填表格、密钥、分析报告和构建产物请留在本机。AI 分析默认仅用比例，每次先在本机核对[发送范围](docs/使用说明.md#仅比例与金额的区别)，确认后才发送。

## 本地开发

在项目根目录打开 PowerShell，准备 Python 3.13、uv、Node.js 22.12+ 和 npm。以下命令按锁文件安装依赖，在单独目录启动离线服务。

```powershell
uv sync --frozen --python 3.13
npm.cmd ci
npm.cmd run build
.\.venv\Scripts\python.exe -m worthline --data .\.local\development --no-browser --offline
```

打开 `http://127.0.0.1:8765`。调试前端时给服务命令加 `--dev`，另开终端运行 `npm.cmd run dev`，访问 `http://127.0.0.1:5173`。

### 项目启动器

只需安装一次。首次安装需要 uv 托管的 Python 3.13 和 Windows .NET Framework 4 编译器。装好上述依赖，运行 `.\.venv\Scripts\python.exe tools\setup_project_launcher.py`。已有启动器可跳过。

图形版复用系统的 [WebView2 Runtime](https://learn.microsoft.com/zh-cn/microsoft-edge/webview2/concepts/distribution)。首次构建会从 NuGet 下载指定版本的 Microsoft.Web.WebView2 SDK，核对 SHA-256 后缓存在 `.local/launcher/sdk`。后续可复用。程序仅打包窗口及所需组件，窗口无法初始化时自动使用默认浏览器。

- 启动器只检查同目录的本地文件，含未提交的源码、帮助和依赖锁文件。它不会拉取远端或切换分支。更新依赖可能访问包仓库，请使用可信源码。
- 正式程序的输入未变时复用缓存，变更时在 `.local/launcher` 构建并校验。仅改测试或 Playwright 配置不会重建。构建失败可选上次成功的版本，日志在该目录的 `build.log` 和 `error.log`。
- 只构建不启动可运行 `.\.local\launcher\python\python.exe -I -B tools\project_launcher.py --build-only`。

## 测试与打包

### 离线检查

[GitHub Actions](.github/workflows/checks.yml) 在推送到 `main` 或发起合并请求时执行 Windows 检查，包含桌面组件，不发布构建产物。以下本地命令使用模拟账本和模拟 AI 服务。浏览器默认用 Chrome 或 Edge，可用 `CHROME_PATH` 指定。

```powershell
.\.venv\Scripts\ruff.exe check worthline tests tools
.\.venv\Scripts\ruff.exe format --check worthline tests tools
.\.venv\Scripts\python.exe -m pytest -q --cov=worthline
npm.cmd run format:check
npm.cmd run build
npm.cmd run e2e
```

浏览器测试结束后会清理本轮临时账本。单独测试公开行情时，在新终端设置 `$env:WL_E2E_LIVE = "1"` 再运行 `npm.cmd run e2e`。

### Windows 便携包

```powershell
.\.venv\Scripts\python.exe tools/build_windows.py --both
.\.venv\Scripts\python.exe tools/verify_release.py --both --browser
```

- `--both` 构建并校验两个版本。仅构建图形版用 `--launcher`，需要 Tkinter。省略这两个选项时只处理命令行版。
- 在有图形桌面和 WebView2 Runtime 的电脑上，校验命令可加 `--window`。它会用临时账本和独立缓存打开图形版，确认登录页就绪后退出。若无法启动 WebView2，本项会报错，不会自动切换浏览器。
- 校验会检查文件、版本与 SHA-256。便携包在 `RELEASE.md` 中列出发布日期、源码提交和构建号。来源取自构建时写入程序的提交号，工作区有修改时一并标注。加 `--browser` 还会用解压后的命令行版复测，并生成演示预览。压缩包、摘要和预览都在 `release/`。发布时上传两个带版本号的 ZIP 和对应的 `SHA256SUMS-launcher.txt`（桌面版）、`SHA256SUMS.txt`（命令行版）。
- 对外发布前请在另一台 Windows 设备上用测试副本核对恢复、最近月报和附件。本项目尚未做独立安全审计。

## 维护索引

| 工作内容 | 主要入口 |
| --- | --- |
| Windows 桌面 | [项目启动器](tools/project_launcher.py) · [应用启动](worthline/launcher.py) · [窗口通信](worthline/desktop.py) · [WebView2 窗口](tools/DesktopWindow.cs) · [构建依赖](tools/build_webview.py) |
| 账本与账户 | [账本归属](worthline/books.py) · [计算规则](worthline/accounts.py) · [余额与估值](worthline/ledger.py) · [账户编辑](ui/AccountEditor.tsx) |
| 币种与行情 | [币种目录](worthline/currencies.py) · [币种管理](ui/CurrencyManager.tsx) · [行情源](worthline/markets.py) · [报价与折算](worthline/pricing.py) |
| 专项与交易 | [专项设置](worthline/specials.py) · [美元核算](worthline/crypto_ledger.py) · [资金加权收益率](worthline/performance.py) · [交易表映射](worthline/crypto_table.py) · [持仓与交易](ui/CryptoInvestment.tsx) |
| 导入与存储 | [表格读取](worthline/sheets.py) · [账户导入](worthline/migration.py) · [旧表坐标](docs/legacy-cells.csv) · [会话](worthline/runtime.py) · [加密存储](worthline/store.py) |
| 盘点与分析 | [月度对账](worthline/checklist.py) · [报表与现金预测](worthline/reports.py) · [资产分析](worthline/insights.py) · [报表筛选与趋势](ui/reports.ts) |
| 风险与趋势 | [结构与风险](worthline/risk.py) · [情景模拟](worthline/scenarios.py) · [历史分析](worthline/timeline.py) · [配置变化](ui/HistoryTrends.tsx) |
| AI 分析 | [汇总范围](worthline/ai_analysis.py) · [服务适配](worthline/ai_provider.py) · [报告保存](worthline/ai_reports.py) · [明细定位](ui/reportSources.ts) |
| 语言 | [语言切换](ui/i18n.ts) · [英文界面](ui/english.ts) · [内置名称](ui/displayLabels.ts) · [服务提示](worthline/messages.py) · [表格字段](worthline/sheet_labels.py) |
| 页面与显示 | [导航](ui/pages.ts) · [布局](ui/PageLayout.tsx) · [显示偏好](ui/preferences.ts) · [金额](ui/amounts.ts) · [图表](ui/Charts.tsx) |

只维护两份手册。[应用帮助](vite.config.ts)读取每个三级标题后的首段，[打包工具](tools/release_files.py)从两份手册提取启动与升级说明生成 `RELEASE.md`，并附上完整手册。[文档测试](tests/test_documents.py)检查版本、双语章节、链接和规则提示。

[早期设计与迁移样例 T01–T24](https://github.com/qlinter/Worthline/blob/v0.1.0/docs/archive/Worthline-v1.0.html)保留在 v0.1.0 标签中。当前行为见 [Python 测试](tests/)和[浏览器测试](browser-tests/)。
