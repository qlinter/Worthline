import { cash } from './amounts'
import { useState } from 'react'
import { Download, ChevronRight } from 'lucide-react'
import { BackupReminder } from './BackupReminder'
import { FolderBrowser, StoragePanel } from './StoragePanel'
import { useBook, Note, Tag, Actions, Dialog, Field, LoginName, Select, time, useTask } from './shared'
import { reportBookName } from './reports'
import { api, download } from './api'
import { desktop } from './desktop'
import type { Auth, Report } from './types'
import { AccountTemplate } from './ImportSheet'
import { EvidenceArchive } from './Evidence'
import { Module, PageLayout } from './PageLayout'

export function DataCenter() {
  const { open, state } = useBook()
  return (
    <PageLayout page="data" className="dataPage">
      <Module id="template" label="账户模板" pair="files">
        <AccountTemplate compact />
      </Module>
      <Module id="export" label="导出当前估值" pair="files">
        <button className="panel dataTile" aria-label="导出当前估值" onClick={() => open({ type: 'export' })}>
          <span className="metricIcon accentIcon">
            <Download />
          </span>
          导出当前估值
          <small>Excel / CSV</small>
          <ChevronRight />
        </button>
      </Module>
      {!state.demo && (
        <Module id="backup" label="备份与恢复">
          <BackupReminder />
        </Module>
      )}
      <Module id="storage" label="数据存储与安全">
        <StoragePanel />
      </Module>
      <Module id="evidence" label="历史凭证">
        <EvidenceArchive />
      </Module>
      <Module id="imports" label="导入记录">
        <details className="panel importLog">
          <summary>导入记录 · {state.imports.length}</summary>
          {state.imports.length ? (
            <div className="entryList">
              {state.imports.map((r) => (
                <button key={r.id} onClick={() => open({ type: 'batch', id: r.id })}>
                  <div className="grow">
                    <b>{r.filename}</b>
                    <small>
                      {time(r.at)} · {r.count} 行
                    </small>
                  </div>
                  <Tag kind={r.undone ? '' : 'ok'}>{r.undone ? '已撤回' : '已导入'}</Tag>
                  <ChevronRight size={16} />
                </button>
              ))}
            </div>
          ) : (
            <p className="emptySmall">暂无导入记录</p>
          )}
        </details>
      </Module>
      <Module id="audit" label="最近操作">
        <details className="panel auditLog">
          <summary>最近操作 · {state.audit.length}</summary>
          <div className="scrollList">
            {state.audit.length ? (
              state.audit.map((a) => (
                <div key={a.id} className="pair">
                  <span>{a.action}</span>
                  <span className="muted">
                    {time(a.time)} · #{a.rev}
                  </span>
                </div>
              ))
            ) : (
              <p className="emptySmall">暂无修改记录</p>
            )}
          </div>
        </details>
      </Module>
    </PageLayout>
  )
}

