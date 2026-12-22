/**
 * Explicit opt-in, isolated vault. Uses only fixed public symbols.
 * Never send a user's book to a provider. WL_E2E_LIVE=1 npm run e2e.
 */
import { openPage } from './navigation'
import { test, expect } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import type { State, Quote } from '../ui/types'
test('automatic 5 FX and 10 crypto, indexed history, locked and cached restart', async ({
  page,
  request,
}) => {
  test.setTimeout(185000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/')
  const pw = 'Synthetic-test-pass-81'
  const username = 'live-test'
  await page.getByLabel('账户名').fill(username)
  await page.getByPlaceholder('至少 8 个字符').fill(pw)
  await page.getByPlaceholder('再输入一次').fill(pw)
  await page.getByRole('button', { name: '创建并进入' }).click()
  await expect(page.locator('h1')).toHaveText('财务总览')
  const headers = async () => ({
    'X-Worthline': 'local',
    Authorization: 'Bearer ' + (await page.evaluate(() => sessionStorage.getItem('worthline.session'))),
  })
  async function state(): Promise<State> {
    const r = await request.get('/api/state', { headers: await headers() })
    expect(r.status()).toBe(200)
    return r.json()
  }
  const list = [
    'USD',
    'HKD',
    'SGD',
    'EUR',
    'GBP',
    'BTC',
    'ETH',
    'SOL',
    'TRX',
    'HYPE',
    'BNB',
    'USDT',
    'USDC',
    'XSGD',
    'XUSD',
  ].sort()
  await openPage(page, '行情中心')
  await expect
    .poll(async () => Object.keys((await state()).current.prices).length, {
      timeout: 75000,
      intervals: [1500, 2500, 5000],
    })
    .toBe(15)
  const initial = await state(),
    prices = initial.current.prices
  expect(initial.positions).toHaveLength(0)
  expect(Object.keys(prices).sort()).toEqual(list)
  for (const [s, q] of Object.entries(prices)) {
    expect(Number(q.price)).toBeGreaterThan(0)
    expect(q.symbol).toEqual(s)
    expect(q.kind).not.toMatch(/demo|manual|import/)
    expect(Date.parse(q.at)).toBeLessThanOrEqual(Date.parse(q.received) + 60000)
  }
  console.log(
    'current',
    Object.fromEntries(initial.market.sources.map((x) => [x.id, [x.received, x.count, x.notes]])),
    Array.from(new Set(Object.values(prices).map((q) => q.source))),
  )
  await expect(page.locator('.marketTable tbody')).toHaveCount(15)
  await expect(page.getByText('待获取', { exact: true })).toHaveCount(0, { timeout: 20000 })
  mkdirSync('tmp/screens', { recursive: true })
  await page.screenshot({ path: 'tmp/screens/live-market.png', fullPage: true })
  const d = new Date(initial.today + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() - 2)
  const day = d.toISOString().slice(0, 10)
  await page.locator('.priceHistory summary').click()
  await page.getByLabel('历史行情日期').fill(day)
  await page.getByRole('button', { name: '补取这一天' }).click()
  const hist = async (): Promise<Record<string, Quote>> =>
    (await request.get('/api/prices?on=' + day, { headers: await headers() })).json()
  await expect
    .poll(async () => Object.keys(await hist()).length, { timeout: 49000, intervals: [1500, 2500, 5000] })
    .toBe(15)
  for (const q of Object.values(await hist())) {
    expect(q.historical).toBe(true)
    expect(q.at.slice(0, 10) <= day).toBe(true)
  }
  console.log('historical', day, Object.keys(await hist()).length)
  // Verify actual scheduling reaches a second cycle. Distinguish receipt and price timestamps.
  await expect
    .poll(
      async () => {
        const current = await state()
        return current.market.sources.filter(
          (r) => r.received !== initial.market.sources.find((s) => s.id === r.id)?.received && r.count > 0,
        ).length
      },
      { timeout: 105000, intervals: [10000, 12000, 11000] },
    )
    .toBe(2)
  console.log(
    'automatic second poll',
    (await state()).market.sources.map((x) => [x.id, x.received, x.count]),
  )
  await page.getByRole('switch', { name: '自动更新行情' }).click()
  await expect(page.getByRole('switch')).not.toBeChecked()
  await page.getByRole('button', { name: '锁定账本' }).click()
  await page.getByRole('button', { name: '确认锁定' }).click()
  await page.getByLabel('账户名', { exact: true }).fill(username)
  await page.getByPlaceholder('请输入密码').fill(pw)
  await page.getByRole('button', { name: '解锁账本' }).click()
  await expect(page.locator('.quickPrices')).toBeVisible()
  expect(Object.keys((await state()).current.prices).length).toBe(15)
  expect((await state()).settings.auto).toBeFalsy()
  expect(errors).toEqual([])
})
