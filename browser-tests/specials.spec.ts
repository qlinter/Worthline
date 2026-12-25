import { expect, test, type Page } from '@playwright/test'
import { openDemo, openPage, click, btn, request } from './navigation'
import type { Journal } from '../ui/crypto'
import type { SpecialCatalog } from '../ui/specials'

const modal = (page: Page) => page.getByRole('dialog')
const field = (page: Page, name: string) => modal(page).getByLabel(name, { exact: true })
const panel = (page: Page, name: string) => page.getByRole('region', { name, exact: true })
const preview = (page: Page) => page.locator('.cryptoPreviewItem')
const query = (page: Page, section = 'crypto-investment') =>
  request<Journal>(page, 'crypto?scope=main&section=' + section)

async function start(page: Page) {
  await openDemo(page)
  await openPage(page, '专项资产')
  await expect(panel(page, 'Crypto')).toBeVisible()
}
async function fits(page: Page) {
  for (const width of [320, 390, 768, 1040, 1440]) {
    await page.setViewportSize({ width, height: 815 })
    await page.emulateMedia({ colorScheme: width < 460 ? 'dark' : 'light' })
    const bad = await page.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll(
          '.specialPanel,.specialHeader,.specialIdentity,.specialSummary,.specialEditor,.specialBlock,.specialTypes,.specialTypes button,.specialToken,.specialFooter,.cryptoEditor,.cryptoPreview,.mapping,.mappingFields,.dialogBody,.cryptoActions,.cryptoNav,.cryptoFoot,.categoryChoices,.actions',
        ),
      ]
        .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
        .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
    )
    expect(bad, 'width ' + width).toEqual([])
  }
}

