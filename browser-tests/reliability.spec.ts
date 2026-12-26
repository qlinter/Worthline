import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import type { State } from '../ui/types'
import { expectFits, btn, click, openDemo, openPage, request } from './navigation'

const state = (page: Page) => request<State>(page, 'state')

test('desktop file dialogs only report success after the matching save finishes', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', { value: navigator.userAgent + ' WorthlineDesktop/1' })
    const port = Object.assign(new EventTarget(), { postMessage: () => {} })
    // Chromium's headless shell has no window.chrome. Supply the same test port in both browsers.
    if (!Reflect.get(window, 'chrome')) Object.defineProperty(window, 'chrome', { value: {} })
    Object.defineProperty(Reflect.get(window, 'chrome'), 'webview', { value: port })
    const outcomes = ['cancelled', 'failed', 'saved']
    HTMLAnchorElement.prototype.click = function () {
      port.dispatchEvent(new MessageEvent('message', { data: 'saved|blob:another' }))
      port.dispatchEvent(new MessageEvent('message', { data: outcomes.shift() + '|' + this.href }))
    }
  })
  await openDemo(page)
  await openPage(page, '数据管理')
  await click(page, '导出当前估值')
  const dialog = page.getByRole('dialog')
  await click(page, '脱敏导出')
  await expect(btn(page, '脱敏导出')).toBeEnabled()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await click(page, '脱敏导出')
  await expect(dialog.getByRole('alert')).toContainText('文件未保存')
  await click(page, '脱敏导出')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('文件已保存', { exact: true })).toBeVisible()
})

async function write(page: Page, cmd: string, data: object) {
  const { rev } = await state(page)
  return request<{ id: string; rev: number }>(page, 'mutate/' + cmd, { rev, ...data })
}

async function refresh(page: Page) {
  await page.bringToFront()
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
}

test('login defers the chart engine until there is a chart to render', async ({ page }) => {
  const charts: string[] = []
  page.on('request', (req) => {
    if (/\/assets\/chartCore-.*\.js$/.test(req.url())) charts.push(req.url())
  })
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
  expect(charts).toHaveLength(0)
  await openDemo(page)
  await expect(page.locator('.drawing svg').first()).toBeVisible()
  expect(charts).toHaveLength(1)
})

test('protect account and plan changes on window close, Escape and cancel, but allow clean exits', async ({
  page,
}) => {
  await openDemo(page)
  const editor = page.getByRole('dialog')
  const guarded = () =>
    page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))
  await openPage(page, '账户与资产')
  await click(page, '添加账户')
  expect(await guarded()).toBe(false)
  const name = editor.getByLabel('账户名称', { exact: true })
  await name.click()
  await name.fill('尚未保存的账户')
  const closing = page.waitForEvent('dialog', { timeout: 5000 })
  await page.close({ runBeforeUnload: true })
  const warning = await closing
  expect(warning.type()).toBe('beforeunload')
  await warning.dismiss()
  await expect(name).toHaveValue('尚未保存的账户')
  page.once('dialog', (d) => d.dismiss())
  await page.keyboard.press('Escape')
  await expect(editor).toBeVisible()
  await name.clear()
  expect(await guarded()).toBe(false)
  await click(page, '关闭')
  await click(page, '编辑 日常账户')
  await name.fill('新名称')
  expect(await guarded()).toBe(true)
  await click(page, '保存修改')
  await expect(editor).toHaveCount(0)
  expect(await guarded()).toBe(false)
  await openPage(page, '资金安排')
  await click(page, '添加计划')
  const amount = editor.getByLabel('金额 CNY')
  await amount.fill('258')
  expect(await guarded()).toBe(true)
  page.once('dialog', (d) => d.dismiss())
  await click(page, '取消')
  await expect(amount).toHaveValue('258')
  page.once('dialog', (d) => d.accept())
  await click(page, '关闭')
  await expect(editor).toHaveCount(0)
  expect(await guarded()).toBe(false)
  await click(page, '编辑计划 年度保费')
  await amount.fill('888')
  expect(await guarded()).toBe(true)
  await amount.fill('3800')
  expect(await guarded()).toBe(false)
  await page.keyboard.press('Escape')
  await expect(editor).toHaveCount(0)
})

