import { expect, test, type Page } from '@playwright/test'
import type { State } from '../ui/types'
import { click, openDemo, openPage, request } from './navigation'

const current = (page: Page) => request<State>(page, 'state')
const lookup = (page: Page) => page.getByRole('region', { name: '定位明细' })
const editor = (page: Page) => page.getByRole('dialog', { name: '编辑与核对' })
async function choose(page: Page, label: string) {
  const region = lookup(page)
  const chip = region.getByRole('button').filter({ hasText: label }).first()
  if (await chip.count()) {
    if ((await chip.getAttribute('aria-expanded')) !== 'true') await chip.click()
  } else await region.getByLabel('更多明细').selectOption(label)
  await expect(region.locator('.sourceHeader')).toContainText(label)
  return region.locator('.sourceList')
}
async function add(page: Page, name: string, category: string, extra: object = {}) {
  const { rev, today } = await current(page)
  return request<{ id: string }>(page, 'mutate/position', {
    rev,
    name,
    category,
    on: today,
    unit: 'CNY',
    value: '300',
    ...extra,
  })
}

test('locate unassigned assets across scopes and edit the right fields without changing balances', async ({
  page,
}) => {
  await openDemo(page)
  await add(page, '余额为零的账户', '活期', { value: '0' })
  await add(page, '境外长期钱包', 'crypto')
  await add(page, '另一个钱包', 'crypto', { institution: '已有托管机构' })
  await add(page, '二号备用金', '活期')
  await page.reload()
  await openPage(page, '资产分析')
  await page.getByLabel('切换账本').selectOption('main')
  const before = await current(page)
  const missing = before.current.lines.filter(
    (p) => p.sign === 1 && Number(p.value) && before.analysis.institutions[p.id] === '未填机构',
  )
  const region = lookup(page)
  const items = await choose(page, '未填机构')
  await expect(items).toContainText('未填机构 · ' + missing.length + ' 项')
  await expect(items).not.toContainText(/余额为零的账户|教育基金组合|日常信用卡|长期借款|另一个钱包/)
  await expect(items.locator('.sourceItem')).toHaveCount(6)
  await items.getByLabel('下一页').click()
  await expect(items).toContainText('二号备用金')
  await items.getByLabel('上一页').click()
  await region.screenshot({ path: 'tmp/screens/locate-assets.jpg', quality: 95 })
  const target = items.locator('.sourceItem').filter({ hasText: '宽基组合' })
  await target.getByText('补填机构').click()
  const field = editor(page).getByLabel('机构或保管位置')
  await expect(field).toBeFocused()
  await field.fill('示例基金平台')
  await click(page, '保存修改')
  await expect(items).not.toContainText('宽基组合')
  const after = await current(page)
  const saved = after.current.lines.find((l) => l.name === '宽基组合')!
  const old = before.current.lines.find((l) => l.id === saved.id)!
  expect(saved.institution).toBe('示例基金平台')
  expect([after.current.net, saved.checked, saved.observation]).toEqual([
    before.current.net,
    old.checked,
    old.observation,
  ])
  const bucket = page.locator('.bucket').filter({ hasText: '未填机构' }).first()
  await expect(bucket.locator('summary')).toContainText('另有 1 项零余额')
  await bucket.locator('summary').click()
  await bucket.locator('.bucketItem').filter({ hasText: '随身现金' }).getByText('补填机构').click()
  await expect(field).toBeFocused()
  await click(page, '取消')
  await page.getByLabel('切换账本').selectOption('edu')
  await expect(region.locator('.sourceTools')).toContainText('未填机构 · 2 项 · 100.00%')
  await choose(page, '未填机构')
  await expect(items).toContainText('教育基金组合')
  await expect(items).not.toContainText('随身现金')
  await page.getByLabel('切换账本').selectOption('main')
  await expect(region.locator('.sourceTools')).toContainText('未填机构 · ' + (missing.length - 1) + ' 项 · ')
  await openPage(page, '账户与资产')
  const find = page.getByLabel('查找账户')
  const rows = page.locator('.accountTable tbody tr')
  await find.fill('未填机构的资产')
  await expect(rows).toHaveCount(missing.length - 1)
  await find.fill('未填机构')
  await expect(rows).toHaveCount(missing.length - 1)
  await expect(page.locator('.accountTable')).not.toContainText(/宽基组合|日常信用卡|余额为零的账户/)
  await click(page, '编辑 随身现金')
  await expect(field).toBeFocused()
  await click(page, '取消')
  for (const [term, fieldName] of [
    ['未填托管方式', '托管方式'],
    ['未细分', '国家或地区细分'],
    ['未填网络', '网络或托管位置'],
    ['未填位置', 'crypto 账户标识'],
  ]) {
    await find.fill(term)
    if (term === '未填位置') await expect(rows).toHaveCount(1)
    await click(page, '编辑 境外长期钱包')
    await expect(editor(page).getByLabel(fieldName, { exact: fieldName === '托管方式' })).toBeFocused()
    await click(page, '取消')
  }
  await find.fill('示例基金平台')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('宽基组合')
})

