import { useEffect, useRef, useState } from 'react'
import {
  ChartNoAxesCombined,
  Check,
  ChevronRight,
  Clipboard,
  Clock3,
  FileSearch,
  History,
  LoaderCircle,
  PieChart,
  Send,
  Settings2,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import { api, ApiError } from './api'
import { providers, ServiceDialog, type Provider, type Settings } from './AISettings'
import { Module, PageLayout } from './PageLayout'
import { Dialog, Loading, Note, Panel, useBook, useTask } from './shared'
import { useResource } from './useResource'

const topics = {
  overview: { label: '资产体检', description: '看看资产结构与可用性', icon: PieChart },
  cash: { label: '现金安排', description: '核对 30 / 90 天现金缺口', icon: Clock3 },
  history: { label: '月报复盘', description: '比较最近 6 份已确认月报', icon: History },
}
type Topic = keyof typeof topics
const modes = { ratio: '仅比例', amount: '人民币金额' }
type Mode = keyof typeof modes
type Figures = Record<string, string | boolean>
type Disclosure = {
  focus: string
  question: string
  summary: {
    单位: string
    当前估值日期: string
    使用延迟报价: boolean
    当前估值: Figures
    按流动性分组的资产?: Figures
    未来30天?: Figures
    未来90天?: Figures
    已确认月报?: Figures[]
  }
}
type Preview = {
  display: Disclosure | null
  ticket: string
  provider: Provider
  url: string
  blocked: string
  body: { model: string; instructions?: string; input?: string; messages?: { content: string }[] }
}
type Result = {
  text: string
  label: string
  service: string
  model: string
  asOf: string
  rev: number
  mode: Mode
  market: number
}

export function AIAnalysis() {
  const { data, error } = useResource<Settings>('ai/settings')
  if (error) return <Note warn>{error}</Note>
  return data ? <AnalysisForm initial={data} /> : <Loading />
}

function AnalysisForm({ initial }: { initial: Settings }) {
  const { state, go, msg } = useBook()
  const [settings, setSettings] = useState(initial)
  const [provider, choose] = useState(initial.active)
  const [editing, edit] = useState(false)
  const [topic, setTopic] = useState<Topic>('overview')
  const [mode, setMode] = useState<Mode>('ratio')
  const [question, ask] = useState('')
  const [preview, show] = useState<Preview>()
  const [sending, send] = useState<'test' | 'analysis'>()
  const [result, saveResult] = useState<Result>()
  const [tested, setTested] = useState('')
  const task = useTask()
  const active = settings.providers[provider]
  const view = state.current
  const scope = state.bookNames[view.scope]
  const months = state.reports.filter((r) => r.scope === view.scope && r.kind === 'month' && r.current).length
  const blocked = !view.count
    ? '这个账本还没有账户。'
    : view.missing.length
      ? '请先补齐报价，避免漏算资产。'
      : topic === 'history' && !months
        ? '当前账本还没有已确认月报。'
        : topic === 'cash' && view.scope === 'edu'
          ? '专项资金不计入自由现金，请选择其他主题。'
          : mode === 'ratio' && !+view.assets && !+view.debts
            ? '总资产和总负债均为零，暂时无法计算比例。'
            : ''
  const output = useRef<HTMLElement>(null)
  const [test, testing] = useState(false)
  useEffect(() => {
    if (sending === 'analysis' || (result && !sending)) output.current?.scrollIntoView({ block: 'nearest' })
  }, [sending, result])
  function switchService(id: Provider) {
    choose(id)
    task.fail('')
    setTested('')
  }
  function dismissPreview() {
    show(undefined)
    if (preview?.ticket) {
      // Cancelling is always local. An unreachable or closed server cannot send on its own.
      void api('ai/discard', { ticket: preview.ticket }).catch(() => {})
    }
  }
  function configure() {
    dismissPreview()
    void task.run(async () => {
      const fresh = await api<Settings>('ai/settings')
      if (fresh.version !== settings.version) setTested('')
      setSettings(fresh)
      edit(true)
    })
  }
  function inspect(check: boolean) {
    void task.run(async () => {
      testing(check)
      setTested('')
      try {
        const packet = await api<Preview>('ai/preview', {
          provider,
          version: settings.version,
          ...(check
            ? { topic: 'test' }
            : { topic, mode, question, scope: view.scope, rev: state.rev, on: view.on }),
        })
        show(packet)
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) setSettings(await api<Settings>('ai/settings'))
        throw e
      }
    })
  }
  function confirm(p: Preview) {
    if (!p.ticket) return
    void task.run(async () => {
      show(undefined)
      send(test ? 'test' : 'analysis')
      try {
        const response = await api<{ text: string }>('ai/analyze', { ticket: p.ticket, confirm: true })
        if (test) setTested(providers[p.provider] + ' · ' + p.body.model + ' 连接成功')
        else
          saveResult({
            text: response.text,
            label: topics[topic].label,
            service: providers[p.provider],
            model: p.body.model,
            asOf: view.on,
            rev: state.rev,
            mode,
            market: state.market.revision,
          })
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) setSettings(await api<Settings>('ai/settings'))
        throw e
      } finally {
        send(undefined)
      }
    })
  }
  return (
    <>
      <PageLayout page="ai">
        <Module id="analysis" label="新建分析">
          <Panel
            className="aiComposer"
            title="新建分析"
            action={
              <button className="btn" disabled={task.pending} onClick={configure}>
                <Settings2 size={16} />
                服务设置
              </button>
            }
          >
            <div className="aiTopics" role="group" aria-label="分析主题">
              {(Object.keys(topics) as Topic[]).map((key) => {
                const { label, description, icon: Icon } = topics[key]
                return (
                  <button
                    key={key}
                    disabled={task.pending}
                    aria-pressed={topic === key}
                    onClick={() => {
                      setTopic(key)
                      task.fail('')
                    }}
                  >
                    <Icon aria-hidden size={21} />
                    <span>
                      <b>{label}</b>
                      <small>{description}</small>
                    </span>
                    {key === topic && <Check aria-hidden size={16} />}
                  </button>
                )
              })}
            </div>
            <div className="aiFields">
              <div className="aiService">
                <div className="optionFieldHead">
                  <label htmlFor="ai-service">AI 服务</label>
                  {active.ready && (
                    <button className="link" disabled={task.pending} onClick={() => inspect(true)}>
                      测试连接
                    </button>
                  )}
                </div>
                <select
                  id="ai-service"
                  value={provider}
                  disabled={task.pending}
                  onChange={(e) => switchService(e.target.value as Provider)}
                >
                  {Object.entries(providers).map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
                <div className="aiCurrent">
                  {active.model && <span title={active.model}>{active.model}</span>}
                  {!active.ready && !state.demo && (
                    <button className="link" onClick={configure} disabled={task.pending}>
                      去配置
                      <ChevronRight size={13} />
                    </button>
                  )}
                  {active.ready && <small>已配置</small>}
                  {state.demo && <small>仅预览</small>}
                </div>
              </div>
              <div className="aiUnits">
                <span>数据范围</span>
                <div className="aiChooser" role="group" aria-label="数据范围">
                  {(Object.keys(modes) as Mode[]).map((key) => (
                    <button
                      key={key}
                      disabled={task.pending}
                      aria-pressed={key === mode}
                      onClick={() => {
                        setMode(key)
                        task.fail('')
                      }}
                    >
                      {modes[key]}
                    </button>
                  ))}
                </div>
                <small>
                  {mode === 'ratio'
                    ? '按当前' +
                      (!+view.assets && +view.debts ? '总负债' : '总资产') +
                      '为 100 折算，不发原金额。'
                    : '将发送所选账本的人民币汇总金额。'}
                </small>
              </div>
            </div>
            <div className="field aiQuestion">
              <div className="optionFieldHead">
                <label htmlFor="ai-question">补充问题（选填）</label>
                <small>{question.length} / 400</small>
              </div>
              <textarea
                id="ai-question"
                maxLength={400}
                rows={2}
                value={question}
                onChange={(e) => ask(e.target.value)}
                spellCheck={false}
                autoComplete="off"
                disabled={task.pending}
                placeholder="例如，哪些资金需要提前安排？请勿填写姓名、账号或密钥。"
              />
            </div>
            {settings.reset && <Note warn>原服务设置无法读取，请重新配置。</Note>}
            {blocked && (
              <Note warn>
                {blocked}
                {!!view.missing.length && (
                  <button className="link" onClick={() => go('markets')}>
                    查看行情
                  </button>
                )}
              </Note>
            )}
            {tested && (
              <p className="aiTested" role="status">
                <Check size={16} />
                {tested}
              </p>
            )}
            {task.alert}
            <div className="aiBar">
              <div>
                <strong>
                  {scope} · {view.on}
                </strong>
                <div className="aiHint">
                  <ShieldCheck size={16} aria-hidden />
                  <span>仅预览，不会立即发送。汇总不含账户名、机构、备注和凭证。</span>
                </div>
              </div>
              <button
                className="btn primary"
                disabled={task.pending || !!blocked}
                onClick={() => inspect(false)}
              >
                {task.pending ? <LoaderCircle className="spin" size={17} /> : <FileSearch size={17} />}
                {sending === 'test' ? '正在测试' : sending === 'analysis' ? '正在分析' : '预览发送内容'}
              </button>
            </div>
          </Panel>
        </Module>
        <Module id="answer" label="分析结果">
          <section ref={output} className="panel aiOutput" aria-live="polite">
            <div className="panelHead">
              <h2>分析结果</h2>
              {result && !sending && (
                <div className="row">
                  <button
                    className="link"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(result.text)
                        msg('已复制分析结果')
                      } catch {
                        msg('复制失败，请选中文字复制', true)
                      }
                    }}
                  >
                    <Clipboard size={14} />
                    复制结果
                  </button>
                  <button className="link" onClick={() => saveResult(undefined)}>
                    <Trash2 size={14} />
                    清空
                  </button>
                </div>
              )}
            </div>
            {sending === 'analysis' ? (
              <div className="aiEmpty">
                <LoaderCircle size={24} className="spin" />
                正在等待 {providers[provider]} 返回分析，请停留在本页。
              </div>
            ) : result ? (
              <>
                <div className="aiResultMeta">
                  {result.label} · {result.asOf} · {modes[result.mode]} · {result.service} / {result.model}
                </div>
                {(result.rev !== state.rev ||
                  result.asOf !== view.on ||
                  result.market !== state.market.revision) && (
                  <Note>账本或行情已有更新，以下为发送时的数据。</Note>
                )}
                <div className="aiAnswer">{result.text}</div>
                <small>AI 可能出错，请核对原始数据。结果只留在当前页面，不写入账本。</small>
              </>
            ) : (
              <div className="aiEmpty">
                <ChartNoAxesCombined aria-hidden size={26} />
                <div>
                  <strong>确认发送后，分析结果会显示在这里</strong>
                  <small>结果只留在当前页面，离开前可复制。</small>
                </div>
              </div>
            )}
          </section>
        </Module>
      </PageLayout>
      {editing && (
        <ServiceDialog
          settings={settings}
          initial={provider}
          close={() => edit(false)}
          saved={(s) => {
            setSettings(s)
            switchService(s.active)
            edit(false)
            msg('已保存 AI 服务设置')
          }}
        />
      )}
      {preview && (
        <PreviewDialog
          data={preview}
          test={test}
          mode={mode}
          scope={scope}
          close={dismissPreview}
          configure={configure}
          send={() => confirm(preview)}
        />
      )}
    </>
  )
}

