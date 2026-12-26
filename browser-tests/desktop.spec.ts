import { test, expect, Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { pageTitles } from '../ui/pages'
import {
  clickSetting,
  openSettings,
  click,
  openDemo,
  openPage as checkPage,
  lastMonth,
  pagesWithChecklistLast,
  request,
} from './navigation'
import { demoGallery } from './gallery'
const gallery = demoGallery()
const screenshot = async (page: Page, label: string) => {
  mkdirSync('tmp/screens', { recursive: true })
  await gallery.capture(page, label)
  await page.screenshot({ path: 'tmp/screens/' + label + '.png', fullPage: true, animations: 'disabled' })
}

test('demo, pages and responsive layout', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
  await expect(page.locator('.welcome')).not.toContainText(/演示|仅保存在这台电脑|资产与变化|随系统配色/)
  await screenshot(page, 'welcome')
  if (process.env.WL_E2E_EXE === '1') {
    await page.setViewportSize({ width: 390, height: 840 })
    await gallery.capture(page, 'mobile-welcome')
    await page.setViewportSize({ width: 1440, height: 970 })
  }
  await openDemo(page)
  await expect(page.locator('.side nav > button span')).toHaveText([
    '总览',
    '账户与资产',
    '专项资产',
    '资金安排',
    '盘点与分析',
    '设置',
  ])
  await expect(page.locator('.bigNet')).toContainText('¥')
  await expect(page.locator('.trendWrap svg').first()).toBeVisible()
  await screenshot(page, 'overview')
  await expect(page.locator('main')).not.toContainText(/备份|资金安排/)
  for (const selector of ['.metric', '.metricLabel', '.metric b']) {
    const colors = await page.locator(selector).evaluateAll((rows) =>
      rows.map((row) => {
        const css = getComputedStyle(row)
        return [css.color, css.backgroundColor, css.backgroundImage].join('/')
      }),
    )
    expect(colors).toHaveLength(4)
    expect(new Set(colors).size).toBe(1)
  }
  await expect(page.locator('.metricRow')).toContainText('自由现金')
  await expect(page.locator('.cashMode')).toHaveCount(0)
  await click(page, '隐藏财务信息')
  await expect(page.locator('.bigNet')).not.toBeVisible()
  await click(page, '恢复显示')
  for (const [key, label] of Object.entries(pageTitles)) {
    if (key === 'overview') continue
    await checkPage(page, label)
    await expect(page.locator('.panel').first()).toBeVisible()
    if (key === 'checklist') {
      await click(page, '上月')
      await expect(page.locator('.monthLine:not(.monthHead)').first()).toBeVisible()
    }
    if (key === 'history') {
      await expect(page.locator('.attribution')).toBeVisible()
      await expect(page.locator('.periodGrid>button')).toHaveCount(3)
      await expect(page.locator('.periodGrid>button').first()).toBeEnabled()
      await expect(page.locator('.periodGrid>button').nth(1)).toBeDisabled()
    }
    await screenshot(page, key)
  }
  await click(page, '总览')
  await page.setViewportSize({ width: 390, height: 840 })
  await expect(page.locator('.trendWrap svg').first()).toBeVisible()
  for (const [key, label] of Object.entries(pageTitles)) {
    await click(page, '展开导航')
    await checkPage(page, label)
    if (key === 'checklist') {
      await click(page, '上月')
      await expect(page.locator('.monthLine:not(.monthHead)').first()).toBeVisible()
    }
    await expect(page.locator('.panel').first()).toBeVisible()
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    expect.soft(width, key).toBeLessThanOrEqual(390)
    await screenshot(page, 'mobile-' + key)
  }
  expect(errors).toEqual([])
  gallery.save()
})

test('book names in switching, account purposes, special assets and printed reports', async ({ page }) => {
  await openDemo(page)
  const picker = page.getByLabel('切换账本')
  await expect(picker.locator('option')).toHaveText(['个人', '教育基金', '合并'])
  await expect(page.locator('.switcher strong')).toHaveText('个人')
  await click(page, '账户与资产')
  await page.locator('.headActions').getByText('添加账户').click()
  const dialog = page.getByRole('dialog')
  const owner = dialog.getByLabel('所属账本')
  await expect(owner.locator('option')).toHaveText(['个人', '教育基金'])
  const purpose = dialog.getByLabel('资金限制', { exact: true })
  await expect(purpose).toBeHidden()
  await dialog.locator('.optionalAccount > summary').click()
  await purpose.selectOption({ label: '教育基金' })
  const share = dialog.getByLabel(/教育基金划拨比例/)
  await expect(share).toBeDisabled()
  await expect(share).toHaveValue('100')
  await owner.selectOption('edu')
  await expect(share).toHaveCount(0)
  await owner.selectOption('main')
  await expect(share).toHaveValue('100')
  page.once('dialog', (d) => d.accept())
  await click(page, '取消')
  await picker.selectOption({ label: '教育基金' })
  await expect(page.locator('.switcher strong')).toHaveText('教育基金')
  await expect(page.locator('.accountTable')).toContainText('教育基金组合')
  await click(page, '专项资产')
  await expect(page.locator('.scopeHint')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: '教育基金', exact: true })).toBeVisible()
  await checkPage(page, '历史分析')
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
      'html,.topline,.body,.metric,.metricLabel,.metric b,.panel,.tableScroll,.settlement,.monthSave,.dialogBody,.dataTile,.legend,.field,.periodGrid button,.moves,.quickPrices>div,.changeHead,.cashStrip,.headActions,.sectionTabs,.sectionTabs button,.insightStats,.insightStats > div,.stageBox,.budgetStats,.budgetTotals,.paymentRow,.pageTitle,.side nav'
    const errors = Array.from(document.querySelectorAll<HTMLElement>(selectors))
      .filter((el) => el.clientWidth && el.scrollWidth - el.clientWidth > 1)
      .map((el) => [el.className || el.tagName, el.clientWidth, el.scrollWidth])
    for (const el of document.querySelectorAll<HTMLElement>(
      '.monthLine input, .accountTable tbody tr:first-child td:first-child',
    )) {
      if (el.clientWidth < 100) errors.push([el.className || el.tagName, el.clientWidth, 'too narrow'])
    }
    return errors
  })
  expect.soft(problems, name).toEqual([])
}

