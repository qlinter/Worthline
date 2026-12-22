import { useState } from 'react'
import { Archive, Database, FolderOpen, LockKeyhole } from 'lucide-react'
import { api, download } from './api'
import { Actions, Dialog, Field, Panel, Select, Tag, useBook, useTask } from './shared'
import type { State } from './types'

type Storage = NonNullable<State['storage']>
type Target = 'backup' | 'ledger'
const names = { backup: '自动备份位置', ledger: '主数据存储位置' }

function backupLabel(name: string) {
  const types: Record<string, string> = {
    'before-restore': '恢复前',
    'before-move': '迁移前',
    manual: '手动备份',
    independent: '独立备份',
    daily: '每日备份',
    report: '月报备份',
    import: '导入前',
    undo: '撤回前',
  }
  const reason = Object.keys(types).find((key) => name.endsWith('-' + key + '.wlb'))
  const when = name.match(/^(\d{4}-\d\d-\d\d)-(\d\d)(\d\d)(\d\d)-/)
  return reason
    ? (when ? when[1] + ' ' + when[2] + ':' + when[3] + ':' + when[4] : name.slice(0, 10)) +
        ' · ' +
        types[reason]
    : name
}

function DirectoryDialog({
  storage,
  target,
  close,
}: {
  storage: Storage
  target: Target
  close: () => void
}) {
  const { reload, msg } = useBook()
  const ledger = target === 'ledger'
  const defaultDir = ledger ? storage.defaultLedger : storage.defaultBackup
  const [folder, change] = useState(storage[target])
  const [password, enter] = useState('')
  const task = useTask()
  const dismiss = () => {
    if (!task.pending) close()
  }
  async function choose() {
    const result = await api<{ folder: string }>('storage/folder', { target, action: 'pick' })
    if (result.folder) change(result.folder)
  }
  async function save() {
    const { warning } = await api<{ warning: string }>('storage', {
      target,
      folder: folder.trim(),
      ...(ledger ? { password } : {}),
    })
    enter('')
    await reload()
    msg(warning || (ledger ? '主数据已迁移，原文件已备份' : '备份位置已更新，加密副本已创建'), !!warning)
    close()
  }
  return (
    <Dialog title={'更改' + names[target]} close={dismiss}>
      <form className="stack compact" onSubmit={task.submit(save)}>
        <Field label={names[target]}>
          <input
            value={folder}
            onChange={(e) => change(e.target.value)}
            required
            autoComplete="off"
            placeholder="输入本机文件夹完整路径"
            disabled={task.pending}
          />
        </Field>
        <div className="row wrap spaced">
          {storage.canBrowse && (
            <button type="button" className="btn" disabled={task.pending} onClick={() => task.run(choose)}>
              <FolderOpen size={15} />
              选择文件夹
            </button>
          )}
          <button
            type="button"
            className="link"
            disabled={task.pending || folder === defaultDir}
            onClick={() => change(defaultDir)}
          >
            恢复默认路径
          </button>
        </div>
        <small>
          {ledger
            ? '迁移前自动备份，校验成功后切换。请使用常连磁盘。'
            : '新备份写入此处，已有备份保留在原位置。'}
        </small>
        {ledger && (
          <Field label="当前解锁口令">
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => enter(e.target.value)}
              disabled={task.pending}
            />
          </Field>
        )}
        {task.alert}
        <Actions
          label={ledger ? '确认迁移' : '保存并备份'}
          disabled={
            task.pending || !folder.trim() || folder.trim() === storage[target] || (ledger && !password)
          }
          cancel={dismiss}
        />
      </form>
    </Dialog>
  )
}

export function StoragePanel() {
  const { state, open, msg, reload } = useBook()
  const [edit, target] = useState<Target>()
  const task = useTask()
  const { storage, backups } = state
  if (!storage)
    return (
      <Panel title="数据存储与安全" action={<Tag>内存演示</Tag>}>
        <small>演示模式下不保存数据或设置。</small>
      </Panel>
    )
  async function saveCopy() {
    await api('backup', { local: true })
    await reload()
    msg('本机备份已创建')
  }
  async function idle(minutes: string) {
    await api('storage', { target: 'idle', minutes: Number(minutes) })
    await reload()
    msg('空闲 ' + minutes + ' 分钟后自动锁定')
  }
  return (
    <Panel
      className="storagePanel"
      title="数据存储与安全"
      action={
        <button className="btn" disabled={task.pending} onClick={() => task.run(saveCopy)}>
          立即本机备份
        </button>
      }
    >
      <div className="storageRows">
        {(['ledger', 'backup'] as const).map((kind) => {
          const Icon = kind === 'backup' ? Archive : Database
          return (
            <div className="storageRow" key={kind}>
              <b>
                <Icon size={17} />
                {names[kind]}
              </b>
              <div className="storagePath">
                {storage[kind]}
                <small>
                  {kind === 'backup'
                    ? backups.length
                      ? '最近备份 · ' + backupLabel(backups[0])
                      : '暂无本机备份'
                    : '已加密 · ' + storage.filename}
                </small>
              </div>
              <div className="row wrap">
                {storage.canOpen && (
                  <button
                    className="link"
                    disabled={task.pending}
                    aria-label={'打开' + names[kind]}
                    onClick={() => task.run(() => api('storage/folder', { target: kind, action: 'open' }))}
                  >
                    打开
                  </button>
                )}
                <button
                  className="link"
                  disabled={task.pending}
                  aria-label={'更改' + names[kind]}
                  onClick={() => target(kind)}
                >
                  更改
                </button>
              </div>
            </div>
          )
        })}
        <div className="storageRow">
          <b>
            <LockKeyhole size={17} />
            空闲自动锁定
          </b>
          <Select
            name="空闲自动锁定"
            disabled={task.pending}
            value={String(storage.minutes)}
            values={Object.fromEntries(storage.choices.map((n) => [n, n + ' 分钟']))}
            onChange={(v) => task.run(() => idle(v))}
          />
          <div className="row">
            <button className="link" onClick={() => open({ type: 'lock' })}>
              立即锁定
            </button>
          </div>
        </div>
      </div>
      {task.alert}
      <details>
        <summary>本机备份记录 · {backups.length}</summary>
        <div className="scrollList">
          {backups.map((name) => (
            <div className="pair" key={name}>
              <span>
                {backupLabel(name)}
                <small>{name}</small>
              </span>
              <button
                className="link"
                disabled={task.pending}
                onClick={() => task.run(() => download('backup', { name }))}
              >
                另存
              </button>
            </div>
          ))}
          {!backups.length && <small>当前目录暂无备份</small>}
        </div>
      </details>
      {edit && <DirectoryDialog target={edit} storage={storage} close={() => target(undefined)} />}
    </Panel>
  )
}