export function Backup() {
  const task = useTask(),
    { open, msg, reload, state } = useBook()
  const folder = state.storage?.backup || ''
  const [destination, saveTo] = useState(folder)
  const [mode, selectMode] = useState('folder')
  const local = mode === 'local'
  const [browsing, browse] = useState(false)
  const [independent, set] = useState(false),
    [password, p] = useState(''),
    [confirm, c] = useState('')
  return (
    <>
      <Dialog
        title="创建备份"
        desc={state.storage?.username + ' · 完整加密账本 (.wlb)'}
        close={() => {
          if (!task.pending) open(null)
        }}
      >
        <form
          className="stack compact"
          onChange={() => task.fail('')}
          onSubmit={task.submit(async () => {
            if (independent && (password.length < 8 || password !== confirm))
              throw Error('密码至少 8 位，且两次需一致')
            const passwordForCopy = independent ? password : ''
            if (mode === 'folder') {
              await api('backup', { password: passwordForCopy, toFolder: folder })
            } else if (local) {
              await api('backup', { password: passwordForCopy, exportFolder: destination.trim() })
            } else {
              if (!(await download('backup', { password: passwordForCopy }))) return
            }
            open(null)
            msg(
              mode === 'download' && !desktop
                ? '请确认下载完成，再验证下载的文件'
                : '备份已保存，可在「验证或恢复备份」检查文件',
            )
            await reload()
          })}
        >
          <Field label="保存位置">
            <Select
              disabled={task.pending}
              values={{
                folder: '备份文件夹（默认）',
                local: '另选文件夹（仅本次）',
                download: desktop ? '另存为…' : '浏览器下载',
              }}
              value={mode}
              onChange={selectMode}
            />
          </Field>
          {mode === 'folder' && <small className="storagePath">{folder}</small>}
          {local && (
            <div className="stack compact">
              <input
                aria-label="备份目标文件夹"
                placeholder="已有文件夹的完整路径"
                required
                value={destination}
                disabled={task.pending}
                onChange={(e) => saveTo(e.target.value)}
              />
              <div className="spaced wrap">
                <button type="button" className="link" disabled={task.pending} onClick={() => browse(true)}>
                  选择文件夹
                </button>
                <button
                  type="button"
                  className="link"
                  disabled={task.pending || destination === folder}
                  onClick={() => saveTo(folder)}
                >
                  恢复默认路径
                </button>
              </div>
            </div>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={independent}
              onChange={(e) => {
                set(e.target.checked)
                p('')
                c('')
              }}
              disabled={task.pending}
            />
            自定义备份密码
          </label>
          {independent ? (
            <>
              <Field label="备份密码">
                <input
                  required
                  minLength={8}
                  maxLength={256}
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => p(e.target.value)}
                />
              </Field>
              <Field label="再次输入">
                <input
                  required
                  type="password"
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(e) => c(e.target.value)}
                />
              </Field>
            </>
          ) : (
            <small>默认使用当前登录密码。验证或恢复时请用备份时的密码。</small>
          )}
          {task.alert}
          <Actions
            label={mode === 'download' && !desktop ? '下载 .wlb' : '保存 .wlb'}
            disabled={task.pending || (local && !destination.trim())}
            cancel={() => {
              if (!task.pending) open(null)
            }}
          />
        </form>
      </Dialog>
      {browsing && (
        <FolderBrowser
          initial={destination.trim()}
          target="backup"
          close={() => browse(false)}
          select={(value) => {
            saveTo(value)
            browse(false)
            task.fail('')
          }}
        />
      )}
    </>
  )
}

