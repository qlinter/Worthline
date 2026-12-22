import { useState } from 'react'
import { ArrowRight, Power, Plus } from 'lucide-react'
import { api } from './api'
import type { Status, Auth } from './types'
import { Brand, Field, LoginName, useTask } from './shared'
import { Restore } from './DataCenter'

export function Welcome({
  status,
  onAuth,
  exit,
}: {
  status: Status
  onAuth: (a: Auth) => Promise<void>
  exit: () => Promise<void>
}) {
  const [username, setUsername] = useState(''),
    [password, setPassword] = useState(''),
    [repeat, setRepeat] = useState(''),
    [restore, setRestore] = useState(false),
    [adding, setAdding] = useState(false)
  const task = useTask(),
    exists = status.exists && !adding,
    upgrade = status.needsAccount
  function toggleCreate() {
    setUsername('')
    setPassword('')
    setRepeat('')
    task.fail('')
    setAdding(!adding)
  }
  async function auth(action: 'create' | 'unlock' | 'bind') {
    if (action === 'create' && password !== repeat) throw new Error('两次输入的密码不一致')
    const result = await api<Auth>('auth', { action, username, password })
    setUsername('')
    setPassword('')
    setRepeat('')
    await onAuth(result)
  }
  return (
    <main className="welcome">
      <section className="intro">
        <Brand />
        <svg
          className="horizon"
          viewBox="0 0 640 820"
          preserveAspectRatio="xMidYMid slice"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="sky" x2="0" y2="1">
              <stop stopColor="#081a3c" />
              <stop offset=".38" stopColor="#3565b7" />
              <stop offset=".62" stopColor="#a7d6f7" />
              <stop offset="1" stopColor="#163870" />
            </linearGradient>
            <radialGradient id="glow">
              <stop stopColor="#ffefca" stopOpacity=".8" />
              <stop offset="1" stopColor="#fff1c6" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="lake" x2="0" y2="1">
              <stop stopColor="#accff5" />
              <stop offset="1" stopColor="#123269" />
            </linearGradient>
          </defs>
          <path fill="url(#sky)" d="M0 0H640V820H0Z" />
          <circle cx="392" cy="341" r="260" fill="url(#glow)" />
          <circle cx="392" cy="341" r="57" fill="#fff4d6" />
          <path
            fill="#799dd7"
            d="M0 420L95 355 147 371 223 316 248 334 258 332 342 392 370 384 415 409 514 346 538 352 640 284V550H0Z"
          />
          <path
            fill="#4b78bf"
            d="M0 319L87 376 112 373 175 402 201 398 308 451 422 405 464 413 563 374 640 362V538H0Z"
          />
          <path fill="#285598" d="M0 382Q74 385 166 443L238 459 339 503 463 448 502 449 640 388V524H0Z" />
          <path fill="url(#lake)" d="M0 514H640V820H0Z" />
          {Array.from({ length: 45 }, (_, i) => (
            <path
              key={i}
              stroke="#fff2ca"
              opacity={0.76 - i * 0.016}
              strokeWidth={1 + i * 0.025}
              d={`M${392 - 34 - Math.sin(i * 4) * 32 - i * 0.8} ${516 + i * 3 + i * i * 0.05}h${68 + Math.cos(i * 5) * 38 + i}`}
            />
          ))}
          <path fill="#143772" d="M640 431Q539 449 458 503L384 516 640 531Z" />
          <path fill="#132f63" d="M0 414Q110 438 191 507L297 533 0 563Z" />
          <path fill="#0a234e" d="M0 548L129 579 245 624 384 659 640 707V820H0Z" />
          <path fill="#081b3c" d="M640 559Q551 624 433 651L335 688 0 734V820H640Z" />
          {Array.from({ length: 20 }, (_, i) => (
            <path
              key={i}
              fill="none"
              stroke="#78acff"
              strokeOpacity=".26"
              d={`M-5 ${748 + i * 6} Q370 ${718 + i * 5} 650 ${591 + i * 11}`}
            />
          ))}
        </svg>
      </section>
      <section className="access">
        <div className="accessInner">
          <div className="mobileBrand">
            <Brand />
          </div>
          <div className="accessTitle">
            <h2>{upgrade ? '设置登录账户' : adding ? '新建账户' : exists ? '解锁账本' : '创建账本'}</h2>
            {status.canAddAccount && (
              <button className="link" disabled={task.pending} onClick={toggleCreate}>
                {!adding && <Plus size={15} />}
                {adding ? '返回登录' : '新建账户'}
              </button>
            )}
          </div>
          {upgrade && <p className="accountUpgrade">首次升级会自动备份，原密码不变。</p>}
          {exists && !upgrade && !status.canAddAccount && !status.storageError && (
            <p className="accountUpgrade">首次使用多账户，请先登录原账本。</p>
          )}
          {adding && <p className="accountUpgrade">新账户拥有独立的账本和备份。</p>}
          <form
            key={adding ? 'new' : 'main'}
            onSubmit={task.submit(() => auth(upgrade ? 'bind' : exists ? 'unlock' : 'create'))}
          >
            <LoginName
              label={upgrade ? '新账户名' : '账户名'}
              value={username}
              onChange={setUsername}
              autoFocus
              disabled={task.pending}
            />
            <Field label={upgrade ? '原密码' : '密码'}>
              <input
                type="password"
                name="password"
                disabled={task.pending}
                autoComplete={exists ? 'current-password' : 'new-password'}
                minLength={8}
                maxLength={256}
                placeholder={upgrade ? '请输入原账本密码' : exists ? '请输入密码' : '至少 8 个字符'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            {!exists && (
              <Field label="确认密码">
                <input
                  type="password"
                  name="confirmPassword"
                  maxLength={256}
                  autoComplete="new-password"
                  disabled={task.pending}
                  required
                  placeholder="再输入一次"
                  value={repeat}
                  onChange={(e) => setRepeat(e.target.value)}
                />
              </Field>
            )}
            {status.storageError && (
              <p role="alert" className="error">
                {status.storageError}
              </p>
            )}
            {task.alert}
            {(!exists || upgrade) && <small>账户名区分大小写。账户名和密码无法在线找回。</small>}
            <button className="btn primary big" disabled={task.pending || !!status.storageError}>
              {upgrade ? '绑定并解锁' : exists ? '解锁账本' : '创建并进入'}
              <ArrowRight size={17} />
            </button>
          </form>
          <div className="accessBottom">
            {!exists || status.canAddAccount ? (
              <button className="link" disabled={task.pending} onClick={() => setRestore(true)}>
                从备份恢复
              </button>
            ) : (
              <span>v{status.version}</span>
            )}
            {!status.launcher && (!exists || status.canAddAccount) && <span>v{status.version}</span>}
            {status.launcher && (
              <button className="exitApp" disabled={task.pending} onClick={() => task.run(exit)}>
                <Power size={15} />
                退出程序
              </button>
            )}
          </div>
        </div>
      </section>
      {restore && <Restore close={() => setRestore(false)} onAuth={onAuth} />}
    </main>
  )
}
