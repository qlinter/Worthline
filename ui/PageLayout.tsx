import { tx } from './i18n'
import {
  Children,
  isValidElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { Check, GripVertical, PanelsTopLeft, RotateCcw } from 'lucide-react'
import type { Page } from './pages'
import { readPreference, savePreference } from './preferences'
import { MoveButtons, useBook } from './shared'

type ModuleProps = { id: string; label: string; pair?: string; children: ReactNode }

// The ID is stable across translations and edits. Labels and balances never enter storage.
export function Module({ children }: ModuleProps) {
  return <>{children}</>
}

function readOrder(key: string): string[] {
  try {
    const value: unknown = JSON.parse(readPreference(key) || '[]')
    if (Array.isArray(value)) return [...new Set(value.filter((id) => typeof id === 'string'))]
  } catch {
    // Private browsing or a preference from an incompatible version.
  }
  return []
}

// Sort only known items. A new module keeps its natural slot, and a temporarily
// hidden one keeps its saved slot when the visible modules are rearranged.
function arrange(ids: string[], preference: string[]) {
  const available = new Set(ids)
  const visible = preference.filter((id) => available.has(id))
  const ranked = new Set(visible)
  let i = 0
  return ids.map((id) => (ranked.has(id) ? visible[i++] : id))
}

type Drag = { id: string; pointer: number; x: number; y: number; frame?: number }

export function PageLayout({
  page,
  className = '',
  children,
}: {
  page: Page | 'insights.risk' | 'insights.scenario' | 'history.trend' | 'history.attribution'
  className?: string
  children: ReactNode
}) {
  const { state, msg } = useBook()
  const key = 'worthline.layout.v1.' + (state.storage?.backupTag || 'demo') + '.' + page
  const parts = Children.toArray(children).filter(
    (child): child is ReactElement<ModuleProps> => isValidElement(child) && child.type === Module,
  )
  const modules = new Map(parts.map(({ props }) => [props.id, props]))
  const [saved, remember] = useState(() => readOrder(key))
  const [draft, edit] = useState<string[] | null>(null)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [announcement, announce] = useState('')
  const grid = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const toolbar = useRef<HTMLDivElement>(null)
  const ghost = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const pendingGrip = useRef<string | null>(null)
  const order = arrange([...modules.keys()], draft ?? saved)
  const editing = draft !== null
  useLayoutEffect(() => {
    setAnchor(document.getElementById('layoutAnchor'))
  }, [])
  // Focus the committed order before the next input can select a different grip.
  useLayoutEffect(() => {
    const id = pendingGrip.current
    if (id === null) return
    pendingGrip.current = null
    const grip = grid.current?.querySelectorAll<HTMLButtonElement>('.moduleGrip')[order.indexOf(id)]
    grip?.focus({ preventScroll: true })
    grip?.scrollIntoView({ block: 'nearest' })
  }, [draft])
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === key || event.key === null) remember(readOrder(key))
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [key])

  function stopDrag() {
    if (drag.current?.frame !== undefined) cancelAnimationFrame(drag.current.frame)
    drag.current = null
    grid.current?.querySelectorAll<HTMLElement>('[data-drop], [data-dragging]').forEach((el) => {
      delete el.dataset.drop
      delete el.dataset.dragging
    })
    if (ghost.current) ghost.current.hidden = true
  }
  function finish() {
    stopDrag()
    edit(null)
    toggle.current?.focus()
  }
  useEffect(() => {
    if (!editing) return
    const container = grid.current
    // Claim only the grip gesture. A touch fling can otherwise swallow the next
    // tap on Save even after pointer capture ends. React's touch listeners are passive.
    const hold = (event: TouchEvent) => {
      if (event.cancelable && event.target instanceof Element && event.target.closest('.moduleGrip'))
        event.preventDefault()
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return
      if (drag.current) stopDrag()
      else finish()
    }
    container?.addEventListener('touchstart', hold, { passive: false })
    window.addEventListener('keydown', escape)
    window.addEventListener('blur', stopDrag)
    return () => {
      container?.removeEventListener('touchstart', hold)
      window.removeEventListener('keydown', escape)
      window.removeEventListener('blur', stopDrag)
      stopDrag()
    }
  }, [editing])

  function save() {
    if (!draft) return
    remember(draft)
    finish()
    if (savePreference(key, draft.length ? JSON.stringify(draft) : null))
      msg(draft.length ? tx('已保存本页布局') : tx('已恢复本页默认布局'))
    else msg(tx('无法保存布局，本次调整仅在当前页面有效。'), true)
  }
  function move(id: string, to: number) {
    const from = order.indexOf(id)
    if (from < 0 || to < 0 || to >= order.length || to === from) return
    const next = [...order]
    next.splice(from, 1)
    next.splice(to, 0, id)
    pendingGrip.current = id
    // Keep hidden modules in the draft even if the page is filtered before Save.
    edit(arrange([...new Set([...(draft ?? saved), ...order])], next))
    announce(tx('{0}已移至第 {1} 位', modules.get(id)!.label, to + 1))
  }
  function target(x: number, y: number) {
    const node = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-module]')
    return node?.parentElement === grid.current ? node : undefined
  }
  function paintDrag() {
    const d = drag.current
    if (!d || !ghost.current || !grid.current) return
    const over = target(d.x, d.y)
    const last = grid.current.querySelector<HTMLElement>('[data-drop]')
    if (last && last !== over) delete last.dataset.drop
    const id = over?.dataset.module
    if (over && id && id !== d.id)
      over.dataset.drop = order.indexOf(id) < order.indexOf(d.id) ? 'before' : 'after'
    const left = Math.max(4, Math.min(d.x + 12, window.innerWidth - ghost.current.offsetWidth - 5))
    ghost.current.style.transform = 'translate(' + left + 'px,' + Math.max(0, d.y - 38) + 'px)'
    const top = (toolbar.current?.getBoundingClientRect().bottom ?? 0) + 42
    const speed = d.y < top ? -12 : d.y > window.innerHeight - 54 ? 12 : 0
    if (speed) {
      const was = window.scrollY
      window.scrollBy(0, speed)
      if (window.scrollY !== was) d.frame = requestAnimationFrame(paintDrag)
    }
  }
  function begin(event: PointerEvent<HTMLButtonElement>, id: string) {
    if (!event.isPrimary || event.button !== 0 || drag.current) return
    event.currentTarget.setPointerCapture(event.pointerId)
    event.currentTarget.closest<HTMLElement>('[data-module]')!.dataset.dragging = 'true'
    drag.current = { id, pointer: event.pointerId, x: event.clientX, y: event.clientY }
    ghost.current!.textContent = modules.get(id)!.label
    ghost.current!.hidden = false
    paintDrag()
  }
  function track(event: PointerEvent<HTMLButtonElement>) {
    const d = drag.current
    if (!d || d.pointer !== event.pointerId) return
    if (d.frame !== undefined) cancelAnimationFrame(d.frame)
    d.x = event.clientX
    d.y = event.clientY
    d.frame = requestAnimationFrame(paintDrag)
  }
  function drop(event: PointerEvent<HTMLButtonElement>) {
    const d = drag.current
    if (!d || d.pointer !== event.pointerId) return
    const id = target(event.clientX, event.clientY)?.dataset.module
    stopDrag()
    if (id) move(d.id, order.indexOf(id))
  }
  return (
    <>
      {anchor &&
        (editing || order.length > 1) &&
        createPortal(
          <button
            className="layoutToggle"
            ref={toggle}
            aria-label={tx('自定义布局')}
            aria-pressed={editing}
            title={tx('自定义布局')}
            onClick={() => {
              if (editing) return finish()
              announce('')
              pendingGrip.current = order[0]
              edit(saved)
            }}
          >
            <PanelsTopLeft size={17} aria-hidden />
          </button>,
          anchor,
        )}
      {editing && (
        <div className="layoutToolbar" ref={toolbar}>
          <div>
            <b>{tx('调整布局')}</b>
            <small>{tx('拖动模块或用方向键排序')}</small>
          </div>
          <button
            className="link"
            type="button"
            onClick={() => {
              edit([])
              announce(tx('已预览默认布局'))
            }}
          >
            <RotateCcw size={14} />
            {tx('恢复默认')}
          </button>
          <button className="btn" onClick={finish}>
            {tx('取消')}
          </button>
          <button className="btn primary" onClick={save}>
            <Check size={15} />
            {tx('保存布局')}
          </button>
          <span role="status" className="layoutStatus">
            {announcement}
          </span>
          <div className="moduleGhost" aria-hidden hidden ref={ghost} />
        </div>
      )}
      <div ref={grid} className={'moduleGrid ' + className + (editing ? ' layoutEditing' : '')}>
        {order.map((id, i) => {
          const { label, pair, children: body } = modules.get(id)!
          const adjacent =
            pair && (modules.get(order[i - 1])?.pair === pair || modules.get(order[i + 1])?.pair === pair)
          return (
            <div className="moduleBox" key={id} data-module={id} data-pair={adjacent ? pair : undefined}>
              {editing && (
                <div className="moduleControls">
                  <button
                    type="button"
                    className="moduleGrip"
                    aria-label={tx('拖动{0}', label)}
                    onPointerDown={(e) => begin(e, id)}
                    onPointerMove={track}
                    onPointerUp={drop}
                    onPointerCancel={stopDrag}
                    onLostPointerCapture={stopDrag}
                    onKeyDown={(e) => {
                      const delta = ['ArrowLeft', 'ArrowUp'].includes(e.key)
                        ? -1
                        : ['ArrowRight', 'ArrowDown'].includes(e.key)
                          ? 1
                          : 0
                      if (delta) {
                        e.preventDefault()
                        move(id, i + delta)
                      }
                    }}
                  >
                    <GripVertical size={18} />
                    <span>{label}</span>
                  </button>
                  <MoveButtons
                    module
                    index={i}
                    count={order.length}
                    label={label}
                    onMove={(next) => move(id, next)}
                  />
                </div>
              )}
              <div className="moduleContent" inert={editing}>
                {body}
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}