test('correct and delete individual dated checks with a live balance and stale edit protection', async ({
  page,
}) => {
  await openDemo(page)
  const { id } = await write(page, 'position', {
    name: '历史测试',
    category: '活期',
    unit: 'CNY',
    on: '2024-01-01',
    value: '10',
  })
  await write(page, 'balance', { id, on: '2024-02-01', value: '50' })
  await write(page, 'balance', { id, on: '2024-01-10', value: '25' })
  await page.reload()
  await openPage(page, '账户与资产')
  await page.getByLabel('查找账户').fill('历史测试')
  await click(page, '历史测试')
  const rows = page.locator('.balanceCheck')
  const edit = page.getByRole('dialog', { name: '修改核对记录' })
  const del = page.getByRole('dialog', { name: '删除核对记录' })
  const modify = (i: number) => rows.nth(i).getByRole('button', { name: /修改核对记录/ })
  const remove = (i: number) => rows.nth(i).getByRole('button', { name: /删除核对记录/ })
  await expect(rows).toHaveCount(3)
  await expect(rows.first()).toContainText('2024-02-01')
  await modify(0).click()
  await edit.getByLabel('核对日期').fill('2024-01-10')
  await expect(btn(page, '保存修改')).toBeDisabled()
  await edit.getByLabel('核对日期').fill('2024-02-02')
  await edit.getByLabel('余额或数量').fill('60.09')
  await edit.getByLabel('备注').fill('历史更正')
  await click(page, '保存修改')
  await expect(rows.first()).toContainText('历史更正')
  await expect(rows.first()).toContainText('2024-02-02')
  await expect(page.locator('.valueBox')).toContainText('60.09')
  await page.setViewportSize({ width: 360, height: 740 })
  await remove(0).click()
  await expect(del).toContainText('2024-01-10 的 25.00 CNY')
  await del.getByRole('button', { name: '取消' }).click()
  await expect(rows).toHaveCount(3)
  await remove(0).click()
  await click(page, '确认删除')
  await expect(rows).toHaveCount(2)
  await expect(page.locator('.valueBox')).toContainText('25.00')
  await remove(1).click()
  await click(page, '确认删除')
  await expect(rows).toHaveCount(1)
  await expect(remove(0)).toBeDisabled()
  await modify(0).click()
  await edit.getByLabel('余额或数量').fill('42')
  await write(page, 'balance', { id, on: '2024-03-02', value: '88' })
  await refresh(page)
  await expect(edit).toContainText('账本已有更新')
  await expect(btn(page, '保存修改')).toBeDisabled()
  await edit.getByRole('button', { name: '取消' }).click()
  await expect(page.locator('.valueBox')).toContainText('88.00')
  await expect(rows.last()).toContainText('25.00 CNY')
  expect(
    await page
      .locator('.dialogBody')
      .first()
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true)
})

test('two tabs can merge a rename without reverting saved cash rules or institution', async ({ page }) => {
  await openDemo(page)
  const popup = page.waitForEvent('popup')
  await page.evaluate(() => {
    window.open('/', '_blank')
  })
  const other = await popup
  await expect(other.locator('.bigNet')).toBeVisible()
  for (const tab of [page, other]) {
    await openPage(tab, '账户与资产')
    await click(tab, '编辑 日常账户')
  }
  const form = other.locator('.accountEditor')
  const old = await state(page)
  await form.getByLabel('账户名称').fill('备用工资卡')
  await page.locator('.ruleOverride > summary').click()
  await page.getByLabel('计算规则', { exact: true }).selectOption('其他资产')
  await page.getByLabel('机构或保管位置').fill('新机构')
  await click(page, '保存修改')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const saved = await state(page)
  expect(Number(saved.current.cash)).toBeLessThan(Number(old.current.cash))
  await refresh(other)
  await expect(form.getByRole('alert')).toContainText('计算规则')
  await expect(form.getByRole('alert')).toContainText('机构')
  await expect(btn(other, '保存修改')).toBeDisabled()
  await click(other, '合并最新资料')
  await expect(form.getByLabel('账户名称')).toHaveValue('备用工资卡')
  await expect(form.locator('.ruleSummary')).toContainText('持有价值')
  await expect(form.getByLabel('计算规则', { exact: true })).toHaveValue('其他资产')
  await expect(form.getByLabel('机构或保管位置')).toHaveValue('新机构')
  await click(other, '保存修改')
  await expect(form).toHaveCount(0)
  const after = await state(page)
  expect(after.current.cash).toBe(saved.current.cash)
  expect(after.current.net).toBe(old.current.net)
  expect(after.positions.find((p) => p.name === '备用工资卡')).toMatchObject({
    institution: '新机构',
    calcRule: '其他资产',
  })
  await other.close()
})

