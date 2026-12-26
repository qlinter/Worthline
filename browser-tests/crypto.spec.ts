import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { dialog, field, expectFits, openDemo, openPage, click, btn, request } from './navigation'
import type { Journal } from '../ui/crypto'

const journal = (page: Page) => page.getByRole('region', { name: 'Crypto' })

async function prepare(page: Page) {
  await openDemo(page)
  const { today, rev } = await request<{ today: string; rev: number }>(page, 'state')
  const owner = await request<{ id: string; rev: number }>(page, 'mutate/book', {
    rev,
    name: '模拟投资组合',
    included: false,
  })
  let revision = owner.rev
  for (const [symbol, price] of Object.entries({ USD: '7', USDT: '1', BTC: '75000' })) {
    const r = await request<{ rev: number }>(page, 'mutate/price', {
      rev: revision,
      symbol,
      price,
      on: today,
      reason: '仅供测试',
    })
    revision = r.rev
  }
  await page.reload()
  await page.getByLabel('切换账本', { exact: true }).selectOption(owner.id)
  await openPage(page, '专项资产')
  await expect(journal(page)).toContainText('模拟投资组合')
  return owner.id
}

async function noOverflow(page: Page, widths = [1440, 980, 720, 390, 320]) {
  for (const width of widths) {
    await page.setViewportSize({ width, height: 820 })
    await page.evaluate(
      () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
    )
    await expectFits(
      page,
      'html, .cryptoJournal, .cryptoMetrics, .cryptoHistory, .cryptoHeading, .cryptoNav, .cryptoActions, .cryptoFilters, .cryptoPreview, .cryptoEditor, .cryptoImport, .cryptoTableWrap, dialog[open] .dialogBody',
      2,
    )
    const broken = await page
      .locator(
        '.cryptoPositions th, .cryptoPositions td > b:not(.cryptoCoin), .cryptoMetrics strong, .cryptoTransactions td > b',
      )
      .evaluateAll((values) =>
        values
          .filter((el) => {
            const range = document.createRange()
            range.selectNodeContents(el)
            return (
              new Set([...range.getClientRects()].filter((r) => r.height > 0).map((r) => Math.round(r.top)))
                .size > 1
            )
          })
          .map((el) => el.textContent),
      )
    expect(broken, 'split amounts or headers at ' + width).toEqual([])
  }
  await page.setViewportSize({ width: 1440, height: 970 })
}