test('grouped navigation keeps the selected day and protects unsaved checklist edits', async ({ page }) => {
  await openDemo(page)
  const nav = page.getByRole('navigation', { name: '主导航' })
  await expect(nav.getByRole('button')).toHaveCount(6)
  await click(page, '账户与资产')
  const accountRows = page.locator('.accountTable tbody tr')
  await expect(accountRows.first().locator('time')).toHaveText(/^\d{4}-\d{2}-\d{2}$/)
  await expect(accountRows.first()).not.toContainText('已记录')
  await expect(page.locator('.accountTable')).not.toContainText(/本月已核|本月待核/)
  const side = page.locator('.side')
  const original = (await side.boundingBox())!.width
  await click(page, '收起侧栏')
  await expect(page.locator('.bookTitle')).toHaveText('个人')
  expect((await side.boundingBox())!.width).toBeLessThan(original)
  await click(page, '专项资产')
  await expect(page.locator('.budgetPanel')).toContainText('Card Vault')
  await expect(page.locator('.cardBudget')).not.toContainText('不计入资产或负债')
  await click(page, '更新本月')
  await expect(page.getByRole('dialog')).toContainText('不计入资产或负债')
  await click(page, '取消')
  await click(page, '盘点与分析')
  const day = new Date((await page.locator('.stampDate').innerText()).trim() + 'T00:00:00Z')
  day.setUTCDate(day.getUTCDate() + 1)
  await expect(page.locator('.sectionTabs [aria-current]')).toHaveText(
    day.getUTCDate() === 1 ? '月度对账' : '资产分析',
  )
  await click(page, '月度对账')
  await click(page, '上月')
  const entry = page.getByLabel('日常账户 清单实数')
  await entry.fill('1982')
  await expect(page.locator('html')).toHaveAttribute('data-editing', 'true')
  let warning = ''
  page.once('dialog', async (dialog) => {
    warning = dialog.message()
    await dialog.dismiss()
  })
  await click(page, '资产分析')
  expect(warning).toContain('未保存')
  await expect(entry).toHaveValue('1982')
  await click(page, '展开侧栏')
  await expect(entry).toHaveValue('1982')
  await entry.clear()
  await expect(page.locator('.pageTitle .scopeHint')).toHaveCount(0)
  await expect(page.getByText('财务盘点', { exact: true })).toHaveCount(0)
  await click(page, '上月')
  const selected = new Date((await page.getByLabel('对账月份').inputValue()) + '-01T00:00:00Z')
  selected.setUTCDate(0)
  const earlier = selected.toISOString().slice(0, 10)
  await page.getByLabel('对账月份').fill(earlier.slice(0, 7))
  await expect(page.locator('.monthlyPage h2').first()).toContainText(earlier.slice(0, 7))
  await click(page, '资产分析')
  await click(page, '月度对账')
  await expect(page.getByLabel('对账月份')).toHaveValue(earlier.slice(0, 7))
  await expect(page.locator('.monthlyPage h2').first()).toContainText(earlier.slice(0, 7))
  await click(page, '总览')
  await expect(page.getByRole('button', { name: '月度对账' })).toHaveCount(0)
  await click(page, '盘点与分析')
  await click(page, '月度对账')
  const today = (await page.locator('.stampDate').innerText()).trim()
  await expect(page.getByLabel('对账月份')).toHaveValue(today.slice(0, 7))
  await clickSetting(page, '数据与行情')
  await expect(page.locator('.sectionTabs [aria-current]')).toHaveText('数据管理')
  await expect(page.locator('.auditLog .scrollList')).toBeHidden()
  await page.locator('.auditLog summary').click()
  await expect(page.locator('.auditLog .scrollList')).toBeVisible()
  await click(page, '行情中心')
  const history = page.locator('.priceHistory')
  await expect(history.locator('input')).toBeHidden()
  await history.locator('summary').click()
  const historicalDate = await page.getByLabel('历史行情日期').inputValue()
  await expect(history.locator('h3')).toContainText(historicalDate)
  await click(page, '按日期手填')
  await expect(page.getByRole('dialog').getByLabel('起始日期')).toHaveValue(historicalDate)
  await click(page, '取消')
  await page.setViewportSize({ width: 320, height: 780 })
  await checkFit(page, '展开历史行情')
  await click(page, '展开导航')
  await expect(nav.locator(':scope > button')).toHaveCount(6)
  await expect(nav.getByRole('button', { name: '设置', exact: true })).toHaveAttribute(
    'aria-expanded',
    'true',
  )
  await expect(nav.getByRole('button', { name: '数据与行情' })).toBeFocused()
  await click(page, '盘点与分析')
  await click(page, '月度对账')
  await click(page, '上月')
  await expect(page.locator('.monthRows')).toBeVisible()
  await click(page, '重大资产变动')
  await expect(page.locator('.changeIntro')).toBeVisible()
  await checkFit(page, '窄屏分析导航')
})