function DisclosureSummary({ display }: { display: Disclosure }) {
  const { focus, summary, question } = display
  const { 单位, 当前估值日期, 使用延迟报价, ...groups } = summary
  return (
    <div className="aiDisclosure">
      <p>{focus}</p>
      <small>
        {当前估值日期} · {单位} · {使用延迟报价 ? '含延迟报价' : '无延迟报价'}
      </small>
      {Object.entries(groups).map(([name, values]) => (
        <section key={name}>
          <h4>{name}</h4>
          {(Array.isArray(values) ? values : [values]).map((row, index) => (
            <dl key={index}>
              {Object.entries(row).map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{typeof value === 'boolean' ? (value ? '是' : '否') : value}</dd>
                </div>
              ))}
            </dl>
          ))}
        </section>
      ))}
      {question && (
        <div className="aiExtra">
          <h4>补充问题</h4>
          <p>{question}</p>
        </div>
      )}
    </div>
  )
}

function PreviewDialog({
  data,
  test,
  mode,
  scope,
  send,
  close,
  configure,
}: {
  data: Preview
  test: boolean
  mode: Mode
  scope: string
  send: () => void
  close: () => void
  configure: () => void
}) {
  const { state } = useBook()
  const { body, blocked } = data
  const instructions = body.instructions ?? body.messages?.[0]?.content
  const prompt = body.input ?? body.messages?.[1]?.content
  return (
    <Dialog title={test ? '确认测试连接' : '预览发送内容'} close={close} large>
      <div className="stack compact aiPreview">
        <div className="aiDestination">
          <div>
            <small>接收服务</small>
            <strong>
              {providers[data.provider]} · {body.model || '未选模型'}
            </strong>
          </div>
          <code>{data.url || '尚未填写服务地址'}</code>
        </div>
        <div>
          <h3>{test ? '测试语句 · 不含账本数据' : scope + ' · ' + modes[mode]}</h3>
          {data.display ? <DisclosureSummary display={data.display} /> : <pre>{prompt}</pre>}
        </div>
        <details>
          <summary>分析指令与完整请求体</summary>
          <p>{instructions}</p>
          <pre>{JSON.stringify(body, null, 2)}</pre>
        </details>
        {blocked ? (
          <Note warn>{blocked}</Note>
        ) : (
          <Note warn>
            {test ? '本次只发送上述测试内容。' : '请检查补充问题是否包含隐私信息。'}
            确认后服务方会收到以上内容，可能产生 API 费用。预览 5 分钟内有效，仅可发送一次。
          </Note>
        )}
      </div>
      <div className="actions">
        <button className="btn" onClick={close}>
          {blocked ? '关闭预览' : '取消'}
        </button>
        {blocked ? (
          !state.demo && (
            <button className="btn primary" onClick={configure}>
              服务设置
            </button>
          )
        ) : (
          <button className="btn primary" onClick={send}>
            <Send size={15} />
            {test ? '确认测试' : '确认发送并分析'}
          </button>
        )}
      </div>
    </Dialog>
  )
}
