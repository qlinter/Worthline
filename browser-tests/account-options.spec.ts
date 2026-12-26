import { test, expect } from '@playwright/test'
import { clickSetting, btn, click, openDemo, openPage } from './navigation'

test('account actions, default names and management tabs fit the viewport', async ({ page }) => {
  await openDemo(page)
  await openPage(page, '账户与资产')
  const actions = page.locator('.accountActions')
  await expect(actions.getByRole('button')).toHaveText(['从表格导入', '管理分类', '添加账户'])
  await expect(actions.locator('.importAction')).toHaveText('从表格导入')
  await expect(actions.locator('.categoryAction')).toHaveText('管理分类')
  await expect(actions.locator('.primary')).toHaveText('添加账户')
  for (const width of [320, 360, 390, 440, 500, 640, 680, 681, 768, 981, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    const { edges, clipped } = await actions.evaluate((el) => {
      const buttons = Array.from(el.querySelectorAll('button'))
      return {
        edges: buttons.map((b) => Math.round(b.getBoundingClientRect().top)),
        clipped: buttons.some(
          (b) => b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().right > innerWidth,
        ),
      }
    })
    expect(new Set(edges).size, 'toolbar ' + width).toBe(1)
    expect(clipped, 'toolbar ' + width).toBe(false)
    if (width === 390 || width === 1440)
      await page.screenshot({ path: 'tmp/screens/account-actions-' + width + '.jpg', quality: 93 })
  }
  await click(page, '从表格导入')
  await expect(page.getByRole('dialog', { name: '导入表格' })).toBeVisible()
  await page.keyboard.press('Escape')
  await click(page, '管理分类')
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('选择分类').selectOption('活期')
  const reset = btn(page, '使用原名')
  await expect(reset).toBeDisabled()
  const name = dialog.getByLabel('分类名称')
  await name.fill('即用现金')
  await click(page, '保存分类')
  await expect(dialog).toHaveCount(0)
  await click(page, '管理分类')
  await dialog.getByLabel('选择分类').selectOption({ label: '即用现金' })
  await expect(reset).toBeEnabled()
  for (const width of [320, 390, 560, 768, 1440]) {
    await page.setViewportSize({ width, height: 820 })
    const nameBox = (await name.boundingBox())!
    const labelBox = (await dialog.locator('label').filter({ hasText: '分类名称' }).boundingBox())!
    const button = (await reset.boundingBox())!
    expect(Math.abs(labelBox.y + labelBox.height / 2 - button.y - button.height / 2)).toBeLessThan(2)
    expect(Math.abs(nameBox.x + nameBox.width - button.x - button.width)).toBeLessThan(2)
    expect(button.y + button.height).toBeLessThanOrEqual(nameBox.y)
    expect(
      await dialog.locator('.dialogBody').evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1)
    if (width === 390 || width === 1440)
      await page.screenshot({ path: 'tmp/screens/reset-name-' + width + '.jpg', quality: 94 })
  }
  await click(page, '使用原名')
  await expect(name).toHaveValue('活期')
  await click(page, '保存分类')
  await expect(page.getByLabel('分类筛选').locator('option[value="活期"]')).toHaveText('活期')
  await click(page, '管理分类')
  await click(page, '托管方式')
  await dialog.getByLabel('选择托管方式').selectOption('基金平台')
  await dialog.getByLabel('托管方式名称').fill('基金代销')
  await click(page, '保存托管方式')
  await expect(dialog).toHaveCount(0)
  await click(page, '管理分类')
  await click(page, '托管方式')
  await dialog.getByLabel('选择托管方式').selectOption({ label: '基金代销' })
  await click(page, '删除托管方式')
  await click(page, '确认删除')
  await expect(dialog).toHaveCount(0)
  await click(page, '管理分类')
  await click(page, '托管方式')
  await expect(dialog).not.toContainText('恢复内置')
  await expect(dialog.getByLabel('选择托管方式')).not.toContainText('基金代销')
  await dialog.getByLabel('托管方式名称').fill('基金平台')
  await click(page, '添加托管方式')
  await expect(dialog).toHaveCount(0)
})

test('select one category to get the matching unit, fields and default calculation', async ({ page }) => {
  await openDemo(page)
  await openPage(page, '账户与资产')
  await click(page, '添加账户')
  const form = page.locator('.accountEditor')
  const category = form.getByLabel('分类', { exact: true })
  const method = form.locator('.ruleSummary')
  const override = form.locator('.ruleOverride')
  for (const [value, field, rule] of [
    ['现金', '账户余额', '即时可用余额'],
    ['活期', '账户余额', '即时可用余额'],
    ['定存', '存款余额', '到期可用余额'],
    ['理财', '持有余额', '赎回可用余额'],
    ['应收', '待收金额', '预计收回款'],
    ['证券基金', '账户总市值', '持有价值'],
    ['门店权益', '持有权益估值', '持有价值'],
    ['球星卡', '收藏品估值', '持有价值'],
    ['其他资产', '当前价值', '持有价值'],
    ['信用卡', '待还金额', '未偿负债'],
    ['借款', '待还金额', '未偿负债'],
    ['应付', '待还金额', '未偿负债'],
    ['crypto', '账户总估值', '持有价值'],
  ]) {
    await category.selectOption(value)
    await expect(form.getByLabel(field, { exact: true })).toBeVisible()
    await expect(form.getByLabel('货币 / 单位').locator('option[value="BTC"]')).toHaveCount(
      value === 'crypto' ? 1 : 0,
    )
    await expect(method).toContainText(rule)
    await expect(override).toHaveCount(rule === '未偿负债' ? 0 : 1)
    await expect(form.getByLabel('到期日', { exact: true })).toHaveCount(
      ['定存', '应收', '信用卡', '借款', '应付'].includes(value) ? 1 : 0,
    )
  }
  await form.getByLabel('货币 / 单位').selectOption('BTC')
  await expect(form.getByLabel('代币数量')).toBeVisible()
  await form.getByLabel('账户名称').fill('境外持仓示例')
  await form.getByRole('button', { name: '管理分类' }).click()
  const manager = page.getByRole('dialog', { name: '管理分类' })
  await manager.getByRole('button', { name: '另建分类' }).click()
  await manager.getByLabel('分类名称').fill('境外证券')
  await manager.getByLabel('这一类账户通常填什么？').selectOption('证券基金')
  await expect(manager.locator('.methodRule')).toHaveText('持有价值')
  await manager.screenshot({ path: 'tmp/screens/category-new.png' })
  await manager.getByRole('button', { name: '创建并使用' }).click()
  await expect(category.locator('option:checked')).toHaveText('境外证券')
  await expect(form.getByLabel('货币 / 单位')).toHaveValue('CNY')
  await form.getByLabel('账户总市值').fill('68000')
  await expect(form.getByLabel('账户名称')).toHaveValue('境外持仓示例')
  await page.getByRole('dialog').screenshot({ path: 'tmp/screens/category-account.png' })
  await click(page, '保存账户')
  await click(page, '编辑 境外持仓示例')
  await expect(category.locator('option:checked')).toHaveText('境外证券')
  await expect(method).toContainText('默认按持有价值计算')
  await form.getByRole('button', { name: '管理分类' }).click()
  await manager.getByLabel('选择分类').selectOption('定存')
  await manager.getByRole('button', { name: '确认并使用' }).click()
  await expect(form.getByLabel('存款余额')).toBeVisible()
  page.once('dialog', (d) => d.accept())
  await click(page, '取消')
})

test('rule choices, inline guide and explicit same-day redemption', async ({ page }) => {
  await openDemo(page)
  await openPage(page, '账户与资产')
  const dialog = page.getByRole('dialog')
  const rule = dialog.getByLabel('计算规则', { exact: true })
  await click(page, '管理分类')
  const method = dialog.getByLabel('这一类账户通常填什么？')
  await expect(method.locator('option')).toHaveText([
    '随时可用的余额',
    '定期存款余额',
    '需要赎回的余额',
    '预计收回的金额',
    '证券或基金的总市值',
    '代币持有数量或总估值',
    '持有的权益估值',
    '收藏品估值',
    '其他资产的当前价值',
    '尚未偿还的金额',
  ])
  await expect(dialog.getByLabel('账户类型')).toHaveCount(0)
  await dialog.getByLabel('选择分类').selectOption('crypto')
  await expect(method).toHaveCount(0)
  await expect(dialog.locator('.categoryMethod')).toContainText('代币持有数量或总估值')
  await expect(dialog.locator('.methodRule')).toHaveText('持有价值')
  await click(page, '资金限制')
  await expect(dialog.getByLabel('支配规则').locator('option')).toHaveCount(4)
  await expect(dialog.getByLabel('选择资金限制')).not.toContainText('球星卡专款')
  await click(page, '取消')
  await click(page, '编辑 日常账户')
  await expect(rule).toBeHidden()
  await dialog.getByText('只调整这个账户的计算规则').click()
  await rule.selectOption('理财')
  const days = dialog.getByLabel('快速赎回天数')
  await expect(days).toHaveValue('')
  await days.fill('0')
  await dialog.getByLabel('查看赎回可用余额说明').click()
  await expect(dialog.getByText(/T\+0/)).toBeVisible()
  await page.screenshot({ path: 'tmp/screens/account-rules.jpg', quality: 95 })
  await click(page, '保存修改')
  await click(page, '编辑 日常账户')
  await expect(dialog.getByLabel('分类', { exact: true })).toHaveValue('活期')
  await expect(days).toHaveValue('0')
  await days.clear()
  await click(page, '保存修改')
  await click(page, '编辑 日常账户')
  await expect(days).toHaveValue('')
})

test('update full balances, maintain custody and purpose without losing unsaved edits', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await openDemo(page)
  await openPage(page, '账户与资产')
  const name = '独立合成储蓄'
  await click(page, '添加账户')
  const form = page.locator('.accountEditor')
  const supplement = form.locator('.optionalAccount > summary')
  const amount = form.getByLabel('账户余额')
  await expect(supplement).toHaveText('补充')
  await form.getByLabel('账户名称').fill(name)
  await amount.fill('1000')
  await supplement.click()
  await form.getByLabel('备注').fill('尚未保存的输入')
  await click(page, '管理托管方式')
  const custody = page.getByRole('dialog', { name: '管理托管方式' })
  await custody.getByLabel('托管方式名称').fill('专属托管')
  await click(page, '添加托管方式')
  await expect(custody).toHaveCount(0)
  await expect(form.getByLabel('托管方式', { exact: true }).locator('option:checked')).toHaveText('专属托管')
  await expect(amount).toHaveValue('1000')
  await click(page, '管理资金限制')
  const use = page.getByRole('dialog', { name: '管理资金限制' })
  await use.getByLabel('选择资金限制').selectOption('')
  await use.getByLabel('资金限制名称').fill('旅行备用金')
  await use.getByLabel('支配规则').selectOption('自由')
  await click(page, '添加资金限制')
  await expect(use).toHaveCount(0)
  await expect(form.getByLabel('资金限制', { exact: true }).locator('option:checked')).toHaveText(
    '旅行备用金',
  )
  await expect(form.getByLabel('备注')).toHaveValue('尚未保存的输入')
  await click(page, '保存账户')
  await expect(form).toHaveCount(0)
  await page.getByLabel('查找账户').fill('专属托管')
  const row = page.locator('.accountTable tbody tr').filter({ hasText: name })
  await expect(row).toContainText('旅行备用金')
  await expect(row).toContainText('1,000.00')
  await click(page, '编辑 ' + name)
  await amount.fill('1200')
  await supplement.click()
  await page.screenshot({ path: 'tmp/screens/account-supplement.jpg', quality: 93 })
  await click(page, '保存修改')
  await expect(row).toContainText('1,200.00')
  await expect(row).not.toContainText('更新余额')
  await click(page, '编辑 ' + name)
  await expect(amount).toBeFocused()
  await expect(btn(page, '保存修改')).toBeDisabled()
  await expect(page.locator('dialog .pair')).toContainText('1,200.00')
  await amount.fill('1200')
  await page.getByLabel('本次说明').fill('统一录入')
  const request = page.waitForRequest((r) => r.url().endsWith('/api/mutate/balance'))
  await click(page, '保存修改')
  expect((await request).postDataJSON().basis).toBe('统一录入')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(row).toContainText('1,200.00')
  await click(page, '编辑 ' + name)
  await expect(amount).toHaveValue('')
  await supplement.click()
  await click(page, '管理资金限制')
  await use.getByLabel('资金限制名称').fill('外出备用')
  await click(page, '保存资金限制')
  await expect(use).toHaveCount(0)
  await expect(btn(page, '保存修改')).toBeDisabled()
  await click(page, '取消')
  await expect(row).toContainText('1,200.00')
  await expect(row).toContainText('外出备用')
  await click(page, '管理分类')
  await click(page, '资金限制')
  await use.getByLabel('选择资金限制').selectOption({ label: '外出备用' })
  await page.setViewportSize({ width: 320, height: 680 })
  await expect(use.getByLabel('支配规则')).toBeDisabled()
  expect(
    await use.locator('.dialogBody').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1)
  await page.screenshot({ path: 'tmp/screens/manage-use-320.jpg', quality: 93 })
  await click(page, '删除资金限制')
  const receiver = page.getByLabel('接收资金限制', { exact: true })
  await expect(receiver.locator('option[value="受限"]')).toHaveCount(0)
  await receiver.selectOption('自由')
  await click(page, '转移并删除')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.setViewportSize({ width: 1440, height: 970 })
  await expect(row).not.toContainText('外出备用')
  await click(page, '编辑 ' + name)
  await supplement.click()
  await click(page, '管理托管方式')
  await click(page, '删除托管方式')
  await page.getByLabel('接收托管方式', { exact: true }).selectOption('clear')
  await click(page, '清空并删除')
  await expect(form.getByLabel('托管方式', { exact: true })).toHaveValue('')
  await expect(form.getByLabel('备注')).toHaveValue('尚未保存的输入')
  await click(page, '保存修改')
  await expect(form).toHaveCount(0)
  await page.getByLabel('查找账户').fill(name)
  await expect(row).toContainText('1,200.00')
  expect(errors).toEqual([])
})

