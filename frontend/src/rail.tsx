/** The rail on the left: whether it is folded to its icons, and the one kind of button it has. */
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type PointerEvent, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { useT } from './SettingsContext'
import { Icon, type IconName } from './ui'

const RAIL = 'mnemosyne_rail'
const MIDDLE = 136      // px, between the folded and the open width; the rail begins at the left of the window
const narrow = matchMedia('(max-width: 1100px)')
const watchNarrow = (changed: () => void) => { narrow.addEventListener('change', changed); return () => narrow.removeEventListener('change', changed) }

/** What the user chose last time; until they choose, a narrow window folds it. Known at the first render, so nothing jumps. */
export function useRailFolded(): [boolean, (folded: boolean) => void] {
  const [chosen, setChosen] = useState(() => localStorage.getItem(RAIL))
  const isNarrow = useSyncExternalStore(watchNarrow, () => narrow.matches)
  const choose = (folded: boolean) => {
    const value = folded ? 'folded' : 'open'
    localStorage.setItem(RAIL, value); setChosen(value)
  }
  return [chosen === 'folded' || (chosen !== 'open' && isNarrow), choose]
}

export const RailContext = createContext(false)

/** A long word takes a second line. Two lines are no higher than the button, so no icon moves when the rail folds. */
export const RAIL_LABEL = 'min-w-0 flex-1 leading-4 break-words'
/** Only folding slides: while it opened, the words would break anew at every width. */
export const RAIL_SLIDES = 'data-folded:transition-[width] duration-150 ease-out motion-reduce:transition-none'

/** The edge of the rail: a click folds or opens it, and so does pulling it past the middle. The arrow shows only
 *  under the mouse or with the keyboard; a touch screen, which has no mouse to find it with, always has it. */
export function RailEdge({ folded, onFold }: { folded: boolean; onFold: (folded: boolean) => void }) {
  const t = useT(), label = t(folded ? 'shell.unfold' : 'shell.fold')
  const from = useRef(0), pulled = useRef(false)
  const move = (e: PointerEvent<HTMLButtonElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    if (Math.abs(e.clientX - from.current) > 4) pulled.current = true
    const wanted = e.clientX < MIDDLE
    if (pulled.current && wanted !== folded) onFold(wanted)
  }
  return (
    <button type="button" data-fold title={label} aria-label={label} aria-expanded={!folded} aria-controls="rail"
      onPointerDown={e => { if (e.button) return; from.current = e.clientX; pulled.current = false; e.currentTarget.setPointerCapture(e.pointerId) }}
      onPointerMove={move}
      onClick={e => { if (e.detail === 0 || !pulled.current) onFold(!folded) }}   // detail 0: the keyboard
      className="group absolute inset-y-0 -right-2 z-10 w-2.5 cursor-col-resize touch-none select-none outline-none!">
      <span className="absolute inset-y-0 left-0.5 w-0.5 bg-action opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
      <span className="absolute top-4 left-[0.1875rem] grid size-6 -translate-x-1/2 place-content-center rounded-full border border-edge bg-raised text-soft opacity-0 transition-opacity group-hover:text-ink group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:none)]:opacity-100 group-focus-visible:outline-2 group-focus-visible:outline-link">
        <Icon name={folded ? 'last' : 'first'} className="size-3.5" />
      </span>
    </button>
  )
}

/** An icon with its word. Folded only the icon is seen, and the word is its name and tooltip (RailTip). */
export function RailButton({ icon, label, active, dot, badge, ref, onClick, ...rest }: {
  icon: IconName
  label: string
  active?: boolean
  /** A colour class: something waits behind this button. */
  dot?: string | null
  badge?: number | string
  ref?: Ref<HTMLButtonElement>
  onClick: () => void
  'aria-expanded'?: boolean
  'data-tab'?: string
}) {
  const folded = useContext(RailContext)
  const mark = <>
    {!!badge && <span className="min-w-4 h-4 px-1 rounded-full bg-action text-on-action text-[0.6875rem] font-semibold leading-4 text-center tabular-nums">{badge}</span>}
    {dot && <span className={`w-1.5 h-1.5 rounded-full ${dot}`} />}
  </>
  return (
    <button ref={ref} type="button" onClick={onClick} aria-current={active ? 'page' : undefined} aria-label={folded ? label : undefined} {...rest}
      className={`rail-button relative w-full h-control flex items-center gap-2.5 px-2.5 rounded-lg text-sm text-left focus-visible:-outline-offset-2! transition-colors ${active
        ? 'text-ink-strong font-semibold' : 'text-soft hover:text-ink hover:bg-veil/6'}`}>
      <Icon name={icon} className={`w-[1.125rem] h-[1.125rem] ${active ? 'text-link' : ''}`} />
      {folded
        ? <span className="absolute top-0.5 right-0.5 flex pointer-events-none">{mark}</span>
        : <><span className={RAIL_LABEL}><span className="rail-word">{label}</span></span>{mark}</>}
    </button>
  )
}

/** One tooltip for the whole folded rail, at once and also for the keyboard. In <body>, because the list of tabs scrolls. */
export function RailTip() {
  const here = useRef<HTMLSpanElement>(null)
  const [tip, setTip] = useState<{ text: string; left: number; top: number } | null>(null)
  useEffect(() => {
    const rail = here.current!.parentElement!
    const hide = () => setTip(null)
    const show = (e: Event) => {
      const button = (e.target as Element).closest(':is(button, a)[aria-label]:not([data-fold])')
      if (!button || (e.type === 'focusin' && !button.matches(':focus-visible'))) return hide()
      const at = button.getBoundingClientRect()
      setTip({ text: button.getAttribute('aria-label')!, left: rail.getBoundingClientRect().right + 6, top: at.top + at.height / 2 })
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') hide() }
    rail.addEventListener('pointerover', show); rail.addEventListener('focusin', show)
    for (const end of ['pointerleave', 'focusout', 'click', 'wheel']) rail.addEventListener(end, hide, { passive: true })
    document.addEventListener('keydown', onKey)
    return () => {
      rail.removeEventListener('pointerover', show); rail.removeEventListener('focusin', show)
      for (const end of ['pointerleave', 'focusout', 'click', 'wheel']) rail.removeEventListener(end, hide)
      document.removeEventListener('keydown', onKey)
    }
  }, [])
  return (
    <span ref={here} hidden>
      {tip && createPortal(
        <div aria-hidden="true" className="rail-tip fixed z-[600] -translate-y-1/2 max-w-80 truncate px-2.5 py-1.5 rounded-md border border-line bg-popover shadow-menu text-sm text-ink pointer-events-none"
          style={{ left: tip.left, top: tip.top }}>{tip.text}</div>, document.body)}
    </span>
  )
}
