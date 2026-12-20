import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'
const win = process.platform === 'win32'
const chrome =
  process.env.CHROME_PATH ||
  [
    String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`,
    String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`,
  ].find(existsSync)
const live = process.env.WL_E2E_LIVE === '1'
const binary = process.env.WL_E2E_EXE === '1'
const verifiedFolder = process.env.WL_E2E_ARCHIVE
if (verifiedFolder && !/^[0-9a-f]{32}$/.test(verifiedFolder)) throw Error('Invalid release test folder')
const packaged = verifiedFolder
  ? '"tmp\\验收 ' + verifiedFolder + '\\Worthline.exe"'
  : '.\\release\\Worthline.exe'
const port = live ? 18764 : 18763
const baseURL = 'http://127.0.0.1:' + port
const python = win ? '.venv\\Scripts\\python.exe' : '.venv/bin/python'
const path = 'tmp/e2e-' + Date.now()
export default defineConfig({
  testDir: './browser-tests',
  testMatch: live ? /live\.spec\.ts$/ : /(desktop|printing|workflow)\.spec\.ts$/,
  workers: 1,
  timeout: 60000,
  reporter: 'list',
  use: {
    baseURL,
    actionTimeout: 6500,
    launchOptions: { executablePath: chrome },
    headless: true,
    viewport: { width: 1440, height: 970 },
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command:
      (binary ? packaged : python + ' -m worthline') +
      ' --port ' +
      port +
      ' --no-browser ' +
      (live ? '' : '--offline ') +
      '--data "' +
      path +
      '"',
    url: baseURL,
    timeout: 40000,
    reuseExistingServer: false,
  },
})
