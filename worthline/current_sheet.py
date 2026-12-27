"""Round-trip full native balances without turning snapshots into new holdings."""

from . import books, currencies
from . import sheet_labels as labels
from .accounts import normalize_use
from .common import check, dec, num, region_name, today
from .exports import COLS, CURRENT_SHEET, LEGACY_USE_HEADERS, SHARE_COLUMN, USE_COLUMN, clean, workbook
from .ledger import editable_balances, option_catalogs

COLUMNS = (
    *COLS[:6],
    "网络",
    "上次核对",
    "地区",
    USE_COLUMN,
    SHARE_COLUMN,
    "到期日",
    "托管方式",
    "账户编号",
    "余额记录",
    "原余额",
)


def active(book):
    owners = books.names(book, owners=True)
    return {
        p["id"]: ({**normalize_use(p), "bookLabel": owners[p["book"]]}, observation, dec(value))
        for p, observation, value in editable_balances(book, today())
    }


def cells(p, observation, amount, *, english=False):
    return [
        p["name"],
        labels.position_label(p, "category", english),
        p["unit"],
        amount,
        labels.preset(p["book"], p["bookLabel"], english),
        p["institution"],
        p.get("network", ""),
        observation["on"],
        p["region"],
        labels.position_label(p, "use", english),
        p["share"],
        p.get("due", ""),
        labels.position_label(p, "custody", english),
        p["id"],
        observation["id"],
        amount,
    ]


def generate(book, *, english=False):
    accounts = active(book)
    owners = books.names(book, owners=True)
    allocation = "edu" in owners
    if not accounts:
        options = option_catalogs(book)
        check(options["category"], "请先在账户与资产中添加分类")
        return workbook(
            {
                "持仓": [COLS],
                "填写说明": [
                    ["项目", "如何填写"],
                    [
                        "新增账户",
                        "填写账户名称、分类、单位、余额或数量。请从下拉菜单选择分类、单位和账本。",
                    ],
                    ["金额", "填写原币全额或持有数量。负债填正数，留空跳过，0 表示零余额。"],
                    [SHARE_COLUMN, "在来源账户中填写 0 到 100 的划拨比例，不重复填写教育基金持仓。"]
                    if allocation
                    else ["所属账本", "按实际归属选择一个账本。合并视图自动汇总参与合并的账本。"],
                    ["计算规则", "选填，留空沿用分类默认规则。使用系统规则原名，负债只可选未偿负债。"],
                    ["快速赎回天数", "赎回可用余额可填 0 至 90 天，0 表示当日到账，留空表示未知。"],
                    [
                        "到期续存与确认收回",
                        "到期可用余额填写是否续存，预计收回款填写是否确认收回。请同时填写到期日。",
                    ],
                    ["核对日", "格式 YYYY-MM-DD，留空使用导入时选择的日期。"],
                ],
            },
            template="持仓",
            english=english,
            units=tuple(currencies.enabled(book)),
            owners=tuple(labels.choices(owners, english).values()),
            allocation=allocation,
            categories=tuple(labels.options(options["category"], english).values()),
            purposes=tuple(labels.options(options["use"], english).values()),
            custodies=tuple(labels.options(options["custody"], english).values()),
        )
    return workbook(
        {
            CURRENT_SHEET: [COLUMNS, *(cells(*row, english=english) for row in accounts.values())],
            "填写说明": [
                ["项目", "如何使用"],
                ["生成日期", today()],
                [
                    "更新余额",
                    "只修改黄色 D 列，以原币全额或数量填写。负债填正数，0 清零，空白和未变行跳过。",
                ],
                [
                    "范围",
                    "所有账本的在用账户，含负债和专项资产。划拨账户只出现一次，不含预算、在途款和合计。",
                ],
                [
                    "回填",
                    "在「数据与行情」导入本文件，核对变化后按导入当天更新。新增或改名请在「账户与资产」操作。",
                ],
                ["隐私", "本文件含真实账户名称和余额，请妥善保管。恢复完整账本请用加密备份。"],
            ],
        },
        template=CURRENT_SHEET,
        english=english,
        allocation=allocation,
    )


def parse(table):
    headers = tuple(LEGACY_USE_HEADERS.get(h, h) for h in next(table, []))
    english = headers == tuple(labels.columns(COLUMNS, True))
    if english:
        headers = COLUMNS
    check(headers == COLUMNS, "当前账户模板的列已更改，请重新下载后只修改 D 列")
    edits = []
    seen = set()
    for n, raw in enumerate(table, 2):
        row = [str(x).strip() if x is not None else "" for x in raw]
        if not any(row):
            continue
        check(len(row) == len(COLUMNS), f"第 {n} 行缺少账户信息，请重新下载模板")
        if row[1] == "数字资产":
            row[1] = "crypto"
        row[8] = region_name(row[8])
        pid = row[-3]
        check(pid and pid not in seen, f"第 {n} 行账户编号缺失或重复，新增账户请在账户页面操作")
        seen.add(pid)
        if not row[3]:
            continue
        amount = dec(num(row[3], label=f"第 {n} 行余额"))
        check(row[-1] and row[-2], f"第 {n} 行缺少原始记录，请重新下载模板")
        if amount != row[-1]:
            edits.append((n, row, amount))
    return {"format": "current", "edits": edits, "english": english}


def preview_rows(book, doc):
    accounts = active(book)
    rows = []
    for n, raw, amount in doc["edits"]:
        pid = raw[-3]
        check(pid in accounts, f"第 {n} 行账户已关闭或不属于此账本，请重新下载模板", 409)
        p, observation, prior = accounts[pid]
        expected = [
            clean(value) for value in cells(p, observation, prior, english=doc.get("english", False))
        ]
        check(
            raw[:3] + raw[4:] == expected[:3] + expected[4:],
            f"第 {n} 行的账户资料或参考余额已变，请重新下载模板，只修改 D 列",
            409,
        )
        rows.append(
            {
                "name": p["name"],
                "unit": p["unit"],
                "category": p.get("categoryLabel", p["category"]),
                "categoryKey": p.get("categoryKey") or p["category"],
                "book": p["book"],
                "institution": p["institution"],
                "network": p.get("network", ""),
                "match": pid,
                "value": amount,
                "prior": prior,
                "include": True,
                "source": f"{CURRENT_SHEET}!{n}",
                "on": today(),
            }
        )
    return rows
