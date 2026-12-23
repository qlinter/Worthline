import { expect, type Page } from '@playwright/test'

export const btn = (page: Page, label: string) => page.getByRole('button', { name: label, exact: true })
export const click = (page: Page, label: string) => btn(page, label).click()

export async function lastMonth(page: Page) {
  const today = (await page.locator('.stampDate').innerText()).trim()
  const date = new Date(today.slice(0, 7) + '-01T00:00:00Z')
  date.setUTCDate(0)
  return date.toISOString().slice(0, 10)
}

export async function openDemo(page: Page) {
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
  await page.evaluate(async () => {
    const response = await fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Worthline': 'local' },
      body: JSON.stringify({ action: 'demo' }),
    })
    if (!response.ok) throw new Error(await response.text())
    sessionStorage.setItem('worthline.session', (await response.json()).token)
  })
  await page.reload()
  await expect(page.locator('.bigNet')).toBeVisible()
}

const groups: Record<string, string[]> = {
  盘点与分析: ['月度对账', '资产分析', '历史分析', '重大资产变动'],
  数据与行情: ['数据管理', '行情中心'],
}

export async function openPage(page: Page, label: string) {
  const parent = Object.keys(groups).find((name) => groups[name].includes(label))
  const heading = parent ?? label
  const drawer = page.getByRole('button', { name: '展开导航', exact: true })
  const tabs = page.getByRole('navigation', { name: heading, exact: true })
  if (!parent || !(await tabs.isVisible()) || (await page.locator('.shell.expanded').count())) {
    if ((await drawer.isVisible()) && !(await page.locator('.shell.expanded').count())) await drawer.click()
    await page
      .getByRole('navigation', { name: '主导航' })
      .getByRole('button', { name: heading, exact: true })
      .click()
  }
  await expect(page.locator('.pageTitle h1')).toHaveText(heading)
  await expect(page.locator('.side nav [aria-current]')).toHaveAttribute('aria-label', heading)
  if (parent) {
    await expect(tabs.getByRole('button')).toHaveText(groups[parent])
    const button = tabs.getByRole('button', { name: label, exact: true })
    if (!(await button.getAttribute('aria-current'))) await button.click()
    await expect(button).toHaveAttribute('aria-current', 'page')
  }
}