test('USD reporting for original fiat and token trades, edits, filtering and removal on a separate book', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const owner = await prepare(page)
  const path = 'crypto?scope=' + owner
  const before = await request<{ current: object }>(page, 'state?scope=' + owner)
  for (const [on, sell, sold, buy, bought, usd] of [
    ['2024-01-02', 'CNY', '7000', 'USDT', '1000', '1000'],
    ['2024-02-06', 'USDT', '600', 'BTC', '0.01', '600'],
    ['2024-03-08', 'BTC', '0.002', 'USDT', '150', '150'],
  ]) {
    await click(page, '记一笔')
    await field(page, '日期').fill(on)
    await field(page, '卖出').selectOption(sell)
    await field(page, '买入').selectOption(buy)
    await field(page, '卖出数量').fill(sold)
    await field(page, '买入数量').fill(bought)
    await expect(field(page, '路径')).toBeHidden()
    await dialog(page).getByText('补充', { exact: true }).click()
    await field(page, '路径').fill('路径 ' + buy)
    await expect(dialog(page)).not.toContainText(/人民币总额|同日顺序/)
    await field(page, '美元总额').fill(usd)
    if (sell === 'CNY') await noOverflow(page, [390, 320])
    await click(page, '保存记录')
    await expect(dialog(page)).toHaveCount(0)
    await expect(journal(page).locator('.cryptoTransactions')).toContainText(on)
  }
  await click(page, '持仓')
  const metrics = journal(page).locator('.cryptoMetrics')
  await expect(journal(page)).not.toContainText(/人民币|投资核算口径|两种口径|核算说明|¥/)
  await expect(journal(page).getByRole('button', { name: /^(人民币|美元)$/ })).toHaveCount(0)
  await expect(metrics).toContainText('$1,150.00')
  await expect(metrics).toContainText('$1,000.00')
  await noOverflow(page)
  await expect(page.locator('.toast')).toHaveCount(0)
  await page.screenshot({ path: 'tmp/screens/crypto-usd.jpg', quality: 94 })
  await expect(journal(page).locator('.cryptoNav .seg button')).toHaveText(['持仓', '交易'])
  await expect(metrics.locator('small')).toHaveText(['当前市值', '净投入（含期初）', '累计盈亏'])
  await expect(metrics.locator('strong')).toHaveText(['$1,150.00', '$1,000.00', '+$150.00'])
  const facts = journal(page).locator('.cryptoSummary .cryptoFacts')
  await expect(facts).toBeHidden()
  await expect(journal(page).locator('.cryptoOverview')).toHaveCount(0)
  await expect(journal(page).locator('.cryptoPositions th')).toHaveText([
    '币种',
    '持有数量',
    '市值',
    '浮动盈亏',
    '',
  ])
  await expect(journal(page).locator('.cryptoPositions .cryptoLine').first()).toContainText('+$120.00')
  await expect(journal(page).locator('.cryptoPositions .cryptoLine').first()).not.toContainText('平均成本')
  await metrics.click()
  await expect(facts).toBeVisible()
  await expect(facts.locator('dd')).toHaveText(['$0.00', '$1,000.00', '$0.00', '+$30.00', '+$120.00'])
  await metrics.click()
  await click(page, '持仓分布与长期趋势')
  await expect(journal(page).locator('.cryptoDistribution')).toBeVisible()
  await expect(journal(page).locator('.cryptoPlot svg')).toBeVisible()
  await expect(page.getByLabel('投资趋势指标')).toHaveValue('invested')
  await page.getByLabel('投资趋势指标').selectOption('value')
  await journal(page).getByText('月末明细').click()
  await noOverflow(page, [940, 390, 320])
  await page.setViewportSize({ width: 320, height: 850 })
  await page.screenshot({ path: 'tmp/screens/crypto-charts-mobile.jpg', quality: 94, fullPage: true })
  await page.setViewportSize({ width: 1440, height: 970 })
  await click(page, '持仓分布与长期趋势')
  await journal(page).locator('.cryptoPositions td').first().click()
  const holding = journal(page).locator('.cryptoHoldings .cryptoMore')
  await expect(holding).toContainText('$60,000')
  await expect(holding).toContainText('52.17%')
  await noOverflow(page, [1200, 950, 750, 390, 320])
  await page.setViewportSize({ width: 320, height: 880 })
  await page.screenshot({ path: 'tmp/screens/crypto-holdings-mobile.jpg', quality: 95 })
  await page.setViewportSize({ width: 1440, height: 970 })
  await click(page, '查看 BTC 交易')
  await expect(page.getByLabel('交易币种')).toHaveValue('BTC')
  const entries = journal(page).locator('.cryptoTransactions .cryptoLine')
  const details = journal(page).locator('.cryptoTransactions .cryptoMore')
  await expect(entries).toHaveCount(2)
  await expect(entries.first()).not.toContainText('路径')
  await expect(journal(page).locator('.cryptoTransactions th')).toHaveText([
    '日期',
    '卖出 → 买入',
    '折合美元',
    '',
  ])
  await expect(entries.first().locator('.cryptoExchange b')).toHaveText(['0.002 BTC', '150 USDT'])
  await expect(page.getByLabel('搜索投资记录')).toHaveCount(0)
  await click(page, '筛选交易')
  await page.getByLabel('搜索投资记录').fill('路径 BTC')
  await expect(entries).toHaveCount(1)
  await click(page, '重置筛选')
  await expect(entries).toHaveCount(3)
  await page.getByLabel('交易开始日期').fill('2024-03-01')
  await page.getByLabel('交易结束日期').fill('2024-01-01')
  await expect(journal(page)).toContainText('开始日期不能晚于结束日期')
  await page.getByLabel('交易结束日期').fill('2024-03-31')
  await expect(entries).toHaveCount(1)
  await noOverflow(page)
  await click(page, '重置筛选')
  await click(page, '筛选交易')
  await entries.first().locator('.cryptoExchange').click()
  await expect(details).toContainText('路径 USDT')
  await page.screenshot({ path: 'tmp/screens/crypto-trade-info.jpg', quality: 94 })
  await noOverflow(page)
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 })
    const value = (await entries.first().locator('[data-label="折合美元"]').boundingBox())!
    const actions = (await entries.first().locator('.cryptoTools').boundingBox())!
    expect(actions.x).toBeGreaterThanOrEqual(value.x + value.width - 1)
    expect(Math.abs(actions.y + actions.height / 2 - value.y - value.height / 2)).toBeLessThan(3)
  }
  await page.screenshot({ path: 'tmp/screens/crypto-mobile.jpg', quality: 94 })
  await page.setViewportSize({ width: 1440, height: 970 })
  await details.getByTitle('编辑记录').click()
  await expect(field(page, '路径')).toBeHidden()
  await page.screenshot({ path: 'tmp/screens/crypto-editor.jpg', quality: 94 })
  await field(page, '买入数量').fill('180')
  await field(page, '美元总额').fill('180')
  await click(page, '保存修改')
  await expect(entries.first()).toContainText('$180.00')
  await expect(details).toContainText('路径 USDT')
  await details.getByTitle('删除记录').click()
  await click(page, '取消')
  await expect(entries).toHaveCount(3)
  await expect(details).toContainText('路径 USDT')
  await details.getByTitle('删除记录').click()
  await click(page, '确认删除')
  await expect(entries).toHaveCount(2)
  await expect(journal(page)).toContainText('2 笔记录')
  await click(page, '持仓')
  await expect(metrics).toContainText('+$150.00')
  await metrics.click()
  await expect(facts.locator('dd').nth(3)).toHaveText('$0.00')
  expect((await request<Journal>(page, path)).rows).toHaveLength(2)
  expect((await request<Journal>(page, 'crypto?scope=family')).rows).toHaveLength(0)
  expect((await request<{ current: object }>(page, 'state?scope=' + owner)).current).toEqual(before.current)
  await openPage(page, '账户与资产')
  await openPage(page, '专项资产')
  await expect(metrics).toContainText('$1,150.00')
  expect(errors).toEqual([])
})

