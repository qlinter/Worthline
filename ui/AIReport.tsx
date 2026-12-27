import { tx } from './i18n'
import { memo, type ReactNode } from 'react'
import { Clock3, History, ListChecks, PieChart, Sparkles } from 'lucide-react'

const icons = {
  资产体检: PieChart,
  现金安排: Clock3,
  月报复盘: History,
  优先核对: ListChecks,
  Portfolio: PieChart,
  'Cash flow': Clock3,
  Review: History,
  Checks: ListChecks,
}
type Topic = keyof typeof icons
type Section = { title?: Topic; lines: string[] }

// Parse the report's four headings with or without numbering and common Markdown wrappers.
// Generated content is never treated as HTML, a URL, a class name or a component.
function sections(text: string) {
  const result: Section[] = [{ lines: [] }]
  const heading =
    /^(?:#{1,6}\s*)?(?:\*{2})?(?:[（(]?(?:[一二三四五六七八九十]|\d{1,2})[)）、.．]\s*)?(?:\*{2})?[「【]?(资产体检|现金安排|月报复盘|优先核对|核心结论|要点摘要|摘要|核心摘要|Portfolio|Cash flow|Review|Checks|Summary|Key findings)[】」]?(?:\*{2})?\s*(?:[：:](?:\*{2})?\s*(.*))?$/i
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    const match = trimmed.match(heading)
    if (!match) {
      result[result.length - 1].lines.push(trimmed)
      continue
    }
    const title = Object.keys(icons).find((k) => k.toLowerCase() === match[1].toLowerCase()) as
      Topic | undefined
    result.push({ title, lines: match[2] ? [match[2]] : [] })
  }
  return result.filter((s) => s.title || s.lines.some(Boolean))
}

type LinkText = (text: string) => ReactNode

function cells(line: string) {
  return line
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => cell.trim())
}

function tableAt(lines: string[], start: number) {
  if (!lines[start].includes('|') || !lines[start + 1]?.includes('|')) return
  const labels = cells(lines[start])
  const divider = cells(lines[start + 1])
  if (labels.length < 2 || divider.length !== labels.length || !divider.every((s) => /^:?-{2,}:?$/.test(s)))
    return
  const rows: string[][] = []
  for (let n = start + 2; lines[n]?.includes('|'); n++) {
    const row = cells(lines[n])
    if (row.length !== labels.length) break
    rows.push(row)
  }
  if (rows.length) return { labels, rows }
}

const bullet = /^(?:[-*+•·]\s+|(\d{1,3})(?:\.(?!\d)|[、)])\s*)(.+)$/

function content(lines: string[], link: LinkText) {
  function inline(text: string) {
    return text
      .split(/\*\*([^*\n]+)\*\*/g)
      .map((part, i) => (i % 2 ? <strong key={i}>{link(part)}</strong> : link(part)))
  }
  const blocks: ReactNode[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line || /^(?:-{3,}|\*{3,}|_{3,})$/.test(line)) continue
    const table = tableAt(lines, i)
    if (table) {
      blocks.push(
        <div className="aiReportTable" key={i} role="region" aria-label={tx('分析数据表')} tabIndex={0}>
          <table>
            <thead>
              <tr>
                {table.labels.map((label, j) => (
                  <th key={j} scope="col">
                    {inline(label)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, n) => (
                <tr key={n}>
                  {row.map((cell, j) => (
                    <td key={j}>{inline(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
      i += table.rows.length + 1
      continue
    }
    const first = line.match(bullet)
    if (first) {
      const items = []
      const start = i
      for (; i < lines.length; i++) {
        const match = lines[i].match(bullet)
        if (!match || !!match[1] !== !!first[1]) break
        items.push(
          <li key={i} value={match[1] ? Number(match[1]) : undefined}>
            {inline(match[2])}
          </li>,
        )
      }
      i--
      blocks.push(first[1] ? <ol key={start}>{items}</ol> : <ul key={start}>{items}</ul>)
    } else if (/^#{1,6}\s+/.test(line)) {
      blocks.push(<h4 key={i}>{inline(line.replace(/^#+\s+/, ''))}</h4>)
    } else {
      blocks.push(<p key={i}>{inline(line)}</p>)
    }
  }
  return blocks
}

export const AIReport = memo(function AIReport({ text, link = (s) => s }: { text: string; link?: LinkText }) {
  const parts = sections(text)
  return (
    <article className="aiAnswer">
      {!parts.length && <p>{text}</p>}
      {parts.map(({ title, lines }, i) => {
        const Icon = title ? icons[title] : Sparkles
        const body = content(lines, link)
        if (!title && parts.length === 1)
          return (
            <div className="aiReportBody" key={i}>
              {body.length ? body : text}
            </div>
          )
        if (!title && !body.length) return null
        return (
          <section key={i} className={title ? 'aiReportSection' : 'aiSummary'}>
            <h3>
              <Icon size={18} aria-hidden />
              {title || tx('摘要')}
            </h3>
            <div className="aiReportBody">{body}</div>
          </section>
        )
      })}
    </article>
  )
})
