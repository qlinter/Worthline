import { ShieldCheck, RotateCcw } from 'lucide-react'
import { Panel, Tag, time, useBook } from './shared'

const age = (days: number | null) => (days === null ? '暂无记录' : !days ? '今天' : days + ' 天前')

export function BackupReminder({ compact = false }: { compact?: boolean }) {
  const { state, open, go } = useBook()
  const b = state.backupStatus
  const action = b.exportDue ? '导出备份' : b.verifyDue ? '验证备份' : '查看备份'
  const status = !b.exported
    ? '尚无导出记录'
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
            <b>独立备份</b>
            <Tag kind={b.exportDue || b.verifyDue ? 'warn' : 'ok'}>{status}</Tag>
          </div>
          <small>
            上次生成 {age(b.exportDays)} · 上次验证 {age(b.verifyDays)}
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
      title="独立备份"
      action={<Tag kind={b.exportDue || b.verifyDue ? 'warn' : 'ok'}>{status}</Tag>}
    >
      <div className="backupDates">
        <div>
          <small>上次生成独立备份</small>
          <strong>{age(b.exportDays)}</strong>
          <small>{time(b.exported)}</small>
        </div>
        <div>
          <small>上次成功验证</small>
          <strong>{age(b.verifyDays)}</strong>
          <small>{time(b.verified)}</small>
        </div>
      </div>
      <p className="small">
        每 {b.interval} 天提醒。本机备份不计入。请将 .wlb 文件另存到其他设备并验证，生成记录不能确认下载成功。
      </p>
      <div className="row wrap topSpace">
        <button className="btn primary" onClick={() => open({ type: 'backup' })}>
          <ShieldCheck size={15} />
          创建备份
        </button>
        <button className="btn" onClick={() => open({ type: 'restore' })}>
          <RotateCcw size={15} />
          验证或恢复备份
        </button>
      </div>
    </Panel>
  )
}
