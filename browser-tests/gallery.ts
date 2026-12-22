import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'

export const pageTitles = {
  overview: '财务总览',
  accounts: '账户与资产',
  special: '专项资产',
  checklist: '月度对账',
  insights: '资产分析',
  history: '历史分析',
  events: '重大资产变动',
  data: '数据管理',
  markets: '行情中心',
}
const titles: Record<string, string> = { ...pageTitles, welcome: '创建账本' }

// Only the isolated, offline release test can create the preview. Never use a personal vault.
export function demoGallery() {
  const enabled = process.env.WL_E2E_EXE === '1' && process.env.WL_E2E_LIVE !== '1'
  const shots = new Map<string, Buffer>()
  async function capture(page: Page, name: string) {
    if (!enabled) return
    const viewport = page.viewportSize()!
    const mobile = viewport.width < 600
    const key = name.replace(/^mobile-/, '')
    if (!titles[key]) return
    const safe =
      key === 'welcome' ? page.getByRole('heading', { name: '创建账本' }) : page.locator('.demoTag')
    if (!(await safe.isVisible())) throw Error('Missing demo or new-vault marker')
    const fullHeight = !mobile || key === 'checklist'
    if (fullHeight) {
      // Show the full rail and keep sticky checklist controls from covering account rows.
      for (let n = 0; n < 4; n++) {
        const height = await page.evaluate(() => document.documentElement.scrollHeight)
        if (height === page.viewportSize()?.height) break
        await page.setViewportSize({ ...viewport, height })
      }
    }
    try {
      await page.mouse.move(1, 1)
      shots.set(
        name,
        await page.screenshot({ type: 'jpeg', quality: 94, fullPage: true, animations: 'disabled' }),
      )
    } finally {
      if (fullHeight) await page.setViewportSize(viewport)
    }
  }
  function save() {
    if (!enabled) return
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    const options = Object.entries(titles)
      .map(([key, label]) => '<option value="' + key + '">' + label + '</option>')
      .join('')
    const photos = Object.entries(titles)
      .flatMap(([key, label]) =>
        ['', 'mobile-'].map((prefix) => {
          const id = prefix + key
          const jpg = shots.get(id)
          if (!jpg) throw Error('Missing ' + id)
          return (
            '<img id="' +
            id +
            '" alt="' +
            label +
            (prefix ? ' 窄屏' : ' 桌面') +
            '" ' +
            (id === 'overview' ? '' : 'hidden') +
            ' src="data:image/jpeg;base64,' +
            jpg.toString('base64') +
            '">'
          )
        }),
      )
      .join('')
    mkdirSync('release', { recursive: true })
    writeFileSync('release/Worthline-preview.jpg', shots.get('overview')!)
    writeFileSync(
      'release/Worthline-preview.html',
      `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Worthline · 页面预览</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f3f6fb;color:#112039;font:14px/1.5 "Segoe UI","Microsoft YaHei UI",sans-serif}
header{background:white;border-bottom:1px solid #dbe3ee;position:sticky;top:0;z-index:1}nav{display:flex;gap:13px;align-items:center;max-width:1480px;margin:auto;padding:14px 20px;flex-wrap:wrap}
h1{font-size:21px;margin:0 auto 0 0;display:flex;gap:13px;align-items:center}small{font-size:12px;color:#536581;font-weight:400}
select,button{font:inherit;color:inherit;cursor:pointer;background:white;border:1px solid #cbd6e6;padding:7px 12px;border-radius:8px}button:hover{background:#eef4ff}
section{display:flex;padding:3px;background:#edf2fa;border-radius:8px}section button{border:0;padding:5px 14px;background:none;border-radius:6px}
button[aria-pressed=true]{background:#215ad8;color:white}
main{max-width:1480px;margin:auto;padding:20px}img{display:block;width:100%;margin:auto;border-radius:10px;box-shadow:0 5px 22px #162c5416}
img[hidden]{display:none}img[id^=mobile-]{max-width:390px}
@media(max-width:660px){nav{gap:8px;padding:10px 12px;justify-content:space-between}h1{width:100%;justify-content:space-between}section button{padding-inline:10px}main{padding:10px}select{padding-inline:6px}}
</style></head><body>
<header><nav aria-label="预览控制"><h1>Worthline <small>v${version} · 演示账本</small></h1>
<select aria-label="页面">${options}</select><section aria-label="窗口宽度"><button aria-pressed="true">桌面</button><button aria-pressed="false">窄屏</button></section></nav></header>
<main aria-live="polite">${photos}</main><script>
const pages=document.querySelector("select"), modes=document.querySelectorAll("button")
let small=innerWidth<680
function render(){
  modes.forEach((mode,i)=>mode.setAttribute("aria-pressed",String(Boolean(i)===small)))
  const id=(small?"mobile-":"")+pages.value
  for(const image of document.images) image.hidden=image.id!==id
  window.scrollTo(0,0)
}
modes.forEach((mode,i)=>mode.onclick=()=>{small=Boolean(i);render()})
pages.onchange=render
render()
</script></body></html>`,
    )
  }
  return { capture, save }
}