test('a balance saved during submission is never overwritten by a stale editor', async ({ page }) => {
  await openDemo(page)
  await openPage(page, '账户与资产')
  const before = await state(page)
  const id = before.positions.find((p) => p.name === '日常账户')!.id
  await click(page, '编辑 日常账户')
  const form = page.locator('.accountEditor')
  await form.getByLabel('账户余额').fill('800')
  // Write after the browser has submitted its version but before the server
  // receives it. This covers a race that normal visibility polling cannot see.
  await page.route(
    '**/api/mutate/balance',
    async (route) => {
      await write(page, 'position', { id, on: before.today, value: '925.45', institution: '已核对的银行' })
      await route.continue()
    },
    { times: 1 },
  )
  const refusal = page.waitForResponse((r) => r.url().endsWith('/api/mutate/balance'))
  await click(page, '保存修改')
  expect((await refusal).status()).toBe(409)
  await expect(form.getByRole('alert')).toContainText('余额记录有更新')
  await expect(form.locator('.currentBalance')).toContainText('925.45')
  await expect(form.getByLabel('账户余额')).toHaveValue('800')
  await expect(btn(page, '保存修改')).toBeDisabled()
  await click(page, '合并最新资料')
  await expect(form.getByLabel('机构或保管位置')).toHaveValue('已核对的银行')
  await click(page, '取消')
  const current = await state(page)
  expect(current.rev).toBe(before.rev + 1)
  expect(current.positionBalances[id].base).toBe('925.45')
})

test('conflicts keep draft values and require review, including balance-only edits and closure', async ({
  page,
}) => {
  await openDemo(page)
  await openPage(page, '账户与资产')
  const { positions, today } = await state(page)
  const id = positions.find((p) => p.name === '日常账户')!.id
  await click(page, '编辑 日常账户')
  const form = page.locator('.accountEditor')
  const name = form.getByLabel('账户名称')
  const amount = form.getByLabel('账户余额')
  await name.fill('我的名称')
  await amount.fill('1234')
  await write(page, 'position', { id, name: '已保存的名称', institution: '新机构' })
  await refresh(page)
  await expect(form.getByRole('alert')).toContainText('双方都修改了账户名称')
  await expect(form.getByRole('alert')).toContainText('最新值「已保存的名称」')
  await expect(form.getByRole('alert')).toContainText('我的填写「我的名称」')
  await page.setViewportSize({ width: 320, height: 760 })
  expect(
    await page.locator('.dialogBody').evaluate((e) => e.scrollWidth - e.clientWidth),
  ).toBeLessThanOrEqual(1)
  await click(page, '查看新修改')
  await expect(form.getByRole('alert')).toBeInViewport()
  await click(page, '冲突项保留我的值')
  await expect(name).toHaveValue('我的名称')
  await expect(form.getByLabel('机构或保管位置')).toHaveValue('新机构')
  await write(page, 'position', { id, name: '更新后的名称' })
  await refresh(page)
  await click(page, '冲突项采用最新值')
  await expect(name).toHaveValue('更新后的名称')
  await expect(amount).toHaveValue('1234')
  await write(page, 'balance', { id, value: '900', on: today })
  await refresh(page)
  await expect(form.getByRole('alert')).toContainText('余额记录有更新')
  await expect(form.locator('.currentBalance')).toContainText('900.00')
  await expect(btn(page, '保存修改')).toBeDisabled()
  await click(page, '继续核对所填余额')
  await expect(amount).toHaveValue('1234')
  await expect(btn(page, '保存修改')).toBeEnabled()
  await write(page, 'balance', { id, value: '0', on: today })
  await write(page, 'close', { id })
  await refresh(page)
  await expect(form).toContainText('此账户已关闭')
  await expect(btn(page, '保存修改')).toBeDisabled()
  await write(page, 'remove_closed', { id, confirm: true })
  await refresh(page)
  await expect(form).toContainText('此账户已删除')
  await expect(amount).toHaveValue('1234')
  await expect(btn(page, '保存账户')).toHaveCount(0)
  await expect(btn(page, '保存修改')).toBeDisabled()
})

