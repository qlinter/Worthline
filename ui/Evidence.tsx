import { useState, type ReactNode } from 'react'
import { download } from './api'
import { useBook, useTask, Field, Note, Loading, Select, usePagination } from './shared'
import { reportBookName } from './reports'
import { useResource } from './useResource'
import type { Evidence } from './types'

function encoded(file: File) {
  return new Promise<string>((resolve, reject) => {
    const read = new FileReader()
    read.onerror = () => reject(Error('无法读取文件'))
    read.onload = () => resolve(String(read.result).split(',')[1])
    read.readAsDataURL(file)
  })
}

export function EvidenceList<T extends Evidence>({
  items,
  remove,
  details,
}: {
  items: T[]
  remove?: (id: string) => Promise<void>
  details?: (item: T) => ReactNode
}) {
  const task = useTask()
  return (
    <>
      {items.map((f) => (
        <div key={f.id} className="pair evidenceRow">
          <div>
            {f.name}
            <small>
              {f.on} · {Math.max(1, Math.ceil(f.size / 1024))} KB
            </small>
            {details?.(f)}
          </div>
          <div className="row">
            <button
              className="link"
              disabled={task.pending}
              onClick={() =>
                task.run(async () => {
                  if (window.confirm('将另存为未加密的原文件，请确认保存位置。'))
                    await download('evidence/' + f.id)
                })
              }
            >
              另存
            </button>
            {remove && (
              <button
                className="link dangerText"
                disabled={task.pending}
                onClick={() =>
                  task.run(async () => {
                    if (window.confirm('确认移除这份凭证？已归入确认报表的凭证会保留。')) await remove(f.id)
                  })
                }
              >
                移除
              </button>
            )}
          </div>
        </div>
      ))}
      {task.alert}
    </>
  )
}

type Archive = {
  accounts: Record<
    string,
    { book: string; name: string; institution: string; closed: string; deleted: boolean }
  >
  items: (Evidence & { reports: string[] })[]
}

export function EvidenceArchive() {
  const { state } = useBook()
  const [expanded, expand] = useState(false)
  const { data, error } = useResource<Archive>(expanded ? 'evidence' : null, state.rev)
  return (
    <details className="panel evidenceArchive" onToggle={(e) => expand(e.currentTarget.open)}>
      <summary>历史凭证</summary>
      {expanded &&
        (error ? (
          <Note warn>{error}</Note>
        ) : !data ? (
          <Loading />
        ) : !data.items.length ? (
          <p className="emptySmall">暂无凭证。可在账户详情中添加 PDF、JPG 或 PNG。</p>
        ) : (
          <ArchiveRows data={data} />
        ))}
    </details>
  )
}

const initialFilter = { book: '', position: '', status: '', query: '', start: '', end: '', deleted: false }

function distinguish(labels: Record<string, string>) {
  const counts = new Map<string, number>()
  for (const label of Object.values(labels)) counts.set(label, (counts.get(label) || 0) + 1)
  return Object.fromEntries(
    Object.entries(labels).map(([id, label]) => [
      id,
      counts.get(label) === 1 ? label : label + ' · 编号尾号 ' + id.slice(-6),
    ]),
  )
}