export function Restore({
  close,
  onAuth,
  onVerified,
  current,
}: {
  close: () => void
  onAuth: (a: Auth) => Promise<void>
  onVerified?: () => Promise<void>
  current?: string
}) {
  const create = !onVerified
  const [file, f] = useState<File>(),
    [username, setUsername] = useState(current || ''),
    [newUsername, setNewUsername] = useState(''),
    [password, p] = useState(''),
    [confirm, c] = useState('')
  const [restoring, beginRestore] = useState(false)
  const [result, set] = useState<{
    counts: Record<string, number>
    reports: Report[]
    needsAccount: boolean
    expectedRev?: number
    expectedAiRevision?: number
    nameInUse?: boolean
    matched?: 'latest' | 'earlier' | 'untracked'
  }>()
  const originalTaken = result?.nameInUse && newUsername.normalize() === username.normalize()
  const task = useTask()
  function reset() {
    set(undefined)
    beginRestore(false)
    setNewUsername('')
    c('')
    task.fail('')
  }
  return (
    <Dialog
      title={create ? '从备份恢复' : '验证或恢复备份'}
      desc={
        create
          ? '验证后可恢复到新用户，已有用户不受影响。'
          : '先验证文件，当前账本不会改变。验证通过后可选择恢复。'
      }
      close={() => {
        if (!task.pending) close()
      }}
    >
      <form
        className="stack compact"
        onSubmit={task.submit(async () => {
          if (!file) throw Error('请选择备份文件')
          if (result && !restoring) return
          if (result && confirm !== '恢复') throw Error('请输入「恢复」')
          const payload = new Blob([
            JSON.stringify({
              mode: create ? 'new' : 'current',
              expectedRev: result?.expectedRev,
              expectedAiRevision: result?.expectedAiRevision,
              username,
              password,
              newUsername: create && restoring ? newUsername : undefined,
              confirm: result ? confirm : '',
            }) + '\n',
            file,
          ])
          if (!result) {
            set(await api('restore', payload))
            await onVerified?.()
          } else {
            const r = await api<Auth>('restore', payload)
            close()
            await onAuth(r)
          }
        })}
      >
        {result ? (
          <div className="checkSummary">
            <b>{file?.name}</b>
            <br />
            <small className="storagePath">{username || '旧版备份'}</small>
          </div>
        ) : (
          <>
            <Field label="加密备份文件">
              <input
                type="file"
                required
                accept=".wlb,.wlv"
                disabled={task.pending}
                onChange={(e) => {
                  f(e.target.files?.[0])
                  setUsername(current || '')
                  p('')
                  reset()
                }}
              />
            </Field>
            <LoginName
              backup
              label="备份用户名"
              value={username}
              onChange={(value) => {
                setUsername(value)
                reset()
              }}
              disabled={task.pending || !create}
            />
            <Field label="备份密码">
              <input
                required
                disabled={task.pending}
                type="password"
                value={password}
                autoComplete="off"
                onChange={(e) => {
                  p(e.target.value)
                  reset()
                }}
              />
            </Field>
            <small>使用创建副本时的登录密码。若单独设置了备份密码，请输入该密码。</small>
          </>
        )}
        {result && (
          <>
            <Note>
              校验通过，含 {result.counts.position || 0} 个账户，{result.counts.change || 0} 笔重大资产变动，
              {result.counts.card_budget || 0} 条专项预算记录，
              {!!result.counts.crypto_trade && `${result.counts.crypto_trade} 笔 Crypto 投资记录，`}
              {!!result.counts.event && `${result.counts.event} 笔旧版流水，`}
              {result.counts.snapshot || 0} 份报表，
              {!!result.counts.ai_report && `${result.counts.ai_report} 份 AI 分析报告，`}
              {result.counts.evidence || 0} 份附件。
            </Note>
            {result.matched && (
              <p className="small">
                {result.matched === 'latest'
                  ? '最新备份已验证。'
                  : result.matched === 'earlier'
                    ? '已验证较早的副本，最新备份状态不变。'
                    : '文件可读，未匹配当前账本的手动备份记录。'}
              </p>
            )}
            {!!result.reports.length && (
              <details>
                <summary>查看备份中的报表摘要</summary>
                {result.reports.map((r) => (
                  <div className="pair" key={r.id}>
                    <span>
                      {r.on} · {reportBookName(r)} v{r.version}
                    </span>
                    <b>{cash(r.net)}</b>
                  </div>
                ))}
              </details>
            )}
            {restoring && (
              <>
                {create ? (
                  <>
                    <LoginName
                      label="新用户名"
                      value={newUsername}
                      onChange={(value) => {
                        setNewUsername(value)
                        c('')
                        task.fail('')
                      }}
                      disabled={task.pending}
                    />
                    <small>
                      {result.nameInUse && '原用户名已使用，请为副本另取名称。'}
                      新用户用本次备份密码登录。
                    </small>
                  </>
                ) : (
                  <Note warn>将替换「{current}」的整份账本。替换前会自动备份，登录密码和本机设置不变。</Note>
                )}
                <Field label="输入「恢复」继续">
                  <input value={confirm} onChange={(e) => c(e.target.value)} autoComplete="off" />
                </Field>
              </>
            )}
          </>
        )}
        {task.alert}
        {result && !restoring ? (
          <div className="actions">
            <button
              type="button"
              className="link"
              disabled={task.pending}
              onClick={() => {
                setNewUsername(result.needsAccount || result.nameInUse ? '' : username)
                beginRestore(true)
              }}
            >
              {create ? '恢复到新用户' : '继续恢复主数据'}
            </button>
            <button type="button" className="btn primary" onClick={close}>
              完成验证
            </button>
          </div>
        ) : (
          <Actions
            label={result ? '确认恢复' : '仅验证文件'}
            cancel={() => {
              if (!task.pending) close()
            }}
            disabled={
              task.pending ||
              (!!result && (confirm !== '恢复' || (create && (!newUsername || originalTaken))))
            }
          />
        )}
      </form>
    </Dialog>
  )
}