function worksheet(extra = 0) {
  const bytes = execFileSync(
    process.platform === 'win32' ? '.venv\\Scripts\\python.exe' : '.venv/bin/python',
    [
      '-X',
      'utf8',
      '-c',
      [
        'import openpyxl, sys, io',
        'wb=openpyxl.Workbook()',
        'w=wb.active; w.title="BTC"',
        'headers=["日期","卖出","卖出数量","买入","买入数量","路径"]',
        'w.append(headers)',
        'w.append(["2024-02-05","USDC/USDT","40","BTC","0.0008","测试","合成备注"])',
        'w.append(["2024-02-05","RMB","700","BTC",".002","mock"])',
        'w=wb.create_sheet("Fiat-Crypto"); w.append(headers)',
        'w.append(["2024-01-03","USD","40","USDC","40","测试"])',
        'w.append(["2024-01-01","USD","60","USDT","60","测试"])',
        'for i in range(' + extra + '): w.append(["2024-03-01","USD",i+100,"USDC",i+100,"模拟"])',
        'out=io.BytesIO(); wb.save(out); sys.stdout.buffer.write(out.getvalue())',
      ].join('\n'),
    ],
  )
  return {
    name: 'synthetic.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: bytes,
  }
}
test('spreadsheet review, automatic sequencing and exact split without posting twice', async ({ page }) => {
  const owner = await prepare(page)
  const file = worksheet()
  await click(page, '导入表格')
  await field(page, '交易表文件').setInputFiles(file)
  await expect(dialog(page)).toContainText('已选 4 行')
  await expect(btn(page, '确认导入 4 笔')).toBeDisabled()
  expect((await request<Journal>(page, 'crypto?scope=' + owner)).rows).toHaveLength(0)
  await expect(dialog(page)).not.toContainText(/同日顺序|人民币总额/)
  await expect(btn(page, '查看入账顺序')).toBeDisabled()
  await btn(page, '查看 1 行待确认记录').click()
  await field(page, '实际卖出币种 BTC!2').selectOption('split')
  await field(page, 'USDC 卖出数量').fill('15.1')
  await field(page, 'USDC 对应买入 BTC').fill('0.000301')
  await expect(dialog(page)).toContainText('24.9 USDT → 0.000499 BTC')
  await noOverflow(page)
  await click(page, '确认导入 5 笔')
  await expect(dialog(page)).toHaveCount(0)
  await expect(journal(page).locator('.cryptoLine')).toHaveCount(5)
  const saved = await request<Journal>(page, 'crypto?scope=' + owner)
  expect(Object.keys(saved.views)).toEqual(['USD'])
  for (const row of saved.rows) {
    for (const field of ['sheet', 'line', 'order', 'origin', 'cny']) expect(row).not.toHaveProperty(field)
    expect(row.values).not.toHaveProperty('CNY')
  }
  await expect(page.getByLabel('来源工作表')).toHaveCount(0)
  await expect(journal(page)).not.toContainText(/顺序|Fiat-Crypto|BTC · \d+ 行|BTC!/)
  await click(page, '筛选交易')
  await page.getByLabel('搜索投资记录').fill('Fiat-Crypto')
  await expect(journal(page).locator('.cryptoLine')).toHaveCount(0)
  await click(page, '重置筛选')
  await page.getByLabel('交易币种').selectOption('BTC')
  await expect(journal(page).locator('.cryptoLine')).toHaveCount(3)
  await click(page, '重置筛选')
  await expect(page.locator('.toast')).toHaveCount(0)
  await page.screenshot({ path: 'tmp/screens/crypto-imported.jpg', quality: 94 })
  await journal(page)
    .locator('.cryptoLine')
    .first()
    .getByRole('button', { name: /交易详情/ })
    .click()
  await journal(page).getByTitle('编辑记录').click()
  await expect(dialog(page)).not.toContainText(/原表|顺序|人民币|BTC!/)
  await dialog(page).getByText('补充', { exact: true }).click()
  await expect(field(page, '备注')).toHaveValue('合成备注')
  await click(page, '取消')
  await expect(journal(page)).toContainText('合成备注')
  await click(page, '导入表格')
  await field(page, '交易表文件').setInputFiles(file)
  await expect(dialog(page)).toContainText('重复 4 行')
  await expect(btn(page, '确认导入 0 笔')).toBeDisabled()
  await click(page, '取消')
  expect((await request<Journal>(page, 'crypto?scope=' + owner)).rows).toHaveLength(5)
  await page.getByLabel('筛选专项').selectOption('')
  await click(page, '查看详情 Crypto')
  await journal(page)
    .getByRole('button', { name: /笔待补美元折算/ })
    .click()
  await expect(page.getByLabel('交易状态')).toHaveValue('pending')
  await expect(journal(page).locator('.cryptoLine')).toHaveCount(1)
  await expect(journal(page).locator('.cryptoLine')).toContainText('700 CNY')
  await page.getByLabel('交易状态').selectOption('estimated')
  await expect(journal(page).locator('.cryptoLine')).toHaveCount(2)
  await expect(journal(page)).toContainText('≈ $15.10')
  await expect(journal(page)).toContainText('≈ $24.90')
})

