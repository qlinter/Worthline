import { bookName } from './displayLabels'
import { tx } from './i18n'
import { useState } from 'react'
import { ChartNoAxesCombined, Clipboard, History, LoaderCircle, Trash2 } from 'lucide-react'
import { api, ApiError } from './api'
import { AIReport } from './AIReport'
import { providers } from './AISettings'
import { ReportLookup } from './ReportLookup'
import { Dialog, Loading, Note, useBook, useTask } from './shared'
import { useResource } from './useResource'

export const modes = { ratio: '仅比例', amount: '金额与比例' }
export type Mode = keyof typeof modes
type Header = {
  id: string
  scope: string
  scopeName: string
  asOf: string
  months?: number
  created: string
  rev: number
  market: number
  mode: Mode
  provider: keyof typeof providers
  model: string
}
type Archive = { items: Header[]; answer: { id: string; text: string } | null }

function timestamp(r: Header) {
  return r.created.slice(0, 19).replace('T', ' ')
}

function DeleteReport({
  report,
  close,
  refresh,
}: {
  report: Header
  close: () => void
  refresh: () => void
}) {
  const { state, msg } = useBook()
  const task = useTask()
  function cancel() {
    if (!task.pending) close()
  }
  return (
    <Dialog title={tx('删除 AI 分析报告')} close={cancel}>
      <form
        className="stack compact"
        onSubmit={task.submit(async () => {
          try {
            await api('ai/reports/' + report.id + '/delete', { scope: state.current.scope })
            msg(tx('报告已删除'))
          } catch (error) {
            if (!(error instanceof ApiError && error.status === 404)) throw error
            msg(tx('该报告已在其他窗口删除'))
          }
          refresh()
        })}
      >
        <strong>
          {bookName(report.scope, report.scopeName)} · {timestamp(report)} · {tx(modes[report.mode])}
        </strong>
        <p>{tx('只删除这份报告。账户、月报和已导出的备份不受影响。')}</p>
        {task.alert}
        <div className="actions">
          <button type="button" className="btn" onClick={cancel} disabled={task.pending}>
            {tx('取消')}
          </button>
          <button type="submit" className="btn danger" disabled={task.pending}>
            {tx('确认删除')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

function SavedReport({ report, text }: { report: Header; text: string }) {
  const { state } = useBook()
  const retired = report.scope !== state.current.scope
  const changed =
    report.rev !== state.rev || report.asOf !== state.current.on || report.market !== state.market.revision
  return (
    <>
      <div className="aiResultMeta">
        <span className="aiMode">{tx(modes[report.mode])}</span>
        <span>
          {bookName(report.scope, report.scopeName)} {tx('· 截至')} {report.asOf}
          {report.months !== undefined &&
            (report.months ? tx(' · {0} 份月报', report.months) : tx(' · 不含月报'))}
        </span>
        <span>
          {tx(providers[report.provider])} · {report.model}
        </span>
      </div>
      {retired ? (
        <>
          <Note>{tx('原账本已删除，仅显示生成时的报告。')}</Note>
          <AIReport text={text} />
        </>
      ) : (
        <>
          {changed && <Note>{tx('账本或行情已更新。定位明细已刷新，分析正文仍为生成时的结果。')}</Note>}
          <ReportLookup showAmount={report.mode === 'amount'} months={report.months}>
            {(link) => <AIReport text={text} link={link} />}
          </ReportLookup>
        </>
      )}
      <small className="aiFootnote">{tx('AI 可能出错，请核对原始记录。')}</small>
    </>
  )
}

export function AIHistory({
  sending,
  unsaved,
  dismiss,
}: {
  sending: boolean
  unsaved: string
  dismiss: () => void
}) {
  const { state, msg } = useBook()
  const { scope } = state.current
  const [selected, select] = useState('')
  const [removing, remove] = useState<Header>()
  const [revision, bump] = useState(0)
  const query = new URLSearchParams({ scope, selected })
  const { data, error } = useResource<Archive>('ai/reports?' + query, state.aiRevision + ':' + revision)
  const answer = data?.answer
  const latest = data?.items.find((r) => r.scope === scope)
  const current = data?.items.find((r) => r.id === answer?.id)
  const text = unsaved || answer?.text
  function refresh() {
    remove(undefined)
    select('')
    bump((n) => n + 1)
  }
  async function copy() {
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      msg(tx('已复制分析结果'))
    } catch {
      msg(tx('复制失败，请选中文字复制'), true)
    }
  }
  if (sending)
    return (
      <div className="aiEmpty">
        <LoaderCircle size={22} className="spin" />
        {tx('正在生成分析，完成后自动保存。')}
      </div>
    )
  return (
    <>
      <div className="panelHead">
        <h2>{tx('分析结果')}</h2>
        {text && (
          <div className="row aiReportActions">
            <button className="link" onClick={copy}>
              <Clipboard size={14} />
              {tx('复制结果')}
            </button>
            {unsaved ? (
              <button className="link" onClick={dismiss}>
                {tx('关闭临时结果')}
              </button>
            ) : (
              <button className="link negative" onClick={() => remove(current)}>
                <Trash2 size={14} />
                {tx('删除报告')}
              </button>
            )}
          </div>
        )}
      </div>
      {unsaved ? (
        <>
          <Note warn>{tx('报告已生成，但未能写入账本。离开本页前请复制结果，并检查主数据文件。')}</Note>
          <AIReport text={unsaved} />
        </>
      ) : error ? (
        <Note warn>
          {error}{' '}
          <button className="link" onClick={refresh}>
            {tx('重新读取')}
          </button>
        </Note>
      ) : !data ? (
        <Loading />
      ) : (
        <>
          {!!data.items.length && (
            <label className="aiHistory">
              <span>
                <History size={15} />
                {tx('历史报告 ·')} {data.items.length}
              </span>
              <select
                aria-label={tx('历史报告')}
                value={current?.id || ''}
                onChange={(e) => select(e.target.value)}
              >
                {!current && <option value="">{tx('选择报告')}</option>}
                {data.items.map((r, i) => (
                  <option key={r.id} value={r.id}>
                    {r.scope !== scope ? tx('已删除账本 · {0} · ', bookName(r.scope, r.scopeName)) : ''}
                    {timestamp(r)} · {tx(modes[r.mode])}
                    {r === latest ? tx(' · 最新') : ''}
                    {data.items[i - 1]?.created === r.created ? tx(' · 较早生成') : ''}
                  </option>
                ))}
              </select>
            </label>
          )}
          {current && answer ? (
            <SavedReport key={current.id} report={current} text={answer.text} />
          ) : (
            <div className="aiEmpty">
              <ChartNoAxesCombined aria-hidden size={23} />
              <span>{tx('当前账本暂无报告。生成后自动加密保存。')}</span>
            </div>
          )}
        </>
      )}
      {removing && <DeleteReport report={removing} close={() => remove(undefined)} refresh={refresh} />}
    </>
  )
}
