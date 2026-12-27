import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { english } from './ui/english'
import { guideBasics, guideTitles } from './ui/pages'
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'worthline-guide',
      transform(markdown, id) {
        if (!id.endsWith('.md?guide')) return
        // Share the first paragraph of each topic with the UI, not the full manual.
        const en = id.endsWith('UserGuide.md?guide')
        const pages = new Set<string>(
          [guideBasics, ...Object.values(guideTitles)].map((title) => (en ? english[title] : title)),
        )
        const summaries = new Map<string, { name: string; description: string }[]>()
        for (const section of markdown.replaceAll('\r\n', '\n').split(/^## /m).slice(1)) {
          const [heading, ...topics] = section.split(/^### /m)
          if (!topics.length) continue
          const title = heading.split('\n')[0].trim()
          if (!pages.has(title)) this.error('使用说明未关联页面 ' + title)
          if (summaries.has(title)) this.error('使用说明页面重复 ' + title)
          const names = new Set<string>()
          const items = topics.map((topic) => {
            const [name, description] = topic.trim().split(/\n\s*\n/, 2)
            if (!name || !description) this.error('使用说明缺少标题或摘要 ' + title)
            if (/[*`]|\]\(/.test(description)) this.error('使用说明摘要需使用纯文本 ' + name)
            if (names.has(name)) this.error('使用说明条目重复 ' + title + ' / ' + name)
            names.add(name)
            return { name, description }
          })
          summaries.set(title, items)
        }
        for (const title of pages) {
          if (!summaries.has(title)) this.error('使用说明缺少页面 ' + title)
        }
        return { code: 'export default ' + JSON.stringify(Object.fromEntries(summaries)), map: null }
      },
    },
  ],
  server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy: { '/api': 'http://127.0.0.1:8765' } },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks: {
          vocabulary: ['./ui/english.ts'],
          chartCore: ['echarts/core', 'zrender'],
          react: ['react', 'react-dom/client'],
        },
      },
    },
  },
})