test('rename shared rules without changing option names or drafts', async ({ page }) => {
  await openDemo(page)
  await openPage(page, '账户与资产')
  await clickSetting(page, '使用说明')
  await page.getByLabel('搜索使用说明').fill('计算规则名称')
  await expect(page.getByRole('dialog')).toContainText('改名')
  await click(page, '关闭')
  for (const [kind, base, label] of [
    ['分类', '活期', '随取存款'],
    ['资金限制', '自由', '可自由安排'],
  ]) {
    await click(page, '管理分类')
    if (kind === '资金限制') await click(page, kind)
    const rule = page.getByLabel(kind === '资金限制' ? '支配规则' : '这一类账户通常填什么？', { exact: true })
    const current = kind === '分类' ? page.locator('.methodRule') : rule.locator('option:checked')
    await rule.selectOption(base)
    await page.getByLabel(kind + '名称', { exact: true }).fill('草稿')
    await click(page, '修改规则名称')
    await page.getByLabel('规则名称', { exact: true }).fill(label)
    await click(page, '保存规则名称')
    await expect(current).toHaveText(label)
    await expect(page.getByLabel(kind + '名称', { exact: true })).toHaveValue('草稿')
    await page.getByLabel('选择' + kind).selectOption(base)
    if (kind === '分类') await expect(rule).toHaveCount(0)
    else await expect(rule).toBeDisabled()
    await expect(current).toHaveText(label)
    await expect(page.getByLabel(kind + '名称', { exact: true })).toHaveValue(base)
    if (kind === '分类') await page.screenshot({ path: 'tmp/screens/rule-name.jpg', quality: 94 })
    await click(page, '修改规则名称')
    await page
      .getByRole('dialog', { name: kind === '资金限制' ? '修改支配规则名称' : '修改计算规则名称' })
      .getByText('使用原名')
      .click()
    await click(page, '保存规则名称')
    await expect(current).toHaveText(base === '活期' ? '即时可用余额' : '可自由支配')
    await click(page, '取消')
  }
})

