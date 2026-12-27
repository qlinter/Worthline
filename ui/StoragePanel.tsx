import { systemLabels } from './displayLabels'
import { tx } from './i18n'
import { useEffect, useState } from 'react'
import { Archive, Clock3, Database, FolderOpen, LockKeyhole, UserRound } from 'lucide-react'
import { api, errorText } from './api'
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
      fail(tx('读取超时，请切换磁盘或返回填写路径'))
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
    <Dialog title={tx('选择文件夹')} close={close}>
      <div className="spaced wrap">
        <button className="link" disabled={!path} onClick={() => visit('')}>
          {tx('本机磁盘')}
        </button>
        <button className="link" disabled={!listing?.folder} onClick={() => visit(listing?.parent || '')}>
          {tx('上一级')}
        </button>
      </div>
      <div className="folderPath">{path || tx('本机磁盘')}</div>
      <div key={path} className="folderEntries">
        {error ? (
          <p role="alert">{error}</p>
        ) : !listing ? (
          <p role="status">{tx('正在读取目录…')}</p>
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
          <p>{tx('没有子文件夹')}</p>
        )}
      </div>
      <div className="actions">
        <button className="btn" onClick={close}>
          {tx('返回')}
        </button>
        <button
          className="btn primary"
          disabled={!listing?.folder}
          onClick={() => listing && select(listing.folder)}
        >
          {tx('使用此文件夹')}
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
      if (signal.aborted) throw Error(tx('检查目录超时，未更改位置。请检查磁盘连接后重试。'))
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
    msg(
      warning || (ledger ? tx('主数据已迁移，原文件已备份') : tx('备份位置已更新，加密副本已创建')),
      !!warning,
    )
    close()
  }
  return (
    <>
      <Dialog title={tx('更改{0}', tx(names[target]))} close={dismiss}>
        <form className="stack compact" onSubmit={task.submit(save)}>
          <Field label={tx(names[target])}>
            <input
              value={folder}
              onChange={(e) => change(e.target.value)}
              required
              autoComplete="off"
              placeholder={tx('输入本机文件夹完整路径')}
              disabled={task.pending}
            />
          </Field>
          <div className="row wrap spaced">
            <button type="button" className="btn" disabled={task.pending} onClick={() => browse(true)}>
              <FolderOpen size={15} />
              {tx('选择文件夹')}
            </button>
            <button
              type="button"
              className="link"
              disabled={task.pending || folder === defaultDir}
              onClick={() => change(defaultDir)}
            >
              {tx('恢复默认路径')}
            </button>
          </div>
          <small>
            {ledger
              ? tx('迁移前自动备份，校验成功后切换。请使用常连磁盘。')
              : tx('新备份写入此处，已有备份保留在原位置。')}
          </small>
          {ledger && (
            <Field label={tx('当前登录密码')}>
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
                ? tx('正在检查目录…')
                : ledger
                  ? tx('正在验证密码、备份并校验新账本…')
                  : tx('正在写入并校验备份…')}
            </small>
          )}
          <Actions
            label={task.pending ? tx('处理中…') : ledger ? tx('确认迁移') : tx('保存并备份')}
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

function StorageLocation({ kind, storage, hint }: { kind: Target; storage: Storage; hint: string }) {
  const [editing, edit] = useState(false)
  const task = useTask()
  const Icon = kind === 'backup' ? Archive : Database
  return (
    <>
      <div className="storageRow">
        <b>
          <Icon size={17} />
          {tx(names[kind])}
        </b>
        <div className="storagePath">
          {storage[kind]}
          <small>{hint}</small>
        </div>
        <div className="row wrap">
          {storage.canOpen && (
            <button
              className="link"
              disabled={task.pending}
              aria-label={tx('打开{0}', tx(names[kind]))}
              onClick={() => task.run(() => api('storage/folder', { target: kind, action: 'open' }))}
            >
              {tx('打开')}
            </button>
          )}
          <button
            className="link"
            disabled={task.pending}
            aria-label={tx('更改{0}', tx(names[kind]))}
            onClick={() => edit(true)}
          >
            {tx('更改')}
          </button>
        </div>
      </div>
      {task.alert}
      {editing && <DirectoryDialog target={kind} storage={storage} close={() => edit(false)} />}
    </>
  )
}

export function BackupSettings({ storage, recent }: { storage: Storage; recent: string }) {
  const { reload, msg } = useBook()
  const task = useTask()
  async function schedule(frequency: string) {
    const { warning } = await api<{ warning: string }>('storage', { target: 'frequency', frequency })
    await reload()
    msg(warning || tx('自动备份频率已更新'), !!warning)
  }
  return (
    <div className="storageRows backupSettings">
      <div className="storageRow frequencyRow">
        <b>
          <Clock3 size={17} />
          {tx('自动备份')}
        </b>
        <div className="frequencyChoice">
          <Select
            name={tx('自动备份频率')}
            disabled={task.pending}
            value={storage.backupFrequency}
            values={systemLabels(frequencies)}
            onChange={(value) => task.run(() => schedule(value))}
          />
          <small>
            {storage.backupFrequency === 'off'
              ? tx('仍保留重要操作备份')
              : storage.backupFrequency === 'rolling'
                ? tx('保存时更新当天副本 · 保留 30 份')
                : storage.backupFrequency === 'save'
                  ? tx('每次另存一份 · 保留 30 份')
                  : tx('登录期间生效 · 保留 30 份')}
          </small>
        </div>
      </div>
      <StorageLocation kind="backup" storage={storage} hint={recent} />
      {task.alert}
    </div>
  )
}

export function StoragePanel() {
  const { state, open, msg, reload, lockUser } = useBook()
  const task = useTask()
  const { storage } = state
  if (!storage)
    return (
      <Panel title={tx('数据存储与安全')} action={<Tag>{tx('内存演示')}</Tag>}>
        <small>{tx('演示模式下不保存数据或设置。')}</small>
      </Panel>
    )
  async function idle(minutes: string) {
    await api('storage', { target: 'idle', minutes: Number(minutes) })
    await reload()
    msg(tx('空闲 {0} 分钟后自动锁定', minutes))
  }
  return (
    <Panel className="storagePanel" title={tx('数据存储与安全')}>
      <div className="storageRows">
        <div className="storageRow">
          <b>
            <UserRound size={17} />
            {tx('登录用户')}
          </b>
          <span className="storagePath">
            {storage.username}
            <small>
              {tx('备份编号 ·')} {storage.backupTag}
            </small>
          </span>
          <button
            type="button"
            className="link"
            aria-label={tx('切换登录用户')}
            onClick={lockUser}
            disabled={task.pending}
          >
            {tx('切换用户')}
          </button>
        </div>
        <StorageLocation kind="ledger" storage={storage} hint={tx('已加密 · {0}', storage.filename)} />
        <div className="storageRow">
          <b>
            <LockKeyhole size={17} />
            {tx('空闲自动锁定')}
          </b>
          <Select
            name={tx('空闲自动锁定')}
            disabled={task.pending}
            value={String(storage.minutes)}
            values={Object.fromEntries(storage.choices.map((n) => [n, tx('{0} 分钟', n)]))}
            onChange={(v) => task.run(() => idle(v))}
          />
          <div className="row">
            <button className="link" onClick={() => open({ type: 'lock' })}>
              {tx('立即锁定')}
            </button>
          </div>
        </div>
      </div>
      {task.alert}
    </Panel>
  )
}
