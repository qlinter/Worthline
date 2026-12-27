import { expect, test, type Page } from '@playwright/test'
import { createServer } from 'node:http'
import { btn, click, openDemo, openPage, request } from './navigation'

const dialog = (p: Page) => p.getByRole('dialog', { name: 'AI 设置' })
async function fits(page: Page) {
  const widths = await page.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll('.dialogBody,.aiComposer,.aiConfig,.aiOutput'),
    ].map((node) => node.scrollWidth - node.clientWidth),
  )
  expect(Math.max(...widths)).toBeLessThanOrEqual(1)
}

async function reviewHistoryOptions(page: Page) {
  const { rev } = await request<{ rev: number }>(page, 'state')
  const { id } = await request<{ id: string }>(page, 'mutate/position', {
    rev,
    name: '跨期模拟账户',
    category: '活期',
    unit: 'CNY',
    on: '2022-12-01',
    value: '1000',
  })
  for (let month = 1; month <= 13; month++) {
    const on = new Date(Date.UTC(2023, month, 0)).toISOString().slice(0, 10)
    const base = await request<{ rev: number; pin: string }>(page, 'review?scope=main&kind=month&on=' + on)
    await request(page, 'mutate/freeze', {
      rev: base.rev,
      pin: base.pin,
      on,
      scope: 'main',
      kind: 'month',
      items: { [id]: { mode: 'keep' } },
    })
  }
  await page.reload()
  await openPage(page, 'AI 分析')
  const limit = page.getByLabel('发送月报范围')
  const preview = page.getByRole('dialog', { name: '发送前预览' })
  await expect(limit).toHaveValue('6')
  await click(page, '预览分析内容')
  await expect(preview).toContainText('6 份月报')
  await expect(preview).toContainText('2023-08-31 至 2024-01-31')
  await preview.screenshot({ path: 'tmp/screens/ai-preview.jpg', quality: 94 })
  await click(page, '取消')
  await limit.selectOption('12')
  await click(page, '预览分析内容')
  await expect(preview).toContainText('12 份月报')
  await preview.locator('summary').filter({ hasText: '2023-02-28 至 2024-01-31' }).click()
  await expect(preview).not.toContainText('跨期模拟账户')
  const original = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: 640 })
  await fits(page)
  await page.screenshot({ path: 'tmp/screens/ai-preview-small.jpg', quality: 94 })
  await page.setViewportSize(original)
  await click(page, '取消')
  await expect(limit).toHaveValue('6')
  await limit.selectOption('0')
  await click(page, '预览分析内容')
  await expect(preview).toContainText('不含月报')
  await expect(preview).not.toContainText('当前较最近月报变化')
  const current = await request<{ rev: number; today: string }>(page, 'state')
  await request(page, 'mutate/balance', { id, rev: current.rev, on: current.today, value: '1100' })
  await expect(btn(page, '确认发送')).toBeDisabled()
  await expect(preview).toContainText('请返回重新预览')
  await click(page, '取消')
}

test('sign-in fills the viewport and short screens keep every action accessible', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.welcomeCard')).toBeVisible()
  for (const [width, height] of [
    [2560, 1080],
    [1440, 900],
    [1366, 768],
    [1024, 640],
    [768, 1024],
    [390, 844],
    [320, 630],
    [760, 410],
  ]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => window.scrollTo(0, 0))
    const card = (await page.locator('.welcomeCard').boundingBox())!
    expect(card.x).toBe(0)
    expect(card.y).toBe(0)
    expect(card.width).toBe(width)
    expect(card.height).toBeGreaterThanOrEqual(height)
    if (height >= 630) expect(card.height).toBe(height)
    const intro = (await page.locator('.intro').boundingBox())!
    const access = (await page.locator('.access').boundingBox())!
    expect(intro.x).toBe(0)
    expect(intro.y).toBe(0)
    expect(access.x + access.width).toBeCloseTo(width, 0)
    expect(access.y + access.height).toBeCloseTo(card.height, 0)
    await fits(page)
    if ([1440, 390, 768, 2560].includes(width))
      await page.screenshot({ path: 'tmp/screens/welcome-' + width + '.jpg', quality: 95 })
    await btn(page, '从备份恢复').scrollIntoViewIfNeeded()
    await expect(btn(page, '从备份恢复')).toBeInViewport()
  }
})

