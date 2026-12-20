import { useState } from 'react'
import { download } from './api'
import { useBook, useTask, Field, Note } from './shared'
import type { Evidence } from './types'

function encoded(file: File) {
  return new Promise<string>((resolve, reject) => {
    const read = new FileReader()
    read.onerror = () => reject(Error('无法读取文件'))
    read.onload = () => resolve(String(read.result).split(',')[1])
    read.readAsDataURL(file)
  })
}

export function EvidenceList({
  items,
  remove,
}: {
  items: Evidence[]
  remove?: (id: string) => Promise<void>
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
        <Note>凭证保存在本机，确认后留档。单份 4 MB，合计 24 MB。</Note>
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
