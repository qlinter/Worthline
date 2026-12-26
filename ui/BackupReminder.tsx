import { ShieldCheck, RotateCcw } from 'lucide-react'
import { BackupSettings } from './StoragePanel'
import { download } from './api'
import { desktop } from './desktop'
import { Panel, Tag, time, useBook, useTask } from './shared'

const age = (days: number | null) => (days === null ? '暂无记录' : !days ? '今天' : days + ' 天前')

function backupLabel(name: string) {
  const types: Record<string, string> = {
    'before-restore': '恢复前',
    'before-move': '迁移前',
    'before-account': '绑定用户前',
    'before-delete': '删除账户前',
    'before-history': '删除核对记录前',
    'before-crypto': '删除投资记录前',
    folder: '更改位置',
    manual: '手动备份',
    export: '手动备份',
    independent: '手动备份',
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

function BackupFiles() {
  const { state } = useBook()
  const task = useTask()
  return (
    <details className="backupFiles">
      <summary>
        备份文件夹中的副本 · {state.backups.length}
        {state.backups.length === 60 ? '（最近 60 份）' : ''}
      </summary>
      <div className="scrollList">
        {state.backups.map((name) => (
          <div className="pair" key={name}>
            <span>
              {backupLabel(name)}
              <small>{name}</small>
            </span>
            <button
              className="link"
              type="button"
              disabled={task.pending}
              onClick={() => task.run(() => download('backup', { name }))}
            >
              另存
            </button>
          </div>
        ))}
        {!state.backups.length && <small>当前文件夹暂无备份</small>}
      </div>
      {task.alert}
    </details>
  )
}

export function BackupReminder() {
  const { state, open } = useBook()
  const b = state.backupStatus
  const status = !b.exported
    ? '尚无手动备份记录'
    : b.exportDue
      ? '建议更新备份'
      : !b.latestVerified
        ? '最新副本待验证'
        : b.verifyDue
          ? '建议重新验证'
          : '最新副本已验证'
  const verify = b.verifyDue && !b.exportDue
  const hint = !b.exported
    ? '手动副本可另存到其他设备，自动备份设置见下方。'
    : b.exportDue
      ? '手动副本已满 ' + b.interval + ' 天，建议另存一份新副本。'
      : verify
        ? '请验证这份文件能否打开。仅验证不会替换账本。'
        : '验证通过。请将副本与主数据分开保管。'
  return (
    <Panel className="backupReminder" title="备份与恢复">
      <div className="manualCopy">
        <div className="backupDates">
          <div className="row wrap">
            <b>手动备份</b>
            <Tag kind={b.exportDue || b.verifyDue ? 'warn' : 'ok'}>{status}</Tag>
          </div>
          {b.exported && (
            <small>
              {age(b.exportDays)}生成 · {time(b.exported)}
              {b.verified && !b.verifiedEarlier && ' · 验证于 ' + time(b.verified)}
            </small>
          )}
          <p>{hint}</p>
          {b.filename && (
            <small className="storagePath">
              {b.destination === 'download'
                ? desktop
                  ? '生成的文件'
                  : '浏览器下载'
                : state.backups.includes(b.filename)
                  ? '备份文件夹'
                  : '文件名'}{' '}
              · {b.filename}
            </small>
          )}
        </div>
        <div className="backupActions">
          <button className={verify ? 'btn' : 'btn primary'} onClick={() => open({ type: 'backup' })}>
            <ShieldCheck size={15} />
            创建备份
          </button>
          <button className={verify ? 'btn primary' : 'btn'} onClick={() => open({ type: 'restore' })}>
            <RotateCcw size={15} />
            验证或恢复备份
          </button>
        </div>
      </div>
      {state.storage && (
        <BackupSettings
          storage={state.storage}
          recent={
            state.backups.length ? '文件夹最新副本 · ' + backupLabel(state.backups[0]) : '当前文件夹暂无备份'
          }
        />
      )}
      <BackupFiles />
    </Panel>
  )
}
