import { test, expect, Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { demoGallery } from './gallery'
const gallery = demoGallery()
const screenshot = async (page: Page, label: string) => {
  mkdirSync('tmp/screens', { recursive: true })
  await gallery.capture(page, label)
  await page.screenshot({ path: 'tmp/screens/' + label + '.png', fullPage: true, animations: 'disabled' })
}
const click = async (p: Page, label: string) => p.getByRole('button', { name: label, exact: true }).click()
const checkPage = async (p: Page, label: string) => {
  await click(p, label)
  await expect(p.locator('h1')).toHaveText(label)
}
test('demo, pages and responsive layout', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.goto('/')
  await expect(page.getByText('体验演示账本')).toBeVisible()
  await screenshot(page, 'welcome')
  if (process.env.WL_E2E_EXE === '1') {
    await page.setViewportSize({ width: 390, height: 840 })
    await gallery.capture(page, 'mobile-welcome')
    await page.setViewportSize({ width: 1440, height: 970 })
  }
  await click(page, '体验演示账本')
  await expect(page.locator('.bigNet')).toContainText('¥')
  await expect(page.locator('.trendWrap svg').first()).toBeVisible()
  await screenshot(page, 'overview')
  await click(page, '含专项现金')
  await expect(page.locator('.metricRow')).toContainText('仅看自由现金')
  await click(page, '仅看自由现金')
  await click(page, '隐藏财务信息')
  await expect(page.locator('.bigNet')).not.toBeVisible()
  await click(page, '恢复显示')
  for (const [label, key] of [
    ['账户与资产', 'accounts'],
    ['重大资产变动', 'events'],
    ['财务盘点', 'review'],
    ['历史分析', 'history'],
    ['专项资产', 'special'],
    ['行情中心', 'markets'],
    ['数据管理', 'data'],
  ]) {
    await checkPage(page, label)
    await expect(page.locator('.panel').first()).toBeVisible()
    if (key === 'review') await expect(page.locator('.reviewTable')).toBeVisible()
    if (key === 'history') {
      await expect(page.locator('.attribution')).toBeVisible()
      await expect(page.locator('.periodGrid>button')).toHaveCount(3)
      await expect(page.locator('.periodGrid>button').first()).toBeEnabled()
      await expect(page.locator('.periodGrid>button').nth(1)).toBeDisabled()
    }
    await screenshot(page, key)
  }
  await click(page, '财务总览')
  await page.setViewportSize({ width: 390, height: 840 })
  await expect(page.locator('.trendWrap svg').first()).toBeVisible()
  for (const [label, key] of [
    ['财务总览', 'overview'],
    ['账户与资产', 'accounts'],
    ['重大资产变动', 'events'],
    ['财务盘点', 'review'],
    ['历史分析', 'history'],
    ['专项资产', 'special'],
    ['行情中心', 'markets'],
    ['数据管理', 'data'],
  ]) {
    await click(page, '展开导航')
    await checkPage(page, label)
    await expect(page.locator('.panel').first()).toBeVisible()
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    expect.soft(width, key).toBeLessThanOrEqual(390)
    await screenshot(page, 'mobile-' + key)
  }
  expect(errors).toEqual([])
  gallery.save()
})

