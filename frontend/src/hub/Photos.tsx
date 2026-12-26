/**
 * All photos in one sheet without a break, the newest first. Where a year begins, it is written on
 * the photo. The page knows the size of every photo from the start, so it is as long as it will be,
 * but only the rows near the screen are there: with thousands a phone would run out of memory.
 */
import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useT } from '../SettingsContext'
import { EmptyState, Icon, Skeleton } from '../ui'
import { clampRatio, photoRows, type PhotoRow } from '../ui/photoRows'
import { photoUrl } from './api'
import { Head, SECONDARY } from './bits'
import { useMay, usePhotos } from './data'
import { useDate } from './people'
import { href, openOver } from './route'
import { Missing } from './Person'
import type { DatedPhoto } from './types'
import { YearScale, type Mark } from './YearScale'

const ROW = 132, GAP = 2
/** Faster than this, in pixels per millisecond, nobody sees a photo: only its place is drawn. */
const TOO_FAST = 6

export function Photos() {
  const t = useT(), may = useMay(), all = usePhotos(), date = useDate(), photos = all.data?.photos
  const marks = useMemo(() => {
    const years: (Mark & { first: number })[] = []
    for (const p of photos ?? []) {
      const text = (p.date?.endsWith('s') ? date(p.date) : p.date?.slice(0, 4)) ?? t('hub.person.noDate'), last = years[years.length - 1]
      if (last?.text === text) last.count++
      else years.push({ id: `year-${p.date ? text : 0}`, text, count: 1, first: p.id })
    }
    return years
  }, [photos, t]) // eslint-disable-line react-hooks/exhaustive-deps
  if (all.error && !photos) return <Missing error={all.error} retry={() => all.refetch()} title={t('hub.nav.photos')} />
  return (
    <div className="flex flex-1">
      <div className="min-w-0 flex-1">
        <Head title={t('hub.nav.photos')} about={photos && <span className="flex min-h-control flex-wrap items-center justify-between gap-x-3">{t('hub.photos', { n: photos.length })}{may.send && <a href={href('send')} className={`${SECONDARY} text-ink`}><Icon name="plus" />{t('hub.nav.send')}</a>}</span>} />
        {!photos ? <Loading /> : photos.length ? <Rows project={all.data!.tree} photos={photos} marks={marks} /> : <EmptyState icon="photo" title={t('hub.noPhotos')} />}
      </div>
      {!!photos?.length && <YearScale label={t('hub.photos.years')} marks={marks} />}
    </div>
  )
}

const Loading = () => <div role="status" aria-label={useT()('hub.loading')} className="grid gap-0.5">{[3, 2, 3, 2, 3].map((n, i) => <div key={i} className="flex gap-0.5">{Array.from({ length: n }, (_, j) => <Skeleton key={j} className="h-33 flex-1 rounded-none" />)}</div>)}</div>

interface Seen { from: number; to: number; /** Whose pictures are fetched. */ pictures: [number, number] }

function Rows({ project, photos, marks }: { project: string; photos: DatedPhoto[]; marks: (Mark & { first: number })[] }) {
  const box = useRef<HTMLDivElement>(null), [width, setWidth] = useState(0)
  const [seen, setSeen] = useState<Seen>({ from: 0, to: -1, pictures: [0, -1] })
  useLayoutEffect(() => {
    const read = () => setWidth(box.current!.clientWidth), watch = new ResizeObserver(read)
    read(); watch.observe(box.current!)
    return () => watch.disconnect()
  }, [])
  const { rows, tops, height, topOf } = useMemo(() => {
    const rows = photoRows(photos.map(p => clampRatio(p.width / p.height)), width, ROW, GAP), tops: number[] = [], topOf = new Map<number, number>()
    let height = 0
    for (const r of rows) { tops.push(height); for (const b of r.boxes) topOf.set(photos[b.index].id, height); height += r.height + GAP }
    return { rows, tops, height, topOf }
  }, [photos, width])
  const years = useMemo(() => new Map(marks.map(m => [m.first, m.text])), [marks])

  useLayoutEffect(() => {
    const el = box.current!, main = el.closest('main')!
    if (!rows.length) return
    let last = { top: main.scrollTop, at: performance.now() }, rest: ReturnType<typeof setTimeout>, frame = 0
    /** The last row that begins above `y`. */
    const rowAt = (y: number) => { let a = 0, b = tops.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (tops[m] <= y) a = m; else b = m - 1 } return a }
    const read = (still: boolean) => {
      const top = main.getBoundingClientRect().top - el.getBoundingClientRect().top, high = main.clientHeight
      const now = { top: main.scrollTop, at: performance.now() }, fast = !still && Math.abs(now.top - last.top) / Math.max(1, now.at - last.at) > TOO_FAST
      last = now
      const from = rowAt(top - high * 0.75), to = rowAt(top + high * 1.75)
      setSeen(was => {
        const pictures: [number, number] = fast ? was.pictures : [from, to]
        return was.from === from && was.to === to && was.pictures[0] === pictures[0] && was.pictures[1] === pictures[1] ? was : { from, to, pictures }
      })
    }
    read(true)
    const scroll = () => { frame ||= requestAnimationFrame(() => { frame = 0; read(false) }); clearTimeout(rest); rest = setTimeout(() => read(true), 120) }
    main.addEventListener('scroll', scroll, { passive: true })
    const watch = new ResizeObserver(() => read(true))
    watch.observe(main)
    return () => { main.removeEventListener('scroll', scroll); clearTimeout(rest); cancelAnimationFrame(frame); watch.disconnect() }
  }, [rows, tops])

  return (
    <div ref={box} className="relative" style={{ height }}>
      {width > 0 && marks.map(m => <span key={m.id} id={m.id} className="absolute left-0" style={{ top: topOf.get(m.first) }} />)}
      {rows.slice(seen.from, seen.to + 1).map((r, n) => {
        const i = seen.from + n
        return <Row key={i} row={r} top={tops[i]} project={project} photos={photos} years={years} pictures={i >= seen.pictures[0] && i <= seen.pictures[1]} />
      })}
    </div>
  )
}

const Row = memo(function Row({ row, top, project, photos, years, pictures }: { row: PhotoRow; top: number; project: string; photos: DatedPhoto[]; years: ReadonlyMap<number, string>; pictures: boolean }) {
  const t = useT(), date = useDate()
  return (
    <div className="absolute left-0 flex" style={{ top, gap: GAP }}>
      {row.boxes.map(b => {
        const p = photos[b.index], year = years.get(p.id)
        return (
          <button key={p.id} type="button" data-photo={p.id} aria-label={[t('hub.photo'), date(p.date) ?? t('hub.person.noDate')].join(', ')} onClick={() => openOver('photo', p.id, 'all')}
            className="relative block shrink-0 bg-raised focus-visible:z-10" style={{ width: b.width, height: row.height }}>
            {pictures && <img src={photoUrl(project, p.id, Math.max(b.width, row.height) * devicePixelRatio > 400 ? 640 : 320)} alt="" decoding="async" draggable={false} className="size-full object-cover" />}
            {year && <span className="absolute left-0 top-0 bg-page/85 px-2 text-sm font-semibold leading-7 text-ink tabular-nums">{year}</span>}
          </button>
        )
      })}
    </div>
  )
})
