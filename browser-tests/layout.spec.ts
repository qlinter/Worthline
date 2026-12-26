import { test, expect, type Page } from '@playwright/test'
import {
  expectFits,
  clickSetting,
  btn,
  click,
  openDemo,
  openPage,
  pagesWithChecklistLast,
} from './navigation'

const modules = (page: Page) => page.locator('.moduleGrid > .moduleBox')
const ids = (page: Page) =>
  modules(page).evaluateAll((nodes) => nodes.map((el) => el.getAttribute('data-module')))
const snapshot = (page: Page, name: string) =>
  page.screenshot({ path: 'tmp/screens/' + name + '.png', fullPage: true, animations: 'disabled' })
const fit = async (page: Page) => {
  await expectFits(
    page,
    'html,.body,.pageHead,.layoutToolbar,.moduleBox,.moduleControls,.bookList,.bookRow,.bookRoot,.bookActions,.bookIdentity,.treeLeaf,.treeReference,.valuationModes,.dialogBody',
  )
}

test('consolidation map explains direct ownership and supports exclusions and the empty view', async ({
  page,
}) => {
  await openDemo(page)
  const books = page.getByLabel('切换账本')
  await books.selectOption('family')
  const amount = page.locator('.bigNet')
  await expect(page.locator('.switcher strong')).toHaveText('合并')
  const initial = await amount.innerText()
  await clickSetting(page, '管理账本')
  const root = page.locator('.bookRoot')
  const included = page.locator('.bookBranches .bookRow')
  const switchFor = (name: string) => page.getByRole('switch', { name: name + '参与合并' })
  await expect(root).toContainText('2 个账本 · 13 个账户')
  await click(page, '编辑账本 合并')
  const edit = page.getByRole('dialog', { name: '编辑账本' })
  await expect(edit.getByLabel('账本名称')).toHaveValue('合并')
  await expect(edit).not.toContainText(/此处修改|参与合并/)
  await click(page, '取消')
  await expect(included).toHaveCount(2)
  await expect(included.last()).toContainText('划入份额')
  await page.getByLabel('查看教育基金的直属账户').click()
  await expect(included.last().locator('li')).toHaveText(/教育基金组合/)
  await switchFor('教育基金').click()
  await expect(root).toContainText('1 个账本 · 12 个账户')
  await expect(switchFor('教育基金')).not.toBeChecked()
  await expect(page.locator('.separateBooks')).toContainText('教育基金')
  await switchFor('个人').click()
  await expect(root).toContainText('0 个账本 · 0 个账户')
  await expect(page.locator('.bookBranches')).toContainText('暂无参与合并的账本')
  await switchFor('教育基金').click()
  await expect(root).toContainText('1 个账本 · 1 个账户')
  await switchFor('个人').click()
  await expect(root).toContainText('2 个账本 · 13 个账户')
  await click(page, '新增账本')
  await page.getByLabel('账本名称').fill('长期旅行与家庭备用专项储蓄')
  await page.getByLabel('参与合并').uncheck()
  await click(page, '保存账本')
  await expect(page.locator('.separateBooks')).toContainText('长期旅行')
  await page.getByRole('dialog').screenshot({ path: 'tmp/screens/book-map.png', animations: 'disabled' })
  for (const width of [320, 390, 610, 611, 768, 1300]) {
    await page.setViewportSize({ width, height: 860 })
    if (width === 390) await page.emulateMedia({ colorScheme: 'dark' })
    await fit(page)
    if (width === 390) await snapshot(page, 'book-map-mobile')
  }
  await click(page, '关闭')
  await expect(amount).toHaveText(initial)
})

