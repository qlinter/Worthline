"""The de-identified original structure. Never reads a user's workbook."""

from .exports import workbook
from .ledger import SCOPES
from .migration import COLS, EDU, EDU_ITEMS, default_fields, index

# Only the calculation inputs. Intermediate totals and unverified duplicate rows
# are intentionally absent; no value, price, answer or date is carried over.
OMIT = {"G47", "G48", "G49", "G104", "G105", "L133", "L134"}
SECTIONS = [
    (7, 9, "工商银行"),
    (12, 13, "汇丰中国"),
    (16, 17, "微众银行"),
    (25, 29, "OCBC"),
    (31, 35, "HSBC HK"),
    (37, 40, "HSBC SG"),
    (42, 45, "BOCHK"),
    (46, 46, "澳门账户"),
    (51, 53, "ICBC Asia"),
    (55, 57, "ZA Bank"),
    (59, 59, "Livi Bank"),
    (61, 62, "iFAST"),
    (64, 65, "Fiat24"),
    (67, 69, "PayPal"),
    (70, 70, "Wise"),
    (85, 85, "钱包 A"),
    (87, 92, "钱包 B"),
    (94, 95, "钱包 C"),
    (97, 97, "钱包 D"),
    (99, 101, "其他钱包"),
    (103, 103, "StraitsX"),
    (107, 112, "Binance"),
    (114, 115, "Hyperliquid"),
    (116, 119, "其他交易所"),
    (121, 121, "Gate.io"),
    (122, 122, "Bitfinex"),
]
NAMES = {
    "G3": "手持现金",
    "G17": "球星卡专款",
    "G128": "Card Vault",
    "L3": "借款本金",
    "L5": "信用卡 · 人民币",
    "L6": "信用卡 · 港币",
    "G124": "西单店",
    "G125": "合生汇店",
    "G126": "小屋电玩",
    **{code: f"{SCOPES['edu']} · {item}" for code, item in EDU_ITEMS.items()},
}


def blueprint():
    rows = [COLS + ("原表位置", "录入提示")]
    for sheet, c, kind, unit, mode, *_ in index():
        if kind != "录入" or c in OMIT:
            continue
        n = int(c[1:])
        f = default_fields(sheet, c, unit, mode)
        institution = (
            next((name for a, b, name in SECTIONS if a <= n <= b), "") if c.startswith("G") else ""
        )
        title = NAMES.get(c, (institution or f["category"]) + " · " + f["unit"] + " " + c)
        hint = "按实际类别及单位填写"
        if sheet == EDU:
            hint = "仅填独立持仓。已在「个人」持有的，请在「个人」对应行填比例。"
        elif c == "G128":
            hint = "填 Card Vault 账户总估值，无需单卡明细。专款另列。"
        elif c in ("G46", "G103"):
            hint = "仅填账户合计；如改填底层明细请清空本行"
        elif c in ("G61", "G65", "L6"):
            hint = "先确认单位，已折算的金额请更改单位"
        elif mode == "数量 × 行情":
            hint = "填写数量，自动取价"
        elif mode == "账户净值":
            hint = "填写账户净值，同一持仓不可重复"
        elif f["category"] == "数字资产":
            hint = "只填合计估值；有单币数量可另起一行，二者择一"
        elif f["category"] == "门店权益":
            hint = "只填本人权益，股东借款另记应收"
        rows.append(
            [
                title,
                f["category"],
                f["unit"],
                "",
                SCOPES[f["book"]],
                institution,
                f["region"],
                f["use"],
                "",
                "",
                "",
                "",
                "",
                sheet + "!" + c,
                hint,
            ]
        )
    return workbook(
        {
            "持仓": rows,
            "填写说明": [
                ["项目", "如何填写"],
                [
                    "起步",
                    "仅填持有的项目。先核对名称、分类、币种、账本、用途，再填 D 列。空白跳过，0 会建立账户。",
                ],
                ["日期", "核对日留空时使用导入日选择的日期。日期格式为 YYYY-MM-DD。"],
                ["旧表对应", "按原结构预置 98 个候选行。名称和币种均可编辑，原表位置只作为线索。"],
                [
                    "重复项",
                    "省略两个手填合计下的 5 项明细及 2 项待核应付。真实应付款要另行录入，预算仅作计划。",
                ],
                [
                    "交易所",
                    "Bybit 原行为小计。若确有独立余额，请新增一行。交易所和钱包不可同时填总值与全部明细。",
                ],
                [
                    "教育基金",
                    "如在「个人」中持有，将比例（0–100）填在「个人」对应行，「教育基金」独立行留空。",
                ],
                ["锁定资金", "养老金、冻结存款等须将用途设为受限。定存请填写到期日。"],
                ["新增行", "可追加其他银行、券商或币种。稳定币按实际数量填 USDT、USDC、XUSD 或 XSGD。"],
                ["保护个人信息", "请使用别名。不要填写银行登录信息、钱包私钥、地址或助记词。"],
            ],
        },
        template=True,
    )
