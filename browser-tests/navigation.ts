import { expect, type Page } from '@playwright/test'
import { sections, pageTitles } from '../ui/pages'

export const btn = (page: Page, label: string) => page.getByRole('button', { name: label, exact: true })
export const click = (page: Page, label: string) => btn(page, label).click()

// These checks leave an unsaved balance on the worksheet. Visit it last.
export const pagesWithChecklistLast = [
  ...Object.values(pageTitles).filter((title) => title !== pageTitles.checklist),
  pageTitles.checklist,
]

// Use the isolated browser session for fixtures and edits from a second window.
export async function request<T>(page: Page, path: string, body?: object): Promise<T> {
  return page.evaluate(
    async ({ path, body }) => {
      const response = await fetch('/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          'X-Worthline': 'local',
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + sessionStorage.getItem('worthline.session'),
        },
        body: body ? JSON.stringify(body) : undefined,
      })
      if (response.status !== 200)
        throw new Error(path + ' returned ' + response.status + ' ' + (await response.text()))
      return response.json()
    },
    { path, body },
  )
}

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

export async function openPage(page: Page, label: string) {
  const parent = sections.find((s) => s.tabs?.some((key) => pageTitles[key] === label))
  const heading = parent?.label ?? label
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
  if (parent?.tabs) {
    await expect(tabs.getByRole('button')).toHaveText(parent.tabs.map((key) => pageTitles[key]))
    const button = tabs.getByRole('button', { name: label, exact: true })
    if (!(await button.getAttribute('aria-current'))) await button.click()
    await expect(button).toHaveAttribute('aria-current', 'page')
  }
}