test('split timestamps show the actual execution order and preserve selected rows', async ({ page }) => {
  await prepare(page)
  await click(page, '导入表格')
  await field(page, '交易表文件').setInputFiles({
    name: 'fills.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      [
        '日期,时间,卖出币种,卖出数量,买入币种,买入数量',
        '2024-04-20,18:00,USD,300,BTC,1',
        '2024-04-20,09:00,USD,100,BTC,1',
        '2024-04-20,10:00,BTC,1,USD,150',
      ].join('\n'),
    ),
  })
  await expect(dialog(page).locator('.cryptoPreviewItem')).toHaveCount(3)
  await click(page, '调整列对应')
  await field(page, '单独时间对应列').selectOption('')
  await click(page, '应用列设置')
  await expect(dialog(page)).toContainText('时间 列未用于成交时间')
  await click(page, '调整列对应')
  await field(page, '单独时间对应列').selectOption('1')
  await click(page, '应用列设置')
  await expect(dialog(page)).not.toContainText('列未用于成交时间')
  await click(page, '查看入账顺序')
  const fills = dialog(page).locator('.executionRow')
  await expect(fills).toHaveCount(3)
  await expect(fills.first()).toContainText('09:00')
  await expect(fills.last()).toContainText('18:00')
  await click(page, '返回预览')
  await expect(dialog(page).getByRole('checkbox', { checked: true })).toHaveCount(3)
  await click(page, '确认导入 3 笔')
  await expect(journal(page).locator('.cryptoLine')).toHaveCount(3)
  await journal(page).locator('.cryptoSummary summary').click()
  await expect(journal(page).locator('.cryptoFacts')).toContainText('+$50.00')
})

