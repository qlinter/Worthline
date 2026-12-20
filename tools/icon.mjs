// Render our vector brand mark into the Windows icon embedded by PyInstaller.
import { chromium } from '@playwright/test'
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
const chrome =
  process.env.CHROME_PATH ||
  [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ].find(existsSync)
const browser = await chromium.launch({ executablePath: chrome, headless: true })
try {
  const page = await browser.newPage()
  const svg = readFileSync('public/worthline.svg', 'utf8')
  const sizes = [16, 24, 32, 48, 64, 128, 256]
  const png = []
  for (const size of sizes) {
    await page.setViewportSize({ width: size, height: size })
    await page.setContent('<style>body{margin:0}</style>' + svg)
    png.push(await page.screenshot({ omitBackground: true }))
  }
  const header = Buffer.alloc(6 + 16 * png.length)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(png.length, 4)
  let offset = header.length
  sizes.forEach((size, i) => {
    const start = 6 + 16 * i
    header[start] = header[start + 1] = size === 256 ? 0 : size
    header.writeUInt16LE(1, start + 4)
    header.writeUInt16LE(32, start + 6)
    header.writeUInt32LE(png[i].length, start + 8)
    header.writeUInt32LE(offset, start + 12)
    offset += png[i].length
  })
  mkdirSync('build', { recursive: true })
  writeFileSync('build/worthline.ico', Buffer.concat([header, ...png]))
} finally {
  await browser.close()
}
