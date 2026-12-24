import { expect, test, type Page } from '@playwright/test'
import { createServer } from 'node:http'
import { btn, click, openDemo, openPage, request } from './navigation'

const dialog = (p: Page) => p.getByRole('dialog')
async function fits(page: Page) {
  const widths = await page.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll('.dialogBody,.aiComposer,.aiPreview,.aiOutput'),
    ].map((node) => node.scrollWidth - node.clientWidth),
  )
  expect(Math.max(...widths)).toBeLessThanOrEqual(1)
}

test('AI preview stays local on demo and is readable in both themes', async ({ page }) => {
  await openDemo(page)
  await openPage(page, 'AI 分析')
  const service = page.getByLabel('AI 服务', { exact: true })
  await expect(service.locator('option')).toHaveText(['OpenAI', 'DeepSeek', '自定义'])
  await expect(btn(page, '仅比例')).toHaveAttribute('aria-pressed', 'true')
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
    await click(page, '预览发送内容')
    await expect(dialog(page)).toContainText('演示账本仅供预览')
    await expect(dialog(page)).not.toContainText('日常账户')
    await expect(dialog(page).locator('.aiDisclosure')).toContainText('自由现金')
    await expect(dialog(page).locator('.aiDisclosure')).toContainText('按流动性分组的资产')
    if (width === 1440) await dialog(page).screenshot({ path: 'tmp/screens/ai-ratios.png' })
    await expect(btn(page, '确认发送并分析')).toHaveCount(0)
    await fits(page)
    await click(page, '关闭预览')
  }
  await page.getByRole('button', { name: /月报复盘/ }).click()
  await service.selectOption('deepseek')
  await click(page, '预览发送内容')
  await expect(dialog(page)).toContainText('已确认月报')
  await expect(dialog(page).locator('.aiDisclosure section').last().locator('dl')).toHaveCount(6)
  await fits(page)
  await expect(dialog(page)).toContainText('https://api.deepseek.com/chat/completions')
  await click(page, '关闭预览')
  await click(page, '服务设置')
  await expect(btn(page, '保存并使用')).toBeDisabled()
  await fits(page)
  await click(page, '取消')
})