test('USDT and USDC estimates cover both directions and yield to a manual amount', async ({ page }) => {
  const details: string[] = []
  page.on('request', (req) => {
    if (new URL(req.url()).pathname === '/api/crypto') details.push(req.url())
  })
  const owner = await prepare(page)
  expect(details).toHaveLength(0)
  await click(page, '导入表格')
  await field(page, '交易表文件').setInputFiles({
    name: 'stable.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      [
        '日期,卖出,卖出数量,买入,买入数量,路径',
        '2024-01-02,CNY,7100,USDT,1000,账户',
        '2024-02-06,USDT,600,BTC,0.01,买入',
        '2024-03-08,BTC,0.002,USDC,150,卖出',
        '2024-03-10,USDC,150,USD,149,回收',
      ].join('\n'),
    ),
  })
  const preview = dialog(page).locator('.cryptoPreviewItem')
  await expect(preview).toHaveCount(4)
  await expect(preview.locator('small[title]')).toHaveText([
    '≈ $1,000.00',
    '≈ $600.00',
    '≈ $150.00',
    '$149.00',
  ])
  await click(page, '确认导入 4 笔')
  const panel = journal(page)
  await expect(panel.locator('.cryptoLine')).toHaveCount(4)
  await expect(panel).not.toContainText('待补')
  await expect(panel.locator('.cryptoMetrics')).toContainText('$851.00')
  await click(page, '筛选交易')
  await page.getByLabel('交易状态').selectOption({ label: '稳定币估算' })
  await expect(panel).toContainText('符合条件 3 笔')
  const first = panel.locator('.cryptoLine').first()
  await expect(first).toContainText('≈ $150.00')
  await first.locator('.cryptoExchange').click()
  await expect(panel.locator('.cryptoMore')).toContainText('1 USDC ≈ 1 USD')
  await noOverflow(page)
  await page.screenshot({ path: 'tmp/screens/crypto-stable.jpg', quality: 95 })
  await panel.getByTitle('编辑记录').click()
  await expect(dialog(page)).not.toContainText('按成交日行情重新折算')
  await field(page, '美元总额').fill('149.5')
  await click(page, '保存修改')
  await expect(panel).toContainText('符合条件 2 笔')
  await click(page, '重置筛选')
  await expect(panel.locator('.cryptoLine').nth(1)).toContainText('$149.50')
  await click(page, '持仓')
  await expect(panel.locator('.cryptoEstimates')).toContainText('含 2 笔估算')
  await panel.screenshot({ path: 'tmp/screens/crypto-estimates.jpg', quality: 94 })
  await panel.locator('.cryptoEstimates').click()
  await expect(page.getByLabel('交易状态')).toHaveValue('estimated')
  await expect(panel.locator('.cryptoLine')).toHaveCount(2)
  const before = details.length
  await page.getByLabel('筛选专项').selectOption('')
  await expect(panel.locator('.cryptoEstimates')).toContainText('含 2 笔估算')
  expect(details).toHaveLength(before)
  await panel.locator('.cryptoEstimates').click()
  await expect(page.getByLabel('交易状态')).toHaveValue('estimated')
  await expect(panel.locator('.cryptoLine')).toHaveCount(2)
  await expect.poll(() => details.length).toBeGreaterThan(before)
  const saved = await request<Journal>(page, 'crypto?scope=' + owner)
  expect(saved.views.USD.pending).toBe(0)
  expect(saved.rows[1].values.USD).toEqual({ amount: '149.5', source: '手填总额' })
})