test('cash and review links resolve plans and accounts by id even when names match', async ({ page }) => {
  await openDemo(page)
  const { today } = await current(page)
  function offset(n: number) {
    const date = new Date(today + 'T00:00:00Z')
    date.setUTCDate(date.getUTCDate() + n)
    return date.toISOString().slice(0, 10)
  }
  const name = '次月结算'
  const debt = await add(page, name, '借款')
  await add(page, name, '应收', { institution: '机构甲', due: offset(31) })
  await add(page, '待确认理财', '理财')
  await add(page, '当日赎回理财', '理财', { redeemDays: '0' })
  await add(page, '预留两成', '活期', { share: 20 })
  await request(page, 'mutate/plan', {
    rev: (await current(page)).rev,
    name,
    due: offset(-1),
    income: true,
    amount: '251.23',
    book: 'main',
  })
  await page.reload()
  await page.getByRole('button', { name: /30 天内可用/ }).click()
  await expect(lookup(page).locator('.sourceHeader')).toContainText('30 天可用')
  await expect(lookup(page).locator('.sourceHeader')).toBeInViewport()
  const list = await choose(page, '30 天待核款项')
  await expect(list.locator('.sourceItem').filter({ hasText: name })).toHaveCount(2)
  await choose(page, '90 天待核款项')
  await lookup(page).screenshot({ path: 'tmp/screens/locate-plans.jpg', quality: 95 })
  await expect(list.locator('.sourceItem').filter({ hasText: name })).toHaveCount(3)
  await list.getByText('编辑计划').click()
  await expect(page.getByRole('dialog', { name: '编辑收支计划' }).getByLabel('名称')).toHaveValue(name)
  await click(page, '取消')
  await list.getByText('核对应收').click()
  await expect(editor(page).getByLabel('确认会在到期日收回')).toBeFocused()
  await click(page, '取消')
  await choose(page, '赎回天数未确认')
  await expect(list).not.toContainText('当日赎回理财')
  await list.locator('.sourceItem').filter({ hasText: '待确认理财' }).getByText('补填赎回天数').click()
  await expect(editor(page).getByLabel('快速赎回天数')).toBeFocused()
  await click(page, '取消')
  await choose(page, '30 天可用')
  if (!(await list.getByText('预留两成').count())) await list.getByLabel('下一页').click()
  await expect(list.locator('.sourceItem').filter({ hasText: '预留两成' })).toContainText('240.00')
  await choose(page, '最近月报')
  await list.getByText('查看月报').first().click()
  await expect(page.getByRole('dialog')).toContainText('已确认净资产')
  await click(page, '关闭')
  await openPage(page, '资金安排')
  const pending = page.locator('.pendingCash')
  await expect(pending).toContainText('收入逾期，到账待核')
  await expect(pending).not.toContainText('未确认收回')
  await pending.getByText('补填到期日').click()
  await expect(editor(page).getByLabel('到期日')).toBeFocused()
  await editor(page).getByLabel('到期日').fill(offset(2))
  await click(page, '保存修改')
  await expect(pending).not.toContainText('未填到期日')
  const updated = await current(page)
  expect(updated.liquidity[0].schedule.some((r) => r.position === debt.id)).toBe(true)
  await click(page, '90 天')
  await expect(pending).toContainText('未确认收回')
  await page.setViewportSize({ width: 320, height: 730 })
  await pending.scrollIntoViewIfNeeded()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  await pending.getByText('核对应收').click()
  await editor(page).getByLabel('确认会在到期日收回').check()
  await click(page, '保存修改')
  await expect(pending).not.toContainText('未确认收回')
  await expect(pending).toContainText('收入逾期')
})