test('book names in switching, account purposes, special assets and printed reports', async ({ page }) => {
  await page.goto('/')
  await click(page, '体验演示账本')
  const picker = page.getByLabel('切换账本')
  await expect(picker.locator('option')).toHaveText(['个人', '教育基金', '合并'])
  await expect(page.locator('.switcher strong')).toHaveText('个人')
  await click(page, '账户与资产')
  await page.locator('.headActions').getByText('添加账户').click()
  const dialog = page.getByRole('dialog')
  const owner = dialog.getByLabel('所属账本')
  await expect(owner.locator('option')).toHaveText(['个人', '教育基金'])
  await dialog.getByLabel('资金用途').selectOption({ label: '教育基金' })
  const share = dialog.getByLabel(/教育基金划拨比例/)
  await expect(share).toBeDisabled()
  await expect(share).toHaveValue('100')
  await owner.selectOption('edu')
  await expect(share).toHaveCount(0)
  await owner.selectOption('main')
  await expect(share).toHaveValue('100')
  await click(page, '取消')
  await picker.selectOption({ label: '教育基金' })
  await expect(page.locator('.switcher strong')).toHaveText('教育基金')
  await expect(page.locator('.accountTable')).toContainText('教育基金组合')
  await click(page, '专项资产')
  await expect(page.locator('.scopeHint')).toHaveText('合并')
  await expect(page.getByRole('heading', { name: '教育基金', exact: true })).toBeVisible()
  await click(page, '历史分析')
  await page.locator('.historyTable button').first().click()
  await expect(dialog).toContainText('教育基金 · 确认于')
  await expect(page.locator('.printReport h1')).toContainText('教育基金 ·')
  await dialog.getByRole('button', { name: '关闭', exact: true }).first().click()
  await picker.selectOption({ label: '合并' })
  await expect(page.locator('.switcher strong')).toHaveText('合并')
  await page.setViewportSize({ width: 320, height: 800 })
  await click(page, '展开导航')
  await picker.selectOption({ label: '教育基金' })
  await expect(page.locator('.mobile.bookTitle')).toHaveText('教育基金')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
})

const checkFit = async (page: Page, name: string) => {
  // ResizeObserver resizes each ECharts canvas after the layout pass.
  // Assert the new dimensions rather than measuring a previous frame.
  await page.waitForFunction(
    () =>
      Array.from(document.querySelectorAll<HTMLElement>('.drawing')).every((el) => {
        const svg = el.querySelector('svg')
        if (!svg) return false
        const box = svg.getBoundingClientRect()
        return Math.abs(box.width - el.clientWidth) <= 1 && Math.abs(box.height - el.clientHeight) <= 1
      }),
    undefined,
    { timeout: 3000 },
  )
  const problems = await page.evaluate(() => {
    const selectors =
      'html,.topline,.body,.metric,.metricLabel,.metric b,.panel,.tableScroll,.reviewTop,.reviewFoot,.dialogBody,.dataTile,.legend,.field,.periodGrid button,.moves,.quickPrices>div,.changeHead,.cashStrip,.headActions'
    const errors = Array.from(document.querySelectorAll<HTMLElement>(selectors))
      .filter((el) => el.clientWidth && el.scrollWidth - el.clientWidth > 1)
      .map((el) => [el.className || el.tagName, el.clientWidth, el.scrollWidth])
    for (const el of document.querySelectorAll<HTMLElement>(
      '.reviewTable tbody tr:first-child input, .reviewTable tbody tr:first-child select, .accountTable tbody tr:first-child td:first-child',
    )) {
      if (el.clientWidth < 100) errors.push([el.className || el.tagName, el.clientWidth, 'too narrow'])
    }
    return errors
  })
  expect.soft(problems, name).toEqual([])
}