test('a duplicate discovered after splitting requires explicit confirmation without losing other choices', async ({
  page,
}) => {
  const owner = await prepare(page)
  const path = 'crypto?scope=' + owner
  const { rev } = await request<Journal>(page, path)
  await request(page, 'mutate/crypto_trade', {
    rev,
    book: owner,
    on: '2024-02-05',
    sell: 'USDC',
    sold: '15.1',
    buy: 'BTC',
    bought: '0.000301',
    path: '测试',
  })
  await page.reload()
  await page.getByLabel('切换账本', { exact: true }).selectOption(owner)
  await openPage(page, '专项资产')
  await expect(journal(page)).toContainText('1 笔记录')
  await click(page, '导入表格')
  await field(page, '交易表文件').setInputFiles(worksheet())
  await expect(dialog(page)).toContainText('已选 4 行')
  await expect(field(page, '导入 BTC!3')).toBeChecked()
  await field(page, '实际卖出币种 BTC!2').selectOption('split')
  await field(page, 'USDC 卖出数量').fill('15.1')
  const bought = field(page, 'USDC 对应买入 BTC')
  await bought.fill('0.000301')
  await bought.press('Enter')
  await expect(btn(page, '确认导入 5 笔')).toBeEnabled()
  await click(page, '确认导入 5 笔')
  const flag = field(page, '确认重复并导入 BTC!2')
  await expect(flag).not.toBeChecked()
  await expect(dialog(page)).toContainText('存在相同记录')
  expect((await request<Journal>(page, path)).rows).toHaveLength(1)
  await flag.check()
  await expect(bought).toHaveValue('0.000301')
  await click(page, '确认导入 5 笔')
  await expect(dialog(page)).toHaveCount(0)
  const after = await request<Journal>(page, path)
  expect(after.rows).toHaveLength(6)
  expect(after.rows.find((r) => r.path === 'mock')).toMatchObject({
    sell: 'CNY',
    sold: '700',
    buy: 'BTC',
    bought: '0.002',
  })
})

test('paging 91 synthetic rows cannot submit them, and an outdated review can be refreshed', async ({
  page,
}) => {
  const owner = await prepare(page)
  const path = 'crypto?scope=' + owner
  const original = await request<Journal>(page, path)
  await click(page, '导入表格')
  await field(page, '交易表文件').setInputFiles(worksheet(87))
  await expect(dialog(page)).toContainText('已选 91 行')
  await dialog(page).getByLabel('导入 BTC!2', { exact: true }).uncheck()
  const confirm = btn(page, '确认导入 90 笔')
  await expect(confirm).toBeEnabled()
  await dialog(page).getByRole('button', { name: '下一页' }).click()
  await expect(dialog(page).locator('.pages')).toContainText('2 / 10')
  await expect(confirm).toBeEnabled()
  await dialog(page).getByRole('button', { name: '上一页' }).click()
  await field(page, '导入 BTC!3').press('Enter')
  await expect(dialog(page)).toContainText('已选 90 行')
  await field(page, '筛选预览行').selectOption('selected')
  expect((await request<Journal>(page, path)).rev).toBe(original.rev)
  await click(page, '取消')
  expect((await request<Journal>(page, path)).rows).toHaveLength(0)
  await click(page, '导入表格')
  await field(page, '交易表文件').setInputFiles(worksheet(87))
  await btn(page, '查看 1 行待确认记录').click()
  await field(page, '实际卖出币种 BTC!2').selectOption('USDC')
  await expect(btn(page, '确认导入 91 笔')).toBeEnabled()
  await request(page, 'mutate/crypto_trade', {
    rev: original.rev,
    book: owner,
    on: '2024-01-01',
    kind: 'opening',
    buy: 'BTC',
    bought: 1,
    usd: 50000,
  })
  // An idle tab checks revisions about every 10 seconds. Allow one full poll and reload.
  await expect(btn(page, '确认导入 91 笔')).toBeDisabled({ timeout: 15_000 })
  await expect(dialog(page)).toContainText('账本已更新，请重新预览文件。')
  await expect(btn(page, '重新预览')).toBeVisible()
  expect((await request<Journal>(page, path)).rows).toHaveLength(1)
  await click(page, '重新预览')
  await expect(dialog(page)).toContainText('已选 91 行')
  await field(page, '实际卖出币种 BTC!2').selectOption('USDC')
  await click(page, '确认导入 91 笔')
  await expect(dialog(page)).toHaveCount(0)
  await expect(journal(page)).toContainText('92 笔记录')
  expect((await request<Journal>(page, path)).rows).toHaveLength(92)
})