test('amounts, dates and input controls stay aligned across window widths', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
  await expect(page.locator('.welcome')).not.toContainText(/演示|仅保存在这台电脑|资产与变化|随系统配色/)
  await page.setViewportSize({ width: 320, height: 760 })
  await checkFit(page, '新建用户')
  await openDemo(page)
  await expect(page.locator('.bigNet')).toBeVisible()
  // The demo has no reserved cash. Create a user-defined purpose to exercise both totals.
  await page.setViewportSize({ width: 1280, height: 880 })
  await checkPage(page, '账户与资产')
  await click(page, '编辑 日常账户')
  await page.locator('.optionalAccount > summary').click()
  await click(page, '管理资金限制')
  const purpose = page.getByRole('dialog', { name: '管理资金限制' })
  await purpose.getByLabel('选择资金限制').selectOption('')
  await purpose.getByLabel('资金限制名称').fill('旅行预留')
  await purpose.getByLabel('支配规则').selectOption({ label: '专项预留' })
  await click(page, '添加资金限制')
  await expect(purpose).toHaveCount(0)
  await click(page, '保存修改')
  await expect(page.locator('.accountEditor')).toHaveCount(0)
  for (const label of Object.values(pageTitles)) {
    if (await page.getByRole('button', { name: '展开导航' }).isVisible()) await click(page, '展开导航')
    await checkPage(page, label)
    if (label === '月度对账') {
      await click(page, '上月')
      await expect(page.locator('.monthLine:not(.monthHead)').first()).toBeVisible()
    }
    if (label === '历史分析') await expect(page.locator('.attribution')).toBeVisible()
    for (const width of [320, 360, 390, 600, 621, 768, 801, 981, 1024, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: 880 })
      await checkFit(page, label + ' ' + width)
      if (label === '总览') {
        if (width === 320) {
          const free = await page.locator('.metric.available b').innerText()
          await click(page, '含专项现金')
          await expect(page.locator('.metric.available b')).not.toHaveText(free)
          await expect(page.locator('.metricRow')).toContainText('仅看自由现金')
          await checkFit(page, '含专项现金 ' + width)
          await click(page, '仅看自由现金')
          await expect(page.locator('.metric.available b')).toHaveText(free)
        }
        const rows = await page
          .locator('.metricRow b')
          .evaluateAll((items) => items.map((el) => Math.round(el.getBoundingClientRect().bottom)))
        expect.soft(rows[0]).toBe(rows[1])
        expect.soft(rows[2]).toBe(rows[3])
        if (width >= 801) expect.soft(new Set(rows).size).toBe(1)
      }
      if (label === '账户与资产' && width <= 768) {
        const aligned = await page.locator('.accountTable tbody tr').evaluateAll((rows) =>
          rows.every((row) => {
            const centers = Array.from(row.querySelectorAll('td'))
              .slice(-2)
              .map((cell) => {
                const rect = cell.getBoundingClientRect()
                return rect.top + rect.height / 2
              })
            return Math.max(...centers) - Math.min(...centers) < 1
          }),
        )
        expect.soft(aligned, '账户核对日与操作 ' + width).toBe(true)
      }
      if (label === '行情中心' && width <= 768) {
        const group = page.locator('.marketTable tbody + tbody').first()
        await expect(group).toHaveCSS('border-top-style', 'solid')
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

async function widths(page: Page) {
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 940 })
    expect
      .soft(await page.evaluate(() => document.documentElement.scrollWidth), String(width))
      .toBeLessThanOrEqual(width)
  }
}
test('funding groups show their own shares even with the same title', async ({ page }) => {
  await openDemo(page)
  const { rev } = await request<{ rev: number }>(page, 'state')
  const owner = await request<{ id: string; rev: number }>(page, 'mutate/book', {
    name: '模拟账户组',
    included: true,
    rev,
  })
  const rename = await request<{ rev: number }>(page, 'mutate/book', {
    id: 'edu',
    name: '自由',
    included: true,
    rev: owner.rev,
  })
  await request(page, 'mutate/position', {
    book: owner.id,
    name: '模拟存款',
    category: '活期',
    unit: 'CNY',
    on: '2024-01-01',
    value: '1000',
    share: '25',
    rev: rename.rev,
  })
  await page.reload()
  await page.getByLabel('切换账本', { exact: true }).selectOption(owner.id)
  await checkPage(page, '资产分析')
  await page.getByLabel('分布维度').selectOption('资金限制')
  const groups = page.locator('.bucket').filter({ hasText: '模拟存款' })
  await expect(groups).toHaveCount(2)
  for (const [i, amount] of ['750.00', '250.00'].entries()) {
    const bucket = groups.nth(i)
    await expect(bucket.locator('summary')).toContainText(amount)
    await bucket.locator('summary').click()
    await expect(bucket.locator('.bucketItem b')).toHaveText(new RegExp(amount + '$'))
  }
  await expect(groups.last().locator('summary')).toContainText('自由（划拨）')
})

