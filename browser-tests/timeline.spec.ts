import { test, expect } from '@playwright/test'
import { click, field, openPage, openDemo, expectFits, request } from './navigation'
import { pointsOf, sameCoverage } from '../ui/reports'
import type { State } from '../ui/types'

test('unknown scope or a change of members interrupts the chart, member order does not', async ({ page }) => {
  await openDemo(page)
  const state = await request<State>(page, 'state?scope=family')
  const rows = state.reports.filter((r) => r.scope === 'family' && r.current)
  expect(rows.length).toBeGreaterThan(3)
  const latest = rows[0]
  expect(sameCoverage(latest, state.members)).toBe(true)
  latest.members = [...state.members].reverse()
  expect(pointsOf(state).at(-1)?.changed).toBeFalsy()
  rows[1].members = ['main']
  delete rows[2].members
  const points = pointsOf(state)
  expect(points.slice(-3).map((p) => p.changed)).toEqual([true, true, true])
  expect(sameCoverage(latest, rows[2].members)).toBe(false)
  expect(sameCoverage(latest, rows[1].members)).toBe(false)
})

test('monthly allocations, targets, reconciliation and historical reports remain separate', async ({
  page,
}) => {
  await openDemo(page)
  await openPage(page, '历史分析')
  const table = page.locator('.driftTable')
  await expect(table).toBeVisible()
  await page.getByLabel('配置维度').selectOption('region')
  await expect(table).toContainText('Onshore')
  const row = table.locator('button').last()
  await row.click()
  await expect(row).toHaveAttribute('aria-pressed', 'true')
  await click(page, '设置配置目标')
  await field(page, '选择目标分类').selectOption('活期')
  for (const [key, v] of [
    ['下限 %', '5'],
    ['目标 %', '10'],
    ['上限 %', '15'],
  ])
    await field(page, key).fill(v)
  await click(page, '保存配置目标')
  await expect(page.locator('.allocationTarget')).toContainText('活期')
  await page.setViewportSize({ width: 320, height: 820 })
  await expectFits(page, 'body,.panel,.allocationTarget,.panelHead,.historyTrend')
  await page.locator('.periodGrid>button').first().click()
  await expect(page.locator('.waterfall')).toContainText('期末净资产')
  await expect(page.getByText('重大变动核对', { exact: true })).toBeVisible()
  await click(page, '分类')
  await page.locator('.contributionDetails summary').first().click()
  await expect(page.locator('.contributionDetails[open] .pair').first()).toBeVisible()
  await click(page, '汇率')
  await expect(page.locator('.contributionDetails').first()).toBeVisible()
  await expectFits(page, 'body,.panel,.waterfall,.panelHead')
  await click(page, '历史报表')
  await expect(page.locator('.historyTable tbody tr').first()).toBeVisible()
  await click(page, '资产趋势')
  await expect(page.locator('.allocationTarget')).toContainText('活期')
})
