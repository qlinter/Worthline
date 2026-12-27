/**
 * Explicit opt-in, isolated vault. Uses only fixed public symbols.
 * Never send a user's book to a provider. WL_E2E_LIVE=1 npm run e2e.
 */
import { click, dialog, field, openPage, request } from './navigation'
import { test, expect } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import type { State, Quote } from '../ui/types'
test('default feeds, opt-in JPY and AVAX, historical prices, automatic refresh and cached restart', async ({
  page,
}) => {
  test.setTimeout(245000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/')
  const pw = 'Synthetic-test-pass-81'
  const username = 'live-test'
  await page.getByLabel('用户名').fill(username)
  await page.getByPlaceholder('至少 8 个字符').fill(pw)
  await page.getByPlaceholder('再输入一次').fill(pw)
  await page.getByRole('button', { name: '创建并进入' }).click()
  await expect(page.locator('h1')).toHaveText('总览')
  const state = () => request<State>(page, 'state')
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
  // The baseline must work before subscribing to any additional public symbols.
  await openPage(page, '币种管理')
  await click(page, '添加币种')
  await dialog(page).getByRole('combobox', { name: '法币目录', exact: true }).selectOption('JPY')
  await expect(field(page, '开启联网报价')).not.toBeChecked()
  await field(page, '开启联网报价').check()
  await click(page, '确认添加')
  await expect(dialog(page)).not.toBeVisible()
  await click(page, '添加币种')
  await dialog(page).getByRole('button', { name: 'Crypto', exact: true }).click()
  await dialog(page)
    .getByRole('button', { name: /AVAX.*Avalanche/ })
    .click()
  await expect(field(page, '开启联网报价')).not.toBeChecked()
  await field(page, '开启联网报价').check()
  await click(page, '确认添加')
  await expect(dialog(page)).not.toBeVisible()
  await openPage(page, '行情中心')
  const all = [...list, 'AVAX', 'JPY'].sort()
  await expect(page.locator('.marketTable tbody')).toHaveCount(all.length)
  const d = new Date(initial.today + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() - 2)
  const day = d.toISOString().slice(0, 10)
  await page.locator('.priceHistory summary').click()
  await page.getByLabel('历史行情日期').fill(day)
  await page.getByRole('button', { name: '补取这一天' }).click()
  const hist = () => request<Record<string, Quote>>(page, 'prices?on=' + day)
  await expect
    .poll(async () => Object.keys(await hist()).sort(), { timeout: 70000, intervals: [1500, 2500, 5000] })
    .toEqual(all)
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
  const refreshed = (await state()).current.prices
  expect(Object.keys(refreshed).sort()).toEqual(all)
  for (const symbol of ['AVAX', 'JPY']) {
    expect(Number(refreshed[symbol].price)).toBeGreaterThan(0)
    expect(refreshed[symbol].historical).not.toBe(true)
    expect(refreshed[symbol].kind).not.toMatch(/demo|manual|import/)
  }
  console.log(
    'automatic second poll',
    (await state()).market.sources.map((x) => [x.id, x.received, x.count]),
  )
  await page.getByRole('switch', { name: '自动更新行情' }).click()
  await expect(page.getByRole('switch')).not.toBeChecked()
  await page.getByRole('button', { name: '锁定账本' }).click()
  await page.getByRole('button', { name: '确认锁定' }).click()
  await page.getByLabel('用户名', { exact: true }).fill(username)
  await page.getByPlaceholder('请输入密码').fill(pw)
  await page.getByRole('button', { name: '登录' }).click()
  await expect(page.locator('.quickPrices')).toBeVisible()
  expect(Object.keys((await state()).current.prices).sort()).toEqual(all)
  expect((await state()).settings.auto).toBeFalsy()
  expect(errors).toEqual([])
})