test('amounts, dates and input controls stay aligned across window widths', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('体验演示账本')).toBeVisible()
  await page.setViewportSize({ width: 320, height: 760 })
  await checkFit(page, '创建账本')
  await click(page, '体验演示账本')
  await expect(page.locator('.bigNet')).toBeVisible()
  for (const label of [
    '财务总览',
    '账户与资产',
    '重大资产变动',
    '财务盘点',
    '历史分析',
    '专项资产',
    '行情中心',
    '数据管理',
  ]) {
    if (await page.getByRole('button', { name: '展开导航' }).isVisible()) await click(page, '展开导航')
    await checkPage(page, label)
    if (label === '财务盘点') await expect(page.locator('.reviewTable')).toBeVisible()
    if (label === '历史分析') await expect(page.locator('.attribution')).toBeVisible()
    for (const width of [320, 360, 390, 600, 768, 801, 981, 1024, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: 880 })
      await checkFit(page, label + ' ' + width)
      if (label === '财务总览') {
        if (width === 320) {
          await click(page, '含专项现金')
          await checkFit(page, '含专项现金 ' + width)
          await click(page, '仅看自由现金')
        }
        const rows = await page
          .locator('.metricRow b')
          .evaluateAll((items) => items.map((el) => Math.round(el.getBoundingClientRect().bottom)))
        expect.soft(rows[0]).toBe(rows[1])
        expect.soft(rows[2]).toBe(rows[3])
        if (width >= 801) expect.soft(new Set(rows).size).toBe(1)
      }
      if (label === '行情中心' && width >= 1024) {
        const columns = await page
          .locator('.marketTable thead')
          .evaluateAll((headers) =>
            headers.map((h) =>
              Array.from(h.querySelectorAll('th')).map((el) => Math.round(el.getBoundingClientRect().right)),
            ),
          )
        expect(columns).toHaveLength(2)
        expect.soft(columns[0], label + ' ' + width).toEqual(columns[1])
      }
    }
    if (label === '账户与资产') {
      const unitEdges = await page
        .locator('.accountTable .unitCode')
        .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().left))
      expect(unitEdges.length).toBeGreaterThan(3)
      expect(Math.max(...unitEdges) - Math.min(...unitEdges)).toBeLessThan(1)
      await page.locator('.headActions').getByText('添加账户').click()
      const lines = await page
        .locator('dialog .formGrid input')
        .evaluateAll((els) => els.slice(0, 2).map((el) => el.getBoundingClientRect().top))
      expect(lines[0]).toBe(lines[1])
      for (const width of [320, 390, 768]) {
        await page.setViewportSize({ width, height: 790 })
        await checkFit(page, '添加账户 ' + width)
      }
      await page.keyboard.press('Escape')
      await expect(page.locator('dialog')).toHaveCount(0)
      await click(page, '展开导航')
      await expect(page.locator('nav .active')).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(page.locator('nav')).not.toBeVisible()
      await expect(page.getByRole('button', { name: '展开导航' })).toBeFocused()
    }
    if (label === '行情中心') {
      await page.getByRole('button', { name: 'USD 报价详情', exact: true }).click()
      await expect(page.locator('.quotePath')).toBeVisible()
      await page.setViewportSize({ width: 320, height: 780 })
      await checkFit(page, '行情详情')
    }
  }
})

test('Card Vault and debts are updated by full account balance in both views', async ({ page }) => {
  await page.goto('/')
  await click(page, '体验演示账本')
  const dialog = page.getByRole('dialog')
  const net = page.locator('.bigNet')
  const amount = async () => Number((await net.innerText()).replace(/[^0-9.]/g, ''))
  const start = await amount()
  await click(page, '添加账户')
  await expect(dialog.getByLabel('账户名称')).toBeVisible()
  await click(page, '取消')
  await checkPage(page, '专项资产')
  const cards = page.locator('section.panel').filter({ hasText: '球星卡账户' })
  await expect(cards.locator('.subHero')).toContainText('34,700.00')
  await expect(cards).not.toContainText(/新增藏品|购买预算|已记录买入/)
  await click(page, '更新总值')
  await expect(dialog).toContainText('Card Vault')
  await dialog.getByLabel(/账户总估值/).fill('39700.45')
  await click(page, '保存总值')
  await expect(cards.locator('.subHero')).toContainText('39,700.45')
  await cards.getByRole('button', { name: '添加账户' }).click()
  await expect(dialog.getByLabel('账户名称')).toHaveValue('Card Vault')
  await expect(dialog.getByRole('combobox', { name: '分类', exact: true })).toHaveValue('球星卡')
  await expect(dialog.getByText(/持有成本|估值依据|买入日期/)).toHaveCount(0)
  await expect(dialog.getByLabel('机构或保管位置')).toHaveCount(0)
  await dialog.getByRole('button', { name: /更多设置/ }).click()
  await expect(dialog.getByLabel('机构或保管位置')).toBeVisible()
  await dialog.getByLabel('账户名称').fill('第二个球星卡账户')
  await dialog.getByLabel('账户总估值').fill('100')
  await click(page, '保存账户')
  await expect(cards.locator('.subHero')).toContainText('39,800.45')
  await checkPage(page, '财务总览')
  expect(await amount()).toBeCloseTo(start + 5100.45, 2)
  await click(page, '查看安排与收支计划')
  await expect(dialog).toContainText('年度保费')
  await click(page, '关闭')
  await checkPage(page, '账户与资产')
  await expect(
    page.locator('.accountTable').getByRole('row').filter({ hasText: 'Card Vault' }),
  ).toContainText('39,700.45')
  await click(page, '负债')
  await expect(page.locator('.accountTable')).not.toContainText('Card Vault')
  await page.getByRole('row').filter({ hasText: '长期借款' }).getByText('更新余额').click()
  await dialog.getByLabel(/未偿余额/).fill('80000')
  await click(page, '保存余额')
  await expect(page.locator('.metric.debt')).toContainText('88,200.00')
  await checkPage(page, '财务总览')
  expect(await amount()).toBeCloseTo(start + 15100.45, 2)
})