test('edit the built-in Crypto portfolio, keep trades and labels across launch, protect nonempty portfolios', async ({
  page,
}) => {
  await start(page)
  const before = await request<{ current: object }>(page, 'state')
  await click(page, '记一笔')
  await click(page, '奖励到账')
  await field(page, '代币').selectOption('BTC')
  await field(page, '奖励数量').fill('0.24')
  await click(page, '保存记录')
  await expect(panel(page, 'Crypto')).toContainText('1 笔记录')
  const record = (await query(page)).rows[0]
  await click(page, '编辑专项 Crypto')
  await expect(btn(page, '删除专项')).toBeDisabled()
  await expect(btn(page, '目标管理')).toBeDisabled()
  await expect(modal(page)).toContainText('还有 1 笔交易')
  await field(page, '专项名称').fill('冷钱包')
  await field(page, '专项说明').fill('定期核对数量')
  await field(page, '持仓核对').selectOption('selected')
  await modal(page)
    .getByLabel(/长期钱包/)
    .check()
  await field(page, '默认核算口径').selectOption('USD')
  await modal(page).getByText('编辑显示栏目').click()
  await field(page, '显示累计净投入').uncheck()
  await field(page, '当前市值栏目名称').fill('持有价值')
  await field(page, '持仓分布栏目名称').fill('资产占比')
  await field(page, '显示长期趋势').uncheck()
  await click(page, '添加栏目')
  await field(page, '栏目名称').fill('复核')
  await field(page, '栏目内容').fill('周五')
  await fits(page)
  await click(page, '保存专项')
  const cold = panel(page, '冷钱包')
  await expect(cold).toContainText('定期核对数量')
  await expect(cold).toContainText('周五')
  await expect(cold).toContainText('持有价值 · USD')
  await expect(cold.locator('.cryptoMetrics')).not.toContainText('累计净投入')
  await expect(cold.locator('.cryptoMetrics>div')).toHaveCount(2)
  await expect(cold.locator('.cryptoDistribution')).toContainText('资产占比')
  await expect(cold.locator('.cryptoHistory')).toHaveCount(0)
  await expect(cold.locator('.cryptoHoldings')).toContainText('一致')
  const a = await query(page)
  expect(a.rows[0].id).toBe(record.id)
  expect(a.views.USD.holdings.map((h) => h.unit)).toEqual(['BTC'])
  expect((await request<{ current: object }>(page, 'state')).current).toEqual(before.current)
  await page.reload()
  await openPage(page, '专项资产')
  await expect(cold).toContainText('持有价值')
  await expect(cold.getByRole('button', { name: '美元', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(cold.locator('.cryptoMetrics')).toContainText('$')
  await expect(page.getByLabel('筛选专项')).toContainText('冷钱包')
  await click(page, '编辑专项 冷钱包')
  await modal(page).getByText('编辑显示栏目').click()
  await click(page, '恢复默认栏目')
  await click(page, '保存专项')
  await expect(cold).toContainText('累计净投入')
  await expect(cold).toContainText('当前市值')
})

test('create independent portfolios, price custom coins, edit and move records without cross posting', async ({
  page,
}) => {
  await start(page)
  await click(page, '新增专项')
  await modal(page).getByRole('button', { name: 'Crypto', exact: true }).click()
  await field(page, '专项名称').fill('新兴资产')
  await field(page, '默认核算口径').selectOption('USD')
  await expect(field(page, '持仓核对')).toHaveValue('none')
  await click(page, '添加代币')
  await field(page, '代币代码').fill('avax')
  await field(page, '美元单价').fill('20')
  await fits(page)
  await click(page, '保存专项')
  const item = panel(page, '新兴资产')
  await item.getByRole('button', { name: '记一笔', exact: true }).click()
  const id = (await request<SpecialCatalog>(page, 'special')).sections.find((s) => s.name === '新兴资产')!.id
  await click(page, '外部转入')
  await field(page, '代币').selectOption('AVAX')
  await field(page, '转账数量').fill('6')
  await field(page, '人民币总额').fill('700')
  await field(page, '美元总额').fill('100')
  await click(page, '保存记录')
  await expect(item).toContainText('1 笔记录')
  await click(page, '记一笔')
  await click(page, '外部转出')
  await field(page, '代币').selectOption('AVAX')
  await field(page, '转账数量').fill('1')
  await field(page, '人民币总额').fill('154')
  await field(page, '美元总额').fill('22')
  await click(page, '保存记录')
  await expect(item.locator('.cryptoTransactions')).toContainText('外部转出')
  await click(page, '投资概览')
  await expect(item.locator('.cryptoMetrics')).toContainText('+$22.00')
  const holdings = item.locator('.cryptoHoldings')
  await expect(holdings).toContainText('交易持仓')
  await expect(holdings).not.toContainText('账户实数')
  await click(page, '查看持仓分析')
  await expect(holdings).toContainText('仅看交易')
  await expect(holdings).not.toContainText('账户实数')
  await click(page, '投资概览')
  expect((await query(page)).rows).toHaveLength(0)
  await click(page, '编辑专项 新兴资产')
  await field(page, '美元单价').fill('')
  await click(page, '保存专项')
  await click(page, '更新 AVAX 手填现价')
  await field(page, '美元单价').fill('25')
  await click(page, '保存专项')
  await expect(item.locator('.cryptoMetrics')).toContainText('+$47.00')
  await click(page, '记一笔')
  await click(page, '奖励到账')
  await field(page, '代币').selectOption('ETH')
  await field(page, '奖励数量').fill('2')
  await click(page, '保存记录')
  const line = item.locator('.cryptoLine').filter({ hasText: '奖励到账' })
  await line.getByTitle('编辑记录').click()
  await field(page, '所属专项').selectOption({ label: 'Crypto' })
  await expect(modal(page)).toContainText('两边都会重新计算')
  await click(page, '保存修改')
  await expect(line).toHaveCount(0)
  expect((await query(page, id)).rows).toHaveLength(2)
  expect((await query(page)).rows[0]).toMatchObject({ kind: 'reward', buy: 'ETH', bought: '2' })
  await click(page, '全部专项')
  await expect(panel(page, 'Crypto')).toContainText('1 笔记录')
  await expect(item).toContainText('2 笔记录')
  await fits(page)
})

test('map unknown CSV headers, convert UTC and preview fees before import', async ({ page }) => {
  await start(page)
  await click(page, '导入表格')
  const bytes = Buffer.from(
    'when,pay,how_much,get,units,platform,fee,feeAsset\n2025-11-01 17:03:05,USD,70,BTC,0.001,Local,0.00001,BTC\n',
  )
  await field(page, '交易表文件').setInputFiles({ name: 'mapped.csv', mimeType: 'text/csv', buffer: bytes })
  await expect(modal(page)).toContainText('部分列名未能识别')
  for (const [i, k] of ['日期或时间', '卖出币种', '卖出数量', '买入币种', '买入数量'].entries()) {
    await field(page, k + '对应列').selectOption(String(i))
  }
  await field(page, '时间口径').selectOption('utc')
  await fits(page)
  await click(page, '应用列设置')
  await expect(preview(page)).toContainText('2025-11-02')
  await expect(preview(page)).toContainText('01:03:05')
  await expect(preview(page)).toContainText('手续费 0.00001 BTC')
  expect((await query(page)).rows).toHaveLength(0)
  await click(page, '调整列对应')
  await field(page, '卖出数量对应列').selectOption('1')
  await click(page, '应用列设置')
  await expect(modal(page).getByRole('alert')).toContainText('同一列不能重复使用')
  await click(page, '返回预览')
  await click(page, '确认导入 1 笔')
  await expect(panel(page, 'Crypto')).toContainText('01:03:05')
  const a = await query(page)
  expect(a.rows[0]).toMatchObject({
    path: 'Local',
    on: '2025-11-02',
    sell: 'USD',
    sold: '70',
    bought: '0.001',
    fee: '0.00001',
  })
  expect(a.views.USD.holdings.find((h) => h.unit === 'BTC')?.size).toBe('0.00099')
})

test('exchange CSV can charge a third token and can be reviewed on small screens', async ({ page }) => {
  await start(page)
  await click(page, '记一笔')
  await click(page, '奖励到账')
  await field(page, '日期').fill('2025-10-01')
  await field(page, '代币').selectOption('BNB')
  await field(page, '奖励数量').fill('1')
  await click(page, '保存记录')
  await expect(panel(page, 'Crypto')).toContainText('1 笔记录')
  await click(page, '导入表格')
  const bytes = Buffer.from(
    'Date(UTC),Pair,Side,Price,Executed,Fee,Platform\n2025-11-08 02:00:00,BTCUSD,BUY,75000,0.01BTC,0.01BNB,演示\n2025-11-08 02:01:00,BTCUSD,SELL,76000,0.005BTC,0.005BNB,演示\n',
  )
  await field(page, '交易表文件').setInputFiles({ name: 'exchange.csv', mimeType: 'text/csv', buffer: bytes })
  await expect(preview(page)).toHaveCount(2)
  await expect(preview(page).first()).toContainText('750')
  await fits(page)
  await click(page, '调整列对应')
  await expect(field(page, '交易格式')).toHaveValue('pair')
  await expect(field(page, '时间口径')).toHaveValue('utc')
  await click(page, '应用列设置')
  await click(page, '确认导入 2 笔')
  await expect(panel(page, 'Crypto')).toContainText('3 笔记录')
  await page.getByLabel('交易币种').selectOption('BNB')
  await expect(page.locator('.cryptoTransactions .cryptoLine')).toHaveCount(3)
  const a = await query(page)
  expect(a.rows.map((r) => r.short)).toEqual([false, false, false])
  expect(a.views.USD.holdings.find((h) => h.unit === 'BNB')?.size).toBe('0.985')
  expect(a.views.USD.holdings.find((h) => h.unit === 'BTC')?.size).toBe('0.005')
})

test('named summary and editable columns stay separate from category and account edits', async ({ page }) => {
  await start(page)
  await click(page, '新增专项')
  await field(page, '专项名称').fill('日常资产')
  await field(page, '现金').check()
  await modal(page).getByText('编辑显示栏目').click()
  await field(page, '账户合计栏目名称').fill('日常可用')
  await field(page, '显示关联账户').uncheck()
  await modal(page).getByRole('button', { name: 'Crypto', exact: true }).click()
  await modal(page).getByRole('button', { name: '账户汇总', exact: true }).click()
  await expect(field(page, '现金')).toBeChecked()
  await modal(page).getByText('编辑显示栏目').click()
  await expect(field(page, '账户合计栏目名称')).toHaveValue('日常可用')
  await click(page, '保存专项')
  const daily = panel(page, '日常资产')
  await expect(daily).toContainText('日常可用')
  await expect(daily.locator('.specialHeader')).not.toContainText('个账户')
  await click(page, '查看详情 日常资产')
  await expect(page.locator('.specialPanel')).toHaveCount(1)
  await click(page, '编辑 随身现金')
  await expect(field(page, '账户名称')).toHaveValue('随身现金')
  await click(page, '取消')
  await click(page, '全部专项')
  await page
    .locator('.returnBox')
    .getByRole('button', { name: /^编辑 / })
    .first()
    .click()
  await expect(field(page, '账户名称')).toHaveValue(/咖啡店/)
  await click(page, '取消')
})

test('empty portfolio leads to opening and a different book links back to the records and account', async ({
  page,
}) => {
  await start(page)
  const main = panel(page, 'Crypto')
  await main.getByRole('button', { name: '补记期初', exact: true }).click()
  await expect(field(page, '代币')).toHaveValue('BTC')
  await field(page, '期初数量').fill('0.24')
  await field(page, '人民币期初成本').fill('90000')
  await click(page, '保存记录')
  await expect(main).toContainText('1 笔记录')
  await page.getByLabel('切换账本', { exact: true }).selectOption('edu')
  await expect(main).toContainText('当前账本没有交易')
  await click(page, '切换到个人 · 1 笔')
  await expect(main).toContainText('1 笔记录')
  await click(page, '持仓详情 BTC · 个人')
  await click(page, '查看账户 · 长期钱包')
  await expect(page.getByRole('dialog', { name: '长期钱包' })).toBeVisible()
  await click(page, '查看专项 Crypto')
  await expect(main).toContainText('1 笔记录')
  await click(page, '交易记录')
  await expect(main.locator('.tradeEdit')).toHaveAttribute('title', '编辑记录')
  await expect(main.locator('.tradeEdit')).toHaveAccessibleName(/^编辑记录 /)
  await main.locator('.tradeEdit').click()
  await expect(field(page, '期初数量')).toHaveValue('0.24')
  await click(page, '取消')
})
