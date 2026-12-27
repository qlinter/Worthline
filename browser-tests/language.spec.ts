import { expect, test, type Page } from '@playwright/test'
import { btn, click, dialog, expectFits, openDemo, openPage, openSettings, request } from './navigation'
import type { State } from '../ui/types'
import { english as messages } from '../ui/english'
import { readFileSync, readdirSync } from 'node:fs'

test('English labels keep all parameters and cover static translation calls', async () => {
  const issues: string[] = []
  const params = (value: string) => (value.match(/\{\d+\}/g) || []).sort().join(' ')
  for (const [key, translation] of Object.entries(messages)) {
    if (params(key) !== params(translation) || !translation.trim() || /\p{Script=Han}/u.test(translation))
      issues.push(key)
  }
  const { default: ts } = await import('typescript')
  for (const file of readdirSync('ui').filter((name) => /\.tsx?$/.test(name) && name !== 'english.ts')) {
    const source = ts.createSourceFile(file, readFileSync('ui/' + file, 'utf8'), ts.ScriptTarget.Latest)
    function visit(node: import('typescript').Node) {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'tx') {
        const key = node.arguments[0]
        if (
          key &&
          ts.isStringLiteralLike(key) &&
          /\p{Script=Han}/u.test(key.text) &&
          !Object.hasOwn(messages, key.text)
        )
          issues.push(file + ' ' + key.text)
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  expect(issues).toEqual([])
})

const lang = (page: Page) => page.locator('.languagePicker select')
async function english(page: Page) {
  await openSettings(page)
  await lang(page).selectOption('en')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
}

test('overview trend labels follow the selected language in both directions', async ({ page }) => {
  await openDemo(page)
  const trend = page.locator('.trendWrap svg').first()
  await expect(trend).toContainText(/\d万/)
  await english(page)
  await expect(trend).toContainText(/\dM/)
  await expect(trend).not.toContainText('万')
  await lang(page).selectOption('zh')
  await expect(trend).toContainText(/\d万/)
})

test('English settings keep the language and its value on one line at desktop widths', async ({ page }) => {
  await openDemo(page)
  await english(page)
  const picker = page.locator('.languagePicker')
  await expect(picker.locator('span')).toHaveText(['Language', 'English'])
  for (const width of [981, 1060, 1199, 1280, 1366, 1440]) {
    await page.setViewportSize({ width, height: width < 1200 ? 560 : 768 })
    await expectFits(page, '.settingsList,.themePicker')
    const positions = await picker.locator('span').evaluateAll((labels) =>
      labels.map((label) => {
        const { x, y, width, height } = label.getBoundingClientRect()
        return { x, middle: y + height / 2, end: x + width }
      }),
    )
    expect(Math.abs(positions[0].middle - positions[1].middle)).toBeLessThan(1)
    expect(positions[1].x - positions[0].end).toBeGreaterThanOrEqual(5)
  }
})

test('login switch preserves input, applies immediately and persists across reloads', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('用户名', { exact: true }).fill('现金')
  await click(page, 'English')
  await expect(page.getByLabel('Username', { exact: true })).toHaveValue('现金')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page).toHaveTitle(/Personal Finance/)
  await page.reload()
  await expect(btn(page, 'English')).toHaveAttribute('aria-pressed', 'true')
  await page.setViewportSize({ width: 320, height: 580 })
  await expectFits(page, 'html,.welcomeCard,.accessTitle')
  await click(page, '简体中文')
  await expect(page.getByLabel('用户名', { exact: true })).toBeVisible()
})

test('file pickers use the app language and keep long filenames readable', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 })
  await page.goto('/')
  await click(page, 'English')
  await click(page, 'Restore from backup')
  const picker = dialog(page).locator('.filePicker')
  await expect(picker).toContainText('Choose file')
  await expect(picker).toContainText('No file selected')
  const input = picker.getByLabel('Encrypted backup file', { exact: true })
  const name = 'My-账本-' + '2026'.repeat(10) + '.wlb'
  await input.setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from('demo') })
  await expect(picker).toContainText(name)
  await expectFits(page, '.filePicker, .dialogBody')
  await input.setInputFiles([])
  await expect(picker).toContainText('No file selected')
  await page.keyboard.press('Escape')
  await click(page, '简体中文')
  await click(page, '从备份恢复')
  await expect(picker).toContainText('未选择文件')
})

