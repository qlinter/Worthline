import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { clickSetting, openSettings, btn, click, openPage, request } from './navigation'

test.use({ baseURL: 'http://127.0.0.1:18766' })

const first = '本地.甲'
const second = '合成的第二个登录用户' + '2'.repeat(22)
const third = '恢复的副本'
const password = 'synthetic-profile-password'
const backupPassword = 'synthetic-independent-password'

async function credentials(page: Page, name: string, secret = password) {
  await page.getByLabel('用户名', { exact: true }).fill(name)
  await page.getByLabel('密码', { exact: true }).fill(secret)
}
async function create(page: Page, name: string) {
  await credentials(page, name)
  await page.getByLabel('确认密码', { exact: true }).fill(password)
  await click(page, '创建并进入')
}
async function login(page: Page, name: string, secret = password) {
  await credentials(page, name, secret)
  await click(page, '登录')
  await expect(page.locator('.profileName')).toContainText(name)
}

async function lock(page: Page) {
  await click(page, '锁定账本')
  await click(page, '确认锁定')
  await expect(page.locator('.welcome')).toBeVisible()
}

test('separate logins, shared browser tabs, private exports and restore as a new account', async ({
  page,
  context,
}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/')
  await create(page, first)
  await expect(page.locator('.profileName')).toContainText(first)
  await expect(page.getByLabel('切换账本').locator('option')).toHaveText(['个人', '合并'])
  await openPage(page, '账户与资产')
  await click(page, '自定义布局')
  await click(page, '上移模块 账户明细')
  await click(page, '保存布局')
  await expect(page.locator('.moduleBox').first()).toHaveAttribute('data-module', 'accounts')
  const picker = page.getByRole('combobox', { name: '配色', exact: true })
  await openSettings(page)
  await picker.selectOption('dark')
  await request(page, 'mutate/position', {
    rev: 0,
    name: '仅甲可见',
    unit: 'CNY',
    category: '活期',
    on: '2025-01-01',
    value: '1234.56',
  })
  await page.reload()
  await expect(page.locator('.bigNet')).toContainText('1,234.56')
  await openPage(page, '数据管理')
  const storage = page.locator('.storagePanel')
  await clickSetting(page, '管理账本')
  await click(page, '新增账本')
  await page.getByLabel('账本名称').fill('甲的专项储蓄')
  await click(page, '保存账本')
  await expect(page.getByRole('dialog')).toHaveAccessibleName('管理账本')
  await click(page, '关闭')
  const firstTag = await storage.locator('.storageRow').first().locator('small').innerText()
  await click(page, '创建备份')
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('保存位置').selectOption('download')
  await dialog.getByLabel('自定义备份密码').check()
  await dialog.getByLabel('备份密码', { exact: true }).fill(backupPassword)
  await dialog.getByLabel('再次输入').fill(backupPassword)
  const save = page.waitForEvent('download')
  await click(page, '下载 .wlb')
  const download = await save
  expect(download.suggestedFilename()).toContain(firstTag.split(' · ')[1])
  expect(download.suggestedFilename()).not.toContain(first)
  const file = {
    name: 'backup.wlb',
    mimeType: 'application/octet-stream',
    buffer: readFileSync(await download.path()),
  }
  await expect(dialog).toHaveCount(0)

  // The copied session in a second tab must be cleared when the first user switches.
  const tabCreated = context.waitForEvent('page')
  await page.evaluate(() => {
    window.open('/', '_blank')
  })
  const other = await tabCreated
  await expect(other.locator('.bigNet')).toContainText('1,234.56')
  await click(page, '切换登录用户')
  await expect(other.locator('.welcome')).toBeVisible()
  await expect(page.locator('.accessTitle p')).toHaveCount(0)
  const favicon = await page.locator('link[rel="icon"]').getAttribute('href')
  expect(favicon).toMatch(/worthline\.svg\?v=blue-/)
  const mark = await page.request.get(favicon!)
  expect(mark.ok()).toBeTruthy()
  expect(await mark.text()).toContain('#255ddd')
  expect(await other.evaluate(() => sessionStorage.getItem('worthline.session'))).toBeNull()
  await page.bringToFront()
  const signIn = btn(page, '登录')
  const signup = btn(page, '新建用户')
  await expect(signIn).toBeVisible()
  await expect(page.locator('.accessTitle')).toHaveText('欢迎回来')
  await expect(page.locator('.welcome')).not.toContainText('解锁')
  await expect(signup).toBeVisible()
  await expect(page.locator('.accessTitle button')).toHaveCount(0)
  for (const width of [320, 390, 700, 701, 1366]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 800 })
    const primary = (await signIn.boundingBox())!
    const secondary = (await signup.boundingBox())!
    expect(secondary.y).toBeGreaterThan(primary.y + primary.height)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
    await expect(btn(page, '从备份恢复')).toBeInViewport()
  }
  await expect(page.getByLabel('用户名')).toHaveValue('')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await credentials(page, first)
  const secret = page.getByLabel('密码', { exact: true })
  await expect(secret).toHaveAttribute('type', 'password')
  await click(page, '显示密码')
  await expect(secret).toHaveAttribute('type', 'text')
  await expect(secret).toHaveAttribute('spellcheck', 'false')
  await click(page, '隐藏密码')
  await expect(secret).toHaveAttribute('type', 'password')
  await click(page, '显示密码')
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await expect(secret).toHaveAttribute('type', 'password')
  await click(page, '显示密码')
  await page.getByLabel('用户名').focus()
  await expect(secret).toHaveAttribute('type', 'password')
  await expect(secret).toHaveValue(password)
  await click(page, '新建用户')
  await expect(page.getByLabel('用户名')).toHaveValue('')
  await expect(page.getByLabel('密码', { exact: true })).toHaveValue('')
  await expect(secret).toHaveAttribute('type', 'password')
  await expect(secret).toHaveAttribute('autocomplete', 'new-password')
  await page.getByLabel('用户名').fill('切回登录前的示例')
  await secret.fill(password)
  await click(page, '返回登录')
  await expect(page.getByLabel('用户名')).toHaveValue('')
  await expect(secret).toHaveValue('')
  await expect(secret).toHaveAttribute('autocomplete', 'current-password')
  await click(page, '新建用户')
  for (const width of [320, 390, 768, 1366]) {
    await page.setViewportSize({ width, height: width <= 390 ? 700 : 820 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy()
    if (width === 390 || width === 1366)
      await page.screenshot({ path: 'tmp/screens/new-user-' + width + '.jpg', quality: 92, fullPage: true })
  }
  await create(page, first)
  await expect(page.getByRole('alert')).toContainText('用户名已使用')
  await create(page, second)
  await expect(page.locator('.profileName')).toContainText(second)
  await expect(page.getByLabel('切换账本').locator('option')).toHaveText(['个人', '合并'])
  await openPage(page, '账户与资产')
  await expect(page.locator('.moduleBox').first()).toHaveAttribute('data-module', 'metrics')
  await click(page, '添加账户')
  await expect(page.getByLabel('所属账本').locator('option')).toHaveText(['个人'])
  await expect(page.getByLabel('资金限制', { exact: true })).not.toContainText('教育基金')
  await click(page, '取消')
  await click(page, '从表格导入')
  await page.getByLabel('导入文件').setInputFiles({
    name: '个人账户.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('账户名称,分类,单位,余额或数量\n日常,活期,CNY,100'),
  })
  await expect(page.locator('.importRows tbody tr')).toHaveCount(1)
  await expect(page.locator('.importRows thead')).not.toContainText(/划拨|教育基金/)
  await click(page, '关闭')
  await clickSetting(page, '管理账本')
  await page.getByRole('dialog').screenshot({ path: 'tmp/screens/book-new.png', animations: 'disabled' })
  await click(page, '新增账本')
  await page.getByLabel('启用教育基金划拨').check()
  await expect(page.getByLabel('账本名称')).toHaveValue('教育基金')
  await click(page, '保存账本')
  await expect(page.locator('.bookBranches')).toContainText('教育基金')
  await click(page, '关闭')
  await openPage(page, '总览')
  const profile = page.locator('.profileName')
  await expect(profile).toHaveAttribute('title', second)
  await expect(page.locator('.sideBottom').getByRole('button')).toHaveCount(1)
  await profile.click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const { version } = await request<{ version: string }>(page, 'state')
  await expect(page.locator('.sideVersion span')).toHaveText(['本地加密', 'v' + version])
  await openSettings(page)
  await expect(picker).toHaveValue('system')
  await expect(page.getByLabel('切换账本')).not.toContainText('甲的专项储蓄')
  for (const width of [981, 1100, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    const sizes = await page.locator('.side').evaluate((el) => {
      const size = (selector: string) => parseFloat(getComputedStyle(el.querySelector(selector)!).fontSize)
      return {
        nav: size('nav button span'),
        tools: ['.settingsList button span', '.themePicker span'].map(size),
        session: ['.profileName span', '.sessionControl span'].map(size),
        version: size('.sideVersion'),
      }
    })
    expect(new Set(sizes.tools).size).toBe(1)
    expect(sizes.tools[0]).toBeLessThan(sizes.nav)
    expect(new Set(sizes.session).size).toBe(1)
    expect(sizes.version).toBeLessThan(sizes.session[0])
    await expect(page.locator('.settingsList').getByRole('button', { name: '管理账本' })).toBeVisible()
    expect(await page.locator('.side').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy()
  }
  await page.locator('.side').screenshot({ path: 'tmp/screens/side-user.png' })
  await expect(page.locator('.bigNet')).toContainText('¥ —')
  await expect(page.locator('body')).not.toContainText('仅甲可见')
  await expect(other.locator('.welcome')).toBeVisible()
  await other.close()
  await openPage(page, '数据管理')
  await expect(storage).toContainText(second)
  await expect(storage).not.toContainText(firstTag)
  await expect(page.locator('body')).not.toContainText(first)
  await click(page, '验证或恢复备份')
  await expect(dialog.getByLabel('备份用户名')).toHaveValue(second)
  await expect(dialog.getByLabel('备份用户名')).toBeDisabled()
  await dialog.locator('input[type=file]').setInputFiles(file)
  await dialog.getByLabel('备份密码').fill(backupPassword)
  await click(page, '仅验证文件')
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(btn(page, '继续恢复主数据')).toHaveCount(0)
  await click(page, '取消')
  await lock(page)
  await click(page, '从备份恢复')
  await dialog.locator('input[type=file]').setInputFiles(file)
  await dialog.getByLabel('备份用户名').fill(first)
  await dialog.getByLabel('备份密码').fill(backupPassword)
  await click(page, '仅验证文件')
  await click(page, '恢复到新用户')
  await expect(dialog.getByLabel('新用户名')).toHaveValue('')
  await expect(dialog).toContainText('原用户名已使用')
  await dialog.getByLabel('新用户名').fill(first)
  await dialog.getByLabel('输入「恢复」继续').fill('恢复')
  await expect(btn(page, '确认恢复')).toBeDisabled()
  await dialog.getByLabel('新用户名').fill(second)
  await expect(dialog.getByLabel('输入「恢复」继续')).toHaveValue('')
  await dialog.getByLabel('输入「恢复」继续').fill('恢复')
  await click(page, '确认恢复')
  await expect(dialog.getByRole('alert')).toContainText('用户名已使用')
  await dialog.getByLabel('新用户名').fill(third)
  await dialog.getByLabel('输入「恢复」继续').fill('恢复')
  await page.setViewportSize({ width: 320, height: 640 })
  expect(
    await dialog.locator('.dialogBody').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBeTruthy()
  await page.setViewportSize({ width: 1440, height: 970 })
  await click(page, '确认恢复')
  await expect(page.locator('.profileName')).toContainText(third)
  await expect(page.locator('.bigNet')).toContainText('1,234.56')
  await openPage(page, '数据管理')
  await expect(page.getByLabel('切换账本')).toContainText('甲的专项储蓄')
  await expect(storage).toContainText(third)
  await expect(page.locator('.backupReminder')).toContainText('尚无手动备份记录')
  await lock(page)
  await login(page, second)
  await expect(page.locator('.bigNet')).toContainText('¥ —')
  await lock(page)
  await login(page, third, backupPassword)
  await expect(page.locator('.bigNet')).toContainText('1,234.56')
  await lock(page)
  await login(page, first)
  await openSettings(page)
  await expect(picker).toHaveValue('dark')
  await openPage(page, '数据管理')
  await expect(storage).toContainText(firstTag)
  await expect(page.locator('.backupReminder')).toContainText('最新副本待验证')
  await lock(page)
  const browserData = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
  for (const value of [first, second, third, password, backupPassword])
    expect(browserData).not.toContain(value)
  expect(errors).toEqual([])
})
