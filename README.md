# Worthline

在 Windows 本机按原币余额或持仓数量管理个人资产和负债，以人民币查看净资产、自由现金和未来收支。平时更新账户，月末集中对账。

[第一次使用](docs/使用说明.md#第一次使用) · [账本与专项](docs/使用说明.md#账本) · [计算规则](docs/使用说明.md#计算规则详解) · [资金安排](docs/使用说明.md#资金安排) · [月度对账](docs/使用说明.md#月度对账) · [AI 分析](docs/使用说明.md#ai-分析) · [Excel 回填](docs/使用说明.md#excel-回填) · [验证或恢复](docs/使用说明.md#验证或恢复)

| 手上的版本 | 启动和更新 |
| --- | --- |
| 已配置的项目目录 | 双击根目录的 `Worthline启动器.exe`。更新同目录源码后重新启动，程序按需构建。 |
| Windows 便携包 | 解压到独立目录，按下方步骤启动或升级。 |
| 刚下载的源码 | 先完成[本地开发](#本地开发)配置，需要双击启动时再安装[项目启动器](#项目启动器)。 |

只把源码、测试和文档存入 Git。账本、备份、凭证、实填表格、密钥、AI 配置、个人分析报告和构建产物留在本机。

## 版本说明

### 启动与升级

图形版双击 `Worthline启动器.exe`，关闭最后一个标签页后自动退出。命令行版运行 `Worthline.exe`，保留窗口，按 Ctrl+C 退出。便携包未签名。

1. 保存编辑，为每位用户分别创建并验证加密备份。退出旧程序，保留原文件。出现「新版本已就绪」时，退出旧程序后新版会接着打开。
2. 使用原用户名和密码登录。只有密码的旧账本先设置用户名，用原密码「绑定并登录」。若意外看到「新建用户」，先检查原数据目录和磁盘连接。
3. 登录后在展开的侧栏底部核对构建编号。检查账户、月报和凭证，再创建并验证新版备份。

### 使用提示

- 新用户从「个人」账本和「合并」视图开始。余额填原币全额或数量，留空保留原值，填 0 清零。系统不会自动读取银行或钱包余额。
- 行情可能延迟或缺失。资金安排按 30 天、90 天分别列出待核款项。导入表格遇到重名的资金限制时，先在「管理分类」改名并核对表格。
- 专项「预算与消费」的总超支由月度超支合计加上基数自动得出。点「基数调节」设置或清零，旧版手动调整的差额沿用为基数。
- 在「盘点与分析 → AI 分析 → AI 设置」选择 OpenAI、DeepSeek 或自定义服务。保存前可读取模型、测试连接。OpenAI 支持 Windows 系统代理，遇到超时可在使用说明中搜索「OpenAI 连接排查」。
- 「生成分析」会立即向所选服务发送当前账本的资产、现金和月报汇总。默认仅发送比例，可切换为金额与比例。比例也会透露财务结构，测试连接和生成分析可能产生费用。
- 每次成功生成的报告随账本加密保存，可在「历史报告」中切换或逐份删除。报告随账本备份，AI 设置与密钥仅在本机保存。
- 具体操作见随包的「使用说明.txt」，登录后可在「使用说明」搜索。

### 备份与恢复

在「数据管理」创建 `.wlb` 备份，点「仅验证文件」检查副本。默认沿用登录密码，也可单设备份密码。将副本另存到独立设备，用户名和密码与文件分开保管。登录信息无法在线找回。使用中请勿移动或同步 `.wlv` 主文件。

- 恢复到当前用户时，在「数据管理」验证同名备份。恢复前自动备份，恢复后保留本机设置和当前登录密码。
- 恢复到新用户时，在登录页选「从备份恢复」，之后用备份密码登录。只有密码的旧备份从此处恢复，备份用户名留空。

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
| 盘点、收支与分析 | [月度对账](worthline/checklist.py)、[报表和现金预测](worthline/reports.py)、[资产分析](worthline/insights.py) · [计算测试](tests/test_insights.py) |
| 用户、存储及导入 | [会话](worthline/runtime.py)、[加密存储](worthline/store.py)、[表格导入](worthline/migration.py)、[运行所需的旧表坐标](docs/legacy-cells.csv) · [恢复测试](tests/test_login.py) |
| 可选 AI 分析 | [综合汇总](worthline/ai_analysis.py)、[请求与会话](worthline/ai_session.py)、[服务适配](worthline/ai_provider.py)、[本机配置](worthline/ai_settings.py) · [数据范围测试](tests/test_ai.py) |
| 报告与定位 | [报告存储](worthline/ai_reports.py)、[历史报告](ui/AIHistory.tsx)、[明细来源](ui/reportSources.ts) · [加密与恢复](tests/test_ai_reports.py)、[生成与删除](browser-tests/ai.spec.ts)、[定位测试](browser-tests/lookup.spec.ts) |
| 导航与页面布局 | [页面清单](ui/pages.ts)、[布局组件](ui/PageLayout.tsx) · [窗口和拖拽测试](browser-tests/layout.spec.ts) |
| 文档 | [使用说明](docs/使用说明.md) 生成随包手册，三级标题下的首段生成应用内帮助。[打包脚本](tools/release_files.py) 提取本页「版本说明」生成 `RELEASE.md`。[文档测试](tests/test_documents.py) 核对版本、链接和规则提示。 |

[原始设计存档](docs/Worthline-v1.0.html) 保留早期规划、旧表迁移说明和 T01–T24 验收样例。v1.0 是规划编号。当前操作以使用说明为准，验收以 [Python 测试](tests/)和[浏览器测试](browser-tests/)为准。
