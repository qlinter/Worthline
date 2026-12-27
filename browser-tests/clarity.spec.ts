import { expect, test } from '@playwright/test'
import { axisAmount, cash, money, percentText, qty, storedPercent, sumValues, unitPrice } from '../ui/amounts'
import { isEnglish } from '../ui/i18n'
import { btn, click, openDemo, openPage, request } from './navigation'

test('number formats preserve exact cents, raw quantities and consistent currency signs', () => {
  expect(cash('9007199254740993.01')).toBe('¥9,007,199,254,740,993.01')
  expect(cash('-1123.45678')).toBe('−¥1,123.46')
  expect(money('1123.4', 'USD', true)).toBe('+$1,123.40')
  expect(money('-1123.4', 'USD')).toBe('−$1,123.40')
  expect(percentText('-0.001', true)).toBe('0.00%')
  expect(percentText('9.123')).toBe('9.12%')
  expect(storedPercent('9.123')).toBe('9.123%')
  expect(storedPercent('25')).toBe('25.00%')
  expect(qty(1.2e-7, 2)).toBe('0.00000012')
  expect(qty('123456789123456789123.456789123456789123456789123456')).toBe(
    '123,456,789,123,456,789,123.456789123456789123456789123456',
  )
  expect(qty('-0.00')).toBe('0.00')
  expect(qty(1e21)).toBe('1,000,000,000,000,000,000,000')
  expect(unitPrice('1234.56789')).toBe('1,234.56789')
  expect(unitPrice('0.000000013', 'USD')).toBe('$0.000000013')
  expect(qty('-1234.00000000000000001')).toBe('−1,234.00000000000000001')
  expect(sumValues(['9007199254740993.00000000000000001', '-9007199254740993'])).toBe('0.00000000000000001')
  expect(qty('1200.1', 2)).toBe('1,200.10')
  expect(qty('1200.0001', 2)).toBe('1,200.0001')
  // This check runs in Node, whose locale is independent of Playwright's browser context.
  expect(axisAmount(-23500)).toBe(isEnglish() ? '−23.5K' : '−2.35万')
  expect([money(null, 'USD'), cash(null), unitPrice(null), percentText(null), qty(null)]).toEqual(
    Array(5).fill('—'),
  )
})

test('special summaries separate the live value and the monthly budget, with keyboard access to details', async ({
  page,
}) => {
  await openDemo(page)
  await openPage(page, '专项资产')
  const wall = page.locator('.specialWall')
  const cards = wall.locator('.specialPanel')
  await expect(cards).toHaveCount(4)
  for (const card of await cards.all()) {
    const edit = card.locator('.specialEdit')
    await expect(edit).toHaveAccessibleName(/^编辑专项 /)
    await expect(edit).toHaveAttribute('title', '编辑专项')
    await expect(edit).toHaveText('')
    await expect(edit.locator('svg')).toBeVisible()
  }
  const budget = wall.locator('.budgetPanel')
  await expect(budget.locator('.specialSummary strong')).toHaveText('¥34,700.00')
  await expect(budget.locator('.budgetStats small')).toHaveText(['预算', '已消费', '剩余'])
  await expect(budget.locator('.budgetStats strong')).toHaveText(['¥1,000.00', '¥800.00', '¥200.00'])
  await expect(budget.locator('.budgetTotals,.budgetArchive,.budgetHistory,.specialLinks')).toHaveCount(0)
  await expect(wall).not.toContainText(/更新投入与回报|编辑账户|编辑专项|明细记录|跨账本/)
  const before = await request<{ rev: number }>(page, 'state')
  await btn(page, '查看详情 球星卡').press('Enter')
  await expect(page.getByLabel('筛选专项').locator('option:checked')).toHaveText('球星卡')
  await expect(page.locator('.budgetTotals')).toContainText('净超支')
  await expect(btn(page, '补录往月')).toBeVisible()
  await expect(btn(page, '基数调节')).toBeVisible()
  await btn(page, '全部专项').press('Enter')
  await expect(cards).toHaveCount(4)
  await btn(page, '编辑专项 球星卡').press('Enter')
  await expect(page.getByRole('dialog').getByLabel('专项名称')).toHaveValue('球星卡')
  await page.keyboard.press('Escape')
  const store = wall.locator('.returnBox')
  await expect(store.locator('.returnNumbers strong')).toHaveCount(3)
  await expect(store.getByRole('button', { name: /^编辑 / })).toHaveCount(1)
  await expect(store.locator('.returnAction button')).toHaveCount(1)
  await store.locator('.returnAction button').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('本次投入')).toBeVisible()
  await expect(dialog.getByLabel('本次回收')).toBeVisible()
  await expect(dialog.getByLabel('当前权益')).toBeVisible()
  await click(page, '取消')
  await click(page, '查看详情 门店权益')
  await expect(page.locator('.returnNumbers strong')).toHaveCount(4)
  expect((await request<{ rev: number }>(page, 'state')).rev).toBe(before.rev)
})