test('detail uses one editor for metadata, combined edits and zero balances', async ({ page }) => {
  await openDemo(page)
  await openPage(page, '账户与资产')
  await click(page, '日常账户')
  const dialog = page.getByRole('dialog')
  await expect(dialog).not.toContainText('更新余额')
  await dialog.getByRole('button', { name: '编辑', exact: true }).click()
  const amount = dialog.getByLabel('账户余额')
  await expect(amount).toBeFocused()
  await page.screenshot({ path: 'tmp/screens/one-edit.jpg', quality: 95 })
  await dialog.getByLabel('账户名称').fill('合并编辑测试')
  await amount.fill('987.65')
  await dialog.getByLabel('本次说明').fill('合并保存')
  await click(page, '保存修改')
  const row = page.getByRole('row').filter({ hasText: '合并编辑测试' })
  await expect(row).toContainText('987.65')
  await click(page, '编辑 合并编辑测试')
  await dialog.getByLabel('机构或保管位置').fill('新机构')
  await click(page, '保存修改')
  await expect(row).toContainText('新机构')
  await expect(row).toContainText('987.65')
  await click(page, '编辑 合并编辑测试')
  await amount.fill('0')
  await click(page, '保存修改')
  await expect(row).not.toContainText('987.65')
  await expect(row).toContainText('0.00')
})

