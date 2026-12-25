/** The pieces every page of the album is made of. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { IconButton } from '../../../src/ui'
import { photoDate, type Photo } from '../../model/family'
import { useWide } from '../../../src/hub/frame'
import { useDate } from '../../parts/people'
import { PhotoRows } from '../../parts/pictures'
import { goBack } from '../../../src/hub/route'
import { useText } from '../../texts'

const LINK = 'inline-flex h-control shrink-0 items-center justify-center gap-2 rounded-lg px-3.5 text-sm font-medium whitespace-nowrap transition-colors'
/** Links that look like the shared buttons. */
export const PRIMARY = `${LINK} bg-action text-on-action hover:bg-action-hover`
export const SECONDARY = `${LINK} border border-edge bg-sheet text-ink hover:border-ink`
/** A field that is not one of the shared ones. */
export const FIELD = 'w-full rounded-lg border border-edge bg-sheet'

/** The title of a page, large, with what there is to say about it under it. */
export function Head({ title, about, children }: { title: string; about?: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end gap-x-8 gap-y-3 px-(--edge) pt-[calc(1.5rem+var(--safe-top))] pb-6 wide:pt-5">
      <div className="min-w-0 flex-1 basis-64"><h1 className="text-[2.1rem] font-medium leading-[1.15] tracking-[-0.01em] text-balance wide:text-[2.35rem]">{title}</h1>{about && <p className="mt-1 text-soft">{about}</p>}</div>
      {children}
    </header>
  )
}

/** On a phone: what is done on this page, above the navigation and under the thumb. */
export const Foot = ({ className = '', children }: { className?: string; children: ReactNode }) =>
  <footer className={`sticky bottom-0 z-20 mt-auto bg-page px-(--edge) py-2 wide:py-3 ${className}`}>{children}</footer>

export function Back({ to }: { to: string }) {
  const t = useText()
  return <IconButton icon="chevron-left" size="md" variant="secondary" label={t('back')} onClick={() => goBack(to)} />
}

export function Part({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-10 first:mt-0">
      <div className="mb-3 flex min-h-control items-center justify-between gap-3"><h2 className="text-[1.4rem] font-medium leading-tight">{title}</h2>{action}</div>
      {children}
    </section>
  )
}

/** Mounted photographs in rows of equal height, with the day under each if `dated`. */
export function Prints({ photos, list, row, max, dated }: { photos: Photo[]; list: string; row: number; max?: number; dated?: boolean }) {
  const wide = useWide(), date = useDate()
  return (
    <PhotoRows photos={photos} list={list} row={row} gap={wide ? 24 : 14} frame={wide ? 16 : 10} below={dated ? 26 : 0} max={max}
      renderPhoto={(p, picture) => <><span className="mounted">{picture}</span>{dated && <span className="caption">{date(photoDate(p), 'short')}</span>}</>} />
  )
}

export interface Mark { id: string; text: string; label: string }

/** The decades of a page. The one in sight is marked, a touch turns to another. `marks` are in the order of the page. */
export function Register({ label, marks }: { label: string; marks: Mark[] }) {
  const box = useRef<HTMLElement>(null), held = useRef(0)
  const [at, setAt] = useState(0)
  const ids = marks.map(m => m.id).join()
  useEffect(() => {
    const main = box.current!.closest('main')!
    const read = () => {
      // Right after a touch the touched one leads: the last decades cannot reach the top of the page.
      if (performance.now() - held.current < 300) return
      const edge = main.getBoundingClientRect().top + 160
      setAt(Math.max(0, ids.split(',').filter(id => (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) <= edge).length - 1))
    }
    read()
    main.addEventListener('scroll', read, { passive: true })
    return () => main.removeEventListener('scroll', read)
  }, [ids])
  useEffect(() => {
    const el = box.current!, now = el.children[at] as HTMLElement | undefined
    if (now) el.scrollLeft = now.offsetLeft - el.offsetLeft - (el.clientWidth - now.offsetWidth) / 2
  }, [at, ids])
  return (
    <nav ref={box} aria-label={label} className="register">
      {marks.map((m, i) => <button key={m.id} type="button" aria-label={m.label} aria-current={i === at || undefined} onClick={() => { held.current = performance.now(); setAt(i); document.getElementById(m.id)?.scrollIntoView() }}>{m.text}</button>)}
    </nav>
  )
}
