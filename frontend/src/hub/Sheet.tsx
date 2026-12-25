/**
 * Something over the page. On a phone a sheet from below that is pulled up and down with a finger;
 * on a wide screen a panel at the side or a window in the middle, as `wide` says.
 *
 * `peek` makes it rest half open at that height, with the page behind it still in use. Without it
 * the sheet is modal: it has to be finished or closed first.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { focusable, useReturnFocus } from '../ui/overlay'
import { IconButton } from '../ui'
import { useT } from '../SettingsContext'
import { useWide } from './frame'

export function Sheet({ title, hideTitle, peek, wide = 'dialog', actions, footer, onClose, children }: {
  title: string
  /** The title is only for a screen reader: the content has one of its own. */
  hideTitle?: boolean
  peek?: number
  wide?: 'side' | 'dialog'
  actions?: ReactNode
  footer?: ReactNode
  onClose: () => void
  children: ReactNode
}) {
  const t = useT()
  const isWide = useWide()
  const id = useId()
  const panel = useRef<HTMLElement>(null), body = useRef<HTMLDivElement>(null)
  const [full, setFull] = useState(!peek)
  const modal = !peek
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })
  useReturnFocus()

  useEffect(() => {
    if (!modal) return
    const root = panel.current!
    if (!root.contains(document.activeElement)) (root.querySelector<HTMLElement>('[data-autofocus]') ?? root).focus({ preventScroll: true })
  }, [modal])

  // ── Pulling it with a finger ────────────────────────────────────────────────
  useEffect(() => {
    const el = panel.current!, inner = body.current!
    if (isWide) return
    let from: { x: number; y: number; t: number; offset: number } | null = null, pulls: boolean | null = null, last = { y: 0, t: 0 }, speed = 0
    /** How far down it is pushed: 0 is all the way up. */
    const down = () => new DOMMatrixReadOnly(getComputedStyle(el).transform).m42
    const rest = () => el.offsetHeight - (peek ?? el.offsetHeight)
    const begin = (x: number, y: number, t: number) => { from = { x, y, t, offset: down() }; pulls = null; last = { y, t }; speed = 0 }
    const move = (x: number, y: number, t: number, onHandle: boolean): boolean => {
      if (!from) return false
      const dy = y - from.y, dx = x - from.x
      if (pulls == null) {
        if (Math.hypot(dx, dy) < 6) return false
        // Half open, any upward or downward move pulls the sheet. All the way up its content
        // scrolls, and only a pull down from its beginning takes the sheet along.
        pulls = Math.abs(dy) > Math.abs(dx) && (onHandle || !full || (dy > 0 && inner.scrollTop <= 0))
        if (pulls) { el.style.transition = 'none'; from.y = y; return true }
      }
      if (!pulls) return false
      if (t > last.t) speed = speed * 0.4 + (y - last.y) / (t - last.t) * 0.6
      last = { y, t }
      const to = from.offset + y - from.y
      el.style.transform = `translateY(${to < 0 ? to / 6 : to}px)`
      return true
    }
    const end = (t: number) => {
      if (!from || !pulls) { from = null; return }
      from = null
      if (t - last.t > 80) speed = 0
      // Thrown down from the top it stops half open; only from there, or pulled all the way, it closes.
      const half = rest(), here = down(), at = peek && full && here < half ? Math.min(here + speed * 160, half) : here + speed * 160
      el.style.transition = ''
      el.style.transform = ''
      if (at > (peek ? half + peek * 0.35 : el.offsetHeight * 0.35)) close.current()
      else if (peek) setFull(at < half / 2)
    }
    const handle = (target: EventTarget | null) => !!(target as Element | null)?.closest?.('[data-pull]')
    const touchStart = (e: TouchEvent) => {
      if (e.touches.length > 1) return
      begin(e.touches[0].clientX, e.touches[0].clientY, e.timeStamp)
    }
    const touchMove = (e: TouchEvent) => { if (move(e.touches[0].clientX, e.touches[0].clientY, e.timeStamp, handle(e.target)) && e.cancelable) e.preventDefault() }
    const touchEnd = (e: TouchEvent) => end(e.timeStamp)
    // With a mouse only the handle pulls; the rest is for reading and marking text.
    const mouseMove = (e: MouseEvent) => { if (move(e.clientX, e.clientY, e.timeStamp, true)) e.preventDefault() }
    const mouseUp = (e: MouseEvent) => {
      removeEventListener('mousemove', mouseMove); removeEventListener('mouseup', mouseUp)
      if (pulls) addEventListener('click', c => { c.stopPropagation(); c.preventDefault() }, { capture: true, once: true })
      setTimeout(() => end(e.timeStamp))
    }
    const mouseDown = (e: MouseEvent) => {
      if (e.button || !handle(e.target)) return
      begin(e.clientX, e.clientY, e.timeStamp)
      addEventListener('mousemove', mouseMove); addEventListener('mouseup', mouseUp)
    }
    el.addEventListener('touchstart', touchStart, { passive: true })
    el.addEventListener('touchmove', touchMove, { passive: false })
    el.addEventListener('touchend', touchEnd)
    el.addEventListener('touchcancel', touchEnd)
    el.addEventListener('mousedown', mouseDown)
    return () => {
      el.removeEventListener('touchstart', touchStart); el.removeEventListener('touchmove', touchMove)
      el.removeEventListener('touchend', touchEnd); el.removeEventListener('touchcancel', touchEnd); el.removeEventListener('mousedown', mouseDown)
      removeEventListener('mousemove', mouseMove); removeEventListener('mouseup', mouseUp)
    }
  }, [isWide, peek, full])

  function keepInside(e: KeyboardEvent) {
    if (e.key !== 'Tab' || !modal) return
    const all = focusable(panel.current!), lastOne = all[all.length - 1]
    if (e.shiftKey && (e.target === all[0] || e.target === panel.current)) { e.preventDefault(); lastOne?.focus() }
    else if (!e.shiftKey && e.target === lastOne) { e.preventDefault(); all[0]?.focus() }
  }

  const shape = !isWide ? 'sheet' : wide === 'side' ? 'sheet-side' : 'sheet-dialog'
  const sheet = (
    <section ref={panel} role="dialog" aria-modal={modal || undefined} aria-labelledby={id} tabIndex={-1} onKeyDown={keepInside} data-no-pan
      data-full={full || undefined} className={`${shape} flex flex-col bg-sheet text-ink`}
      style={{ outline: 'none', ...(!isWide && peek && !full ? { '--peek': `${peek}px` } : {}) }}>
      {!isWide && (
        <div data-pull className="sheet-pull shrink-0 flex justify-center">
          {peek
            ? <button type="button" className="flex h-11 w-24 justify-center pt-3" aria-expanded={full} aria-label={t(full ? 'hub.shrink' : 'hub.expand')} onClick={() => setFull(!full)}>
                <span className="h-1 w-10 rounded-full bg-edge" />
              </button>
            : <span className="flex h-7 items-center"><span className="h-1 w-10 rounded-full bg-edge" /></span>}
        </div>
      )}
      <header data-pull={isWide ? undefined : ''} className={hideTitle ? 'absolute right-2 top-2 z-10 flex gap-1' : 'sheet-pull shrink-0 flex items-center gap-2 pl-5 pr-2 pb-2 wide:pt-3'}>
        <h2 id={id} className={hideTitle ? 'sr-only' : 'flex-1 min-w-0 font-title text-heading font-semibold'}>{title}</h2>
        {actions}
        <IconButton icon="close" label={t('hub.close')} size="md" onClick={onClose} />
      </header>
      <div ref={body} className={`sheet-body flex-1 min-h-0 overscroll-contain ${full || isWide ? 'overflow-y-auto' : 'overflow-hidden'}`}>{children}</div>
      {footer && <footer className="buttons shrink-0 justify-end border-t border-line px-5 pt-3 pb-[calc(0.75rem+var(--safe-bottom))]">{footer}</footer>}
    </section>
  )
  if (!modal) return sheet
  return <div className="sheet-scrim" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>{sheet}</div>
}
