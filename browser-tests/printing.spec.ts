import { clickSetting, click, openPage, openDemo, lastMonth } from './navigation'
import { test, expect, Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'

const pdfText = async (page: Page) => {
  const bytes = await page.pdf({ preferCSSPageSize: true, printBackground: true })
  const python = process.platform === 'win32' ? '.venv\\Scripts\\python.exe' : '.venv/bin/python'
  const extract =
    'import sys,json,io,pypdf; r=pypdf.PdfReader(io.BytesIO(sys.stdin.buffer.read())); print(json.dumps([p.extract_text() for p in r.pages]))'
  return JSON.parse(execFileSync(python, ['-c', extract], { input: bytes }).toString()) as string[]
}

test('multi-page statement emits only the chosen data in PDF, masked by default', async ({ page }) => {
  test.setTimeout(90000)
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await openDemo(page)
  await openPage(page, '数据管理')
  await page.locator('.headActions').getByText('导入表格').click()
  const on = await lastMonth(page)
  const precise = '9,007,199,254,740,993.21'
  const csv = [
    '账户名称,分类,单位,余额或数量,核对日',
    ...Array.from(
      { length: 96 },
      (_, i) =>
        'WLP' +
        String(i).padStart(4, '0') +
        ',活期,CNY,' +
        (i === 0 ? precise.replaceAll(',', '') : '2468135.97') +
        ',' +
        on,
    ),
  ].join('\n')
  await page
    .getByLabel('导入文件')
    .setInputFiles({ name: 'print.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
  await click(page, '确认导入 96 行')
  await click(page, '完成')
  await openPage(page, '账户与资产')
  await click(page, '管理分类')
  await page.getByLabel('选择分类').selectOption('活期')
  await page.getByLabel('分类名称').fill('WL-private')
  await click(page, '保存分类')
  await expect(page.locator('.accountTable')).toContainText('WL-private')
  const search = page.getByLabel('查找账户')
  const rows = page.locator('.accountTable tbody tr')
  await search.fill('WLP')
  await expect(rows).toHaveCount(15)
  await expect(rows.first()).toContainText('WLP0000')
  await expect(rows.first()).toContainText('¥' + precise)
  await click(page, '下一页')
  await expect(rows.first()).toContainText('WLP0015')
  await search.fill('WLP0095')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('WLP0095')
  await expect(page.getByRole('button', { name: '下一页' })).toHaveCount(0)
  await search.fill('WLP')
  await expect(rows.first()).toContainText('WLP0000')

  await clickSetting(page, '管理账本')
  await click(page, '编辑账本 个人')
  await page.getByLabel('账本名称').fill('WL-book-private')
  await click(page, '保存账本')
  await expect(page.getByRole('dialog')).toHaveAccessibleName('管理账本')
  await click(page, '关闭')
  await openPage(page, '月度对账')
  await click(page, '上月')
  await click(page, '完成对账')
  await page.getByLabel('对账备注').fill('WL-note-private')
  await click(page, '确认并保存月报')
  await page.locator('.monthStatus button').click()
  await expect(page.locator('.snapshot')).toBeVisible()
  const statementAmount = page
    .locator('.snapshotTable tr')
    .filter({ hasText: 'WLP0000' })
    .locator('td')
    .nth(3)
  await expect(statementAmount).toHaveText('¥' + precise)
  await expect(page.locator('.printReport')).not.toContainText(precise)
  await click(page, '行情证据')
  await expect(page.locator('.snapshotTable')).toHaveCount(0)
  const masked = await pdfText(page)
  expect(masked.length).toBeGreaterThan(1)
  expect(masked.join('')).toContain('Worthline')
  expect(masked.join('').replace(/\s/g, '')).not.toMatch(
    /WLP\d+|2,468,135|9,007,199|WL-note-private|WL-private|WL-book-private/,
  )
  await click(page, '核对差异')
  await expect(page.locator('.snapshot')).toContainText('WLP0000')
  await click(page, '持仓明细')
  await expect(statementAmount).toHaveText('¥' + precise)
  await page.getByLabel('脱敏打印').uncheck()
  await expect(page.locator('.printReport')).toContainText('¥' + precise)
  const full = await pdfText(page)
  const text = full.join('').replace(/\s/g, '')
  expect(full.length).toBeGreaterThan(1)
  expect(text).toContain('WL-note-private')
  expect(text).toContain('WL-private')
  expect(text).toContain('WL-book-private')
  expect(text).toContain('2,468,135.97')
  expect(text).toContain(precise)
  expect(text).toContain('WLP0095')
  expect(text.match(/WLP\d{4}/g)).toHaveLength(96)
  console.log('PDF pages, masked and full', masked.length, full.length)
  await click(page, '关闭')
  await page.locator('.side').getByLabel('退出演示').click()
  await page.getByRole('dialog').getByText('退出演示', { exact: true }).click()
})