test('market default, fixed comparison, frozen version and drill down by currency/location', async ({
  page,
}) => {
  await openDemo(page)
  await expect(page.locator('.insightBox')).toContainText('90 天内可用')
  const net = await page.locator('.bigNet').innerText()
  await checkPage(page, '资产分析')
  const mode = page.getByLabel('估值方式')
  await expect(mode).toHaveValue('live')
  await expect(page.locator('.insightPage')).toContainText(net)
  await click(page, '汇率与提醒设置')
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('USD / CNY').fill('5')
  await dialog.getByLabel('单一机构占比提醒').fill('2')
  await click(page, '保存设置')
  await expect(dialog).toBeHidden()
  await mode.selectOption('fixed')
  await expect(page.locator('.insightPage')).toContainText('固定汇率 · USD 5.00')
  await expect(page.locator('.insightPage')).toContainText('达到 2.00%')
  await expect(page.locator('.insightPage')).toContainText('固定减实时')
  await mode.selectOption({ index: 2 })
  await click(page, '查看报表')
  await expect(dialog).toContainText('已确认净资产')
  await click(page, '行情证据')
  const btc = dialog.locator('.pair').filter({ hasText: 'BTC/USD' })
  await expect(btc.locator('b')).toHaveText(/^\d{2},\d{3}\.00$/)
  await click(page, '核对差异')
  const bank = dialog.locator('.pair').filter({ hasText: '日常账户' })
  await expect(bank.locator('small')).toHaveText(/^参考值 \d{3},\d{3}\.00 CNY$/)
  await expect(bank.locator('.amountUnit .unitCode')).toHaveText('CNY')
  const wallet = dialog.locator('.pair').filter({ hasText: '长期钱包' })
  await expect(wallet.locator('small')).toHaveText('参考值 0.24 BTC')
  await expect(wallet.locator('.unitCode')).toHaveText('BTC')
  await click(page, '关闭')
  await page.getByLabel('分布维度').selectOption('地区')
  await expect(page.locator('.insightPage')).toContainText('中国香港')
  await page.getByLabel('crypto 维度').selectOption('网络')
  await page.locator('.bucket summary').filter({ hasText: 'Bitcoin' }).click()
  await expect(page.locator('.bucket[open]')).toContainText('长期钱包')
  await widths(page)
  await click(page, '总览')
  await expect(page.locator('.bigNet')).toHaveText(net)
})

test('tree uses dated references and monthly comparison records only an independent journal entry', async ({
  page,
}) => {
  await openDemo(page)
  const net = await page.locator('.bigNet').innerText()
  await checkPage(page, '账户与资产')
  await click(page, '树状视图')
  await expect(page.getByRole('button', { name: '记住视图' })).toHaveCount(0)
  await expect(page.locator('.treeTools')).not.toContainText(/全部展开|全部折叠|对比/)
  const toggle = page.locator('.treeTools button')
  await expect(toggle).toHaveCount(1)
  await expect(toggle).toHaveAccessibleName('全部展开')
  const expandIcon = await toggle.locator('svg').innerHTML()
  await page.locator('.treeToggle').first().click()
  await expect(toggle).toHaveAccessibleName('全部展开')
  const today = (await page.locator('.stampDate').innerText()).trim()
  const [year, month] = today.split('-').map(Number)
  const prior = new Date(Date.UTC(year - 1, month, 0)).toISOString().slice(0, 10)
  const previous = new Date(Date.UTC(year, month - 1, 0)).toISOString().slice(0, 10)
  await click(page, '全部展开')
  await expect(toggle).toHaveAccessibleName('全部折叠')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  expect(await toggle.locator('svg').innerHTML()).not.toBe(expandIcon)
  await expect(page.locator('.treeLeaf').first()).toBeVisible()
  const daily = page.locator('.treeLeaf').filter({ hasText: '日常账户' })
  await expect(daily.locator('time')).toHaveText([previous, prior])
  await expect(daily.locator('.treeReference').last()).toContainText('120,000.00')
  await expect(daily.locator('.treeReference').last()).toContainText('+¥126,260.00')
  await expect(
    page.locator('.treeLeaf').filter({ hasText: '随身现金' }).locator('.treeReference').last(),
  ).toContainText('无记录')
  await click(page, '全部折叠')
  await expect(toggle).toHaveAccessibleName('全部展开')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('.treeLeaf')).toHaveCount(0)
  const search = page.getByLabel('查找账户')
  await search.fill('随身现金')
  await page.locator('.treeToggle').first().click()
  await expect(page.locator('.treeLeaf')).toHaveCount(1)
  await expect(toggle).toHaveAccessibleName('全部折叠')
  await toggle.press('Enter')
  await expect(page.locator('.treeLeaf')).toHaveCount(0)
  await search.clear()
  await page.getByLabel('隐藏零余额').check()
  await click(page, '账户列表')
  await click(page, '树状视图')
  await expect(page.getByLabel('隐藏零余额')).not.toBeChecked()
  await click(page, '全部展开')
  await click(page, '编辑 日常账户')
  await expect(page.getByRole('dialog')).toContainText('余额核对日')
  await click(page, '取消')
  await widths(page)
  await page.screenshot({ path: 'tmp/screens/tree.png', fullPage: true })
  await click(page, '总览')
  await checkPage(page, '月度对账')
  await click(page, '上月')
  await click(page, '查看月度环比')
  const cmp = page.locator('.monthlyCompare')
  await expect(cmp).toContainText('资产增加最多')
  const input = page.getByLabel('日常账户 清单实数')
  await input.fill('850000')
  await expect(cmp).toContainText('输入预览')
  await expect(cmp).toContainText('850,000')
  await widths(page)
  await input.clear()
  await expect(cmp).toContainText('已保存余额')
  await cmp.locator('.auditRow').filter({ hasText: '宽基组合' }).getByText('记录重大变动').click()
  await expect(page.getByRole('dialog').getByLabel(/变动金额/)).toHaveValue('10000.00')
  await click(page, '保存变动')
  await checkPage(page, '重大资产变动')
  await expect(page.locator('main')).toContainText('宽基组合 · 对比')
  await click(page, '总览')
  await expect(page.locator('.bigNet')).toHaveText(net)
})

