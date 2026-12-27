import { readFileSync } from 'node:fs'
import { expect, type Page } from '@playwright/test'
import { sections, pageTitles } from '../ui/pages'

export const btn = (page: Page, label: string) => page.getByRole('button', { name: label, exact: true })
export const click = (page: Page, label: string) => btn(page, label).click()

export const dialog = (page: Page) => page.getByRole('dialog')
export const field = (page: Page, name: string) => dialog(page).getByLabel(name, { exact: true })

export async function reportEvidence(page: Page) {
  await dialog(page)
    .getByText(/本期凭证/)
    .click()
  const saved = page.waitForEvent('download')
  page.once('dialog', (prompt) => prompt.accept())
  await dialog(page).getByRole('button', { name: '另存' }).click()
  return readFileSync(await (await saved).path())
}

export async function waitForCharts(page: Page) {
  // ResizeObserver resizes each ECharts canvas after the layout pass.
  // Assert the new dimensions rather than measuring a previous frame.
  await page.waitForFunction(
    () =>
      Array.from(document.querySelectorAll<HTMLElement>('.drawing')).every((el) => {
        const svg = el.querySelector('svg')
        if (!svg) return false
        const box = svg.getBoundingClientRect()
        return Math.abs(box.width - el.clientWidth) <= 1 && Math.abs(box.height - el.clientHeight) <= 1
      }),
    undefined,
    { timeout: 3000 },
  )
}

export async function expectFits(page: Page, selectors: string, tolerance = 1) {
  await waitForCharts(page)
  const issues = await page
    .locator(selectors)
    .evaluateAll(
      (elements, margin) =>
        elements
          .filter((el) => el.scrollWidth > el.clientWidth + margin)
          .map((el) => [el.className, el.clientWidth, el.scrollWidth]),
      tolerance,
    )
  expect(issues, 'overflow at ' + page.viewportSize()?.width + 'px').toEqual([])
}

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

export async function openDemo(page: Page, language: 'zh' | 'en' = 'zh') {
  await page.goto('/')
  await expect(page.locator('.welcome')).toBeVisible()
  await page.evaluate(async (lang) => {
    const response = await fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Worthline': 'local', 'X-Worthline-Language': lang },
      body: JSON.stringify({ action: 'demo' }),
    })
    if (!response.ok) throw new Error(await response.text())
    sessionStorage.setItem('worthline.session', (await response.json()).token)
  }, language)
  await page.reload()
  await expect(page.locator('.bigNet')).toBeVisible()
}

async function revealSidebar(page: Page) {
  await expect(page.locator('.shell')).toBeVisible()
  const drawer = btn(page, '展开导航')
  if ((await drawer.isVisible()) && (await drawer.getAttribute('aria-expanded')) === 'false')
    await drawer.click()
}

export async function openSettings(page: Page) {
  await revealSidebar(page)
  const toggle = btn(page, '设置')
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click()
  await expect(page.locator('#settingsList')).toBeVisible()
}

export async function clickSetting(page: Page, label: string) {
  await openSettings(page)
  await page.locator('#settingsList').getByRole('button', { name: label, exact: true }).click()
}

export async function openPage(page: Page, label: string) {
  const parent = sections.find((s) => s.tabs?.some((key) => pageTitles[key] === label))
  const heading = parent?.label ?? label
  const tabs = page.getByRole('navigation', { name: heading, exact: true })
  if (!parent || !(await tabs.isVisible()) || (await page.locator('.shell.expanded').count())) {
    if (parent?.page === 'data') await clickSetting(page, heading)
    else {
      await revealSidebar(page)
      await page
        .getByRole('navigation', { name: '主导航' })
        .getByRole('button', { name: heading, exact: true })
        .click()
    }
  }
  await expect(page.locator('.pageTitle h1')).toHaveText(heading)
  await expect(page.locator('.side nav [aria-current=page]')).toHaveAttribute('aria-label', heading)
  if (parent?.tabs) {
    await expect(tabs.getByRole('button')).toHaveText(parent.tabs.map((key) => pageTitles[key]))
    const button = tabs.getByRole('button', { name: label, exact: true })
    if (!(await button.getAttribute('aria-current'))) await button.click()
    await expect(button).toHaveAttribute('aria-current', 'page')
  }
}