test('existing crypto, store equity and cards can change their own rule', async ({ page }) => {
  await openDemo(page)
  const net = await page.locator('.bigNet').innerText()
  const cash = await page.locator('.metric.available b').innerText()
  await openPage(page, '账户与资产')
  const dialog = page.getByRole('dialog')
  const rule = dialog.getByLabel('计算规则', { exact: true })
  for (const [name, choice] of [
    ['长期钱包', '理财'],
    ['咖啡店 · 权益', '定存'],
    ['Card Vault', '活期'],
  ]) {
    await click(page, '编辑 ' + name)
    await dialog.locator('.ruleOverride > summary').click()
    await expect(rule).toBeEnabled()
    await expect(rule.locator('option')).toHaveCount(5)
    await expect(rule).toHaveValue('其他资产')
    const original = await dialog.getByLabel('分类', { exact: true }).inputValue()
    await rule.selectOption(choice)
    if (choice === '理财') {
      await dialog.getByLabel('快速赎回天数').fill('7')
      await page.screenshot({ path: 'tmp/screens/crypto-editable.jpg', quality: 95 })
    }
    if (choice === '定存') await dialog.getByLabel('到期续存').check()
    await click(page, '保存修改')
    await expect(dialog).toHaveCount(0)
    await click(page, '编辑 ' + name)
    await expect(dialog.locator('.ruleSummary')).toContainText('仅此账户')
    await dialog.locator('.ruleOverride > summary').click()
    await expect(rule).toHaveValue(choice)
    await expect(dialog.getByLabel('分类', { exact: true })).toHaveValue(original)
    if (choice === '理财') await expect(dialog.getByLabel('快速赎回天数')).toHaveValue('7')
    if (choice === '定存') await expect(dialog.getByLabel('到期续存')).toBeChecked()
    await click(page, '取消')
  }
  await click(page, '长期钱包')
  await expect(dialog).toContainText('赎回可用余额 · 7 天到账')
  await click(page, '关闭')
  await click(page, '编辑 日常信用卡')
  await expect(dialog.locator('.ruleSummary')).toContainText('未偿负债')
  await expect(dialog.getByLabel('待还金额')).toBeVisible()
  await expect(dialog.locator('.ruleOverride')).toHaveCount(0)
  await click(page, '取消')
  await openPage(page, '总览')
  await expect(page.locator('.bigNet')).toHaveText(net)
  await expect(page.locator('.metric.available b')).not.toHaveText(cash)
  await openPage(page, '专项资产')
  await click(page, '编辑 Card Vault')
  await dialog.locator('.ruleOverride > summary').click()
  await expect(rule).toHaveValue('活期')
  await rule.selectOption('其他资产')
  await click(page, '保存修改')
  await expect(dialog).toHaveCount(0)
  await openPage(page, '总览')
  await expect(page.locator('.metric.available b')).toHaveText(cash)
})