test('education goals and store distributions do not post cash', async ({ page }) => {
  await openDemo(page)
  const net = await page.locator('.bigNet').innerText()
  await checkPage(page, '专项资产')
  await click(page, '设置教育基金目标')
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('教育基金目标').fill('')
  await dialog.getByLabel('累计实际投入').fill('85000')
  await dialog.getByLabel('累计已使用').fill('5000')
  await click(page, '添加子目标')
  await dialog.getByLabel('子目标名称').fill('阶段一')
  await dialog.getByLabel('使用年份', { exact: true }).fill('2031')
  await dialog.getByLabel('目标金额').fill('350000')
  await widths(page)
  await click(page, '保存设置')
  await click(page, '查看详情 教育基金')
  await expect(page.locator('.stageBox').first()).toContainText('阶段一')
  await expect(page.locator('main')).toContainText('累计净变化')
  await click(page, '全部专项')
  await page.getByRole('button', { name: /更新投入与回收/ }).click()
  await dialog.getByLabel('本次回收').fill('22800')
  await click(page, '保存更新')
  await expect(page.locator('.returnBox')).toContainText('29,000')
  await expect(page.locator('.returnBox')).toContainText('39,000')
  await expect(page.locator('.returnBox')).toContainText('26.00%')
  await widths(page)
  await click(page, '总览')
  await expect(page.locator('.bigNet')).toHaveText(net)
})

test('card spending replaces month totals without changing assets or confirmed draft balances', async ({
  page,
}) => {
  await openDemo(page)
  const net = page.locator('.bigNet')
  const start = await net.innerText()
  const dialog = page.getByRole('dialog')
  await checkPage(page, '月度对账')
  await click(page, '上月')
  await click(page, '日常账户 未变')
  await click(page, 'Card Vault 未变')
  await click(page, '暂存草稿')
  await expect(page.locator('.draftList')).toContainText('对账草稿')
  await checkPage(page, '专项资产')
  await click(page, '查看详情 球星卡')
  const stats = page.locator('.budgetStats')
  const totals = page.locator('.budgetTotals')
  const budget = dialog.getByLabel('月度预算（元）')
  const spent = dialog.getByLabel(/已消费总额（元）/)
  await expect(stats).toContainText('剩余¥200.00')
  await expect(totals.locator('.budgetOver strong')).toHaveText('¥500.00')
  await expect(totals).toContainText('净超支 ¥300.00')
  await click(page, '更新本月')
  await expect(spent).toHaveValue('800.00')
  await budget.clear()
  await click(page, '沿用上月预算 ¥1,000.00')
  await expect(budget).toHaveValue('1000.00')
  await spent.fill('1050.012')
  await click(page, '保存本月记录')
  await expect(dialog.getByRole('alert')).toContainText('精确到分')
  await spent.fill('1050.01')
  await dialog.getByLabel('备注（选填）').fill('只更新消费总额')
  await click(page, '保存本月记录')
  await expect(stats).toContainText('超支¥50.01')
  await expect(totals.locator('.budgetOver strong')).toHaveText('¥550.01')
  await click(page, '补录往月')
  await expect(spent).toHaveValue('1500.00')
  await budget.fill('1600')
  await click(page, '保存该月记录')
  await expect(totals).toContainText('净节余 ¥49.99')
  await page.locator('.budgetHistory summary').click()
  await expect(page.locator('.budgetSum')).toContainText('消费合计 ¥2,550.01')
  const rows = page.locator('.budgetHistory tbody tr')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('只更新消费总额')
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 860 })
    await checkFit(page, '月度记录 ' + width)
  }
  await click(page, '导出预算与消费')
  await expect(dialog.getByRole('checkbox')).not.toBeChecked()
  const result = page.waitForEvent('download')
  await click(page, '脱敏导出')
  expect((await result).suggestedFilename()).toContain('Worthline-cards-')
  await rows.last().getByRole('button').click()
  page.once('dialog', (d) => d.dismiss())
  await click(page, '删除该月')
  await expect(dialog).toBeVisible()
  page.once('dialog', (d) => d.accept())
  await click(page, '删除该月')
  await expect(rows).toHaveCount(1)
  await expect(totals).toContainText('净超支 ¥50.01')
  await checkPage(page, '总览')
  await expect(net).toHaveText(start)
  await expect(page.locator('nav i')).toHaveCount(0)
  await page.getByLabel('切换账本').selectOption('edu')
  await expect(page.locator('nav i')).toHaveCount(0)
  await page.getByLabel('切换账本').selectOption('main')
  await expect(page.locator('nav i')).toHaveCount(0)
  await checkPage(page, '月度对账')
  await click(page, '上月')
  await expect(page.locator('.chosenKeep')).toHaveCount(2)
  await checkPage(page, '专项资产')
  await click(page, '查看详情 球星卡')
  await click(page, '编辑 Card Vault')
  await dialog.getByLabel(/收藏品估值/).fill('35200')
  await dialog.getByLabel('余额核对日').fill(await lastMonth(page))
  await click(page, '保存修改')
  await expect(page.locator('.budgetPanel .cardBalance')).toContainText('35,200.00')
  await expect(totals).toContainText('净超支 ¥50.01')
  await checkPage(page, '月度对账')
  await click(page, '上月')
  await expect(page.locator('.chosenKeep')).toHaveCount(1)
  await expect(page.getByLabel('Card Vault 清单实数')).toHaveValue('')
  await expect(page.locator('.monthAccounts')).toContainText('以下账户已变化')
  await expect(page.getByRole('button', { name: '完成对账' })).toBeDisabled()
})

