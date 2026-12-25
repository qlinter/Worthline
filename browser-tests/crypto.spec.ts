import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { openDemo, openPage, click, btn, request } from './navigation'
import type { Journal } from '../ui/crypto'

const journal = (page: Page) => page.getByRole('region', { name: 'Crypto' })
const dialog = (page: Page) => page.getByRole('dialog')
const field = (page: Page, name: string) => dialog(page).getByLabel(name, { exact: true })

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
    const bad = await page.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll(
          '.cryptoJournal, .cryptoPanel, .cryptoHeading, .cryptoPreview, .cryptoEditor, .cryptoImport, .cryptoTableWrap, dialog[open] .dialogBody',
        ),
      ]
        .filter((el) => el.scrollWidth > el.clientWidth + 2)
        .map((el) => [el.className, el.clientWidth, el.scrollWidth]),
    )
    expect(bad, 'overflow at ' + width).toEqual([])
  }
  await page.setViewportSize({ width: 1440, height: 970 })
}

test('independent CNY and USD basis, edits, filtering and removal on a separate book', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const owner = await prepare(page)
  const path = 'crypto?scope=' + owner
  const before = await request<{ current: object }>(page, 'state?scope=' + owner)
  for (const [on, sell, sold, buy, bought, usd, cny] of [
    ['2024-01-02', 'CNY', '7000', 'USDT', '1000', '1000', ''],
    ['2024-02-06', 'USDT', '600', 'BTC', '0.01', '600', '4200'],
    ['2024-03-08', 'BTC', '0.002', 'USDT', '150', '150', '1050'],
  ]) {
    await click(page, '记一笔')
    await field(page, '日期').fill(on)
    await field(page, '卖出').selectOption(sell)
    await field(page, '买入').selectOption(buy)
    await field(page, '卖出数量').fill(sold)
    await field(page, '买入数量').fill(bought)
    await field(page, '路径').fill('路径 ' + buy)
    await dialog(page).getByText('成交折算与手续费', { exact: false }).click()
    if (cny) await field(page, '人民币总额').fill(cny)
    await field(page, '美元总额').fill(usd)
    if (sell === 'CNY') await noOverflow(page, [390, 320])
    await click(page, '保存记录')
    await expect(dialog(page)).toHaveCount(0)
    await expect(journal(page).locator('.cryptoTransactions')).toContainText(on)
  }
  await click(page, '投资概览')
  const metrics = journal(page).locator('.cryptoMetrics')
  await expect(metrics).toContainText('+¥1,050.00')
  await expect(metrics).toContainText('¥8,050.00')
  await expect(metrics).toContainText('+¥210.00')
  await noOverflow(page)
  await click(page, '美元')
  await expect(metrics).toContainText('+$150.00')
  await expect(metrics).toContainText('+$30.00')
  await expect(metrics).not.toContainText('¥')
  await journal(page).getByRole('button', { name: '持仓分析', exact: true }).first().click()
  await expect(journal(page).locator('.cryptoHoldings')).toContainText('$60,000')
  await noOverflow(page, [1200, 950, 750, 320])
  await click(page, '交易记录')
  await page.getByLabel('交易币种').selectOption('BTC')
  const entries = journal(page).locator('.cryptoLine')
  await expect(entries).toHaveCount(2)
  await page.getByLabel('搜索投资记录').fill('路径 BTC')
  await expect(entries).toHaveCount(1)
  await click(page, '重置筛选')
  await expect(entries).toHaveCount(3)
  await noOverflow(page)
  await entries.first().getByTitle('编辑记录').click()
  await field(page, '买入数量').fill('180')
  await field(page, '美元总额').fill('180')
  await field(page, '人民币总额').fill('1260')
  await click(page, '保存修改')
  await expect(entries.first()).toContainText('$180.00')
  await entries.first().getByTitle('删除记录').click()
  await click(page, '取消')
  await expect(entries).toHaveCount(3)
  await entries.first().getByTitle('删除记录').click()
  await click(page, '确认删除')
  await expect(entries).toHaveCount(2)
  await expect(journal(page)).toContainText('2 笔记录')
  await click(page, '投资概览')
  await expect(metrics).toContainText('+$150.00')
  await expect(metrics).toContainText('已实现 $0.00')
  expect((await request<Journal>(page, path)).rows).toHaveLength(2)
  expect((await request<Journal>(page, 'crypto?scope=family')).rows).toHaveLength(0)
  expect((await request<{ current: object }>(page, 'state?scope=' + owner)).current).toEqual(before.current)
  await openPage(page, '账户与资产')
  await openPage(page, '专项资产')
  await expect(btn(page, '美元')).toHaveAttribute('aria-pressed', 'true')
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
test('spreadsheet review, same-day order and exact split without posting twice', async ({ page }) => {
  const owner = await prepare(page)
  const file = worksheet()
  await click(page, '导入表格')
  await field(page, '交易表文件').setInputFiles(file)
  await expect(dialog(page)).toContainText('已选 4 行')
  await expect(btn(page, '确认导入 4 笔')).toBeDisabled()
  expect((await request<Journal>(page, 'crypto?scope=' + owner)).rows).toHaveLength(0)
  await field(page, '同日顺序 BTC!2').fill('55')
  await btn(page, '查看 1 行待确认记录').click()
  await field(page, '实际卖出币种 BTC!2').selectOption('split')
  await field(page, 'USDC 卖出数量').fill('15.1')
  await field(page, 'USDC 对应买入 BTC').fill('0.000301')
  await expect(dialog(page)).toContainText('24.9 USDT → 0.000499 BTC')
  await noOverflow(page)
  await click(page, '确认导入 5 笔')
  await expect(dialog(page)).toHaveCount(0)
  await expect(journal(page).locator('.cryptoLine')).toHaveCount(5)
  await page.getByLabel('来源工作表').selectOption('BTC')
  await expect(journal(page).locator('.cryptoLine')).toHaveCount(3)
  await expect(journal(page)).toContainText('#55')
  await journal(page).locator('.cryptoLine').first().getByTitle('查看折算依据').click()
  await expect(journal(page)).toContainText('合成备注')
  await click(page, '导入表格')
  await field(page, '交易表文件').setInputFiles(file)
  await expect(dialog(page)).toContainText('重复 4 行')
  await expect(btn(page, '确认导入 0 笔')).toBeDisabled()
  await click(page, '取消')
  expect((await request<Journal>(page, 'crypto?scope=' + owner)).rows).toHaveLength(5)
  await page.getByLabel('筛选专项').selectOption('')
  await click(page, '查看详情 Crypto')
  await click(page, '美元')
  await journal(page)
    .getByRole('button', { name: /笔待补美元折算/ })
    .click()
  await expect(page.getByLabel('交易状态')).toHaveValue('pending')
  await expect(journal(page).locator('.cryptoLine')).toHaveCount(3)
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
  await field(page, '同日顺序 BTC!3').fill('35')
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
  expect(after.rows.find((r) => r.path === 'mock')?.order).toBe(35)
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
  await field(page, '同日顺序 BTC!3').press('Enter')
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
    cny: 350000,
    usd: 50000,
  })
  await click(page, '确认导入 91 笔')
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
  await dialog(page).getByText('成交折算与手续费', { exact: false }).click()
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
  await field(page, '人民币期初成本').fill('4200')
  await field(page, '美元期初成本').fill('600')
  await click(page, '保存记录')
  await expect(journal(page)).toContainText('1 笔记录')
  await click(page, '投资概览')
  await expect(journal(page)).toContainText('1 项数量差异')
  await expect(journal(page).locator('.cryptoMetrics')).toContainText('待核对')
  await click(page, '记一笔')
  await click(page, '钱包互转')
  await field(page, '日期').fill('2024-02-01')
  await field(page, '转账数量').fill('.005')
  await dialog(page).locator('summary').filter({ hasText: '手续费' }).click()
  await field(page, '手续费').fill('.001')
  await click(page, '保存记录')
  await expect(journal(page)).toContainText('2 笔记录')
  await click(page, '投资概览')
  await click(page, '美元')
  await expect(journal(page).locator('.cryptoMetrics')).toContainText('+$75.00')
  await expect(journal(page).locator('.cryptoHoldings')).toContainText('一致')
  const usd = (await request<Journal>(page, path)).views.USD
  expect(usd.holdings[0]).toMatchObject({
    size: '0.009',
    actual: '0.009',
    cost: '540.00',
    realized: '-60.00',
  })
  expect(usd.net).toBe('0.00')
})
