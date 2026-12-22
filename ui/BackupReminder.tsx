import { ShieldCheck, RotateCcw } from 'lucide-react'
import { Panel, Tag, time, useBook } from './shared'

const age = (days: number | null) => (days === null ? '暂无记录' : !days ? '今天' : days + ' 天前')

export function BackupReminder({ compact = false }: { compact?: boolean }) {
  const { state, open, go } = useBook()
  const b = state.backupStatus
  const action = b.exportDue ? '立即导出' : b.verifyDue ? '验证备份' : '查看备份'
  const status = !b.exported
    ? '尚无导出记录'
    : b.exportDue
      ? '建议更新备份'
      : !b.latestVerified
        ? '最新副本待验证'
        : b.verifyDue
          ? '建议重新验证'
          : '最新副本已验证'
  const badge = <Tag kind={b.exportDue || b.verifyDue ? 'warn' : 'ok'}>{status}</Tag>
  if (compact) {
    return (
      <div className="monthSummary backupBrief">
        <div className="backupInfo">
          <div className="row wrap">
            <b>导出备份</b>
            {badge}
          </div>
          {(b.exported || b.verifyDays !== null) && (
            <small>
              上次导出 {age(b.exportDays)} · 上次验证 {age(b.verifyDays)}
            </small>
          )}
        </div>
        <button
          className="btn smallBtn"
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
    <Panel className="backupReminder" title="导出备份" action={badge}>
      <div className="backupDates">
        <div>
          <small>上次导出</small>
          <strong>{age(b.exportDays)}</strong>
          <small>{time(b.exported)}</small>
        </div>
        <div>
          <small>上次验证</small>
          <strong>{age(b.verifyDays)}</strong>
          <small>{time(b.verified)}</small>
        </div>
      </div>
      <div className="row wrap topSpace">
        <button className="btn primary" onClick={() => open({ type: 'backup' })}>
          <ShieldCheck size={15} />
          导出备份
        </button>
        <button className="btn" onClick={() => open({ type: 'restore' })}>
          <RotateCcw size={15} />
          验证或恢复备份
        </button>
      </div>
    </Panel>
  )
}
