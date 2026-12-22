import { useEffect, useState } from 'react'
import { Archive, Clock3, Database, FolderOpen, LockKeyhole, UserRound } from 'lucide-react'
import { api, download, errorText } from './api'
import { Actions, Dialog, Field, Panel, Select, Tag, useBook, useTask } from './shared'
import type { State } from './types'

type Storage = NonNullable<State['storage']>
type Target = 'backup' | 'ledger'
const names = { backup: '自动备份位置', ledger: '主数据存储位置' }

const frequencies: Record<Storage['backupFrequency'], string> = {
  rolling: '每日滚动',
  save: '每次保存',
  hourly: '每小时一次',
  daily: '每天一次',
  weekly: '每周一次',
  monthly: '每月一次',
  off: '关闭',
}

function backupLabel(name: string) {
  const types: Record<string, string> = {
    'before-restore': '恢复前',
    'before-move': '迁移前',
    'before-account': '绑定账户前',
    manual: '立即备份',
    export: '导出备份',
    independent: '导出备份',
    daily: '每日滚动',
    save: '保存时备份',
    hourly: '每小时备份',
    once: '每日备份',
    weekly: '每周备份',
    monthly: '每月备份',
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

type Listing = { folder: string; parent: string; entries: string[] }

export function FolderBrowser({
  initial,
  target,
  close,
  select,
}: {
  initial: string
  target: Target
  close: () => void
  select: (folder: string) => void
}) {
  const [path, visit] = useState(initial)
  const [listing, show] = useState<Listing>()
  const [error, fail] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      controller.abort()
      fail('读取超时，请切换磁盘或返回填写路径')
    }, 6000)
    show(undefined)
    fail('')
    api<Listing>('storage/folder', { action: 'browse', target, folder: path }, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) show(result)
      })
      .catch((e) => {
        if (!controller.signal.aborted) fail(errorText(e))
      })
      .finally(() => window.clearTimeout(timer))
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [path, target])
  return (
    <Dialog title="选择文件夹" close={close}>
      <div className="spaced wrap">
        <button className="link" disabled={!path} onClick={() => visit('')}>
          本机磁盘
        </button>
        <button className="link" disabled={!listing?.folder} onClick={() => visit(listing?.parent || '')}>
          上一级
        </button>
      </div>
      <div className="folderPath">{path || '本机磁盘'}</div>
      <div key={path} className="folderEntries">
        {error ? (
          <p role="alert">{error}</p>
        ) : !listing ? (
          <p role="status">正在读取目录…</p>
        ) : listing.entries.length ? (
          listing.entries.map((name) => (
            <button
              key={name}
              onClick={() =>
                visit(
                  listing.folder
                    ? listing.folder.replace(/[\\/]$/, '') +
                        (listing.folder.includes('\\') ? '\\' : '/') +
                        name
                    : name,
                )
              }
            >
              <FolderOpen size={16} />
              {name}
            </button>
          ))
        ) : (
          <p>没有子文件夹</p>
        )}
      </div>
      <div className="actions">
        <button className="btn" onClick={close}>
          返回
        </button>
        <button
          className="btn primary"
          disabled={!listing?.folder}
          onClick={() => listing && select(listing.folder)}
        >
          使用此文件夹
        </button>
      </div>
    </Dialog>
  )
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
  const [browsing, browse] = useState(false)
  const [checking, checkPath] = useState(false)
  async function save() {
    checkPath(true)
    const signal = AbortSignal.timeout(6000)
    try {
      await api('storage/folder', { action: 'check', target, folder: folder.trim() }, signal)
    } catch (error) {
      if (signal.aborted) throw Error('检查目录超时，未更改位置。请检查磁盘连接后重试。')
      throw error
    } finally {
      checkPath(false)
    }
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
    <>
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
            <button type="button" className="btn" disabled={task.pending} onClick={() => browse(true)}>
              <FolderOpen size={15} />
              选择文件夹
            </button>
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
            <Field label="当前登录密码">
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
          {task.pending && (
            <small role="status">
              {checking
                ? '正在检查目录…'
                : ledger
                  ? '正在验证密码、备份并校验新账本…'
                  : '正在写入并校验备份…'}
            </small>
          )}
          <Actions
            label={task.pending ? '处理中…' : ledger ? '确认迁移' : '保存并备份'}
            disabled={
              task.pending || !folder.trim() || folder.trim() === storage[target] || (ledger && !password)
            }
            cancel={dismiss}
          />
        </form>
      </Dialog>
      {browsing && (
        <FolderBrowser
          target={target}
          initial={folder.trim()}
          close={() => browse(false)}
          select={(value) => {
            change(value)
            browse(false)
            task.fail('')
          }}
        />
      )}
    </>
  )
}

export function StoragePanel() {
  const { state, open, msg, reload, switchAccount } = useBook()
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
  async function schedule(frequency: string) {
    const { warning } = await api<{ warning: string }>('storage', { target: 'frequency', frequency })
    await reload()
    msg(warning || '自动备份频率已更新', !!warning)
  }
  async function idle(minutes: string) {
    await api('storage', { target: 'idle', minutes: Number(minutes) })
    await reload()
    msg('空闲 ' + minutes + ' 分钟后自动锁定')
  }
  return (
    <Panel className="storagePanel" title="数据存储与安全">
      <div className="storageRows">
        <div className="storageRow">
          <b>
            <UserRound size={17} />
            登录账户
          </b>
          <span className="storagePath">
            {storage.username}
            <small>备份编号 · {storage.backupTag}</small>
          </span>
          <button
            type="button"
            className="link"
            aria-label="切换登录账户"
            onClick={switchAccount}
            disabled={task.pending}
          >
            切换账户
          </button>
        </div>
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
        <div className="storageRow frequencyRow">
          <b>
            <Clock3 size={17} />
            自动备份
          </b>
          <div className="frequencyChoice">
            <Select
              name="自动备份频率"
              disabled={task.pending}
              value={storage.backupFrequency}
              values={frequencies}
              onChange={(value) => task.run(() => schedule(value))}
            />
            <small>
              {storage.backupFrequency === 'off'
                ? '仍保留重要操作备份'
                : storage.backupFrequency === 'rolling'
                  ? '保存时更新当天副本 · 保留 30 份'
                  : storage.backupFrequency === 'save'
                    ? '每次另存一份 · 保留 30 份'
                    : '解锁期间生效 · 保留 30 份'}
            </small>
          </div>
          <button className="btn smallBtn" disabled={task.pending} onClick={() => task.run(saveCopy)}>
            立即备份
          </button>
        </div>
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
