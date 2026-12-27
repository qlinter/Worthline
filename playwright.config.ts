import { defineConfig } from '@playwright/test'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
const win = process.platform === 'win32'
// Actions installs the Chromium build paired with the locked Playwright version.
// Keep using the local browser on developers' machines, including offline runs.
const localBrowsers = [
  String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`,
  String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`,
]
const chrome =
  process.env.CHROME_PATH ||
  (process.env.GITHUB_ACTIONS === 'true' ? undefined : localBrowsers.find(existsSync))
const live = process.env.WL_E2E_LIVE === '1'
const binary = process.env.WL_E2E_EXE === '1'
const verifiedFolder = process.env.WL_E2E_ARCHIVE
if (verifiedFolder && !/^[a-z0-9_]{8,32}$/.test(verifiedFolder)) throw Error('Invalid release test folder')
const testDir = verifiedFolder ? 'tmp\\验收 ' + verifiedFolder : ''
const packaged = testDir ? '"' + testDir + '\\Worthline.exe"' : '.\\release\\Worthline.exe'
const port = live ? 18764 : 18763
const baseURL = 'http://127.0.0.1:' + port
const python = win ? '.venv\\Scripts\\python.exe' : '.venv/bin/python'

// The archive verifier owns its directory. For source tests keep all four
// synthetic profiles together, then discard them once the servers have exited.
function testWorkspace() {
  if (binary && testDir) return testDir
  mkdirSync('tmp', { recursive: true })
  const root = realpathSync('tmp')
  const folder = mkdtempSync('tmp/e2e-')
  const absolute = resolve(folder)
  process.once('exit', () => {
    if (existsSync(absolute) && dirname(realpathSync(absolute)) === root)
      rmSync(absolute, { recursive: true, maxRetries: 3 })
  })
  return folder
}
const work = testWorkspace()
const path = join(work, 'data')

function server(port: number, folder: string, legacy = false) {
  const seed = legacy ? python + ' -m tests.legacy_profile "' + folder + '" && ' : ''
  return {
    // A packaged server can be stopped before PyInstaller cleans its extraction.
    env: binary ? { TEMP: resolve(work), TMP: resolve(work) } : undefined,
    command:
      seed +
      (binary ? packaged : python + ' -m worthline') +
      ' --port ' +
      port +
      ' --no-browser ' +
      (live ? '' : '--offline ') +
      '--data "' +
      folder +
      '"',
    url: 'http://127.0.0.1:' + port,
    timeout: 40000,
    reuseExistingServer: false,
  }
}

export default defineConfig({
  testDir: './browser-tests',
  testMatch: live ? '**/live.spec.ts' : '**/*.spec.ts',
  testIgnore: live ? [] : '**/live.spec.ts',
  workers: 1,
  preserveOutput: 'failures-only',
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
  webServer: live
    ? server(port, path)
    : [
        server(port, path),
        server(18765, path + '-upgrade', true),
        server(18766, path + '-profiles'),
        server(18767, path + '-ai'),
      ],
})
