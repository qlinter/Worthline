import { useEffect, useRef, useState } from 'react'
import { Clock3, History, LoaderCircle, PieChart, Settings2, ShieldCheck, Sparkles } from 'lucide-react'
import { api, ApiError } from './api'
import { AIHistory, modes, type Mode } from './AIHistory'
import { providers, ServiceDialog, type Settings } from './AISettings'
import { Module, PageLayout } from './PageLayout'
import { Loading, Note, Panel, useBook, useTask } from './shared'
import { useResource } from './useResource'

type AnalysisReply = { text: string; unsaved?: boolean }

export function AIAnalysis() {
  const { data, error } = useResource<Settings>('ai/settings')
  const [sending, send] = useState(false)
  const [generation, setGeneration] = useState({ number: 0, unsaved: '' })
  const output = useRef<HTMLElement>(null)
  useEffect(() => {
    if (sending) output.current?.scrollIntoView({ block: 'nearest' })
  }, [sending])
  useEffect(() => {
    if (generation.number) output.current?.scrollIntoView({ block: 'start' })
  }, [generation.number])
  return (
    <PageLayout page="ai">
      <Module id="analysis" label="综合分析">
        {error ? (
          <Note warn>{error}</Note>
        ) : data ? (
          <AnalysisForm
            initial={data}
            sending={sending}
            send={send}
            generated={(reply) =>
              setGeneration((g) => ({ number: g.number + 1, unsaved: reply.unsaved ? reply.text : '' }))
            }
          />
        ) : (
          <Loading />
        )}
      </Module>
      <Module id="answer" label="分析结果">
        <section ref={output} className="panel aiOutput" aria-live="polite" aria-busy={sending}>
          <AIHistory
            key={generation.number}
            sending={sending}
            unsaved={generation.unsaved}
            dismiss={() => setGeneration((g) => ({ ...g, unsaved: '' }))}
          />
        </section>
      </Module>
    </PageLayout>
  )
}

function AnalysisForm({
  initial,
  sending,
  send,
  generated,
}: {
  initial: Settings
  sending: boolean
  send: (value: boolean) => void
  generated: (reply: AnalysisReply) => void
}) {
  const { state, go } = useBook()
  const [settings, setSettings] = useState(initial)
  const [editing, edit] = useState(false)
  const [justSaved, showSaved] = useState(false)
  const [mode, setMode] = useState<Mode>('ratio')
  const task = useTask()
  const active = settings.providers[settings.active]
  const view = state.current
  const scope = state.bookNames[view.scope]
  const service = providers[settings.active] + ' · ' + active.model
  const months = state.reports.filter((r) => r.scope === view.scope && r.kind === 'month' && r.current).length
  // The rounded overview can display zero for a real, fractional holding.
  const hasValue = (sign: number) => view.lines.some((p) => p.sign === sign && p.cny && Number(p.cny) !== 0)
  const hasAssets = hasValue(1)
  const blocked = state.demo
    ? '演示账本不发送数据，登录正式用户后可生成分析。'
    : settings.reset
      ? '原配置无法读取，请重新配置 AI 设置。'
      : !active.ready
        ? '请先在「AI 设置」中配置服务和模型。'
        : !view.count
          ? '这个账本还没有账户。'
          : view.missing.length
            ? '请先补齐报价，避免漏算资产。'
            : mode === 'ratio' && !hasAssets && !hasValue(-1)
              ? '资产和负债均为零，请切换到金额与比例。'
              : ''
  const failure = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (task.error) failure.current?.scrollIntoView({ block: 'center' })
  }, [task.error])

  function configure() {
    void task.run(async () => {
      setSettings(await api<Settings>('ai/settings'))
      showSaved(false)
      edit(true)
    })
  }
  function generate() {
    if (blocked) return
    void task.run(async () => {
      showSaved(false)
      send(true)
      try {
        const reply = await api<AnalysisReply>('ai/analyze', {
          requestId: crypto.randomUUID(),
          provider: settings.active,
          version: settings.version,
          mode,
          scope: view.scope,
          rev: state.rev,
          on: view.on,
          market: state.market.revision,
        })
        generated(reply)
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) setSettings(await api<Settings>('ai/settings'))
        throw e
      } finally {
        send(false)
      }
    })
  }
  return (
    <>
      <Panel
        className="aiComposer"
        title="综合分析"
        action={
          <button className="btn" disabled={task.pending} onClick={configure}>
            <Settings2 size={16} />
            AI 设置
          </button>
        }
      >
        <div className="aiCoverage">
          <div>
            <PieChart aria-hidden />
            <span>
              <b>资产体检</b>
              <small>资产结构、负债与集中度</small>
            </span>
          </div>
          <div>
            <Clock3 aria-hidden />
            <span>
              <b>现金安排</b>
              <small>{view.scope === 'edu' ? '划拨资金不计入自由现金' : '30 天与 90 天收支和缺口'}</small>
            </span>
          </div>
          <div>
            <History aria-hidden />
            <span>
              <b>月报复盘</b>
              <small>{months ? '最近 ' + Math.min(months, 12) + ' 份已确认月报' : '暂无已确认月报'}</small>
            </span>
          </div>
        </div>
        <div className="aiOptions">
          <div className="aiTarget">
            <strong>
              {scope} · {view.on}
            </strong>
            {justSaved && (
              <span role="status" className="aiMode">
                设置已保存
              </span>
            )}
            {active.ready && (
              <small>
                {service}
                {settings.active === 'custom' && ' · ' + active.url}
              </small>
            )}
          </div>
          <div className="aiChooser" role="group" aria-label="发送数据范围">
            {(Object.keys(modes) as Mode[]).map((key) => (
              <button
                key={key}
                aria-pressed={mode === key}
                disabled={task.pending}
                onClick={() => {
                  setMode(key)
                  task.fail('')
                }}
              >
                {modes[key]}
              </button>
            ))}
          </div>
        </div>
        {blocked && (
          <Note warn={!state.demo}>
            {blocked}
            {active.ready && !!view.missing.length && (
              <button className="link" onClick={() => go('markets')}>
                查看行情
              </button>
            )}
          </Note>
        )}
        {task.error && (
          <div className="aiFailure" ref={failure}>
            {task.alert}
          </div>
        )}
        <div className="aiBar">
          <div className="aiHint" id="ai-disclosure">
            <ShieldCheck size={17} aria-hidden />
            <span>
              {mode === 'ratio'
                ? '按当前' +
                  (hasAssets || !hasValue(-1) ? '总资产' : '总负债') +
                  '为 100 折算，不发送原金额。'
                : '将发送人民币汇总金额和比例。'}
              <br />
              仅向所选服务发送汇总，不含账户名、机构名和凭证。服务商可能收费。
            </span>
          </div>
          <button
            className="btn primary"
            disabled={task.pending || !!blocked}
            onClick={generate}
            aria-describedby="ai-disclosure"
          >
            {sending ? <LoaderCircle className="spin" size={17} /> : <Sparkles size={17} />}
            {sending ? '正在分析' : '生成分析'}
          </button>
        </div>
      </Panel>
      {editing && (
        <ServiceDialog
          settings={settings}
          close={() => edit(false)}
          saved={(s) => {
            setSettings(s)
            edit(false)
            showSaved(true)
          }}
        />
      )}
    </>
  )
}
