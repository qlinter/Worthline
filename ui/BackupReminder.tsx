import { ShieldCheck, RotateCcw } from 'lucide-react'
import { download } from './api'
import { Panel, Tag, time, useBook, useTask } from './shared'

const age = (days: number | null) => (days === null ? '暂无记录' : !days ? '今天' : days + ' 天前')

function backupLabel(name: string) {
  const types: Record<string, string> = {
    'before-restore': '恢复前',
    'before-move': '迁移前',
    manual: '手动备份',
    independent: '手动备份',
    folder: '更改位置',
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

function BackupFiles() {
  const { state } = useBook()
  const task = useTask()
  return (
    <details className="backupFiles">
      <summary>文件夹内的备份 · {state.backups.length}</summary>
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

export function BackupReminder({ compact = false }: { compact?: boolean }) {
  const { state, open, go } = useBook()
  const b = state.backupStatus
  const lastCheck = b.verifiedEarlier ? '上次验证（较早副本）' : '上次验证'
  const action = b.exportDue ? '创建备份' : b.verifyDue ? '验证备份' : '查看备份'
  const status = !b.exported
    ? '尚无手动备份记录'
    : b.exportDue
      ? '建议更新备份'
      : !b.latestVerified
        ? '最新副本待验证'
        : b.verifyDue
          ? '建议重新验证'
          : '最新副本已验证'
  if (compact) {
    return (
      <div className="monthSummary backupBrief">
        <div className="grow">
          <div className="row wrap">
            <b>账本备份</b>
            <Tag kind={b.exportDue || b.verifyDue ? 'warn' : 'ok'}>{status}</Tag>
          </div>
          <small>
            上次手动备份 {age(b.exportDays)} · {lastCheck} {age(b.verifyDays)}
          </small>
        </div>
        <button
          className="link"
          onClick={() =>
            b.exportDue ? open({ type: 'backup' }) : b.verifyDue ? open({ type: 'restore' }) : go('data')
          }
        >
          {action}
        </button>
      </div>
    )
  }

  return (
    <Panel
      className="backupReminder"
      title="备份与恢复"
      action={<Tag kind={b.exportDue || b.verifyDue ? 'warn' : 'ok'}>{status}</Tag>}
    >
      <div className="backupDates">
        <div>
          <small>上次手动备份</small>
          <strong>{age(b.exportDays)}</strong>
          <small>{time(b.exported)}</small>
        </div>
        <div>
          <small>{lastCheck}</small>
          <strong>{age(b.verifyDays)}</strong>
          <small>{time(b.verified)}</small>
        </div>
      </div>
      <div className="row wrap backupActions">
        {b.filename && (
          <small className="grow storagePath">
            {b.destination === 'download' ? '浏览器下载' : '备份文件夹'} · {b.filename}
          </small>
        )}
        <button className="btn primary" onClick={() => open({ type: 'backup' })}>
          <ShieldCheck size={15} />
          创建备份
        </button>
        <button className="btn" onClick={() => open({ type: 'restore' })}>
          <RotateCcw size={15} />
          验证或恢复备份
        </button>
      </div>
      <BackupFiles />
    </Panel>
  )
}
