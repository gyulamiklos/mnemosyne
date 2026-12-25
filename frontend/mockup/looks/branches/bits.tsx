/** The pieces every page of this look is made of. */
import type { ReactNode } from 'react'
import { LineBand, LineLetters, LineName, useLines } from '../../../src/lineMarks'
import { Button, EmptyState, IconButton } from '../../../src/ui'
import { photoDate, photoYear, type Person, type Photo } from '../../model/family'
import { useWide } from '../../../src/hub/frame'
import { useDate } from '../../parts/people'
import { PhotoRows } from '../../parts/pictures'
import { goBack } from '../../../src/hub/route'
import { useText } from '../../texts'
import { useOwnLines, useView } from './lines'

const LINK = 'inline-flex h-control shrink-0 items-center justify-center gap-2 rounded-lg px-3.5 text-sm font-medium whitespace-nowrap transition-colors'
/** Links that look like the shared buttons. */
export const PRIMARY = `${LINK} bg-action text-on-action hover:bg-action-hover`
export const SECONDARY = `${LINK} border border-line bg-raised text-ink hover:border-edge`
/** A field that is not one of the shared ones. */
export const FIELD = 'w-full rounded-lg border border-edge bg-sheet'

/** The title of a page with its count beside it, and the tools of the page. */
export function Head({ title, about, children }: { title: string; about?: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-center gap-x-5 gap-y-2 px-(--edge) pt-[calc(1.1rem+var(--safe-top))] pb-4 wide:pt-5">
      <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3"><h1 className="text-[1.6rem] font-semibold leading-tight tracking-[-0.015em] text-balance">{title}</h1>{about && <p className="text-soft wide:text-sm">{about}</p>}</div>
      {children}
    </header>
  )
}

/** On a phone: what is done on this page, above the navigation and under the thumb. */
export const Foot = ({ className = '', children }: { className?: string; children: ReactNode }) =>
  <footer className={`sticky bottom-0 z-20 mt-auto border-t border-line bg-sheet px-(--edge) py-2 wide:py-3 ${className}`}>{children}</footer>

export function Back({ to }: { to: string }) {
  const t = useText()
  return <IconButton icon="chevron-left" size="md" variant="secondary" label={t('back')} onClick={() => goBack(to)} />
}

export function Part({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-9 first:mt-0">
      <div className="mb-2 flex min-h-control items-center justify-between gap-3"><h2 className="text-[1.2rem] font-semibold leading-tight wide:text-[1.05rem]">{title}</h2>{action}</div>
      {children}
    </section>
  )
}

/** The lines of somebody by name; for whoever married in, that there is none. */
export function LineNames({ person, className = '' }: { person: Person; className?: string }) {
  const t = useText(), all = useLines()!, own = all.of.get(person.id) ?? []
  if (!all.heads.length) return <p className={`text-sm text-soft ${className}`}>{t('lines.noParents')}</p>
  return own.length
    ? <ul className={`flex flex-wrap gap-x-4 gap-y-1.5 ${className}`}>{own.map(l => <li key={l} className="flex min-w-0"><LineName line={l} /></li>)}</ul>
    : <p className={`text-sm text-soft ${className}`}>{t('lines.outside')}</p>
}

/** Photographs in rows; under each a slim band in the colours of the lines on it, the day and their letters. */
export function Prints({ photos, list, row, max, plain }: { photos: Photo[]; list: string; row: number; max?: number; plain?: boolean }) {
  const wide = useWide(), date = useDate(), t = useText(), lines = useOwnLines()
  return (
    <PhotoRows photos={photos} list={list} row={row} gap={wide ? 16 : 10} below={plain ? 8 : 34} max={max}
      renderPhoto={(p, picture) => (
        <>
          <span className="print-picture">{picture}</span>
          <span className="print-foot">
            <LineBand lines={lines.photo(p)} className="mt-1" />
            {!plain && <span className="print-words"><span className="print-day">{date(photoDate(p), 'short') ?? t('photos.unknown')}</span><span className="print-year">{photoYear(p) ?? '–'}</span><LineLetters lines={lines.photo(p)} /></span>}
          </span>
        </>
      )} />
  )
}

/** What is left when the picked line has nothing here. */
export function NoneOnLine() {
  const t = useText(), { setLine } = useView()
  return <EmptyState icon="tree" title={t('lines.none')} action={<Button size="md" onClick={() => setLine(null)}>{t('lines.showAll')}</Button>} />
}
