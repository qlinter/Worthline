import { tx } from './i18n'
import type { Scenario } from './types'
import { Dialog, Note } from './shared'
import { modes, type Mode } from './AIHistory'
import { providers, type Settings } from './AISettings'

export type Preview = {
  previewId: string
  instructions: string
  summary: Record<string, unknown>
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
    extended?: boolean
    language: 'zh' | 'en'
    scenario?: Scenario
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
                <span>{tx('无')}</span>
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
            <b>
              {typeof value === 'boolean' ? (value ? tx('是') : tx('否')) : String(value ?? tx('不适用'))}
            </b>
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
  // Match the keys that were previewed, even if the app language changes in another tab.
  const en = request.language === 'en'
  const {
    [en ? 'Units' : '单位']: unit,
    [en ? 'Current valuation' : '当前估值']: metrics,
    [en ? 'Confirmed reports' : '已确认月报']: series,
    [en ? 'Structure and risk' : '结构与风险']: risk,
    [en ? 'Scenario (hypothetical)' : '情景模拟（假设）']: simulation,
    ...rest
  } = summary
  const reports = series as Record<string, unknown>[]
  const dateOf = (entry: Record<string, unknown>) => String(entry[en ? 'Date' : '日期'])
  return (
    <Dialog title={tx('发送前预览')} desc={scope + ' · ' + request.on} close={cancel}>
      <div className="stack compact aiPreview">
        <div>
          <b>
            {tx(providers[request.provider])} · {recipient.model}
          </b>
          <small>{recipient.url}</small>
        </div>
        <div className="aiPreviewSummary">
          <b>
            {tx(modes[request.mode])} · {reports.length ? tx('{0} 份月报', reports.length) : tx('不含月报')}
          </b>
          <small>{String(unit)}</small>
          <Fields values={metrics as Record<string, unknown>} />
        </div>
        <details>
          <summary>{tx('资产结构、现金安排与其他指标')}</summary>
          <Fields values={rest} />
        </details>
        {request.extended && (
          <details>
            <summary>{tx('结构与风险')}</summary>
            <Fields values={risk as Record<string, unknown>} />
          </details>
        )}
        {request.scenario && (
          <details open>
            <summary>{tx('情景模拟（假设）')}</summary>
            <Fields values={simulation as Record<string, unknown>} />
          </details>
        )}
        {!!reports.length && (
          <details>
            <summary>
              {tx('已确认月报 ·')} {dateOf(reports[0])} {tx('至')} {dateOf(reports[reports.length - 1])}
            </summary>
            <Fields values={Object.fromEntries(reports.map((entry) => [dateOf(entry), entry]))} />
          </details>
        )}
        <details>
          <summary>{tx('分析指令')}</summary>
          <small>{instructions}</small>
        </details>
        {stale ? (
          <Note warn>{tx('账本或行情已更新，请返回重新预览。')}</Note>
        ) : (
          <small>{tx('尚未发送。确认后仅向上述服务发送一次，服务商可能收费。')}</small>
        )}
        <div className="actions">
          <button type="button" className="btn" onClick={cancel}>
            {tx('取消')}
          </button>
          <button type="button" className="btn primary" disabled={stale} onClick={confirm}>
            {tx('确认发送')}
          </button>
        </div>
      </div>
    </Dialog>
  )
}