test('monthly checklist spans both books, saves drafts and updates only selected physical accounts', async ({
  page,
}) => {
  await openDemo(page)
  const net = page.locator('.bigNet')
  const amount = async () => Number((await net.innerText()).replace(/[^0-9.]/g, ''))
  const start = await amount()
  await checkPage(page, '月度对账')
  await click(page, '上月')
  const list = page.locator('.monthRows')
  const dlg = page.getByRole('dialog')
  const entry = (name: string) => page.getByLabel(name + ' 清单实数', { exact: true })
  await expect(page.locator('.sectionTabs [aria-current]')).toHaveText('月度对账')
  await expect(entry('长期钱包')).toHaveCount(1)
  await expect(entry('教育基金组合')).toHaveCount(1)
  await expect(entry('日常信用卡')).toHaveCount(1)
  await expect(list).not.toContainText('球星卡预算')
  await expect(page.getByRole('button', { name: '完成对账' })).toBeEnabled()
  await entry('日常账户').press('Enter')
  await expect(entry('随身现金')).toBeFocused()
  await entry('随身现金').press('Shift+Enter')
  await expect(entry('日常账户')).toBeFocused()
  const paste = async (text: string) =>
    entry('日常账户').evaluate((el, value) => {
      const data = new DataTransfer()
      data.setData('text/plain', value)
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    }, text)
  await paste('123\t456')
  await expect(page.getByRole('alert')).toContainText('单列非负数')
  await expect(entry('日常账户')).toHaveValue('')
  await paste('246360.25\n\n170000')
  await expect(entry('一年期定存')).toHaveValue('170000')
  await expect(entry('随身现金')).toHaveValue('')
  await click(page, '一年期定存 取消选择')
  await expect(entry('日常账户')).toHaveValue('246360.25')
  await expect(entry('随身现金')).toHaveValue('')
  await entry('教育基金组合').fill('80000')
  await entry('日常信用卡').fill('-1')
  await expect(page.getByRole('button', { name: '完成对账' })).toBeDisabled()
  await entry('日常信用卡').fill('0')
  await click(page, '随身现金 未变')
  await click(page, '暂存草稿')
  await expect(page.getByText(/已读取 .* 暂存的草稿/)).toBeVisible()
  await checkPage(page, '总览')
  expect(await amount()).toBeCloseTo(start, 2)
  await expect(page.locator('.monthOverview')).toHaveCount(0)
  await checkPage(page, '月度对账')
  await click(page, '上月')
  await expect(entry('日常账户')).toHaveValue('246360.25')
  await expect(entry('日常信用卡')).toHaveValue('0')
  await expect(page.locator('.monthSave')).toContainText('已填 4 项')
  await page.locator('.monthAccounts').scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'tmp/screens/monthly.png' })
  for (const width of [320, 390, 600, 768, 981, 1024, 1440]) {
    await page.setViewportSize({ width, height: 850 })
    await checkFit(page, '月度对账 ' + width)
    if (width === 390) await page.screenshot({ path: 'tmp/screens/mobile-monthly.png' })
  }
  await page.getByLabel('筛选清单').selectOption('debt')
  await expect(entry('教育基金组合')).toHaveCount(0)
  await click(page, '完成对账')
  await expect(dlg).toContainText('已填 4 项 · 其中 3 项在筛选范围外')
  await expect(dlg).toContainText('清零')
  await expect(dlg).toContainText('教育基金组合')
  await expect(dlg.getByText('仅更新已填余额')).toHaveCount(0)
  await click(page, '返回修改')
  await page.getByLabel('筛选清单').selectOption('all')
  await click(page, '完成对账')
  await expect(dlg).toContainText('项余额未变')
  await expect(dlg.locator('.statementGrid > div')).toHaveCount(3)
  await click(page, '确认并保存月报')
  await expect(page.locator('.monthStatus')).toContainText('第 1 版')
  await expect(page.locator('.monthRows')).toHaveCount(0)
  await expect(page.locator('.settledBook')).toHaveCount(3)
  await click(page, '本月')
  await click(page, '上月')
  await expect(page.getByRole('button', { name: '完成对账' })).toHaveCount(0)
  await checkPage(page, '总览')
  expect(await amount()).toBeCloseTo(start + 100.25 + 8200, 2)
  await expect(page.locator('.monthOverview')).toHaveCount(0)
  await page.getByLabel('切换账本').selectOption('edu')
  await click(page, '账户与资产')
  await expect(page.locator('.accountTable')).toContainText('80,000.00')
})