test.describe('missing prices in an offline book', () => {
  test.use({ baseURL: 'http://127.0.0.1:18767' })
  test('open affected accounts from the overview and resolve each missing dependency', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('.welcome')).toBeVisible()
    const { token } = await request<{ token: string }>(page, 'auth', {
      action: 'create',
      username: '模拟行情定位',
      password: 'synthetic-offline-only',
    })
    await page.evaluate((t) => sessionStorage.setItem('worthline.session', t), token)
    await add(page, '短期美元', '活期', { unit: 'USD', value: '100' })
    await add(page, '冷钱包代币', 'crypto', { unit: 'BTC', value: '0.2' })
    await page.reload()
    await page.getByRole('button', { name: '涉及账户' }).click()
    const list = lookup(page).locator('.sourceList')
    await expect(list).toContainText('缺价 · 2 项')
    await expect(list).toContainText('短期美元')
    const position = list.locator('.sourceItem').filter({ hasText: '冷钱包代币' })
    await expect(position).toContainText('USD 报价')
    await expect(position).toContainText('BTC 报价')
    for (const [symbol, price] of [
      ['USD', '7'],
      ['BTC', '60000'],
    ]) {
      await position.getByText(symbol + ' 报价').click()
      const dialog = page.getByRole('dialog', { name: '手动指定报价' })
      await expect(dialog.getByLabel('品种')).toHaveValue(symbol)
      await dialog.getByLabel('每单位折合').fill(price)
      await dialog.getByLabel('依据或来源').fill('仅作离线验证')
      await click(page, '保存报价')
      await expect(dialog).toHaveCount(0)
      if (symbol === 'USD') await expect(list).toContainText('缺价 · 1 项')
    }
    await expect(list).toContainText('缺价 · 暂无匹配项')
    await openPage(page, '行情中心')
    await click(page, 'USD 报价详情')
    const table = page.locator('.marketTable').first()
    await expect(table).toContainText('短期美元')
    await expect(table).toContainText('冷钱包代币')
    await table.getByText('查看账户').first().click()
    await expect(page.getByRole('dialog')).toContainText('短期美元')
    await click(page, '关闭')
    await click(page, '锁定账本')
    await click(page, '确认锁定')
    await expect(page.locator('.welcome')).toBeVisible()
  })
})

test('a check opens the exact field in both the lookup and the ordinary findings', async ({ page }) => {
  await openDemo(page)
  await add(page, '备用 USD', '活期', { institution: '示例银行' })
  await add(page, '冻结账户', '活期', { institution: '示例银行' })
  await add(page, '新定期', '活期', { institution: '示例银行' })
  await page.reload()
  await openPage(page, '资产分析')
  await choose(page, '单位提醒')
  const list = lookup(page).locator('.sourceList')
  await list.locator('.sourceItem').filter({ hasText: '备用 USD' }).getByText('核对单位').click()
  await expect(editor(page).getByLabel('货币 / 单位')).toBeFocused()
  await click(page, '取消')
  await page.getByLabel('检查类型').selectOption('流动性')
  for (const [name, action, label] of [
    ['冻结账户', '核对限制', '资金限制'],
    ['新定期', '核对分类', '分类'],
  ]) {
    await page.locator('.auditRow').filter({ hasText: name }).getByText(action).click()
    await expect(editor(page).getByLabel(label, { exact: true })).toBeFocused()
    await click(page, '取消')
  }
  await choose(page, '未填机构')
  await expect(list.locator('.sourceHeader')).toContainText('合计 ¥')
  await page.setViewportSize({ width: 320, height: 730 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await lookup(page).scrollIntoViewIfNeeded()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  await lookup(page).screenshot({ path: 'tmp/screens/locate-dark.jpg', quality: 95 })
})