test.describe('local compatible provider', () => {
  test.use({ baseURL: 'http://127.0.0.1:18767' })
  test('new profile, test connection, cancel, ratio, amounts, change model and lock', async ({ page }) => {
    const calls: { path: string; payload: Record<string, unknown>; token: boolean }[] = []
    const key = 'synthetic-service-credential'
    const service = createServer((req, res) => {
      let raw = ''
      req.on('data', (chunk) => (raw += chunk))
      req.on('end', () => {
        const payload = JSON.parse(raw)
        calls.push({ path: req.url || '', payload, token: req.headers.authorization === 'Bearer ' + key })
        const text = JSON.stringify(payload).includes('连接正常')
          ? '连接正常'
          : '主要发现\n当前汇总中的资产均为即时资金。\n\n数据依据\n即时资金占比为 100%。\n\n建议核对\n请核实是否有未录入的定期存款。'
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
      await page.getByLabel('用户名', { exact: true }).fill('演示体验')
      await page.getByLabel('密码', { exact: true }).fill('local-example-only')
      await page.getByLabel('确认密码', { exact: true }).fill('local-example-only')
      await click(page, '创建并进入')
      await openPage(page, '账户与资产')
      await click(page, '添加账户')
      await dialog(page).getByLabel('账户名称').fill('保密账户别名')
      await dialog(page).getByLabel('账户余额').fill('12345.67')
      await click(page, '保存账户')
      await openPage(page, 'AI 分析')
      await click(page, '服务设置')
      const config = dialog(page)
      await expect(config.getByLabel('模型 ID')).toHaveValue('gpt-6-luna')
      await config.screenshot({ path: 'tmp/screens/ai-openai.png' })
      await config.getByLabel('模型 ID').fill('alternate-model')
      await click(page, '恢复默认模型')
      await expect(config.getByLabel('模型 ID')).toHaveValue('gpt-6-luna')
      await config.getByRole('button', { name: 'DeepSeek' }).click()
      await expect(config.getByLabel('模型 ID')).toHaveValue('deepseek-flash')
      await config.screenshot({ path: 'tmp/screens/ai-deepseek.png' })
      await config.getByLabel('API 密钥', { exact: true }).fill('do-not-carry-across')
      await config.getByRole('button', { name: '自定义' }).click()
      const secret = config.getByLabel('API 密钥', { exact: true })
      await expect(secret).toHaveValue('')
      await expect(secret).toHaveAttribute('type', 'password')
      await config.getByLabel('服务地址').fill(url)
      await config.getByLabel('模型 ID').fill('local-sample')
      await secret.fill(key)
      await config.screenshot({ path: 'tmp/screens/ai-settings.png' })
      await page.setViewportSize({ width: 320, height: 720 })
      await fits(page)
      await click(page, '保存并使用')
      await expect(dialog(page)).toHaveCount(0)
      expect(calls).toHaveLength(0)
      await click(page, '测试连接')
      await expect(dialog(page)).not.toContainText('12345')
      expect(calls).toHaveLength(0)
      await click(page, '确认测试')
      await expect(page.locator('.aiTested')).toContainText('连接成功')
      expect(calls).toHaveLength(1)
      expect(JSON.stringify(calls[0].payload)).not.toContain('总资产')
      await page.setViewportSize({ width: 1280, height: 1150 })
      await page.getByLabel('补充问题').fill('哪些信息还需要核实？')
      await click(page, '预览发送内容')
      await expect(dialog(page)).toContainText(url + '/chat/completions')
      await expect(dialog(page)).not.toContainText(/保密账户别名|12345|synthetic-service/)
      await expect(dialog(page)).toContainText('哪些信息还需要核实？')
      await expect(dialog(page).locator('.aiExtra')).toContainText('哪些信息还需要核实？')
      const discarded = page.waitForResponse((r) => r.url().endsWith('/api/ai/discard'))
      await click(page, '取消')
      expect((await discarded).ok()).toBeTruthy()
      expect(calls).toHaveLength(1)
      const preview = page.waitForResponse((r) => r.url().endsWith('/api/ai/preview'))
      await click(page, '预览发送内容')
      const shown = (await (await preview).json()).body
      await dialog(page).screenshot({ path: 'tmp/screens/ai-preview.png' })
      await dialog(page).getByText('分析指令与完整请求体').click()
      const exact = await dialog(page).locator('details pre').innerText()
      expect(JSON.parse(exact)).toEqual(shown)
      await dialog(page).getByText('分析指令与完整请求体').click()
      await click(page, '确认发送并分析')
      await expect(page.locator('.aiAnswer')).toContainText('即时资金')
      expect(calls).toHaveLength(2)
      expect(calls[1]).toEqual({ path: '/v1/chat/completions', payload: shown, token: true })
      await expect(page.locator('.toast')).toHaveCount(0)
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.screenshot({ path: 'tmp/screens/ai-answer.jpg', quality: 95, fullPage: true })
      await click(page, '服务设置')
      await expect(secret).toHaveValue('')
      await config.getByLabel('服务地址').fill('http://127.0.0.1:45678/v1')
      await expect(btn(page, '保存并使用')).toBeDisabled()
      await config.getByLabel('服务地址').fill(url)
      await config.getByLabel('接口格式').selectOption('responses')
      await config.getByLabel('清除已保存的密钥').check()
      await click(page, '保存并使用')
      await click(page, '人民币金额')
      await page.getByRole('button', { name: /现金安排/ }).click()
      await click(page, '预览发送内容')
      await expect(dialog(page)).toContainText('12345.67')
      await expect(dialog(page)).toContainText('未来90天')
      await expect(dialog(page).locator('.aiDisclosure')).toContainText('12345.67')
      await dialog(page).screenshot({ path: 'tmp/screens/ai-cash.png' })
      await expect(dialog(page)).not.toContainText('保密账户别名')
      await click(page, '确认发送并分析')
      await expect(page.locator('.aiResultMeta')).toContainText('人民币金额')
      expect(calls).toHaveLength(3)
      expect(calls[2].token).toBeFalsy()
      expect(calls[2].path).toBe('/v1/responses')
      expect(calls[2].payload.store).toBe(false)
      expect(JSON.stringify(await page.evaluate(() => [localStorage, sessionStorage]))).not.toContain(key)
      await click(page, '清空')
      await expect(page.locator('.aiAnswer')).toHaveCount(0)
      // A second tab can change settings without mutating the ledger revision.
      const { version } = await request<{ version: string }>(page, 'ai/settings')
      await request(page, 'ai/settings', {
        version,
        provider: 'custom',
        url,
        model: 'updated-local',
        protocol: 'responses',
      })
      await click(page, '服务设置')
      await expect(config.getByLabel('模型 ID')).toHaveValue('updated-local')
      await click(page, '取消')
      expect(calls).toHaveLength(3)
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
