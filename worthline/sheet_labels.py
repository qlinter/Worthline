"""Spreadsheet vocabulary. Import by file headers, independent of the current UI language."""

from .accounts import SCOPES

HEADERS = {
    "账户名称": "Account name",
    "分类": "Category",
    "单位": "Unit",
    "余额或数量": "Balance or quantity",
    "账本": "Book",
    "机构": "Institution",
    "地区": "Region",
    "资金限制": "Restriction",
    "教育基金比例": "Education allocation (%)",
    "到期日": "Due date",
    "备注": "Notes",
    "核对日": "Review date",
    "网络": "Network",
    "托管方式": "Custody",
    "计算规则": "Calculation rule",
    "快速赎回天数": "Redemption days",
    "到期续存": "Renew at maturity",
    "确认收回": "Confirmed receipt",
    "上次核对": "Last reviewed",
    "账户编号": "Account ID",
    "余额记录": "Balance record ID",
    "原余额": "Original balance",
    "折合人民币": "Value (CNY)",
    "原核对日": "Original review date",
    "取价依据": "Quote symbols",
    "来源": "Source",
    "版本": "Version",
    "计入方式": "Inclusion",
    "实数依据": "Balance source",
    "范围": "Scope",
    "日期": "Date",
    "总资产": "Total assets",
    "总负债": "Total liabilities",
    "净资产": "Net worth",
    "自由现金": "Available cash",
    "缺价": "Missing quotes",
    "延迟": "Delayed",
    "说明": "Details",
    "品种": "Symbol",
    "计价单位": "Quote unit",
    "价格": "Price",
    "报价时间": "Quote time",
    "接收时间": "Received at",
    "路径": "Route",
    "状态": "Status",
    "类型": "Type",
    "转出": "From",
    "转入": "To",
    "原值": "Original value",
    "到账额": "Amount received",
    "到账单位": "Unit received",
    "费用": "Fees",
    "归属": "Owner",
    "方向": "Direction",
    "金额（人民币）": "Amount (CNY)",
    "说明（仅供独立分析）": "Note (independent log only)",
    "月份": "Month",
    "月度预算（元）": "Budget (CNY)",
    "实际消费（元）": "Spent (CNY)",
    "超支（元）": "Over budget (CNY)",
    "节余（元）": "Surplus (CNY)",
    "最后更新": "Last updated",
}