test('new categories and other account writes leave the current editor usable', async ({ page }) => {
  await openDemo(page)
  await openPage(page, '账户与资产')
  const other = (await state(page)).positions.find((p) => p.name === '随身现金')!
  await click(page, '编辑 日常账户')
  const form = page.locator('.accountEditor')
  await form.getByLabel('账户名称').fill('新的账户名')
  await write(page, 'position', { id: other.id, name: '备用现金' })
  await refresh(page)
  await expect(page.locator('.accountTable')).toContainText('备用现金')
  await form.getByRole('button', { name: '管理分类' }).click()
  const category = page.getByRole('dialog', { name: '管理分类' })
  await category.getByLabel('选择分类').selectOption('')
  await category.getByLabel('分类名称').fill('专项储蓄')
  await category.getByLabel('这一类账户通常填什么？').selectOption('活期')
  await category.getByRole('button', { name: '创建并使用' }).click()
  await expect(form.getByLabel('分类', { exact: true }).locator('option:checked')).toHaveText('专项储蓄')
  await expect(form.getByRole('alert')).toHaveCount(0)
  await click(page, '保存修改')
  await expect(form).toHaveCount(0)
  await expect(page.locator('.accountTable')).toContainText('新的账户名')
})

test('backfill explains closed accounts and excludes missing prices outside all reports', async ({
  page,
}) => {
  await openDemo(page)
  const { today } = await state(page)
  const on = '2024-01-31'
  const position = { category: '活期', unit: 'CNY', value: 50, on }
  await write(page, 'position', { ...position, name: '当前存款' })
  const { id: book } = await write(page, 'book', { name: '已结清账本' })
  for (const fields of [
    { name: '失效美元账户', unit: 'USD', book },
    { name: '历史储蓄', share: '25' },
  ]) {
    const { id } = await write(page, 'position', { ...position, ...fields })
    await write(page, 'balance', { id, on: today, value: 0 })
    await write(page, 'close', { id })
    await write(page, 'remove_closed', { id, confirm: true })
  }
  await write(page, 'book', { id: book, remove: true })
  await page.reload()
  await expect(page.locator('.bigNet')).toBeVisible()
  await openPage(page, '月度对账')
  await page.getByLabel('对账月份').fill('2024-01')
  await click(page, '完成对账')
  const history = page.locator('.historyScope')
  await expect(history).toContainText('已计入 1 项，未计入 1 项')
  await expect(history).toContainText('原账户全额')
  await expect(history).toContainText('已结清账本（账本已删除）')
  await expect(history.locator('.pair').filter({ hasText: '失效美元账户' })).toContainText('未计入本次月报')
  await expect(history.locator('.pair').filter({ hasText: '历史储蓄' })).toContainText(
    '个人、教育基金 25.00%、合并',
  )
  await page.setViewportSize({ width: 320, height: 740 })
  expect(await history.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
  const amounts = history.locator('.amountUnit > span:first-child')
  await expect(amounts).toHaveText(['50.00', '50.00'])
  const lineCounts = await amounts.evaluateAll((elements) =>
    elements.map((amount) => {
      const range = document.createRange()
      range.selectNodeContents(amount)
      return range.getClientRects().length
    }),
  )
  expect(lineCounts).toEqual([1, 1])
  await click(page, '确认并保存月报')
  await expect(page.locator('.settledBook')).toHaveCount(3)
  const reports = (await state(page)).reports.filter((r) => r.on === on)
  expect(Object.fromEntries(reports.map((r) => [r.scope, r.net]))).toEqual({
    main: '100.00',
    edu: '12.50',
    family: '100.00',
  })
})

test('history-only months show closed accounts but cannot save an empty report', async ({ page }) => {
  await openDemo(page)
  const { today } = await state(page)
  const { id: book } = await write(page, 'book', { name: '停用储蓄' })
  const { id } = await write(page, 'position', {
    category: '活期',
    unit: 'CNY',
    value: 200,
    on: '2024-01-31',
    name: '唯一旧账户',
    book,
  })
  await write(page, 'balance', { id, on: today, value: 0 })
  await write(page, 'close', { id })
  await page.reload()
  await expect(page.locator('.bigNet')).toBeVisible()
  await openPage(page, '月度对账')
  await page.getByLabel('对账月份').fill('2024-01')
  await click(page, '核对历史账户')
  await expect(page.locator('.historyScope')).toContainText('计入停用储蓄、合并')
  await click(page, '确认并保存月报')
  await expect(page.locator('.settledBook')).toHaveCount(2)
  await write(page, 'book', { id: book, remove: true })
  await refresh(page)
  await page.getByLabel('对账月份').fill('2024-02')
  await click(page, '核对历史账户')
  await expect(page.getByRole('dialog')).toContainText('无法保存空报表')
  await expect(btn(page, '确认并保存月报')).toBeDisabled()
  await click(page, '返回修改')
  await page.getByLabel('对账月份').fill('2024-01')
  await expect(page.locator('.settledBook').first()).toContainText('200.00')
})

test('historical evidence finds an unreferenced original by its deleted account and downloads it intact', async ({
  page,
}) => {
  await openDemo(page)
  const { today } = await state(page)
  const on = '2024-01-31'
  const { id: book } = await write(page, 'book', { name: '曾用账本' })
  const fields = { name: '同名账户', category: '活期', unit: 'CNY', value: 300, on }
  const { id } = await write(page, 'position', { ...fields, book })
  const attach = async (position: string, name: string, date: string) => {
    const raw = Buffer.from('%PDF-1.7\n' + name + '\n%%EOF')
    await write(page, 'evidence', { position, name, on: date, content: raw.toString('base64') })
    return raw
  }
  await attach(id, '归档.pdf', on)
  const data = { rev: (await state(page)).rev, on, items: { [id]: 'keep' } }
  const { pin } = await request<{ pin: string }>(page, 'monthly-preview', data)
  await write(page, 'reconcile', { ...data, pin, confirm: true })
  const raw = await attach(id, '未引用原件.pdf', '2024-02-02')
  await write(page, 'balance', { id, on: today, value: 0 })
  await write(page, 'close', { id })
  await write(page, 'remove_closed', { id, confirm: true })
  await write(page, 'book', { id: book, remove: true })
  const newer = await write(page, 'position', { ...fields, on: today })
  await attach(newer.id, '新账户凭证.pdf', today)
  await page.reload()
  await expect(page.locator('.bigNet')).toBeVisible()
  await openPage(page, '数据管理')
  const box = page.locator('.evidenceArchive')
  const rows = box.locator('.evidenceRow')
  await box.locator('summary').first().click()
  await expect(rows).toHaveCount(3)
  await expect(box).not.toContainText('编号尾号')
  await expect(box.getByRole('button', { name: '移除' })).toHaveCount(0)
  await box.getByLabel('仅看已删除账户').check()
  await expect(rows).toHaveCount(2)
  await box.getByLabel('原账本').selectOption(book)
  await box.getByLabel('原账户').selectOption(id)
  await expect(box.getByLabel('原账户').locator('option:checked')).toHaveText('同名账户 · 账户已删除')
  await box.getByLabel('引用状态').selectOption('used')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('归档.pdf')
  await rows.getByText('已引用 · 2 份报表').click()
  await rows.locator('.evidenceReports button').first().click()
  await expect(page.locator('.snapshot')).toContainText('本期凭证 · 1 份')
  await page.keyboard.press('Escape')
  await box.getByLabel('引用状态').selectOption('unused')
  await box.getByLabel('凭证起始日').fill('2024-02-02')
  await box.getByLabel('凭证截止日').fill('2024-02-02')
  await box.getByLabel('搜索凭证').fill('未引用')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('曾用账本（已删除）')
  await expect(rows).toContainText('未引用原件.pdf')
  await page.setViewportSize({ width: 320, height: 740 })
  expect(await box.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
  const save = rows.getByRole('button', { name: '另存' })
  page.once('dialog', async (d) => {
    expect(d.message()).toContain('未加密')
    await d.accept()
  })
  const download = page.waitForEvent('download')
  await save.click()
  expect(readFileSync(await (await download).path())).toEqual(raw)
  await box.getByRole('button', { name: '清空筛选' }).click()
  await expect(rows).toHaveCount(3)
})

test('edit, reschedule, cancel and restore a plan without posting or duplicating it', async ({ page }) => {
  await openDemo(page)
  await openPage(page, '资金安排')
  const before = await state(page)
  const due = new Date(before.today + 'T00:00:00Z')
  due.setUTCDate(due.getUTCDate() + 45)
  const dialog = page.getByRole('dialog')
  const amount = dialog.getByLabel('金额 CNY')
  const list = page.locator('.paymentList')
  const other = page.locator('.otherPlans')
  await click(page, '添加计划')
  await dialog.getByLabel('名称').fill('小额计划')
  await amount.fill('0.005')
  await dialog.getByRole('button', { name: '添加计划' }).click()
  await expect(dialog.getByRole('alert')).toContainText('精确到分')
  expect((await state(page)).rev).toBe(before.rev)
  page.once('dialog', (d) => d.accept())
  await click(page, '取消')
  await click(page, '编辑计划 年度保费')
  await expect(amount).toHaveValue('3800')
  await amount.fill('12.001')
  await click(page, '保存计划')
  await expect(dialog.getByRole('alert')).toContainText('精确到分')
  await amount.fill('1200.01')
  await dialog.getByLabel('名称').fill('次月保费')
  await dialog.getByLabel('预计日期').fill(due.toISOString().slice(0, 10))
  await click(page, '保存计划')
  await expect(dialog).toHaveCount(0)
  await expect(list).not.toContainText('次月保费')
  await expect(page.locator('.cashStrip')).toContainText('479,920.00')
  await other.locator('summary').click()
  await expect(other).toContainText('预测期外')
  await expect(other).toContainText('1,200.01')
  await click(page, '90 天')
  await expect(list).toContainText('次月保费')
  await expect(page.getByText('次月保费', { exact: true })).toHaveCount(1)
  const edited = await state(page)
  expect(edited.plans[0].id).toBe(before.plans[0].id)
  expect(edited.plans).toHaveLength(1)
  expect(edited.liquidity[1].end).toBe('388719.99')
  await page.setViewportSize({ width: 320, height: 760 })
  await click(page, '取消计划 次月保费')
  await expect(dialog).toContainText('实际余额不会变化')
  await click(page, '保留计划')
  await expect(list).toContainText('次月保费')
  await click(page, '取消计划 次月保费')
  await click(page, '确认取消计划')
  await expect(list).not.toContainText('次月保费')
  await other.locator('summary').click()
  await expect(other).toContainText('已取消')
  await click(page, '编辑计划 次月保费')
  await amount.fill('0.01')
  await dialog.getByLabel('预计收入').check()
  await click(page, '保存计划')
  await expect(other).toContainText('已取消')
  await expect(other).toContainText('+¥0.01')
  await click(page, '恢复计划')
  await expect(list).toContainText('次月保费')
  await expect(list).toContainText('+¥0.01')
  for (const width of [320, 390, 768, 801, 981, 1440]) {
    await page.setViewportSize({ width, height: 810 })
    await expectFits(page, '.paymentRow,.planActions,.paymentAction,.cashStrip')
  }
  const after = await state(page)
  expect(after.current).toEqual(before.current)
  expect(after.reports).toEqual(before.reports)
  expect(after.plans).toHaveLength(1)
  expect(after.liquidity[1].end).toBe('389920.01')
})

test('stale plan forms cannot overwrite another window even before the next poll', async ({ page }) => {
  await openDemo(page)
  await openPage(page, '资金安排')
  const { plans } = await state(page)
  await click(page, '编辑计划 年度保费')
  const amount = page.getByLabel('金额 CNY')
  await amount.fill('123')
  await write(page, 'plan', { id: plans[0].id, action: 'edit', name: '异地保费', amount: '987.65' })
  if (await btn(page, '保存计划').isEnabled()) await click(page, '保存计划')
  await expect(page.getByRole('dialog')).toContainText('这笔计划已有新修改')
  await expect(page.getByRole('dialog')).not.toContainText('请刷新后核对')
  await expect(btn(page, '保存计划')).toBeDisabled()
  await expect(amount).toHaveValue('123')
  await click(page, '载入最新计划')
  await expect(amount).toHaveValue('987.65')
  await expect(page.getByRole('dialog').getByLabel('名称')).toHaveValue('异地保费')
  await click(page, '取消')
  expect((await state(page)).plans[0].amount).toBe('987.65')
})