test('allocation keeps every account category and its renamed label, including those beyond the sixth', async ({
  page,
}) => {
  await openDemo(page)
  const labels = page.locator('.legend > div > span:first-child')
  const categories = ['现金', '活期', '定存', '证券基金', 'crypto', '门店权益', '球星卡']
  await expect(labels).toHaveCount(categories.length)
  expect((await labels.allTextContents()).sort()).toEqual([...categories].sort())
  await expect(page.locator('.legend')).not.toContainText(/其余|现金与存款|证券与理财/)
  await openPage(page, '账户与资产')
  await click(page, '管理分类')
  const dialog = page.getByRole('dialog')
  const category = dialog.getByLabel('选择分类')
  await category.selectOption('crypto')
  await expect(dialog.getByLabel('账户类型')).toHaveCount(0)
  await expect(dialog.locator('.categoryMethod')).toContainText('钱包')
  await dialog.screenshot({ path: 'tmp/screens/category-type.png', animations: 'disabled' })
  await category.selectOption('证券基金')
  await expect(dialog.locator('.categoryMethod')).toContainText('需出售或赎回')
  await category.selectOption('活期')
  await dialog.getByLabel('分类名称').fill('日用零钱')
  await click(page, '保存分类')
  await openPage(page, '总览')
  await expect(page.locator('.legend')).toContainText('日用零钱')
  const names = await labels.allTextContents()
  expect(names).not.toContain('活期')
  for (const name of categories.filter((x) => x !== '活期')) expect(names).toContain(name)
  await page.getByLabel('切换账本').selectOption('family')
  await expect(page.locator('.legend')).toContainText('教育投资')
  await expect(page.locator('.legend')).not.toContainText('信用卡')
  await expect(page.locator('.legend > div:first-child i')).toHaveCSS('background-color', 'rgb(37, 93, 221)')
  await snapshot(page, 'overview-categories')
})

test('drag modules, cancel, persist and reset this page without changing ledger data', async ({ page }) => {
  await openDemo(page)
  const writes: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/api/mutate/')) writes.push(r.url())
  })
  const before = await ids(page)
  const amount = await page.locator('.bigNet').innerText()
  await page.getByLabel('资产结构维度').selectOption('地区')
  await click(page, '自定义布局')
  await snapshot(page, 'layout-overview')
  await btn(page, '拖动资产结构').dragTo(btn(page, '拖动净资产趋势'))
  await expect(modules(page).nth(1)).toHaveAttribute('data-module', 'allocation')
  await click(page, '取消')
  expect(await ids(page)).toEqual(before)
  await click(page, '自定义布局')
  await btn(page, '拖动账户变化').dragTo(btn(page, '拖动资产概览'))
  await expect(modules(page).first()).toHaveAttribute('data-module', 'changes')
  await click(page, '保存布局')
  await expect(page.getByLabel('资产结构维度')).toHaveValue('地区')
  await expect(page.locator('.bigNet')).toHaveText(amount)
  const saved = await ids(page)
  await page.reload()
  await expect(modules(page).first()).toHaveAttribute('data-module', 'changes')
  expect(await ids(page)).toEqual(saved)
  await openPage(page, '账户与资产')
  await page.getByLabel('查找账户').fill('日常')
  await click(page, '自定义布局')
  await btn(page, '拖动账户明细').press('ArrowUp')
  await expect(modules(page).first()).toHaveAttribute('data-module', 'accounts')
  await click(page, '保存布局')
  await expect(page.getByLabel('查找账户')).toHaveValue('日常')
  await openPage(page, '总览')
  await click(page, '自定义布局')
  await click(page, '恢复默认')
  expect(await ids(page)).toEqual(before)
  await page.keyboard.press('Escape')
  expect(await ids(page)).toEqual(saved)
  await click(page, '自定义布局')
  await click(page, '恢复默认')
  await click(page, '保存布局')
  await page.reload()
  await expect(modules(page).first()).toHaveAttribute('data-module', 'metrics')
  expect(await ids(page)).toEqual(before)
  await openPage(page, '账户与资产')
  await expect(modules(page).first()).toHaveAttribute('data-module', 'accounts')
  expect(writes).toEqual([])
})

test('layout editing and reordering respect the next keyboard focus', async ({ page }) => {
  await openDemo(page)
  await openPage(page, '账户与资产')
  // Select the second grip at the start of the first frame after each action.
  // A delayed focus on the first grip would redirect the next arrow key.
  const selectSecond = (action: string) =>
    btn(page, action).evaluate(async (button: HTMLButtonElement) => {
      requestAnimationFrame(() => document.querySelectorAll<HTMLButtonElement>('.moduleGrip')[1]?.focus())
      button.click()
      await new Promise(requestAnimationFrame)
    })
  await selectSecond('自定义布局')
  await expect(btn(page, '拖动账户明细')).toBeFocused()
  await selectSecond('上移模块 账户明细')
  await expect(btn(page, '拖动资产概览')).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(modules(page).first()).toHaveAttribute('data-module', 'metrics')
  await expect(btn(page, '拖动资产概览')).toBeFocused()
})