EN = {
    **HEADERS,
    "现金": "Cash",
    "活期": "Demand Deposit",
    "定存": "Term Deposit",
    "理财": "Wealth Product",
    "证券基金": "Securities & Funds",
    "crypto": "Crypto",
    "门店权益": "Store Equity",
    "球星卡": "Sports Cards",
    "应收": "Receivable",
    "其他资产": "Other Asset",
    "信用卡": "Credit Card",
    "借款": "Loan",
    "应付": "Payable",
    "个人": "Personal",
    "教育基金": "Education Fund",
    "合并": "Consolidated",
    "自由": "Available",
    "受限": "Restricted",
    "在途": "In transit",
    "即时可用余额": "Immediately available",
    "到期可用余额": "Available at maturity",
    "赎回可用余额": "Available on redemption",
    "持有价值": "Holding value",
    "预计收回款": "Expected proceeds",
    "未偿负债": "Outstanding liability",
    "银行": "Bank",
    "券商": "Brokerage",
    "交易所": "Exchange",
    "自托管钱包": "Self-custody wallet",
    "基金平台": "Fund platform",
    "支付平台": "Payment platform",
    "自行持有": "Held directly",
    "其他": "Other",
    "其他账本": "Other book",
    "已删除账本": "Deleted book",
    "收入": "Income",
    "分红": "Dividends",
    "利息": "Interest",
    "支出": "Expense",
    "转账": "Transfer",
    "换汇": "Currency exchange",
    "买入": "Bought",
    "卖出": "Sold",
    "出资": "Contribution",
    "返本": "Return of principal",
    "借入": "Borrowing",
    "还款": "Repayment",
    "借出": "Lending",
    "收回": "Collection",
    "划拨": "Allocation",
    "资产增值": "Appreciation",
    "增加": "Increase",
    "资产减值": "Impairment",
    "减少": "Decrease",
    "内部调整": "Internal adjustment",
    "已发生": "Completed",
    "模拟行情": "Demo quotes",
    "手动": "Manual",
    "中国银行": "Bank of China",
    "持仓": "Holdings",
    "总览": "Overview",
    "行情": "Quotes",
    "重大资产变动": "Major Changes",
    "旧版流水": "Legacy Transactions",
    "当前账户": "Current Accounts",
    "填写说明": "Instructions",
    "完整持仓": "Full holding",
    "当前估值": "Current valuation",
    "可用": "Available",
    "是": "Yes",
    "否": "No",
    "请从列表选择": "Choose a value from the list.",
    "项目": "Item",
    "如何填写": "How to fill in this template",
    "新增账户": "New accounts",
    "填写账户名称、分类、单位、余额或数量。请从下拉菜单选择分类、单位和账本。": "Enter the name and balance or quantity. Choose a category, unit and book from the lists.",
    "金额": "Amount",
    "填写原币全额或持有数量。负债填正数，留空跳过，0 表示零余额。": "Use full balances in native units. Debts are positive. Leave blank to skip, or enter 0 to clear.",
    "在来源账户中填写 0 到 100 的划拨比例，不重复填写教育基金持仓。": "Enter 0–100 on the source account. Do not duplicate the allocated amount in the other book.",
    "所属账本": "Book",
    "按实际归属选择一个账本。合并视图自动汇总参与合并的账本。": "Choose the book that owns the account. Participating books are consolidated automatically.",
    "选填，留空沿用分类默认规则。使用系统规则原名，负债只可选未偿负债。": "Optional. Leave blank for the category default. Liabilities use Outstanding liability only.",
    "赎回可用余额可填 0 至 90 天，0 表示当日到账，留空表示未知。": "For redeemable balances, enter 0–90 days. Use 0 for same-day access, blank if unknown.",
    "到期续存与确认收回": "Maturity and collection",
    "到期可用余额填写是否续存，预计收回款填写是否确认收回。请同时填写到期日。": "Set renewal for deposits or confirmed receipt for receivables. Include the due date.",
    "格式 YYYY-MM-DD，留空使用导入时选择的日期。": "Use YYYY-MM-DD. Leave blank to use the date selected at import.",
    "如何使用": "How to use this file",
    "生成日期": "Created on",
    "更新余额": "Update balances",
    "只修改黄色 D 列，以原币全额或数量填写。负债填正数，0 清零，空白和未变行跳过。": "Edit yellow column D only. Enter full amounts, positive debts or 0. Blank and unchanged rows are skipped.",
    "所有账本的在用账户，含负债和专项资产。划拨账户只出现一次，不含预算、在途款和合计。": "Active accounts across books, listed once. Excludes budgets, transfers in transit and totals.",
    "回填": "Import",
    "在「数据与行情」导入本文件，核对变化后按导入当天更新。新增或改名请在「账户与资产」操作。": "Import in Data & Markets. Changes apply today. Add or rename accounts in Accounts & Assets.",
    "隐私": "Privacy",
    "本文件含真实账户名称和余额，请妥善保管。恢复完整账本请用加密备份。": "Keep this file private. It contains account names and balances. Use an encrypted backup for recovery.",
    "球星卡月度记录": "Sports Cards",
    "专项月度记录": "Portfolio Budget",
    "累计统计": "Totals",
    "已隐藏": "Hidden",
    "截至月份": "Through",
    "已计入月份数": "Complete months",
    "待补全月份数": "Incomplete months",
    "总超支（元）": "Total over budget (CNY)",
    "累计节余（元）": "Total surplus (CNY)",
    "抵扣后净额（元）": "Net amount (CNY)",
    "预算合计（元）": "Total budget (CNY)",
    "消费合计（元）": "Total spent (CNY)",
    "净额为正": "Positive result",
    "净额为负": "Negative result",
    "净超支": "Net overspending",
    "净节余": "Net surplus",
    "统计范围": "Included",
    "两项均已填的月份": "Months with both amounts",
    "月度超支合计（元）": "Monthly overruns (CNY)",
    "超支基数（元）": "Starting adjustment (CNY)",
}

COLUMN_KEYS = {v: k for k, v in HEADERS.items()}


def label(text, english):
    return EN.get(text, text) if english else text


def columns(row, english):
    return [label(x, english) for x in row] if english else row


def preset(key, name, english):
    """Only translate unchanged built-ins. Custom names and renamed options stay verbatim."""
    return label(name, english) if name == SCOPES.get(key, key) else name


def choices(items, english):
    """Keep dropdowns reversible if an English preset would collide with a custom name."""
    if not english:
        return items
    occupied = {v.casefold() for v in items.values()}
    result = {}
    for key, name in items.items():
        translated = preset(key, name, True)
        if translated.casefold() != name.casefold():
            while translated.casefold() in occupied:
                translated += " [default]"
            occupied.add(translated.casefold())
        result[key] = translated
    return result


def options(catalog, english):
    return choices({key: opt["name"] for key, opt in catalog.items()}, english)


def position_label(p, kind, english):
    key = p.get(kind + "Key") or p.get(kind, "")
    return preset(key, p.get(kind + "Label", p.get(kind, "")), english)


def budget(tables):
    """No translation of the notes in the monthly rows."""
    (name, monthly), (totals, summary) = tables.items()
    return {
        EN[name]: [
            columns(monthly[0], True),
            *[[row[0], *columns(row[1:5], True), *row[5:]] for row in monthly[1:]],
        ],
        EN[totals]: [columns(row, True) for row in summary],
    }