test('a section change resets settings before the next sidebar action', async ({ page }) => {
  await openDemo(page)
  await click(page, '设置')
  await expect(btn(page, '使用说明')).toBeVisible()
  const firstView = await btn(page, '专项资产').evaluate(async (link: HTMLButtonElement) => {
    link.click()
    // Read both controls as soon as the new page is committed, before another paint.
    await Promise.resolve()
    return [document.querySelector('main')?.dataset.page, document.getElementById('settingsList')?.hidden]
  })
  expect(firstView).toEqual(['special', true])
  await click(page, '设置')
  await click(page, '使用说明')
  await expect(page.getByRole('dialog', { name: '使用说明' })).toBeVisible()
})

test('settings disclosure groups tools, moves focus in and out of the drawer and fits small screens', async ({
  page,
}) => {
  await openDemo(page)
  const side = page.locator('.side')
  const nav = side.getByRole('navigation', { name: '主导航' })
  const toggle = btn(page, '设置')
  const setup = side.getByRole('group', { name: '设置' })
  await expect(nav).not.toContainText(/日常功能|设置与工具/)
  await expect(nav.getByRole('button')).toHaveText([
    '总览',
    '账户与资产',
    '专项资产',
    '资金安排',
    '盘点与分析',
    '设置',
  ])
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(setup).toBeHidden()
  await toggle.press('Enter')
  await expect(setup.getByRole('button')).toHaveText(['数据与行情', '管理账本', '使用说明'])
  await expect(setup.getByRole('combobox', { name: '配色' })).toHaveValue('system')
  await expect(side.getByLabel('切换账本', { exact: true })).toHaveCount(1)
  await toggle.press('Space')
  await expect(setup).toBeHidden()
  await click(page, '收起侧栏')
  await toggle.click()
  await expect(setup.getByRole('button', { name: '管理账本' })).toBeVisible()
  await click(page, '数据与行情')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-current', 'location')
  await expect(page.locator('.sectionTabs button[aria-current]')).toHaveAccessibleName('数据管理')
  await click(page, '展开侧栏')
  await openPage(page, '资产分析')
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 640 })
    const tabs = page.locator('.sectionTabs button')
    await expect(tabs).toHaveCount(5)
    expect(
      new Set(await tabs.evaluateAll((list) => list.map((el) => Math.round(el.getBoundingClientRect().top))))
        .size,
    ).toBe(1)
    await click(page, '展开导航')
    await expect(nav.getByRole('button', { name: '盘点与分析' })).toBeFocused()
    await expect(side.getByRole('button', { name: '关闭导航' })).toBeVisible()
    await toggle.click()
    await expect(setup.getByRole('button', { name: '使用说明' })).toBeVisible()
    expect(await side.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    await toggle.click()
    if (width === 390) await page.keyboard.press('Escape')
    else await click(page, '关闭导航')
    await expect(btn(page, '展开导航')).toBeFocused()
    await click(page, '历史分析')
    await expect(page.locator('.sectionTabs button[aria-current]')).toHaveAccessibleName('历史分析')
  }
  await openPage(page, '行情中心')
  await expect(setup).toBeHidden()
  await expect(page.locator('.sectionTabs button[aria-current]')).toHaveAccessibleName('行情中心')
})