test('Card Vault and debts are updated by full account balance in both views', async ({ page }) => {
  await openDemo(page)
  const dialog = page.getByRole('dialog')
  const net = page.locator('.bigNet')
  const amount = async () => Number((await net.innerText()).replace(/[^0-9.]/g, ''))
  const start = await amount()
  await expect(page.locator('.headActions').getByText('添加账户')).toHaveCount(0)
  await checkPage(page, '账户与资产')
  await click(page, '添加账户')
  await expect(dialog.getByLabel('账户名称')).toBeVisible()
  await click(page, '取消')
  await checkPage(page, '专项资产')
  const cards = page.locator('.budgetPanel')
  await expect(cards.locator('.specialSummary')).toContainText('34,700.00')
  await expect(cards).not.toContainText(/新增藏品|购买预算|已记录买入/)
  await click(page, '编辑 Card Vault')
  await expect(dialog.getByLabel('账户名称')).toHaveValue('Card Vault')
  await dialog.getByLabel(/收藏品估值/).fill('39700.45')
  await click(page, '保存修改')
  await expect(cards.locator('.specialSummary')).toContainText('39,700.45')
  await click(page, '查看详情 球星卡')
  await cards.getByRole('button', { name: '添加账户' }).click()
  await expect(dialog.getByLabel('账户名称')).toHaveValue('Card Vault')
  await expect(dialog.getByRole('combobox', { name: '分类', exact: true })).toHaveValue('球星卡')
  await expect(dialog.getByText(/持有成本|估值依据|买入日期/)).toHaveCount(0)
  await expect(dialog.getByLabel('机构或保管位置')).toHaveCount(0)
  await dialog.getByRole('button', { name: /更多设置/ }).click()
  await expect(dialog.getByLabel('机构或保管位置')).toBeVisible()
  await dialog.getByLabel('账户名称').fill('第二个球星卡账户')
  await dialog.getByLabel('收藏品估值').fill('100')
  await click(page, '保存账户')
  await expect(cards.locator('.specialSummary')).toContainText('39,800.45')
  await checkPage(page, '总览')
  expect(await amount()).toBeCloseTo(start + 5100.45, 2)
  await checkPage(page, '资金安排')
  await expect(page.locator('main')).toContainText('年度保费')
  await checkPage(page, '账户与资产')
  await expect(
    page.locator('.accountTable').getByRole('row').filter({ hasText: 'Card Vault' }),
  ).toContainText('39,700.45')
  await click(page, '负债')
  await expect(page.locator('.accountTable')).not.toContainText('Card Vault')
  await page
    .getByRole('row')
    .filter({ hasText: '长期借款' })
    .getByRole('button', { name: '编辑 长期借款' })
    .click()
  await dialog.getByLabel(/待还金额/).fill('80000')
  await click(page, '保存修改')
  await expect(page.locator('.metric.debt')).toContainText('88,200.00')
  await checkPage(page, '总览')
  expect(await amount()).toBeCloseTo(start + 15100.45, 2)
})

test('change analysis by period and book stays independent through edits and voids', async ({ page }) => {
  await openDemo(page)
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
  await checkPage(page, '总览')
  await expect(page.locator('.bigNet')).toHaveText(before)
})