test('launcher build stays hidden at login and in the sidebar', async ({ page }) => {
  await page.route('**/api/status', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), launcher: true, build: '50d0b1db' } })
  })
  await page.goto('/')
  await expect(btn(page, '退出程序')).toBeVisible()
  await expect(page.locator('.welcome')).not.toContainText(/构建|50d0b1db/)
  await openDemo(page)
  const { version } = await request<{ version: string }>(page, 'status')
  await expect(page.locator('.sideVersion span')).toHaveText(['退出即清空', 'v' + version])
  await expect(page.locator('.side')).not.toContainText(/构建|50d0b1db/)
})

test('combined AI analysis and settings fit both themes and demo cannot send', async ({ page }) => {
  await openDemo(page)
  await openPage(page, 'AI 分析')
  await expect(btn(page, '仅比例')).toHaveAttribute('aria-pressed', 'true')
  await expect(btn(page, '预览分析内容')).toBeDisabled()
  await expect(page.locator('.aiComposer')).toContainText(/资产体检.*现金安排.*月报复盘/)
  await expect(
    page.getByRole('button', { name: /测试连接|确认发送|资产体检|现金安排|月报复盘/ }),
  ).toHaveCount(0)
  for (const [width, theme] of [
    [1440, 'light'],
    [980, 'dark'],
    [768, 'light'],
    [621, 'dark'],
    [390, 'dark'],
    [320, 'light'],
  ] as const) {
    await page.emulateMedia({ colorScheme: theme })
    await page.setViewportSize({ width, height: width < 500 ? 780 : 970 })
    await fits(page)
    if (width === 1440 || width === 390)
      await page.screenshot({ path: 'tmp/screens/ai-' + width + '.jpg', quality: 94, fullPage: true })
    await click(page, 'AI 设置')
    const config = dialog(page)
    await expect(config).not.toContainText(/仅发送固定测试语句|仅在本机加密保存|服务商可能收费/)
    const read = (await btn(page, '读取模型').boundingBox())!
    const test = (await btn(page, '测试连接').boundingBox())!
    expect(test.x).toBe(read.x)
    expect(test.width).toBe(read.width)
    expect(test.y).toBeGreaterThan(read.y)
    for (const [button, field] of [
      [read, 'API 密钥'],
      [test, '模型 ID'],
    ] as const) {
      const input = (await config.getByLabel(field, { exact: true }).boundingBox())!
      expect(button.x).toBeGreaterThan(input.x + input.width)
      expect(button.y + button.height / 2).toBeCloseTo(input.y + input.height / 2, 0)
    }
    await expect(btn(page, '读取模型')).toBeDisabled()
    await expect(btn(page, '测试连接')).toBeDisabled()
    await expect(btn(page, '保存并使用')).toBeDisabled()
    await fits(page)
    await click(page, '自定义')
    await fits(page)
    await click(page, '取消')
  }
})