test('change analysis by period and book stays independent through edits and voids', async ({ page }) => {
  await page.goto('/')
  await click(page, '体验演示账本')
  const picker = page.getByLabel('切换账本')
  const dialog = page.getByRole('dialog')
  const before = await page.locator('.bigNet').innerText()
  await checkPage(page, '重大资产变动')
  await click(page, '记录变动')
  await dialog.getByLabel('归属账本').selectOption('edu')
  await dialog.getByLabel('变动类型').selectOption('还款')
  await expect(dialog.getByLabel('统计方向')).toHaveValue('内部调整')
  await dialog.getByLabel(/变动金额/).fill('6986.12')
  await dialog.getByLabel(/变动说明/).fill('仅记录这笔大额还款')
  await click(page, '保存变动')
  await expect(dialog).toBeHidden()
  const active = page.locator('.activityTable tbody')
  await expect(active).not.toContainText('仅记录这笔大额还款')
  await picker.selectOption('family')
  await expect(active).toContainText('仅记录这笔大额还款')
  await picker.selectOption('edu')
  await expect(page.locator('.switcher strong')).toHaveText('教育基金')
  await click(page, '本月')
  const difference = page.locator('.metric').filter({ hasText: '增减差额' })
  await expect(difference).toContainText('¥0.00')
  await expect(page.locator('.metric').filter({ hasText: '内部调整' })).toContainText('6,986.12')
  await click(page, '编辑')
  await dialog.getByLabel('变动类型').selectOption('支出')
  await expect(dialog.getByLabel('统计方向')).toHaveValue('减少')
  await dialog.getByLabel(/变动金额/).fill('8800')
  await click(page, '保存变动')
  await expect(difference).toContainText('−¥8,800.00')
  await click(page, '作废')
  await dialog.getByLabel('作废原因').fill('重复登记')
  await click(page, '确认作废')
  await expect(difference).toContainText('¥0.00')
  await click(page, '已作废')
  await expect(active).toContainText('重复登记')
  await picker.selectOption('main')
  await expect(page.locator('.switcher strong')).toHaveText('个人')
  await checkPage(page, '财务总览')
  await expect(page.locator('.bigNet')).toHaveText(before)
})

test('long account names, large amounts and high-precision units fit without clipping', async ({ page }) => {
  await page.goto('/')
  await click(page, '体验演示账本')
  await checkPage(page, '账户与资产')
  for (const [name, amount, category, unit] of [
    ['合成的跨地区储蓄账户-长期资金', '12345678901.23', '活期', 'CNY'],
    ['合成的长期持有账户-通用', '0.025000000000000001', '数字资产', 'BTC'],
  ]) {
    await page.locator('.headActions').getByText('添加账户').click()
    const form = page.getByRole('dialog')
    await form.getByPlaceholder('如 工资卡、美元定存').fill(name)
    await form
      .locator('label')
      .filter({ hasText: '分类' })
      .locator('select')
      .selectOption({ label: category })
    await form.locator('label').filter({ hasText: '单位' }).locator('select').selectOption({ label: unit })
    await form.getByPlaceholder('请输入数字，允许 0').fill(amount)
    await click(page, '保存账户')
    await expect(form).toBeHidden()
  }
  await expect(page.locator('.accountTable')).toContainText('0.025000000000000001')
  for (const label of ['账户与资产', '财务总览', '财务盘点']) {
    await page.setViewportSize({ width: 1366, height: 940 })
    await checkPage(page, label)
    if (label === '财务盘点') await expect(page.locator('.reviewTable')).toBeVisible()
    for (const width of [320, 390, 768, 981, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await checkFit(page, '长金额 ' + label + ' ' + width)
    }
  }
})