test('expanded editor keeps saving and duplicate review visible on short and narrow windows', async ({
  page,
}) => {
  const owner = await prepare(page)
  await click(page, '记一笔')
  await field(page, '卖出数量').fill('700')
  await field(page, '买入数量').fill('0.001')
  await click(page, '保存记录')
  await expect(journal(page)).toContainText('1 笔记录')
  await click(page, '记一笔')
  await field(page, '卖出数量').fill('700')
  await field(page, '买入数量').fill('0.001')
  await expect(field(page, '卖出')).toHaveValue('USD')
  await expect(field(page, '美元总额')).toHaveCount(0)
  await dialog(page).locator('summary').filter({ hasText: '手续费' }).click()
  const submit = btn(page, '保存记录')
  for (const width of [1200, 320]) {
    await page.setViewportSize({ width, height: 680 })
    await dialog(page)
      .locator('.dialogBody')
      .evaluate((el) => {
        el.scrollTop = 0
      })
    await expect(submit).toBeInViewport({ ratio: 1 })
  }
  await submit.click()
  await expect(dialog(page).getByRole('alert')).toContainText('相同交易')
  await expect(dialog(page).getByRole('alert')).toBeInViewport({ ratio: 1 })
  await expect(submit).toBeInViewport({ ratio: 1 })
  await field(page, '已核对重复提示，确为另一笔成交').check()
  await submit.click()
  await expect(dialog(page)).toHaveCount(0)
  expect((await request<Journal>(page, 'crypto?scope=' + owner)).rows).toHaveLength(2)
})

test('opening cost and wallet fees reconcile with physical token balances without posting', async ({
  page,
}) => {
  const owner = await prepare(page)
  const path = 'crypto?scope=' + owner
  const { rev } = await request<Journal>(page, path)
  await request(page, 'mutate/position', {
    rev,
    book: owner,
    on: '2024-01-01',
    name: '模拟数量账户',
    category: 'crypto',
    unit: 'BTC',
    value: '0.009',
  })
  await page.reload()
  await page.getByLabel('切换账本', { exact: true }).selectOption(owner)
  await openPage(page, '专项资产')
  await expect(journal(page)).toContainText('模拟投资组合')
  await page.getByLabel('筛选专项').selectOption({ label: 'Crypto' })
  await click(page, '补记期初')
  await field(page, '日期').fill('2024-01-01')
  await field(page, '期初数量').fill('0.01')
  await expect(field(page, '人民币期初成本')).toHaveCount(0)
  await field(page, '美元期初成本').fill('600')
  await click(page, '保存记录')
  await expect(journal(page)).toContainText('1 笔记录')
  await click(page, '持仓')
  await expect(journal(page)).toContainText('1 项数量差异')
  await journal(page).locator('.cryptoDiscrepancies').click()
  await expect(journal(page).locator('.cryptoDiscrepancies')).toContainText('显示全部')
  await journal(page).locator('.cryptoLine').first().click()
  await expect(journal(page).locator('.cryptoMore')).toContainText('账户实数 0.009')
  await expect(journal(page).locator('.cryptoMore')).toContainText('0.001 BTC')
  await expect(journal(page).locator('.cryptoMetrics')).toContainText('待核对')
  await click(page, '记一笔')
  await expect(btn(page, '钱包互转')).toHaveCount(0)
  await click(page, '更多交易类型')
  await click(page, '钱包互转')
  await field(page, '日期').fill('2024-02-01')
  await field(page, '转账数量').fill('.005')
  await dialog(page).locator('summary').filter({ hasText: '手续费' }).click()
  await field(page, '手续费').fill('.001')
  await click(page, '保存记录')
  await expect(journal(page)).toContainText('2 笔记录')
  await click(page, '持仓')
  await expect(journal(page).locator('.cryptoMetrics')).toContainText('+$75.00')
  await expect(journal(page).locator('.cryptoDiscrepancies')).toHaveCount(0)
  await expect(journal(page).locator('.cryptoHoldings')).not.toContainText(/一致|差额|未关联/)
  await expect(journal(page).locator('.cryptoMetrics strong')).toHaveText(['$675.00', '$600.00', '+$75.00'])
  await click(page, '持仓分布与长期趋势')
  await journal(page).getByText('月末明细').click()
  await expect(journal(page).locator('.cryptoHistoryRow').nth(1)).toContainText('$600.00')
  const usd = (await request<Journal>(page, path)).views.USD
  expect(usd.holdings[0]).toMatchObject({
    size: '0.009',
    actual: '0.009',
    cost: '540.00',
    realized: '-60.00',
  })
  expect(usd.net).toBe('0.00')
})