function ArchiveRows({ data }: { data: Archive }) {
  const { state, open } = useBook()
  const [filters, set] = useState(initialFilter)
  const { accounts, items } = data
  const { status, query, start, end, deleted } = filters
  const owners = distinguish(
    Object.fromEntries(
      Object.values(accounts).map(({ book }) => [
        book,
        state.bookNames[book] + (state.owners[book] ? '' : '（已删除）'),
      ]),
    ),
  )
  const book = owners[filters.book] ? filters.book : ''
  const options = distinguish(
    Object.fromEntries(
      Object.entries(accounts)
        .filter(([, a]) => (!book || a.book === book) && (!deleted || a.deleted))
        .map(([id, a]) => [
          id,
          [
            a.name,
            a.institution,
            a.deleted ? '账户已删除' : a.closed ? '账户已关闭' : '',
            !book && owners[a.book],
          ]
            .filter(Boolean)
            .join(' · '),
        ]),
    ),
  )
  const position = options[filters.position] ? filters.position : ''
  const needle = query.trim().toLowerCase()
  const matches = items.filter((f) => {
    const a = accounts[f.position]
    return (
      options[f.position] &&
      (!position || position === f.position) &&
      (!start || f.on >= start) &&
      (!end || f.on <= end) &&
      (!status || (status === 'used') === f.reports.length > 0) &&
      (!needle || [f.name, a.name, a.institution].some((v) => v.toLowerCase().includes(needle)))
    )
  })
  const page = usePagination(matches, 10)
  function filter(patch: Partial<typeof initialFilter>) {
    set({ ...filters, ...patch })
    page.setPage(0)
  }
  const reports = new Map(state.reports.map((r) => [r.id, r]))
  return (
    <div className="stack compact">
      <small>包括已关闭和已删除账户的凭证。此处仅供查找和另存，另存的原文件未加密。</small>
      <div className="archiveFilters">
        <Field label="搜索凭证">
          <input
            type="search"
            placeholder="文件名、账户或机构"
            value={query}
            onChange={(e) => filter({ query: e.target.value })}
          />
        </Field>
        <Field label="原账本">
          <Select
            value={book}
            values={{ '': '全部账本', ...owners }}
            onChange={(book) => filter({ book, position: '' })}
          />
        </Field>
        <Field label="原账户">
          <Select
            value={position}
            values={{ '': '全部账户', ...options }}
            onChange={(position) => filter({ position })}
          />
        </Field>
        <Field label="凭证起始日">
          <input
            type="date"
            value={start}
            max={state.today}
            onChange={(e) => filter({ start: e.target.value })}
          />
        </Field>
        <Field label="凭证截止日">
          <input
            type="date"
            value={end}
            max={state.today}
            onChange={(e) => filter({ end: e.target.value })}
          />
        </Field>
        <Field label="引用状态">
          <Select
            value={status}
            values={{ '': '全部状态', used: '已引用', unused: '未引用' }}
            onChange={(status) => filter({ status })}
          />
        </Field>
      </div>
      <div className="row wrap spaced">
        <label className="check">
          <input
            type="checkbox"
            checked={deleted}
            onChange={(e) => filter({ deleted: e.target.checked, position: '' })}
          />
          仅看已删除账户
        </label>
        <div className="row wrap">
          <small>
            {matches.length} / {items.length} 份
          </small>
          <button className="link" onClick={() => filter(initialFilter)}>
            清空筛选
          </button>
        </div>
      </div>
      {start && end && start > end ? (
        <Note warn>凭证起始日不能晚于截止日。</Note>
      ) : !matches.length ? (
        <p className="emptySmall">未找到符合条件的凭证。</p>
      ) : (
        <div>
          <EvidenceList
            items={page.items}
            details={(f) => {
              return (
                <>
                  <small>
                    {options[f.position]}
                    {book && ' · ' + owners[book]}
                  </small>
                  {!f.reports.length ? (
                    <small>未引用</small>
                  ) : (
                    <details className="evidenceReports">
                      <summary>已引用 · {f.reports.length} 份报表</summary>
                      {f.reports.map((id) => {
                        const r = reports.get(id)
                        return (
                          r && (
                            <button key={id} className="link" onClick={() => open({ type: 'snapshot', id })}>
                              {reportBookName(r, { fallback: state.bookNames })} · {r.on}{' '}
                              {r.kind === 'month' ? '月报' : '时点'} · 第 {r.version} 版
                            </button>
                          )
                        )
                      })}
                    </details>
                  )}
                </>
              )
            }}
          />
          {page.controls}
        </div>
      )}
    </div>
  )
}

export function AccountEvidence({ id, items }: { id: string; items: Evidence[] }) {
  const { state, mutate } = useBook(),
    task = useTask()
  const [on, when] = useState(state.today),
    [file, pick] = useState<File>(),
    [version, increment] = useState(0)
  async function save() {
    if (!file) throw Error('请选择凭证')
    if (file.size > 4 * 1024 * 1024) throw Error('单个附件不能超过 4 MB')
    await mutate(
      'evidence',
      { position: id, on, name: file.name, content: await encoded(file) },
      '凭证已加密保存',
    )
    pick(undefined)
    increment((v) => v + 1)
  }
  return (
    <details className="evidenceList">
      <summary>对账凭证 · {items.length} 份</summary>
      <div className="stack compact">
        <Note>单份 ≤ 4 MB · 合计 ≤ 24 MB</Note>
        <EvidenceList
          items={items}
          remove={async (fid) => {
            await mutate('remove_evidence', { id: fid }, '已移除凭证')
          }}
        />

        <Field label="凭证日期">
          <input type="date" max={state.today} value={on} onChange={(e) => when(e.target.value)} />
        </Field>
        <Field label="添加凭证（PDF、JPG 或 PNG）">
          <input
            key={version}
            type="file"
            accept=".jpg,.jpeg,.png,.pdf"
            onChange={(e) => pick(e.target.files?.[0])}
          />
        </Field>
        {file && <small>已选　{file.name}</small>}
        <button className="btn" disabled={task.pending || !file || !on} onClick={() => task.run(save)}>
          保存凭证
        </button>
        {task.alert}
      </div>
    </details>
  )
}