test('region labels and rule notes stay aligned with their own controls', async ({ page }) => {
  await openDemo(page)
  await openPage(page, '账户与资产')
  const dialog = page.getByRole('dialog')
  await click(page, '编辑 一年期定存')
  const editor = page.locator('.accountEditor')
  await editor.locator('.optionalAccount > summary').click()
  const region = editor.getByLabel('地区', { exact: true })
  await expect(region.locator('option')).toHaveText(['Onshore', 'Offshore', 'Others'])
  await expect(region).toHaveValue('Onshore')
  const renew = editor.getByLabel('到期续存')
  await renew.check()
  for (const width of [1440, 768, 681, 680, 390, 320]) {
    await page.setViewportSize({ width, height: width > 680 ? 1200 : 830 })
    for (const label of ['计算规则', '资金限制']) {
      const control =
        label === '计算规则' ? editor.locator('.ruleSummary') : editor.getByLabel(label, { exact: true })
      const hint = control.locator('..').locator('.ruleHint > summary')
      await expect(hint).toBeVisible()
      const box = (await control.boundingBox())!,
        note = (await hint.boundingBox())!
      expect(Math.abs(box.x - note.x), label).toBeLessThan(1)
      expect(note.y - box.y - box.height).toBeGreaterThanOrEqual(0)
      expect(note.y - box.y - box.height).toBeLessThanOrEqual(10)
    }
    const box = (await editor.getByLabel('到期日', { exact: true }).boundingBox())!,
      check = (await renew.boundingBox())!
    if (width > 680) {
      expect(Math.abs(check.y + check.height / 2 - box.y - box.height / 2)).toBeLessThan(1)
      expect(Math.abs(check.x - (await editor.locator('.ruleSummary').boundingBox())!.x)).toBeLessThan(1)
    } else {
      expect(Math.abs(check.x - box.x)).toBeLessThan(1)
      expect(check.y).toBeGreaterThanOrEqual(box.y + box.height)
    }
    await expect(renew).toBeChecked()
    expect(
      await dialog.locator('.dialogBody').evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1)
    if (width === 1440 || width === 390) {
      await renew.scrollIntoViewIfNeeded()
      await page.screenshot({ path: 'tmp/screens/region-' + width + '.jpg', quality: 96 })
    }
  }
  await page.setViewportSize({ width: 1280, height: 920 })
  await region.selectOption('Offshore')
  await click(page, '保存修改')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('row').filter({ hasText: '一年期定存' })).toContainText('Offshore')
  await click(page, '编辑 一年期定存')
  await editor.locator('.optionalAccount > summary').click()
  await expect(region).toHaveValue('Offshore')
  await expect(renew).toBeChecked()
  page.once('dialog', (d) => d.accept())
  await click(page, '取消')
  await click(page, '管理分类')
  await dialog.getByLabel('选择分类').selectOption('定存')
  await expect(dialog.locator('.categoryMethod .ruleHint > summary')).toBeVisible()
})