test('collapsed supplements retain fees, paths and notes and require an explicit fee currency after a change', async ({
  page,
}) => {
  const owner = await prepare(page)
  await click(page, '记一笔')
  await expect(btn(page, '期初持仓')).toHaveCount(0)
  await expect(field(page, '手续费')).toBeHidden()
  await field(page, '卖出数量').fill('1000')
  await field(page, '买入数量').fill('0.01')
  await dialog(page).getByText('补充', { exact: true }).click()
  await field(page, '手续费').fill('2')
  await expect(field(page, '手续费币种')).toHaveValue('USD')
  await field(page, '路径').fill('现货账户')
  await field(page, '备注').fill('分批买入')
  await click(page, '保存记录')
  const area = journal(page)
  await expect(area.locator('.cryptoMetrics strong').nth(1)).toHaveText('$1,002.00')
  const toggle = area.getByRole('button', { name: /^交易详情 / })
  await toggle.focus()
  await page.keyboard.press('Enter')
  const detail = area.locator('.cryptoTransactions .cryptoMore')
  await expect(detail.locator('dd')).toHaveText(['现货账户', '2 USD', '分批买入'])
  await detail.getByTitle('编辑记录').click()
  await expect(field(page, '手续费')).toBeHidden()
  await field(page, '买入数量').fill('0.02')
  await click(page, '保存修改')
  await expect(dialog(page)).toHaveCount(0)
  await expect(detail.locator('dd')).toHaveText(['现货账户', '2 USD', '分批买入'])
  await detail.getByTitle('编辑记录').click()
  await field(page, '卖出').selectOption('USDT')
  await expect(field(page, '手续费')).toBeVisible()
  await expect(dialog(page)).toContainText('重选手续费币种')
  await expect(btn(page, '保存修改')).toBeDisabled()
  await field(page, '手续费币种').selectOption('USDT')
  await expect(btn(page, '保存修改')).toBeEnabled()
  await click(page, '取消')
  const saved = await request<Journal>(page, 'crypto?scope=' + owner)
  expect(saved.rows[0]).toMatchObject({
    bought: '0.02',
    fee: '2',
    feeUnit: 'USD',
    note: '分批买入',
    path: '现货账户',
  })
  expect(saved.views.USD.invested).toBe('1002.00')
})

test('missing opening cost can be filled through its warning without changing the holding', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  const owner = await prepare(page)
  await click(page, '记一笔')
  await click(page, '更多交易类型')
  await expect(dialog(page).getByRole('group', { name: '交易类型' }).getByRole('button')).toHaveText([
    '期初持仓',
    '钱包互转',
    '外部转入',
    '外部转出',
    '奖励到账',
  ])
  await click(page, '期初持仓')
  await expect(field(page, '手续费')).toHaveCount(0)
  await field(page, '期初数量').fill('0.01')
  await click(page, '保存记录')
  await expect(journal(page).locator('.cryptoTransactions')).toContainText('待补期初成本')
  await click(page, '持仓')
  await expect(journal(page).locator('.cryptoMetrics strong')).toHaveText([
    '$750.00',
    '待补期初成本',
    '待核对',
  ])
  await click(page, '1 笔待补期初成本')
  await expect(page.getByLabel('交易状态')).toHaveValue('pending')
  await expect(journal(page).locator('.cryptoTrades')).not.toContainText('行情中心')
  await click(page, '待补期初成本')
  await field(page, '美元期初成本').fill('0')
  await click(page, '保存修改')
  await expect(journal(page).locator('.cryptoMetrics strong')).toHaveText(['$750.00', '$0.00', '+$750.00'])
  await click(page, '持仓')
  await expect(journal(page).locator('.cryptoIssues')).toHaveCount(0)
  await expect(journal(page).locator('.cryptoPositions .cryptoLine').first()).toContainText('0.01')
  await noOverflow(page, [390, 320])
  const saved = await request<Journal>(page, 'crypto?scope=' + owner)
  expect(saved.rows).toHaveLength(1)
  expect(saved.views.USD).toMatchObject({ opening: '0.00', invested: '0.00', gain: '750.00' })
})
