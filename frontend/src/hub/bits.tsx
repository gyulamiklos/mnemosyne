/** The pieces every screen of the look is made of. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon, IconButton } from '../ui'
import { useWide } from './frame'
import { useHasTree } from './data'
import { goBack, useOverlay } from './route'
import { useT } from '../SettingsContext'

const LINK = 'inline-flex h-control shrink-0 items-center justify-center gap-2 rounded-lg px-3.5 text-sm font-medium whitespace-nowrap transition-colors'
/** Links that look like the shared buttons. */
export const PRIMARY = `${LINK} bg-action text-on-action hover:bg-action-hover`
export const SECONDARY = `${LINK} ui-secondary border border-line bg-raised hover:border-edge`

/** The two widths of a page that stands in the middle: for what is read, and for lists and what is compared. On a phone both are the screen. */
const MIDDLE = { reading: 'max-w-2xl', list: 'max-w-5xl' }
export type Middle = keyof typeof MIDDLE

/** The title of a page. On a computer a bar that stays, with search and the main action in it. */
/** With `column` the bar is as wide as the column under it. `up` is the page this one belongs to: on a computer it stands before the title, on a phone in the bar below (`Back`). */
export function Head({ title, about, up, column, children }: { title: string; about?: ReactNode; column?: Middle; up?: { to: string; label: string }; children?: ReactNode }) {
  if (!useWide()) return (
    <header className="px-4 pt-[calc(0.875rem+var(--safe-top))] pb-3">
      <h1 className="text-title font-semibold leading-tight tracking-[-0.01em] text-balance">{title}</h1>
      {about && <p className="mt-1 text-soft">{about}</p>}
    </header>
  )
  return (
    <header className="sticky top-0 z-20 shrink-0 bg-page"><div className={`mx-auto flex min-h-16 w-full items-center gap-3 px-6 py-2.5 ${column ? MIDDLE[column] : ''}`}>
      <div className="flex min-w-0 flex-1 items-baseline gap-3">{up && <a href={up.to} onClick={e => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); goBack(up.to) } }} className="shrink-0 rounded text-sm text-soft underline-offset-2 hover:text-ink hover:underline"><span aria-hidden="true">‹ </span>{up.label}</a>}<h1 className="max-w-full shrink-0 truncate text-title font-semibold leading-tight tracking-[-0.01em]">{title}</h1>{about && <p className="min-w-0 truncate text-sm text-soft">{about}</p>}</div>
      {children}
      <SearchButton />
    </div></header>
  )
}
/** Looks like the field it leads to. */
export function SearchButton() {
  const t = useT(), search = useOverlay('search'), hasTree = useHasTree()
  return hasTree && <button type="button" onClick={() => search.open()} className="ui-search flex h-control w-[clamp(9rem,17vw,15rem)] shrink-0 items-center gap-2 rounded-lg border border-edge bg-raised px-3 text-sm text-soft hover:text-ink"><Icon name="search" />{t('hub.find')}</button>
}

/** One column in the middle of the page. `Head` and `Foot` get the same width, so that they line up with it. `bleed`: on a phone the content reaches the edges. */
export const Column = ({ width = 'reading', bleed, className = '', children }: { width?: Middle; bleed?: boolean; className?: string; children: ReactNode }) => <div className={`mx-auto w-full ${bleed ? '' : 'px-4'} wide:px-6 ${MIDDLE[width]} ${className}`}>{children}</div>

/** On a computer what is to be done on a page that is otherwise empty lies on a card; on a phone it is the page. */
export const CARD = 'wide:rounded-xl wide:bg-sheet wide:p-5'

/** On a phone: what is done on this page, above the navigation and under the thumb. */
export const Foot = ({ column, className = '', children }: { column?: Middle; className?: string; children: ReactNode }) =>
  <footer className="sticky bottom-0 z-20 mt-auto bg-rail wide:bg-page"><div className={`mx-auto w-full px-4 py-2 wide:px-6 wide:py-3 ${column ? MIDDLE[column] : ''} ${className}`}>{children}</div></footer>

export function Back({ to }: { to: string }) {
  const t = useT()
  return <IconButton icon="chevron-left" size="md" variant="secondary" label={t('hub.back')} onClick={() => goBack(to)} />
}

/** `bleed`: the content reaches the edges by itself. */
export function Part({ title, action, bleed, children }: { title: string; action?: ReactNode; bleed?: boolean; children: ReactNode }) {
  return (
    <section className="mt-8 first:mt-0">
      <div className={`mb-2 flex min-h-control items-center justify-between gap-3 ${bleed ? 'px-(--edge)' : ''}`}><h2 className="text-heading font-semibold">{title}</h2>{action}</div>
      {children}
    </section>
  )
}

export interface Mark { id: string; text: string; count: number }

/**
 * A thumb runs along the years and the page follows. `marks` are in the order of the page, the
 * newest first; on the scale time runs from left to right. The page has an element with each id.
 */
export function TimeScale({ label, marks }: { label: string; marks: Mark[] }) {
  const box = useRef<HTMLDivElement>(null), held = useRef(0)
  const [at, setAt] = useState(0)
  const ids = marks.map(m => m.id).join()
  useEffect(() => {
    const main = box.current!.closest('main')!
    const read = () => {
      // While the thumb moves, it leads: the last years cannot reach the top of the page.
      if (performance.now() - held.current < 300) return
      const edge = main.getBoundingClientRect().top + 140
      const tops = ids.split(',').map(id => document.getElementById(id)?.getBoundingClientRect().top ?? Infinity)
      setAt(Math.max(0, tops.filter(top => top <= edge).length - 1))
    }
    read()
    main.addEventListener('scroll', read, { passive: true })
    return () => main.removeEventListener('scroll', read)
  }, [ids])
  if (marks.length < 2) return null
  const last = marks.length - 1, most = Math.max(...marks.map(m => m.count)), now = Math.min(at, last)
  // Where on the scale the thumb stands; a year at the end gives way to it.
  const here = (last - now + 0.5) / marks.length
  const go = (to: number) => {
    held.current = performance.now()
    setAt(to)
    const main = box.current!.closest('main')!
    if (to === 0) main.scrollTop = 0
    else document.getElementById(marks[to].id)?.scrollIntoView()
  }
  return (
    <div ref={box} className="scale">
      <div className="scale-bars" aria-hidden="true">{[...marks].reverse().map((m, i) => <span key={m.id} data-on={last - i === now || undefined}><span style={{ height: `${25 + 75 * m.count / most}%` }} /></span>)}</div>
      <div className="scale-ends" aria-hidden="true"><span className={here < 0.35 ? 'invisible' : ''}>{marks[last].text}</span><span className={here > 0.7 ? 'invisible' : ''}>{marks[0].text}</span></div>
      <span className="scale-now" aria-hidden="true" style={{ left: `clamp(3rem, ${here * 100}%, 100% - 3rem)` }}>{marks[now].text}</span>
      <input type="range" min={0} max={last} value={last - now} aria-label={label} aria-valuetext={marks[now].text} onChange={e => go(last - Number(e.target.value))} />
    </div>
  )
}

/** What a row with `role="switch"` shows at its end. */
export const Track = ({ on }: { on: boolean }) => <span aria-hidden="true" className={`inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${on ? 'border-action bg-action' : 'border-edge bg-raised'}`}><span className={`size-4 rounded-full transition-transform ${on ? 'translate-x-[1.375rem] bg-on-action' : 'translate-x-1 bg-soft'}`} /></span>
