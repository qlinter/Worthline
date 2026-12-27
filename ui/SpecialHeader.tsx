import { tx } from './i18n'
import type { ReactNode } from 'react'
import type { Line } from './types'
import { ArrowLeft, ChevronRight, Pencil, Settings2 } from 'lucide-react'
import { FlatAction } from './FlatAction'
import { useBook } from './shared'
import { icons, type Section } from './specials'

export function SpecialHeader({
  row,
  subtitle,
  compact,
  onView,
}: {
  row: Section
  subtitle?: string
  compact: boolean
  onView?: () => void
}) {
  const { go, open } = useBook()
  const Icon = icons[row.kind]
  const show = tx('查看详情 {0}', row.name)
  return (
    <>
      <header className="specialHeader">
        {!compact && (
          <FlatAction
            icon={ArrowLeft}
            label={tx('全部专项')}
            title={tx('返回全部专项')}
            onClick={() => go('special')}
          />
        )}
        <div className="specialIdentity">
          <span className={'specialMark mark-' + row.kind}>
            <Icon size={19} aria-hidden />
          </span>
          <div className="specialTitle">
            <h2 aria-label={row.name}>
              {compact ? (
                <button
                  className="specialSee"
                  aria-label={show}
                  title={tx('查看{0}详情', row.name)}
                  onClick={onView ?? (() => go('special', row.id))}
                >
                  <span>{row.name}</span>
                  <ChevronRight size={16} aria-hidden />
                </button>
              ) : (
                row.name
              )}
            </h2>
            {subtitle && <small>{subtitle}</small>}
          </div>
        </div>
        <FlatAction
          icon={Settings2}
          className="specialEdit"
          label={tx('编辑专项 {0}', row.name)}
          title={tx('编辑专项')}
          onClick={() => open({ type: 'special', id: row.id })}
        />
      </header>
      {!!row.note && <p className="specialNote">{row.note}</p>}
    </>
  )
}

export function SpecialBalance({
  row,
  single,
  compact,
  detail,
  label,
  children,
}: {
  row: Line
  single: boolean
  compact: boolean
  detail?: string
  label?: string
  children: ReactNode
}) {
  const { state, open } = useBook()
  return (
    <div className={single ? 'cardBalance specialSummary' : 'cardBalance'}>
      <div className="balanceOwner">
        <button
          type="button"
          className="textBtn"
          title={tx('查看账户')}
          onClick={() => open({ type: 'detail', id: row.id, holding: row })}
        >
          {row.name}
          {(!compact || row.book !== state.current.scope) && (
            <small>
              {state.bookNames[row.book]}
              {!compact && detail && ' · ' + detail}
            </small>
          )}
        </button>
        <FlatAction
          icon={Pencil}
          title={tx('编辑账户')}
          label={tx('编辑 {0}', row.name)}
          onClick={() => open({ type: 'position', id: row.id, line: row })}
        />
      </div>
      {children != null && (
        <div className="balanceValue">
          {label && <small>{label}</small>}
          <strong>{children}</strong>
        </div>
      )}
    </div>
  )
}

export function SpecialExtras({ row }: { row: Section }) {
  if (!row.extras.length) return null
  return (
    <div className="extraMetrics">
      {row.extras.map((extra) => (
        <div key={extra.label}>
          <small>{extra.label}</small>
          <b>{extra.value || '—'}</b>
        </div>
      ))}
    </div>
  )
}