async function checkHistory(page: Page) {
  const answer = page.locator('.aiAnswer')
  const lookup = page.getByRole('region', { name: '定位明细' })
  const archive = page.getByLabel('历史报告', { exact: true })
  await expect(archive.locator('option')).toHaveCount(2)
  // Each book opens its newest answer. No history operation contacts the provider.
  await page.getByLabel('切换账本').selectOption('family')
  await expect(page.locator('.aiOutput')).toContainText('当前账本暂无报告')
  await expect(answer).toHaveCount(0)
  await page.getByLabel('切换账本').selectOption('main')
  await expect(answer).toContainText('1.5% 是小数。')
  await page.reload()
  await openPage(page, 'AI 分析')
  await expect(answer).toContainText('1.5% 是小数。')
  await expect(archive.locator('option')).toHaveCount(2)
  await expect(answer.locator('[data-ai-sample],a')).toHaveCount(0)
  await archive.selectOption({ index: 1 })
  await expect(answer).toContainText('未填机构的资产占 100%')
  await expect(page.locator('.aiResultMeta')).toContainText('仅比例')
  await expect(lookup).not.toContainText('未填机构')
  await page.locator('.aiOutput').screenshot({ path: 'tmp/screens/ai-history.jpg', quality: 94 })
  await page.setViewportSize({ width: 320, height: 700 })
  await fits(page)
  const table = page.getByRole('region', { name: '分析数据表' })
  expect(await table.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await page.locator('.aiOutput').screenshot({ path: 'tmp/screens/ai-history-small.jpg', quality: 94 })
  await click(page, '删除报告')
  const deletion = page.getByRole('dialog', { name: '删除 AI 分析报告' })
  await expect(deletion).toContainText('仅比例')
  await fits(page)
  await click(page, '取消')
  await expect(archive.locator('option')).toHaveCount(2)
  await page.setViewportSize({ width: 1280, height: 1024 })
  await click(page, '删除报告')
  await deletion.screenshot({ path: 'tmp/screens/ai-delete.jpg', quality: 94 })
  await click(page, '确认删除')
  await expect(archive.locator('option')).toHaveCount(1)
  await expect(answer).toContainText('1.5% 是小数。')
  await click(page, '删除报告')
  // Another window deletes this exact report before confirmation.
  const id = await archive.inputValue()
  await request(page, 'ai/reports/' + id + '/delete', { scope: 'main' })
  await click(page, '确认删除')
  await expect(answer).toHaveCount(0)
  await expect(page.locator('.aiOutput')).toContainText('当前账本暂无报告')
  await page.reload()
  await openPage(page, 'AI 分析')
  await expect(page.locator('.aiOutput')).toContainText('当前账本暂无报告')
  expect(JSON.stringify(await page.evaluate(() => [localStorage, sessionStorage]))).not.toMatch(
    /仅有一个账户|data-ai-sample/,
  )
}

test.describe('local compatible provider', () => {
  test.use({ baseURL: 'http://127.0.0.1:18767' })
  test('test and list from an unsaved form, then generate both data modes once each', async ({ page }) => {
    const calls: { path: string; method: string; payload: Record<string, unknown>; token: boolean }[] = []
    const key = 'synthetic-service-credential'
    const service = createServer((req, res) => {
      let raw = ''
      req.on('data', (chunk) => (raw += chunk))
      req.on('end', () => {
        const payload = raw ? JSON.parse(raw) : {}
        calls.push({
          path: req.url || '',
          method: req.method || '',
          payload,
          token: req.headers.authorization === 'Bearer ' + key,
        })
        if (req.url?.endsWith('/models')) {
          res.writeHead(req.url === '/v1/models' ? 200 : 404, { 'Content-Type': 'application/json' })
          res.end(
            JSON.stringify({
              data: [
                { id: 'local-sample' },
                { id: 'other/model:14b' },
                { id: 'local-sample' },
                { id: key },
                { id: 'bad model' },
              ],
            }),
          )
          return
        }
        const text = raw.includes('连接正常')
          ? '连接正常'
          : req.url?.endsWith('/responses')
            ? '1.5% 是小数。\n<span data-ai-sample>原文</span>\nhttps://example.invalid'
            : [
                '账面资金可随时使用，未来 90 天未见现金缺口。**仅有一个账户**，请先确认账本是否完整。',
                '## 一、资产体检',
                '- 即时资金占资产的 **100%**，全部以人民币计价。',
                '- 未填机构的资产占 100%，暂未记录负债。',
                '【现金安排】',
                '| 时间范围 | 可用资金占比 | 预计缺口 |',
                '| :--- | ---: | ---: |',
                '| 未来 30 天 | 100% | 无 |',
                '| 未来 90 天 | 100% | 无 |',
                '**月报复盘**：暂无已确认月报，暂时无法比较上月变化。',
                '4. 「优先核对」',
                '1. 核实是否还有未录入的账户和待还款项。',
                '2. 月末对账后确认首份月报。',
              ].join('\n')
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify(
            req.url?.endsWith('/responses')
              ? {
                  status: 'completed',
                  output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
                }
              : { choices: [{ message: { content: text }, finish_reason: 'stop' }] },
          ),
        )
      })
    })
    await new Promise<void>((resolve, reject) =>
      service.once('error', reject).listen(0, '127.0.0.1', resolve),
    )
    const listener = service.address()
    if (!listener || typeof listener === 'string') throw Error('No local service')
    const url = 'http://127.0.0.1:' + listener.port + '/v1'
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    try {
      await page.goto('/')
      await page.getByLabel('用户名', { exact: true }).fill('本机示例')
      await page.getByLabel('密码', { exact: true }).fill('local-example-only')
      await page.getByLabel('确认密码', { exact: true }).fill('local-example-only')
      await click(page, '创建并进入')
      await openPage(page, '账户与资产')
      await click(page, '添加账户')
      await page.getByRole('dialog').getByLabel('账户名称').fill('保密账户别名')
      await page.getByRole('dialog').getByLabel('账户余额').fill('12345.67')
      await click(page, '保存账户')
      await openPage(page, 'AI 分析')
      await expect(btn(page, '预览分析内容')).toBeDisabled()
      await click(page, 'AI 设置')
      const config = dialog(page)
      const model = config.getByLabel('模型 ID', { exact: true })
      const secret = config.getByLabel('API 密钥', { exact: true })
      const address = config.getByLabel('服务地址')
      await expect(model).toHaveValue('gpt-6-luna')
      await config.screenshot({ path: 'tmp/screens/ai-openai.jpg', quality: 94 })
      // A previously saved model can disappear when the account or project changes.
      await page.route('**/api/ai/models', (route) => route.fulfill({ json: { models: ['listed-model'] } }), {
        times: 1,
      })
      await secret.fill('fake-openai-key')
      await click(page, '读取模型')
      await expect(model).toHaveValue('')
      await expect(config.getByRole('status')).toContainText('当前模型不在列表中')
      await expect(btn(page, '测试连接')).toBeDisabled()
      await expect(btn(page, '保存并使用')).toBeDisabled()
      await click(page, '手动填写')
      await expect(model).toHaveValue('gpt-6-luna')
      await click(page, 'DeepSeek')
      await click(page, 'OpenAI')
      await model.fill('alternate-model')
      await click(page, '恢复默认模型')
      await expect(model).toHaveValue('gpt-6-luna')
      await click(page, 'DeepSeek')
      await expect(model).toHaveValue('deepseek-flash')
      await secret.fill('do-not-carry-across')
      await click(page, '自定义')
      await expect(secret).toHaveValue('')
      await expect(secret).toHaveAttribute('type', 'password')
      await address.fill(url + '/unsupported')
      await secret.fill(key)
      await click(page, '读取模型')
      await expect(config.getByRole('alert')).toContainText('手动填写')
      await expect(model).toBeEditable()
      await address.fill(url)
      await expect(secret).toHaveValue('')
      await secret.fill(key)
      await click(page, '读取模型')
      await expect(config.getByRole('status')).toHaveText('已读取 2 个模型')
      await expect(model.locator('option')).toHaveText(['请选择模型', 'local-sample', 'other/model:14b'])
      await expect(btn(page, '测试连接')).toBeDisabled()
      await model.selectOption('local-sample')
      await click(page, '测试连接')
      await expect(config.locator('.aiTested')).toContainText('连接成功')
      expect(calls.map((c) => c.method)).toEqual(['GET', 'GET', 'POST'])
      expect(calls[1]).toEqual({ path: '/v1/models', method: 'GET', payload: {}, token: true })
      expect(calls[2].payload.model).toBe('local-sample')
      expect(JSON.stringify(calls)).not.toMatch(/保密账户别名|12345|总资产|synthetic-service/)
      expect((await request<{ version: string }>(page, 'ai/settings')).version).toBe('')
      await config.screenshot({ path: 'tmp/screens/ai-settings.jpg', quality: 96 })
      await model.selectOption('other/model:14b')
      await expect(config.locator('.aiTested')).toHaveCount(0)
      await click(page, '手动填写')
      await expect(model).toHaveValue('other/model:14b')
      await model.fill('local-sample')
      await page.setViewportSize({ width: 320, height: 720 })
      await fits(page)
      await click(page, '保存并使用')
      await expect(config).toHaveCount(0)
      await expect(page.locator('.aiTarget [role=status]')).toHaveText('设置已保存')
      expect(calls).toHaveLength(3)
      await expect(btn(page, '测试连接')).toHaveCount(0)
      await expect(page.getByLabel('补充问题')).toHaveCount(0)
      await expect(btn(page, '仅比例')).toHaveAttribute('aria-pressed', 'true')
      await click(page, '预览分析内容')
      const review = page.getByRole('dialog', { name: '发送前预览' })
      await expect(review).toContainText('仅比例')
      await expect(review).toContainText(url)
      await expect(review).not.toContainText(/保密账户别名|保密机构别名|12345|synthetic-service/)
      await review.locator('summary').first().click()
      await expect(review).toContainText('未来30天')
      const viewport = page.viewportSize()!
      await page.setViewportSize({ width: 320, height: 640 })
      await fits(page)
      await page.setViewportSize(viewport)
      await click(page, '取消')
      await expect(review).toHaveCount(0)
      expect(calls).toHaveLength(3)
      await click(page, '预览分析内容')
      // Repeated synchronous confirmations must produce just one provider request.
      await btn(page, '确认发送').evaluate((button: HTMLButtonElement) => {
        button.click()
        button.click()
      })
      await expect(page.locator('.aiAnswer')).toContainText('即时资金')
      await expect(page.locator('.aiTarget [role=status], .toast')).toHaveCount(0)
      const answer = page.locator('.aiAnswer')
      await expect(answer.locator('h3')).toHaveText(['摘要', '资产体检', '现金安排', '月报复盘', '优先核对'])
      await expect(answer.locator('.aiSummary strong')).toHaveText('仅有一个账户')
      await expect(answer.locator('ul li')).toHaveCount(2)
      await expect(answer.locator('ol li')).toHaveCount(2)
      await expect(answer.locator('tbody tr')).toHaveCount(2)
      await expect(answer.locator('tbody td').first()).toHaveText('未来 30 天')
      await expect(answer).toContainText('暂时无法比较上月变化')
      await expect(answer).not.toContainText(/\*\*|---|##/)
      for (const width of [320, 390, 768, 1024]) {
        await page.emulateMedia({ colorScheme: 'dark' })
        await page.setViewportSize({ width, height: 1050 })
        await fits(page)
        if (width === 390 || width === 1024)
          await page
            .locator('.aiOutput')
            .screenshot({ path: 'tmp/screens/ai-report-' + width + '.jpg', quality: 95 })
      }
      await page.emulateMedia({ colorScheme: 'light' })
      await fits(page)
      expect(calls).toHaveLength(4)
      const ratio = JSON.stringify(calls[3].payload)
      expect(ratio).not.toMatch(/保密账户别名|12345|synthetic-service/)
      for (const label of [
        '资产体检',
        '按流动性分组的资产',
        '关键比例',
        '未来30天',
        '未来90天',
        '已确认月报',
      ])
        expect(ratio).toContain(label)
      expect(calls[3].token).toBe(true)
      expect(calls[3].path).toBe('/v1/chat/completions')
      await expect(page.locator('.toast')).toHaveCount(0)
      await page.setViewportSize({ width: 1280, height: 1024 })
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.screenshot({ path: 'tmp/screens/ai-answer.jpg', quality: 95, fullPage: true })
      const lookup = page.getByRole('region', { name: '定位明细' })
      await expect(lookup).toContainText('未填机构 · 1 项 · 100.00%')
      await expect(lookup).not.toContainText('保密账户别名')
      await answer.getByRole('button', { name: '定位未填机构' }).click()
      await expect(lookup).toContainText('保密账户别名')
      await expect(lookup).not.toContainText(/12,345|12345|¥/)
      await page.locator('.aiOutput').screenshot({ path: 'tmp/screens/ai-locate.jpg', quality: 95 })
      await click(page, '收起明细')
      await page.setViewportSize({ width: 320, height: 680 })
      await answer.getByRole('button', { name: '定位未填机构' }).click()
      await fits(page)
      await expect(lookup.getByText('补填机构')).toBeInViewport()
      await page.screenshot({ path: 'tmp/screens/ai-locate-small.jpg', quality: 95 })
      await page.setViewportSize({ width: 1280, height: 1024 })
      await page.evaluate(() =>
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { writeText: (text: string) => (document.documentElement.dataset.copied = text) },
        }),
      )
      await click(page, '复制结果')
      const copied = await page.evaluate(() => document.documentElement.dataset.copied)
      expect(copied).toContain('未填机构的资产占 100%')
      expect(copied).not.toMatch(/保密账户别名|定位明细|12345|补填机构/)
      await lookup.getByText('补填机构').click()
      const editor = page.getByRole('dialog', { name: '编辑与核对' })
      const institution = editor.getByLabel('机构或保管位置')
      await expect(institution).toBeFocused()
      await institution.fill('保密机构别名')
      await click(page, '保存修改')
      await expect(lookup).toContainText('未填机构 · 暂无匹配项')
      await expect(lookup).not.toContainText('保密账户别名')
      await expect(answer).toContainText('未填机构的资产占 100%')
      await expect(answer.getByRole('button', { name: '定位未填机构' })).toHaveCount(0)
      await expect(page.locator('.aiOutput')).toContainText('分析正文仍为生成时的结果')
      expect(calls).toHaveLength(4)
      await click(page, 'AI 设置')
      await expect(secret).toHaveValue('')
      await click(page, '读取模型')
      await expect(config.getByRole('status')).toHaveText('已读取 2 个模型')
      expect(calls[4].token).toBe(true)
      await address.fill(url + '/changed')
      await expect(btn(page, '保存并使用')).toBeDisabled()
      await expect(btn(page, '测试连接')).toBeDisabled()
      await expect(btn(page, '读取模型')).toBeDisabled()
      await address.fill(url)
      await config.getByLabel('接口格式').selectOption('responses')
      await config.getByLabel('清除已保存的密钥').check()
      await click(page, '测试连接')
      await expect(config.locator('.aiTested')).toContainText('连接成功')
      expect(calls[5].token).toBe(false)
      expect(calls[5].path).toBe('/v1/responses')
      await click(page, '保存并使用')
      await click(page, '金额与比例')
      await expect(page.locator('.aiHint')).toContainText('人民币汇总金额和比例')
      await click(page, '预览分析内容')
      await expect(review).toContainText('金额与比例')
      await expect(review).toContainText('12345.67')
      await click(page, '确认发送')
      await expect(page.locator('.aiResultMeta')).toContainText('金额与比例')
      await expect(answer).toContainText('1.5% 是小数。')
      await expect(answer).toContainText('<span data-ai-sample>原文</span>')
      await expect(answer.locator('li,[data-ai-sample],a')).toHaveCount(0)
      expect(calls).toHaveLength(7)
      expect(calls[6].token).toBe(false)
      expect(calls[6].payload.store).toBe(false)
      const mixed = JSON.parse(String(calls[6].payload.input))
      expect(mixed['当前估值']['总资产']).toBe('12345.67')
      expect(mixed['关键比例（%）']['自由现金占资产']).toBe('100.00')
      expect(JSON.stringify(mixed)).not.toMatch(/保密账户别名|保密机构别名/)
      expect(mixed['关键比例（%）']['未填机构占资产']).toBe('0.00')
      await lookup.getByLabel('更多明细').selectOption('前三大账户')
      await expect(lookup).toContainText('12,345.67')
      await click(page, '收起明细')
      expect(JSON.stringify(await page.evaluate(() => [localStorage, sessionStorage]))).not.toContain(key)
      // A new failed generation must leave the previous report and the new error visible.
      await page.route(
        '**/api/ai/analyze',
        (route) => route.fulfill({ status: 502, json: { error: '模型不可用' } }),
        { times: 1 },
      )
      await click(page, '预览分析内容')
      await click(page, '确认发送')
      await expect(page.getByRole('alert')).toContainText('模型不可用')
      await expect(page.getByRole('alert')).toBeInViewport()
      await expect(answer).toContainText('1.5% 是小数。')
      await checkHistory(page)
      expect(calls).toHaveLength(7)
      await expect(btn(page, '预览分析内容')).toBeEnabled()
      await page.route(
        '**/api/ai/analyze',
        (r) => r.fulfill({ json: { unsaved: true, text: '临时结果 <b>保留原文</b>' } }),
        { times: 1 },
      )
      await click(page, '预览分析内容')
      await click(page, '确认发送')
      await expect(answer).toContainText('临时结果 <b>保留原文</b>')
      await expect(page.locator('.aiOutput')).toContainText('未能写入账本')
      await expect(btn(page, '删除报告')).toHaveCount(0)
      await click(page, '关闭临时结果')
      await expect(page.locator('.aiOutput')).toContainText('当前账本暂无报告')
      const { version } = await request<{ version: string }>(page, 'ai/settings')
      await request(page, 'ai/settings', {
        version,
        provider: 'custom',
        url,
        model: 'updated-local',
        protocol: 'responses',
      })
      await click(page, '预览分析内容')
      await expect(page.locator('.aiComposer').getByRole('alert')).toContainText('AI 设置已更新')
      await click(page, 'AI 设置')
      await expect(model).toHaveValue('updated-local')
      await click(page, '取消')
      await reviewHistoryOptions(page)
      expect(calls).toHaveLength(7)
      await click(page, '锁定账本')
      await click(page, '确认锁定')
      await expect(page.locator('.welcome')).toBeVisible()
      expect(errors).toEqual([])
    } finally {
      service.closeAllConnections()
      await new Promise<void>((resolve) => service.close(() => resolve()))
    }
  })
})