test.describe('touch layout', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })

  test('drag a special by touch, filter it and restore the full order', async ({ page }) => {
    await openDemo(page)
    await openPage(page, '专项资产')
    const toggle = btn(page, '自定义布局')
    await toggle.tap()
    const before = await ids(page)
    const grips = page.locator('.moduleGrip')
    const source = (await grips.nth(1).boundingBox())!
    const target = (await grips.first().boundingBox())!
    const session = await page.context().newCDPSession(page)
    const x = source.x + 25,
      y = source.y + 25
    const touch = async (type: 'touchStart' | 'touchMove' | 'touchEnd', at: number) =>
      session.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x, y: at }],
      })
    await touch('touchStart', y)
    await touch('touchMove', y - 25)
    await touch('touchMove', target.y + 20)
    await expect(modules(page).first()).toHaveAttribute('data-drop', 'before')
    await touch('touchEnd', 0)
    await session.detach()
    const moved = [before[1], before[0], ...before.slice(2)]
    expect(await ids(page)).toEqual(moved)
    await expect(page.locator('.moduleGhost')).toBeHidden()
    await btn(page, '保存布局').tap()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await page.getByLabel('筛选专项').selectOption(before[0]!)
    await expect(modules(page)).toHaveCount(1)
    await expect(toggle).toHaveCount(0)
    await page.getByLabel('筛选专项').selectOption('')
    await expect(modules(page)).toHaveCount(before.length)
    expect(await ids(page)).toEqual(moved)
    await toggle.tap()
    await btn(page, '恢复默认').tap()
    await btn(page, '保存布局').tap()
    expect(await ids(page)).toEqual(before)
    // A filter applied before saving must not lose changes to the hidden modules.
    await toggle.tap()
    await grips.first().press('ArrowDown')
    await page.getByLabel('筛选专项').selectOption(before[0]!)
    await expect(modules(page)).toHaveCount(1)
    await btn(page, '保存布局').tap()
    await page.getByLabel('筛选专项').selectOption('')
    await expect(modules(page)).toHaveCount(before.length)
    expect(await ids(page)).toEqual(moved)
  })
})

test('special filter stays aligned with its button for short and long names', async ({ page }) => {
  await openDemo(page)
  await openPage(page, '专项资产')
  const name = '家庭未来教育和长期旅行计划储备专项基金账户'
  await click(page, '编辑专项 教育基金')
  await page.getByLabel('专项名称', { exact: true }).fill(name)
  await click(page, '保存专项')
  const filter = page.getByLabel('筛选专项')
  const icon = page.locator('.specialFilter svg')
  const add = btn(page, '新增专项')
  for (const width of [320, 390, 520, 680, 681, 1000, 1440]) {
    await page.setViewportSize({ width, height: 820 })
    if (width === 390) await page.emulateMedia({ colorScheme: 'dark' })
    const initialTop = (await filter.boundingBox())!.y
    for (const label of ['全部专项', name]) {
      await filter.selectOption({ label })
      await expect(page.locator('.specialFilter')).toHaveAttribute('title', label)
      const box = (await filter.boundingBox())!
      const arrow = (await icon.boundingBox())!
      const button = (await add.boundingBox())!
      expect(Math.abs(box.y - initialTop), 'filter moves when layout hides at ' + width).toBeLessThan(1)
      expect(box.width).toBeLessThanOrEqual(label === name ? 260 : 124)
      expect(box.width).toBeGreaterThanOrEqual(90)
      expect(arrow.x + arrow.width).toBeLessThan(box.x + box.width)
      expect(arrow.x).toBeGreaterThan(box.x + 55)
      expect(box.x + box.width).toBeLessThan(button.x)
      expect(Math.abs(box.y - button.y)).toBeLessThan(1)
      expect(Math.abs(box.height - button.height)).toBeLessThan(1)
      await fit(page)
    }
  }
  await expect(modules(page)).toHaveCount(1)
  await filter.selectOption({ label: 'Crypto' })
  await expect(modules(page)).toHaveCount(1)
  await expect(page.locator('.cryptoJournal')).toBeVisible()
  await filter.selectOption('')
  await expect(modules(page)).toHaveCount(4)
  await expect(page.locator('.specialPanel')).toHaveCount(4)
})

