# Worthline

Windows 本机财务工具。按日期记录原币余额或持仓数量，以人民币估值。平时更新账户，月末集中对账。每位登录用户的账本、设置和备份相互独立。

[第一次使用](docs/使用说明.md#第一次使用) · [账本与专项](docs/使用说明.md#账本) · [资金安排](docs/使用说明.md#资金安排) · [计算规则](docs/使用说明.md#计算规则详解) · [月度对账](docs/使用说明.md#月度对账) · [Excel 回填](docs/使用说明.md#用-excel-更新账户) · [验证或恢复](docs/使用说明.md#验证或恢复)

| 手上有什么 | 如何启动 | 如何更新 |
| --- | --- | --- |
| 已配置的项目目录 | 双击项目根目录的 `Worthline启动器.exe` | 同步源码后重新启动，按需自动构建 |
| Windows 便携包 | 解压后启动图形版或命令行版 | 先备份，再解压新版到独立目录 |
| 刚下载的源码 | 按[本地开发](#本地开发)安装依赖 | 可选装[项目启动器](#项目启动器)，安装一次即可 |

GitHub 提供源码和文档。个人账本、备份、实填表格、凭证、行情密钥和本机构建产物请留在本地。

## 版本说明

### 启动与升级

图形版双击 `Worthline启动器.exe`，关闭最后一个标签页后服务会自动结束。命令行版运行 `Worthline.exe` 并保留窗口，按 Ctrl+C 退出。详细步骤见随包的「使用说明.txt」，登录后也可打开「使用说明」搜索。

1. 升级前保存修改，为每位用户分别创建并验证加密备份，保留旧文件，退出旧程序。
2. 已有用户用原用户名和密码登录。旧账本只有密码时，设置用户名并用原密码「绑定并解锁」。程序先备份再绑定。若意外看到「新建用户」，先检查原数据目录及磁盘连接。
3. 核对账户余额、月报和凭证，重新创建并验证备份。需要切换用户时，先保存再点侧栏底部的用户名。

### 日常记账

- 「总览」查看资产和趋势。「资金安排」按日期列出未来 30 天或 90 天的收支及预计余额。备份移至「数据与行情 → 数据管理」。
- 「账户与资产」更新余额时，留空保留原值，填 0 清零。需要批量更新时，下载当前账户模板，只改黄色 D 列。删除已关闭的账户前会自动备份，历史金额、凭证和已确认月报保留。
- 分类的默认计算规则决定如何估值和何时可用。资金限制的支配规则决定哪些资金可自由使用。
- 专项按分类跨账本汇总。预算与消费可修改总超支，保留月度记录。门店用「更新投入与回收」登记投入、本金和分红，本金与分红合计为累计回收。填写「当前权益」会同步更新该账户估值。
- 在「管理账本」选择参与合并的账本。月末到「盘点与分析 → 月度对账」一次核对所有账本，往月可补办。删除账本、分类或专项无法撤销，已确认月报保留原始信息。

### 备份与恢复

每位用户分别创建和验证 `.wlb`。默认沿用登录密码，也可自定义备份密码。请将副本另存至独立设备，用户名、密码与文件分开保管。请勿在使用时移动或同步 `.wlv` 主文件。

- 登录后「数据管理 → 验证或恢复备份」只接受同名用户的备份。恢复前自动备份，恢复后保留当前登录密码和本机设置。
- 登录页「从备份恢复」会新建用户，用备份密码登录。只有密码的旧文件从这里恢复，备份用户名留空。

Windows 便携版未签名。程序不自动同步银行或钱包余额，不提供云端密码重置。外部行情可能延迟或缺失。

## 本地开发

在项目根目录打开 PowerShell。准备 Python 3.13、uv、Node.js 22.12+ 和 npm。使用 `uv.lock` 和 `package-lock.json` 安装依赖。以下命令使用独立测试目录并关闭外部取价。

```powershell
uv sync --frozen --python 3.13
npm.cmd ci
npm.cmd run build
.\.venv\Scripts\python.exe -m worthline --data .\.local\development --no-browser --offline
```

打开 `http://127.0.0.1:8765`。调试前端时给服务命令加 `--dev`，另开终端运行 `npm.cmd run dev`，访问 `http://127.0.0.1:5173`。

### 项目启动器

首次安装需要 uv 托管的 Python 3.13 和 Windows .NET Framework 4 编译器。安装上述依赖后执行 `.\.venv\Scripts\python.exe tools\setup_project_launcher.py`。已有启动器无需再次安装。

- 启动器检查同目录下已保存的源码、帮助和依赖锁文件，包括未提交的修改。不会拉取远端、切换分支或合并其他工作区。只在可信目录中使用，更新依赖时可能访问包仓库。
- 文件未变时复用上次构建。源码有变化时，先在 `.local/launcher` 构建并校验，再切换版本。已打开的页面请保存并全部关闭后重新启动。
- 构建失败时可选择上次成功的版本。日志在 `.local/launcher/build.log` 和 `.local/launcher/error.log`。仅构建可运行 `.\.local\launcher\python\python.exe -I -B tools\project_launcher.py --build-only`。

## 测试与打包

### 离线检查

[Python 测试](tests/) 和[浏览器测试](browser-tests/)使用临时账本。Windows 下浏览器默认选用 Chrome 或 Edge，也可通过 `CHROME_PATH` 指定。请在新的 PowerShell 会话中运行。

```powershell
.\.venv\Scripts\ruff.exe check worthline tests tools
.\.venv\Scripts\ruff.exe format --check worthline tests tools
.\.venv\Scripts\python.exe -m pytest -q --basetemp "tmp/pytest-$([guid]::NewGuid().ToString('N'))" --cov=worthline
npm.cmd run format:check
npm.cmd run build
npm.cmd run e2e
```

需要实测外部报价时，单独设置 `$env:WL_E2E_LIVE = "1"` 后运行 `npm.cmd run e2e`。行情可用性取决于网络、提供方和密钥。

### Windows 便携包

```powershell
.\.venv\Scripts\python.exe tools/build_windows.py --both
.\.venv\Scripts\python.exe tools/verify_release.py --both --browser
```

- `--both` 构建图形版和命令行版。仅图形版用 `--launcher`，需要 Tkinter。省略两者只构建命令行版。
- 两个包都包含程序、使用说明、版本说明与第三方声明。校验命令核对文件、版本和 SHA-256 摘要。`--browser` 还会使用解压后的命令行版复测操作与旧账本升级，须包含命令行版。
- 产物在 `release/`。摘要文件为 `SHA256SUMS-launcher.txt` 和 `SHA256SUMS.txt`。浏览器验收生成演示预览 `Worthline-preview.html` 和 `Worthline-preview.jpg`。

## 维护索引

| 任务 | 修改入口 |
| --- | --- |
| 账本、账户、专项 | `worthline/books.py` 维护归属与合并范围，`accounts.py` 和 `ledger.py` 处理账户与估值，`specials.py` 关联分类，`targets.py` 与 `card_budget.py` 处理目标、投入回收和预算。 |
| 对账、分析、表格 | `checklist.py` 处理月末清单，`reports.py` 保存月报并按收支预测余额，`insights.py` 提供分析。`current_sheet.py`、`migration.py` 与 `exports.py` 处理表格。[旧双表坐标](docs/legacy-cells.csv) 是运行所需的映射表。 |
| 本机服务与用户数据 | `api.py` 处理请求，`commands.py` 分派写入，`runtime.py` 维护会话和取价。`profiles.py`、`locations.py`、`store.py` 和 `backup_status.py` 管理用户、目录、存储和备份。 |
| 页面与弹窗 | `ui/main.tsx` 管理会话及页面切换，`pages.ts` 定义菜单与帮助标题，`Navigation.tsx` 管理页面操作，`Payments.tsx` 展示资金安排，`AppDialogs.tsx` 分派弹窗。`accountFields.ts` 统一账户、分类、专项与导入表单的字段处理。 |
| 使用说明 | [使用说明](docs/使用说明.md) 同时生成应用内帮助和随包的「使用说明.txt」。二级标题对应页面，三级标题下首段是搜索摘要，步骤和表格放在后面。修改后执行前端构建和文档测试。 |
| 发布说明 | `tools/release_files.py` 从本页「版本说明」提取随包的 `RELEASE.md`。该节须可离线阅读。版本号以程序、前端和两份依赖锁的校验结果为准。 |

### 验收参考

[原始设计存档](docs/Worthline-v1.0.html) 收录产品目标、开发规划、旧双表映射和 T01–T24 样例。v1.0 是规划编号。当前操作以使用说明为准。使用合成账本复测，结果以当次测试输出为准。

| 场景 | 重点核对 |
| --- | --- |
| 对账与版本 T13、T16–17、T27–28、T40–41 | 旧在途款只入账一次。区分空值、零和未变余额。暂存不覆盖实数，月末每月只确认一次，补办不影响后续余额。模板核验隐藏编号，同日修订需核对。 |
| 专项与分析 T25–26、T30–34 | 专项随分类调整，账本参与范围单独生效。各专项预算与估值分开，回收明细可更正。教育划拨不重复，短期可用金额和未来收支分开计算。核对缺价、汇率变化、门店回报和离线报表。 |
| 表格 T35、T52 | 核验旧双表的公式缓存、控制合计及 170 格映射。完整持仓往返保留规则。批内按账户和日期去重，含草稿依赖时阻止撤回，写入失败整批回滚。 |
| 窗口与操作 T36–39、T43、T53 | 验证窄屏布局、配色、日期和未保存内容保护。检查规则说明位置、地区兼容、使用说明搜索与程序退出。 |
| 用户与备份 T29、T42、T44–45、T47–48 | 旧版绑定前留副本。切换用户后旧标签页失效，其他用户不能覆盖本账本。分别测试自定义密码、迁移、损坏回滚、重试及两种恢复入口。 |
| 分类与规则 T46、T49–51 | 在用及关闭账户同步转移，原月报不变。同分类可逐账户设置规则，核对 0、30、90 天和留空的区别。专项功能和自定义资金限制随备份保留。 |

发布前请在另一台 Windows 设备用测试副本验证恢复，核对最近月报和附件。本项目尚未做独立安全审计。
