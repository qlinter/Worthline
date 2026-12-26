# Worthline

v0.1.0 · Windows x64 · 本机个人资产管理

按原币余额或持仓数量记账，以人民币查看净资产、自由现金和收支预测。月末集中对账，保留可追溯的报表版本。Crypto 专项单独按美元核算交易，持仓不会重复计入净资产。

## 从这里开始

- **已配置的项目目录**　双击根目录的 `Worthline启动器.exe` 打开独立窗口。同步源码后重新启动即可。按住 Shift 再双击可用浏览器模式。
- **Windows 便携包**　解压后按包内 `RELEASE.md` 启动。升级前先[创建并验证备份](docs/使用说明.md#备份与恢复)。
- **新下载的源码**　按[本地开发](#本地开发)配置，按需安装[项目启动器](#项目启动器)。

[完整使用说明](docs/使用说明.md) · [首次使用](docs/使用说明.md#第一次使用) · [Excel 回填](docs/使用说明.md#excel-回填) · [专项资产](docs/使用说明.md#专项资产) · [Crypto 交易导入](docs/使用说明.md#导入-crypto-交易表) · [稳定币估算](docs/使用说明.md#稳定币估算) · [月度对账](docs/使用说明.md#月度对账) · [AI 分析](docs/使用说明.md#ai-分析)

账本、凭证、备份、实填表格、密钥、分析报告与构建产物留在本机，勿提交到 Git。AI 分析默认仅比例，最多含最近 6 份月报。可不含月报或单次选至多 12 份。每次先在本机预览[发送范围](docs/使用说明.md#仅比例与金额的区别)，再单独确认。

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

向 `main` 推送或发起合并请求时，[GitHub Actions](.github/workflows/checks.yml) 在 Windows 上按锁文件安装依赖，检查代码、构建页面、编译并检查桌面组件，用模拟账本运行后台与浏览器测试。该流程不调用真实行情或 AI 服务，也不发布构建产物。

在新的 PowerShell 窗口中运行。测试使用临时模拟账本，AI 请求由本机模拟服务处理。浏览器默认使用 Chrome 或 Edge，也可通过 `CHROME_PATH` 指定。

```powershell
.\.venv\Scripts\ruff.exe check worthline tests tools
.\.venv\Scripts\ruff.exe format --check worthline tests tools
.\.venv\Scripts\python.exe -m pytest -q --cov=worthline
npm.cmd run format:check
npm.cmd run build
npm.cmd run e2e
```

真实行情测试需在单独的终端设置 `$env:WL_E2E_LIVE = "1"` 后运行 `npm.cmd run e2e`。它仅请求公开品种，不属于默认测试。

### Windows 便携包

```powershell
.\.venv\Scripts\python.exe tools/build_windows.py --both
.\.venv\Scripts\python.exe tools/verify_release.py --both --browser
```

- `--both` 构建并校验两个版本。仅构建图形版用 `--launcher`，需要 Tkinter。省略这两个选项时只处理命令行版。
- 在有图形桌面和 WebView2 Runtime 的电脑上，校验命令可加 `--window`。它会用临时账本和独立缓存打开图形版，确认登录页就绪后退出。若无法启动 WebView2，本项会报错，不会自动切换浏览器。
- 校验会检查文件、版本与 SHA-256。便携包在 `RELEASE.md` 中列出发布日期、源码提交和构建号。来源取自构建时写入程序的提交号，工作区有修改时一并标注。加 `--browser` 还会用解压后的命令行版复测，并生成演示预览。压缩包、摘要和预览都在 `release/`。
- 对外发布前请在另一台 Windows 设备上用测试副本核对恢复、最近月报和附件。本项目尚未做独立安全审计。

## 维护索引

| 工作内容 | 主要入口 |
| --- | --- |
| Windows 桌面 | [项目启动器](tools/project_launcher.py) · [应用启动](worthline/launcher.py) · [窗口通信](worthline/desktop.py) · [WebView2 窗口](tools/DesktopWindow.cs) · [构建依赖](tools/build_webview.py) |
| 账本与账户 | [账本归属](worthline/books.py) · [计算规则](worthline/accounts.py) · [余额与估值](worthline/ledger.py) · [账户编辑](ui/AccountEditor.tsx) |
| 专项与交易 | [专项设置](worthline/specials.py) · [美元核算](worthline/crypto_ledger.py) · [交易表映射](worthline/crypto_table.py) · [持仓与交易](ui/CryptoInvestment.tsx) |
| 导入与存储 | [表格读取](worthline/sheets.py) · [账户导入](worthline/migration.py) · [旧表坐标](docs/legacy-cells.csv) · [会话](worthline/runtime.py) · [加密存储](worthline/store.py) |
| 盘点与分析 | [月度对账](worthline/checklist.py) · [报表与现金预测](worthline/reports.py) · [资产分析](worthline/insights.py) · [报表筛选与趋势](ui/reports.ts) |
| AI 分析 | [汇总范围](worthline/ai_analysis.py) · [服务适配](worthline/ai_provider.py) · [报告保存](worthline/ai_reports.py) · [明细定位](ui/reportSources.ts) |
| 页面与显示 | [导航](ui/pages.ts) · [布局](ui/PageLayout.tsx) · [金额](ui/amounts.ts) · [图表](ui/Charts.tsx) |

**用户文档只维护[使用说明](docs/使用说明.md)。** [应用帮助](vite.config.ts)取各三级标题的首段，[便携包](tools/release_files.py)用「启动与升级」生成 `RELEASE.md`，全文生成 `使用说明.txt`。[文档测试](tests/test_documents.py)校验版本、链接和规则提示。

[原始设计存档](docs/archive/Worthline-v1.0.html)保留早期规划、迁移依据和 T01–T24 样例。v1.0 是规划编号。当前验收范围见 [Python 测试](tests/)和[浏览器测试](browser-tests/)。