test('layout stays at the right of each title, clear of page actions', async ({ page }) => {
  await openDemo(page)
  for (const name of pagesWithChecklistLast) {
    await openPage(page, name)
    if (name === '月度对账') await click(page, '上月')
    await expect(btn(page, '自定义布局')).toBeVisible()
    await expect(btn(page, '自定义布局')).toHaveAttribute('title', '自定义布局')
    await expect(btn(page, '自定义布局')).toHaveText('')
    for (const width of [320, 390, 440, 441, 680, 681, 981, 1440]) {
      await page.setViewportSize({ width, height: 850 })
      const header = await page.locator('.pageHead').evaluate((head) => {
        const title = head.querySelector('h1')!.getBoundingClientRect()
        const toggle = head.querySelector('.layoutToggle')!
        const box = toggle.getBoundingClientRect()
        const actions = head.querySelector('.headActions')!.getBoundingClientRect()
        return {
          right: head.getBoundingClientRect().right - box.right,
          offset: title.y + title.height / 2 - box.y - box.height / 2,
          icon: toggle.querySelector('svg')!.getBoundingClientRect().width,
          clear:
            box.left > title.right &&
            (!actions.width ||
              (actions.left > title.right && actions.right < box.left) ||
              actions.top > Math.max(title.bottom, box.bottom)),
        }
      })
      const context = name + ' ' + width
      expect(Math.abs(header.right), context).toBeLessThan(1)
      expect(Math.abs(header.offset), context).toBeLessThan(1)
      expect(header.icon, context).toBeGreaterThanOrEqual(16)
      expect(header.clear, context).toBe(true)
    }
  }
})

test('module controls fit every page, including dark mode and narrow screens', async ({ page }) => {
  await openDemo(page)
  for (const name of pagesWithChecklistLast) {
    await openPage(page, name)
    if (name === '月度对账') await click(page, '上月')
    await expect(btn(page, '自定义布局')).toBeVisible()
    if (name === '资产分析') {
      const source = page.getByLabel('估值方式')
      const aligned = async () => {
        const frame = (await page.locator('.valuation .panelHead').boundingBox())!
        const settings = (await btn(page, '汇率与提醒设置').boundingBox())!
        const select = (await source.boundingBox())!
        expect(Math.abs(select.y + select.height / 2 - settings.y - settings.height / 2)).toBeLessThan(2)
        expect(Math.abs(frame.x + frame.width - select.x - select.width)).toBeLessThan(2)
      }
      const width = await source.evaluate((el) => el.clientWidth)
      expect(width).toBeLessThanOrEqual(130)
      await aligned()
      await source.selectOption('fixed')
      await aligned()
      await source.selectOption({ index: 2 })
      expect(await source.evaluate((el) => el.clientWidth)).toBeGreaterThan(width)
      await aligned()
      await page.setViewportSize({ width: 320, height: 850 })
      await fit(page)
      await page.setViewportSize({ width: 1440, height: 850 })
      await source.selectOption('live')
      await snapshot(page, 'insights-live')
    }
    if (name === '月度对账') await page.getByLabel('日常账户 清单实数').fill('88123.45')
    await click(page, '自定义布局')
    await expect(page.locator('.moduleGrip').first()).toBeVisible()
    for (const width of [320, 390, 801, 1440]) {
      await page.setViewportSize({ width, height: 850 })
      await page.emulateMedia({ colorScheme: width === 390 ? 'dark' : 'light' })
      await fit(page)
    }
    const before = await ids(page)
    await page.locator('.moduleGrip').first().press('ArrowDown')
    expect((await ids(page))[1]).toBe(before[0])
    await click(page, '保存布局')
    if (name === '月度对账') await expect(page.getByLabel('日常账户 清单实数')).toHaveValue('88123.45')
    await fit(page)
  }
})