test('large import keeps edits and selected rows across pages', async ({ page }) => {
  await openDemo(page)
  await openPage(page, '账户与资产')
  await click(page, '从表格导入')
  const dialog = page.getByRole('dialog')
  const data = [
    '账户名称,分类,单位,余额或数量',
    ...Array.from({ length: 52 }, (_, i) => '批量' + (i + 1) + ',活期,CNY,' + (i + 1)),
  ]
  await dialog
    .getByLabel('导入文件')
    .setInputFiles({ name: 'batch.csv', mimeType: 'text/csv', buffer: Buffer.from(data.join('\n')) })
  const rows = dialog.locator('.importRows tbody tr')
  await expect(rows).toHaveCount(50)
  await dialog.getByText('全部取消', { exact: true }).click()
  const first = dialog.getByLabel('计入 表格!3', { exact: true })
  await first.check()
  await dialog.getByLabel('下一页').click()
  await expect(rows).toHaveCount(2)
  await dialog.getByLabel('计入 表格!53').check()
  await dialog.getByLabel('名称 表格!53').fill('第二页存款')
  await dialog.getByLabel('资金限制 表格!53').selectOption('教育基金')
  await expect(dialog.getByLabel('教育基金 表格!53')).toHaveValue('100')
  await dialog.getByLabel('资金限制 表格!53').selectOption('受限')
  await expect(dialog.getByLabel('教育基金 表格!53')).toHaveValue('0')
  await dialog.getByLabel('上一页').click()
  await expect(first).toBeChecked()
  await expect(dialog.getByLabel('名称 表格!3', { exact: true })).toHaveValue('批量2')
  await dialog.getByLabel('下一页').click()
  await expect(dialog.getByLabel('资金限制 表格!53')).toHaveValue('受限')
  await expect(dialog.getByLabel('名称 表格!53')).toHaveValue('第二页存款')
  await click(page, '确认导入 2 行')
  await expect(dialog).toContainText('共 2 项')
  await click(page, '完成')
  await openPage(page, '账户与资产')
  await page.getByLabel('查找账户').fill('第二页存款')
  const saved = page.getByRole('row').filter({ hasText: '第二页存款' })
  await expect(saved).toContainText('52.00')
  await expect(saved).toContainText('受限')
})