test('special cards and account controls fit all columns in light and dark modes', async ({ page }) => {
  await openDemo(page)
  await openPage(page, '专项资产')
  const card = page.locator('.specialPanel')
  await expect(card).toHaveCount(4)
  for (const [width, height] of [
    [320, 710],
    [390, 845],
    [768, 920],
    [1024, 768],
    [1280, 820],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ colorScheme: width === 390 || width === 1024 ? 'dark' : 'light' })
    const stats = await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll('.specialPanel'))
      const figures = (selector: string) =>
        Array.from(document.querySelectorAll(selector), (el) => {
          const s = getComputedStyle(el)
          return [s.fontFamily, s.fontWeight, s.fontVariantNumeric, s.letterSpacing, s.fontSize].join('/')
        })
      return {
        balances: figures('.specialSummary strong'),
        details: figures('.specialNumbers strong'),
        x: document.documentElement.scrollWidth - innerWidth,
        clipped: Array.from(
          document.querySelectorAll(
            '.specialPanel,.specialNumbers,.cardBalance,.specialHeader,.flatAction,.quietAction,.budgetStats,.specialNumbers strong,.specialSummary strong',
          ),
        )
          .filter((el) => el.scrollWidth > el.clientWidth + 1)
          .map((el) => el.className),
        columns: new Set(rows.map((el) => Math.round(el.getBoundingClientRect().left))).size,
        end: Math.max(...rows.map((el) => el.getBoundingClientRect().bottom)),
      }
    })
    for (const group of [stats.balances, stats.details]) {
      expect(group.length).toBeGreaterThan(1)
      expect(new Set(group).size).toBe(1)
      expect(group[0]).toContain('/600/')
      expect(group[0]).toContain('tabular-nums')
    }
    expect(stats.x).toBeLessThanOrEqual(0)
    expect(stats.clipped, String(width)).toEqual([])
    if (width < 800) expect(stats.columns).toBe(1)
    if (width >= 1024) {
      expect(stats.columns).toBe(2)
      expect(stats.end).toBeLessThanOrEqual(height)
    }
  }
})

test('multi-account special rows share one value style and edit the selected account', async ({ page }) => {
  await openDemo(page)
  for (const [category, unit, value] of [
    ['球星卡', 'CNY', '1200'],
    ['门店权益', 'USD', '123456.12345'],
  ]) {
    const { rev, today } = await request<{ rev: number; today: string }>(page, 'state')
    await request(page, 'mutate/position', {
      rev,
      on: today,
      book: 'main',
      name: category + '样例',
      category,
      unit,
      value,
    })
  }
  await page.reload()
  await openPage(page, '专项资产')
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 800 })
    const styles = []
    for (const name of ['球星卡', '门店权益']) {
      await click(page, '查看详情 ' + name)
      const total = page.locator('.specialSummary strong')
      const row = page.locator('.cardBalance').filter({ hasText: name + '样例' })
      const figure = row.locator('strong')
      await expect(figure).toContainText(name === '球星卡' ? '¥1,200.00' : '123,456.12345')
      if (name === '门店权益') await expect(figure).toContainText('USD')
      const style = await figure.evaluate((el) => {
        const s = getComputedStyle(el)
        return [s.fontFamily, s.fontWeight, s.letterSpacing, s.fontSize]
      })
      styles.push(style)
      expect(parseFloat(style[3])).toBeLessThan(
        await total.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)),
      )
      expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
      await click(page, '编辑 ' + name + '样例')
      await expect(page.getByRole('dialog').getByLabel('账户名称')).toHaveValue(name + '样例')
      await click(page, '取消')
      await click(page, '全部专项')
    }
    expect(styles[0]).toEqual(styles[1])
  }
})

test('mobile rows remove duplicate yuan figures but preserve precise balances, quotes and dates', async ({
  page,
}) => {
  await openDemo(page)
  const { rev, today } = await request<{ rev: number; today: string }>(page, 'state')
  await request(page, 'mutate/position', {
    rev,
    on: today,
    book: 'main',
    value: '1123.45678',
    name: '高精度余额',
    category: '活期',
    unit: 'CNY',
  })
  await page.reload()
  await openPage(page, '账户与资产')
  const account = (name: string) => page.locator('.accountTable tbody tr').filter({ hasText: name })
  await expect(account('高精度余额')).toBeVisible()
  const ordinary = account('日常账户')
  const precise = account('高精度余额')
  const btc = account('长期钱包')
  await expect(ordinary.locator('.unitCode')).toBeVisible()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(ordinary.locator('.unitCode')).toBeHidden()
    await expect(ordinary.locator('b')).toContainText('¥')
    await expect(ordinary.locator('time')).toBeVisible()
    await expect(precise.locator('.amountUnit')).toBeVisible()
    await expect(precise.locator('.amountUnit')).toContainText('1,123.45678')
    await expect(precise.locator('b')).toHaveText('¥1,123.46')
    await expect(btc.locator('.unitCode')).toBeVisible()
    await expect(btc.locator('.unitCode')).toHaveText('BTC')
    await expect(btc.locator('b')).toContainText('¥')
  }
  await click(page, '编辑 高精度余额')
  await expect(page.getByRole('dialog').getByLabel('账户名称')).toHaveValue('高精度余额')
  await click(page, '取消')
  await openPage(page, '行情中心')
  const usd = page.locator('.marketTable tbody').first()
  await expect(usd.locator('time')).toBeVisible()
  await expect(usd.locator('.status')).toBeVisible()
  await usd.getByRole('button', { name: '手填' }).click()
  await expect(page.getByRole('dialog')).toContainText('USD')
})
