import { Dialog, Note } from './shared'
import { modes, type Mode } from './AIHistory'
import { providers, type Settings } from './AISettings'

export type Preview = {
  previewId: string
  instructions: string
  summary: Record<string, unknown> & {
    单位: string
    当前估值: Record<string, string>
    已确认月报: { 日期: string }[]
  }
}

export type PendingAnalysis = Preview & {
  request: {
    requestId: string
    provider: Settings['active']
    version: string
    mode: Mode
    scope: string
    rev: number
    on: string
    market: number
    months: number
  }
}

function Fields({ values }: { values: Record<string, unknown> }) {
  return (
    <div className="aiPreviewFields">
      {Object.entries(values).map(([label, value]) => {
        if (value !== null && typeof value === 'object') {
          const entries = Object.entries(value)
          if (!entries.length)
            return (
              <div key={label}>
                {label}
                <span>无</span>
              </div>
            )
          return (
            <details key={label}>
              <summary>{label}</summary>
              <Fields values={value as Record<string, unknown>} />
            </details>
          )
        }
        return (
          <div key={label}>
            <span>{label}</span>
            <b>{typeof value === 'boolean' ? (value ? '是' : '否') : String(value ?? '不适用')}</b>
          </div>
        )
      })}
    </div>
  )
}

export function AIPreview({
  data,
  scope,
  settings,
  stale,
  cancel,
  confirm,
}: {
  data: PendingAnalysis
  scope: string
  settings: Settings
  stale: boolean
  cancel: () => void
  confirm: () => void
}) {
  const { request, summary, instructions } = data
  const recipient = settings.providers[request.provider]
  const { 单位: unit, 当前估值: metrics, 已确认月报: reports, ...rest } = summary
  return (
    <Dialog title="发送前预览" desc={scope + ' · ' + request.on} close={cancel}>
      <div className="stack compact aiPreview">
        <div>
          <b>
            {providers[request.provider]} · {recipient.model}
          </b>
          <small>{recipient.url}</small>
        </div>
        <div className="aiPreviewSummary">
          <b>
            {modes[request.mode]} · {reports.length ? reports.length + ' 份月报' : '不含月报'}
          </b>
          <small>{unit}</small>
          <Fields values={metrics} />
        </div>
        <details>
          <summary>资产结构、现金安排与其他指标</summary>
          <Fields values={rest} />
        </details>
        {!!reports.length && (
          <details>
            <summary>
              已确认月报 · {reports[0].日期} 至 {reports[reports.length - 1].日期}
            </summary>
            <Fields values={Object.fromEntries(reports.map((entry) => [entry.日期, entry]))} />
          </details>
        )}
        <details>
          <summary>分析指令</summary>
          <small>{instructions}</small>
        </details>
        {stale ? (
          <Note warn>账本或行情已更新，请返回重新预览。</Note>
        ) : (
          <small>尚未发送。确认后仅向上述服务发送一次，服务商可能收费。</small>
        )}
        <div className="actions">
          <button type="button" className="btn" onClick={cancel}>
            取消
          </button>
          <button type="button" className="btn primary" disabled={stale} onClick={confirm}>
            确认发送
          </button>
        </div>
      </div>
    </Dialog>
  )
}