test('long account names, large amounts and high-precision units fit without clipping', async ({ page }) => {
  await openDemo(page)
  await checkPage(page, '账户与资产')
  for (const [name, amount, category, unit] of [
    ['合成的跨地区储蓄账户-长期资金', '12345678901.23', '活期', 'CNY'],
    ['合成的长期持有账户-通用', '0.025000000000000001', 'crypto', 'BTC'],
  ]) {
    await page.locator('.headActions').getByText('添加账户').click()
    const form = page.getByRole('dialog')
    await form.getByPlaceholder('如 工资卡、美元定存').fill(name)
    await form.getByLabel('分类', { exact: true }).selectOption({ label: category })
    await form.locator('label').filter({ hasText: '单位' }).locator('select').selectOption({ label: unit })
    await form.getByPlaceholder('请输入数字，允许 0').fill(amount)
    await form.getByLabel('余额核对日').fill(await lastMonth(page))
    await click(page, '保存账户')
    await expect(form).toBeHidden()
  }
  await expect(page.locator('.accountTable')).toContainText('0.025000000000000001')
  for (const label of ['账户与资产', '总览', '月度对账']) {
    await page.setViewportSize({ width: 1366, height: 940 })
    await checkPage(page, label)
    if (label === '月度对账') {
      await click(page, '上月')
      await expect(page.locator('.monthLine:not(.monthHead)').first()).toBeVisible()
    }
    for (const width of [320, 390, 768, 981, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await checkFit(page, '长金额 ' + label + ' ' + width)
    }
  }
})

test('contextual help is searchable on every page and preserves unsaved balances', async ({ page }) => {
  await openDemo(page)
  for (const title of pagesWithChecklistLast) {
    const topic = title === '数据管理' ? '数据管理与安全' : title
    await checkPage(page, title)
    if (title === '月度对账') {
      await click(page, '上月')
      await page.getByLabel('日常账户 清单实数').fill('777.09')
    }
    await clickSetting(page, '使用说明')
    const help = page.getByRole('dialog', { name: '使用说明' })
    await expect(help.locator('details[open]')).toHaveCount(0)
    await expect(help.locator('.concepts button[aria-expanded="true"]')).toHaveCount(0)
    await expect(help.locator('summary').first()).toContainText('总览')
    const current = help.locator('summary').filter({ hasText: '当前页' })
    await expect(current).toContainText(topic)
    await current.click()
    await expect(help.locator('details[open] dt').first()).toBeVisible()
    if (title === '月度对账') {
      const search = help.getByLabel('搜索使用说明')
      await search.fill('账库')
      await expect(help).toContainText('主数据文件（.wlv）')
      await search.fill('.wlb')
      await expect(help).toContainText('主数据文件（.wlv）')
      await expect(help).toContainText('加密备份（.wlb）')
      await search.fill('登录账户')
      await expect(help).toContainText('用户名区分大小写')
      await search.fill('切换用户')
      await expect(help).toContainText('新建用户')
      await search.fill('恢复')
      await expect(help).toContainText('保留原登录密码')
      await search.fill('球星卡')
      await expect(help).toContainText('总超支由各月超支合计加上基数自动计算')
      await search.fill('稳定币估算')
      await expect(help).toContainText('1 USDT ≈ 1 USD')
      await expect(help).toContainText('1 USDC ≈ 1 USD')
      await search.fill('AI 设置')
      await expect(help).toContainText('读取模型')
      await expect(help).toContainText('测试连接')
      await search.fill('分类 删除')
      await expect(help.locator('dt mark').first()).toBeVisible()
      await expect(help.locator('details[open]')).not.toHaveCount(0)
      await help.getByRole('button', { name: '清空搜索' }).click()
      await expect(help.locator('details[open]')).toHaveCount(0)
      await search.fill('nonsense123')
      await expect(help.getByRole('status')).toHaveText('未找到相关说明')
      await search.clear()
      for (const width of [320, 390, 1024]) {
        await page.setViewportSize({ width, height: 780 })
        await checkFit(page, '使用说明 ' + width)
        await expect(help.locator('details[open]')).toHaveCount(0)
        await help.locator('.concepts button').last().click()
        await expect(help.locator('.conceptAnswer')).toContainText('跨账本汇总')
        await help.locator('.concepts button').last().click()
        const last = help.locator('summary').last()
        await last.click()
        await expect(last).toBeInViewport()
        await expect(search).toBeInViewport()
        await expect(help.locator('details[open]')).toHaveCount(1)
        await search.fill('.wlv')
        await expect(help.locator('dt').filter({ hasText: '主数据与备份' })).toBeInViewport()
        await search.clear()
        if (width === 1024) await expect(last).toBeInViewport({ ratio: 1 })
        await page.screenshot({ path: 'tmp/screens/guide-' + width + '.png' })
      }
    }
    await page.keyboard.press('Escape')
    await expect(help).toBeHidden()
    if (title === '专项资产') {
      await clickSetting(page, '使用说明')
      await expect(help.locator('details[open]')).toHaveCount(0)
      await help.getByRole('button', { name: '关闭' }).click()
    }
  }
  await expect(page.getByLabel('日常账户 清单实数')).toHaveValue('777.09')
})
test('concept shortcuts open the corresponding list or settings from help', async ({ page }) => {
  await openDemo(page)
  const guide = page.getByRole('dialog', { name: '使用说明' })
  for (const [concept, action, heading] of [
    ['账本', '管理账本', '管理账本'],
    ['分类', '管理分类', '管理分类'],
    ['专项', '查看专项', '专项资产'],
    ['账户', '查看账户', '账户与资产'],
  ]) {
    await clickSetting(page, '使用说明')
    await guide.locator('.concepts').getByText(concept, { exact: true }).click()
    const shortcut = guide.getByRole('button', { name: action, exact: true })
    await shortcut.click()
    await expect(guide).toHaveCount(0)
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
    if (action.startsWith('管理')) await click(page, '关闭')
  }
})

test('follows system theme, persists a manual choice and preserves work on switch', async ({ page }) => {
  // The CLI test server has no launcher. Exercise its desktop controls without stopping the server.
  await page.route('**/api/status', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), launcher: true } })
  })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/')
  await expect(page.getByRole('button', { name: '退出程序' })).toBeVisible()
  const root = page.locator('html')
  const picker = page.getByRole('combobox', { name: '配色', exact: true })
  await expect(picker).toHaveCount(0)
  await expect(root).toHaveAttribute('data-theme', 'dark')
  await screenshot(page, 'dark-welcome')
  await openDemo(page)
  await openSettings(page)
  await expect(picker).toHaveValue('system')
  await picker.selectOption('light')
  await page.reload()
  await openSettings(page)
  await expect(picker).toHaveValue('light')
  await expect(root).toHaveAttribute('data-theme', 'light')
  await picker.selectOption('system')
  await expect(root).toHaveAttribute('data-theme', 'dark')
  await expect(page.locator('.metricRow')).toHaveCSS('background-color', 'rgb(18, 28, 46)')
  await screenshot(page, 'dark-overview')
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(root).toHaveAttribute('data-theme', 'light')
  await checkPage(page, '月度对账')
  await click(page, '上月')
  const entry = page.getByLabel('日常账户 清单实数')
  await entry.fill('246800.09')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(root).toHaveAttribute('data-theme', 'dark')
  await expect(entry).toHaveValue('246800.09')
  await click(page, '完成对账')
  const dlg = page.getByRole('dialog')
  await expect(dlg.locator('.statementGrid')).toBeVisible()
  await page.screenshot({ path: 'tmp/screens/dark-confirm.png' })
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 880 })
    await checkFit(page, '月度对账确认 ' + width)
    expect(await dlg.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBeTruthy()
  }
  await click(page, '确认并保存月报')
  await expect(page.locator('.monthStatus')).toContainText('第 1 版')
  await expect(page.locator('.monthRows')).toHaveCount(0)
  await expect(page.locator('.settledBook')).toHaveCount(3)
  await page.locator('.monthStatus button').click()
  await expect(dlg).toContainText('246,800.09')
  await expect(dlg.getByText('重新对账')).toHaveCount(0)
  await click(page, '关闭')
  await checkPage(page, '历史分析')
  await expect(page.locator('.historyTable tbody tr').first()).toContainText('月报 v1')
  await checkPage(page, '账户与资产')
  await screenshot(page, 'dark-accounts')
  await checkPage(page, '专项资产')
  await screenshot(page, 'dark-special')
  await checkPage(page, '月度对账')
  await page.screenshot({ path: 'tmp/screens/dark-monthly.png' })
  await checkPage(page, '数据管理')
  await screenshot(page, 'dark-data')
  const footer = page.locator('.sideBottom')
  for (const width of [981, 1100, 1200, 1300, 1366, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await footer.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy()
  }
  await click(page, '锁定或退出程序')
  await expect(dlg.getByRole('button', { name: '退出程序' })).toBeVisible()
  await page.unrouteAll({ behavior: 'wait' })
  const locked = page.waitForResponse('**/api/status')
  await page.getByRole('dialog').getByText('退出演示', { exact: true }).click()
  await locked
  await expect(page.getByRole('button', { name: '退出程序' })).toHaveCount(0)
})
