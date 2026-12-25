# Worthline

在 Windows 本机按原币余额或持仓数量管理个人资产和负债，以人民币查看净资产、自由现金和未来收支。平时更新账户，月末集中对账。

[使用说明](docs/使用说明.md) · [启动与升级](docs/使用说明.md#启动与升级) · [专项资产](docs/使用说明.md#专项资产) · [Crypto](docs/使用说明.md#crypto) · [AI 分析](docs/使用说明.md#ai-分析) · [备份与恢复](docs/使用说明.md#备份与恢复) · [Excel 回填](docs/使用说明.md#excel-回填)

| 手上的版本 | 启动和更新 |
| --- | --- |
| 已配置的项目目录 | 双击根目录的 `Worthline启动器.exe`。更新同目录源码后重新启动，程序按需构建。 |
| Windows 便携包 | 解压到独立目录，按包内 `RELEASE.md` 启动或升级。 |
| 刚下载的源码 | 先完成[本地开发](#本地开发)配置，需要双击启动时再安装[项目启动器](#项目启动器)。 |

只把源码、测试和文档存入 Git。账本、备份、凭证、实填表格、密钥、AI 配置、个人分析报告和构建产物留在本机。

登录后展开侧栏「设置」，可进入「数据与行情」「管理账本」「配色」和「使用说明」。开启 AI 分析前请核对服务与发送范围，比例也会透露财务结构。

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

- 启动器只检查同目录的本地文件，含未提交的源码、帮助和依赖锁文件。它不会拉取远端或切换分支。更新依赖可能访问包仓库，请使用可信源码。
- 文件未变时复用缓存，有变化时在 `.local/launcher` 构建并校验。构建失败可选上次成功的版本，日志在该目录的 `build.log` 和 `error.log`。
- 只构建不启动可运行 `.\.local\launcher\python\python.exe -I -B tools\project_launcher.py --build-only`。

## 测试与打包

### 离线检查

在新的 PowerShell 窗口中运行。测试使用临时模拟账本，AI 请求由本机模拟服务处理。浏览器默认使用 Chrome 或 Edge，也可通过 `CHROME_PATH` 指定。

```powershell
.\.venv\Scripts\ruff.exe check worthline tests tools
.\.venv\Scripts\ruff.exe format --check worthline tests tools
.\.venv\Scripts\python.exe -m pytest -q --basetemp "tmp/pytest-$([guid]::NewGuid().ToString('N'))" --cov=worthline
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
- 校验会检查文件、版本与 SHA-256。加 `--browser` 还会用解压后的命令行版复测，并生成演示预览。压缩包、摘要和预览都在 `release/`。
- 对外发布前请在另一台 Windows 设备上用测试副本核对恢复、最近月报和附件。本项目尚未做独立安全审计。

## 维护索引

| 内容 | 实现与验收 |
| --- | --- |
| 账本、估值与账户编辑 | [账本归属](worthline/books.py)、[余额和估值](worthline/ledger.py)、[账户编辑](ui/AccountEditor.tsx) · [多窗口和历史数据测试](browser-tests/reliability.spec.ts) |
| 专项与 Crypto | [专项设置](worthline/specials.py)、[交易核算](worthline/crypto_ledger.py)、[表格映射](worthline/crypto_table.py) · [核算测试](tests/test_crypto.py)、[专项操作测试](browser-tests/specials.spec.ts) |
| 盘点、收支与分析 | [月度对账](worthline/checklist.py)、[报表和现金预测](worthline/reports.py)、[资产分析](worthline/insights.py) · [计算测试](tests/test_insights.py) |
| 用户、存储及导入 | [会话](worthline/runtime.py)、[加密存储](worthline/store.py)、[表格导入](worthline/migration.py)、[运行所需的旧表坐标](docs/legacy-cells.csv) · [恢复测试](tests/test_login.py) |
| 可选 AI 分析 | [综合汇总](worthline/ai_analysis.py)、[请求与会话](worthline/ai_session.py)、[服务适配](worthline/ai_provider.py)、[本机配置](worthline/ai_settings.py) · [数据范围测试](tests/test_ai.py) |
| 报告与定位 | [报告存储](worthline/ai_reports.py)、[历史报告](ui/AIHistory.tsx)、[明细来源](ui/reportSources.ts) · [加密与恢复](tests/test_ai_reports.py)、[生成与删除](browser-tests/ai.spec.ts)、[定位测试](browser-tests/lookup.spec.ts) |
| 导航与页面布局 | [侧栏](ui/SidePanel.tsx)、[页面布局](ui/PageLayout.tsx)、[金额显示](ui/amounts.ts) · [界面与数字测试](browser-tests/clarity.spec.ts)、[拖拽测试](browser-tests/layout.spec.ts) |
| 文档 | [使用说明](docs/使用说明.md) 是用户文档的唯一来源。[前端构建](vite.config.ts) 提取三级标题下的首段作为帮助，[打包脚本](tools/release_files.py) 提取「启动与升级」生成 `RELEASE.md`，全文生成 `使用说明.txt`。[文档测试](tests/test_documents.py) 校验版本、链接与提示。 |

[原始设计存档](docs/Worthline-v1.0.html) 保留早期规划、旧表迁移说明和 T01–T24 验收样例。v1.0 是规划编号。当前操作以使用说明为准，验收以 [Python 测试](tests/)和[浏览器测试](browser-tests/)为准。