test('switching the interface retains a monthly draft, manual account names, layout and book currency', async ({
  page,
}) => {
  await openDemo(page)
  const before = await request<State>(page, 'state')
  await openPage(page, '月度对账')
  await click(page, '上月')
  await page.getByLabel('日常账户 清单实数').fill('1909.087')
  const modules = page.locator('.moduleGrid > .moduleBox')
  const ids = () => modules.evaluateAll((rows) => rows.map((e) => e.getAttribute('data-module')))
  const original = await ids()
  await english(page)
  await expect(page.getByLabel('Actual balance for 日常账户')).toHaveValue('1909.087')
  await expect(page.locator('.switcher strong')).toHaveText('Personal')
  expect(await ids()).toEqual(original)
  await click(page, 'User Guide')
  await page.getByLabel('Search user guide').fill('currency')
  await expect(dialog(page).locator('.guideContent details').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await lang(page).selectOption('zh')
  await expect(page.getByLabel('日常账户 清单实数')).toHaveValue('1909.087')
  await expect(page.locator('html')).toHaveAttribute('data-editing', 'true')
  const after = await request<State>(page, 'state')
  expect(after.rev).toEqual(before.rev)
  expect(after.current.net).toEqual(before.current.net)
})

test('system presets, user labels and imported names remain distinct with two open tabs', async ({
  page,
  context,
}) => {
  await openDemo(page)
  await openPage(page, '账户与资产')
  const other = await context.newPage()
  await other.goto('/')
  await english(page)
  await click(page, 'Add account')
  const form = dialog(page)
  await form.getByLabel('Account name', { exact: true }).fill('现金')
  await form.getByLabel('Category', { exact: true }).selectOption('活期')
  await expect(form.locator('.ruleSummary')).toHaveText('Default rule · Immediately available')
  await form.getByPlaceholder('Enter a number, including 0').fill('222.33')
  await click(other, '简体中文')
  await expect(form.getByLabel('账户名称', { exact: true })).toHaveValue('现金')
  await click(other, 'English')
  await expect(form.getByLabel('Category', { exact: true }).locator('option:checked')).toHaveText(
    'Demand Deposit',
  )
  await form.locator('button.primary').last().click()
  await expect(form).toHaveCount(0)
  await expect(page.locator('.accountTable')).toContainText('现金')
  const now = await request<State>(page, 'state')
  expect(now.positions.find((row) => row.name === '现金')?.category).toBe('活期')
  await click(page, 'Import spreadsheet')
  await form.getByLabel('Import file').setInputFiles({
    name: 'old.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('账户名称,分类,单位,余额或数量\n应收,活期,CNY,199'),
  })
  await expect(form.getByLabel('Category Sheet!2', { exact: true }).locator('option:checked')).toHaveText(
    'Demand Deposit',
  )
  await expect(form.locator('input[value="应收"]')).toBeVisible()
  await page.keyboard.press('Escape')
  await other.close()
})

test.describe('English-first installations', () => {
  test.use({ locale: 'en-US' })
  test('upgrading an existing profile keeps Chinese before an explicit selection', async ({ page }) => {
    await page.route('**/api/status', async (route) => {
      const r = await route.fetch()
      await route.fulfill({ response: r, json: { ...(await r.json()), exists: true, canAddAccount: true } })
    })
    await page.goto('/')
    await expect(btn(page, '登录')).toBeVisible()
    await click(page, 'English')
    await page.reload()
    await expect(btn(page, 'Sign in')).toBeVisible()
  })

  test('English demo covers the new analytics, statements, currencies and narrow layouts', async ({
    page,
  }) => {
    test.setTimeout(90000)
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await openDemo(page, 'en')
    const inspect = async (dark = false) => {
      await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' })
      for (const width of [1440, 390, 320, 681, 1050]) {
        await page.setViewportSize({ width, height: 850 })
        const labels = await page
          .locator('main [data-label], main [data-unit], main [data-compact]')
          .evaluateAll((items) =>
            items.flatMap((item) =>
              ['::before', '::after'].map((pseudo) => getComputedStyle(item, pseudo).content),
            ),
          )
        expect(labels.filter((label) => /\p{Script=Han}/u.test(label))).toEqual([])
        for (const header of await page.locator('main .analysisTable thead').all()) {
          await expect(header).toHaveCSS('display', 'table-header-group')
          await expect(header.locator('th').first()).toHaveCSS('position', 'sticky')
        }
        await expectFits(
          page,
          'html,.pageHead,.moduleBox,.headActions,.panelHead,.analysisTabs,.aiChooser,.moves button > span[title],.changeHead span,.currencyRow,.treeToggle,.treeLeaf,.cryptoLine',
        )
        const offsets = await page.locator('.riskTiles, .analysisStats').evaluateAll((groups) =>
          groups.flatMap((group) => {
            const heights = new Map<number, number>()
            return Array.from(group.querySelectorAll(':scope > * > strong'), (value) => {
              const row = value.parentElement!.getBoundingClientRect().top
              const y = value.getBoundingClientRect().top
              if (!heights.has(row)) heights.set(row, y)
              return Math.abs(y - heights.get(row)!)
            })
          }),
        )
        expect(Math.max(0, ...offsets), 'values in the same row at ' + width).toBeLessThan(1)
      }
      const visible = await page.locator('main').innerText()
      expect(visible.match(/^.*[\u4e00-\u9fa5].*$/gm)).toBeNull()
      await page.setViewportSize({ width: 1440, height: 970 })
    }
    await expect(page.locator('.bigNet')).toContainText('¥')
    await inspect()
    await click(page, 'Accounts & Assets')
    await expect(page.locator('.accountTable')).toContainText('Everyday account')
    await inspect(true)
    await page.setViewportSize({ width: 681, height: 850 })
    const tops = await page
      .locator('.accountActions .btn')
      .evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().top))
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(1)
    await page.setViewportSize({ width: 1440, height: 970 })
    await click(page, 'Tree')
    await click(page, 'Expand all')
    await expect(page.locator('.treeLeaf').first()).toBeVisible()
    await inspect()
    const columns = await page
      .locator('.treeLeaf')
      .evaluateAll((rows) =>
        rows.map((row) =>
          Array.from(row.querySelectorAll('.treeAmount,.treeReference'), (cell) =>
            Math.round(cell.getBoundingClientRect().right),
          ),
        ),
      )
    expect(columns.length).toBeGreaterThan(1)
    expect(columns[0]).toHaveLength(3)
    expect(columns.every((row) => row.every((x, i) => Math.abs(x - columns[0][i]) <= 1))).toBeTruthy()
    await click(page, 'Portfolios')
    await expect(page.locator('main')).toContainText('USD')
    await expect(page.locator('.budgetPanel')).toContainText('Sports Cards')
    await inspect()
    await click(page, 'Cash Flow')
    await inspect(true)
    await click(page, 'Review & Analysis')
    await click(page, 'Asset Analysis')
    await expect(page.locator('.riskMetric').first()).toBeVisible()
    await expect(page.locator('.healthPanel > small')).toHaveCount(0)
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 850 })
      const controls = page.locator('.healthPanel .panelHead')
      const select = (await controls.locator('select').boundingBox())!
      const action = (await controls.locator('.flatAction').boundingBox())!
      const heading = (await controls.locator('h2').boundingBox())!
      for (const item of [action, heading])
        expect(Math.abs(item.y + item.height / 2 - select.y - select.height / 2)).toBeLessThan(1)
    }
    await inspect()
    await click(page, 'Structure & Risk')
    await expect(page.locator('.crossTable tbody')).toContainText('Sports Cards')
    await inspect(true)
    await click(page, 'Scenarios')
    await inspect()
    await click(page, 'Historical Analysis')
    await expect(page.locator('.driftTable')).toBeVisible()
    await inspect()
    await click(page, 'Attribution')
    await inspect(true)
    await click(page, 'Reports')
    await inspect()
    await page.locator('.historyTable .textBtn').first().click()
    await expect(page.locator('.snapshot')).toBeVisible()
    await page.setViewportSize({ width: 390, height: 850 })
    await expect(page.locator('.snapshotTable tbody td:nth-child(3)').first()).toHaveAttribute(
      'data-label',
      'Balance / Quantity',
    )
    await page.setViewportSize({ width: 1440, height: 970 })
    await page.emulateMedia({ media: 'print' })
    await expect(page.locator('.printReport')).toContainText('Masked copy')
    await expect(page.locator('.printReport')).not.toContainText('Everyday account')
    await expect(page.locator('.printReport')).not.toContainText(/[\u4e00-\u9fa5]/)
    await page.emulateMedia({ media: 'screen' })
    await page.keyboard.press('Escape')
    await click(page, 'AI Insights')
    await expect(page.locator('#ai-disclosure')).toContainText(
      'Total assets are scaled to 100. Actual amounts stay local.',
    )
    await inspect()
    await click(page, 'Settings')
    await click(page, 'Data & Markets')
    await click(page, 'Currencies')
    await expect(btn(page, 'Add currency')).toBeVisible()
    await inspect(true)
    expect(errors).toEqual([])
  })
})
