import { Fragment } from 'react'
import type { Line } from '../../../src/familyLines'
import { LineBand, lineColour, LineLetters, useLines } from '../../../src/lineMarks'
import { useSettings } from '../../../src/SettingsContext'
import { Button, EmptyState, Icon } from '../../../src/ui'
import type { FamilyEvent, Photo } from '../../model/family'
import { useDraft, useFamily, useSession } from '../../model/store'
import { useWide } from '../../../src/hub/frame'
import { shortPlace, StoryText, useDate } from '../../parts/people'
import { photoUrl, thumbUrl, usePhotoLabel } from '../../parts/pictures'
import { href, openOver, useOverlay, useRoute } from '../../../src/hub/route'
import { PersonRow } from '../../screens/bits'
import { eventsByDecade } from '../../screens/Events'
import { decadeName, useText } from '../../texts'
import { Back, FIELD, Foot, Head, NoneOnLine, Part, Prints, SECONDARY } from './bits'
import { fadedColour, LineKey, useOwnLines, useView } from './lines'

const ratio = (p: Photo) => p.width / p.height

/** A place to jump to on a long page. */
export function Jump({ label, marks }: { label: string; marks: { id: string; label: string }[] }) {
  return (
    <select aria-label={label} className={`${FIELD} h-control w-auto! px-2 text-sm`} value="" onChange={e => document.getElementById(e.target.value)?.scrollIntoView()}>
      <option value="">{label}</option>
      {marks.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
    </select>
  )
}

export function Events() {
  const t = useText(), { lang } = useSettings(), wide = useWide()
  const { family, eventsOf } = useFamily(), lines = useOwnLines(), { who } = useView()
  const events = family.events.filter(e => lines.picked(lines.event(e)) && (!wide || who === null || eventsOf.get(who)?.includes(e)))
  const marks = eventsByDecade(events).map(d => ({ id: `decade-${d.decade ?? 0}`, label: d.decade == null ? t('photos.unknown') : decadeName(t, lang, d.decade) }))
  return (
    <>
      <Head title={t('nav.events')} about={t('events.n', { n: events.length })}>{marks.length > 1 && <Jump label={t('events.jump')} marks={marks} />}{wide && <LineKey />}</Head>
      {!family.events.length ? <EmptyState icon="calendar" title={t('events.none')} /> : !events.length ? <NoneOnLine /> : <div className="px-(--edge) pt-1 pb-10"><Timeline events={eventsByDecade(events).flatMap(d => d.events)} decades /></div>}
      {!wide && <Foot className="py-0!"><LineKey /></Foot>}
    </>
  )
}

const LANE = 13

/**
 * Events along the four lines, the newest first. Each line runs in a lane of its own from its first event
 * on, and an event is a station on the lines of those who were there.
 */
export function Timeline({ events, decades, small }: { events: FamilyEvent[]; decades?: boolean; small?: boolean }) {
  const t = useText(), { lang } = useSettings()
  const { heads } = useLines()!, lines = useOwnLines()
  const on = events.map(lines.event)
  const lanes = heads.map(h => h.line).filter(l => on.some(o => o.includes(l)))
  const oldest = new Map(lanes.map(l => [l, on.reduce((last, o, i) => o.includes(l) ? i : last, 0)]))
  const decadeOf = (e: FamilyEvent | undefined) => e?.year == null ? null : Math.floor(e.year / 10) * 10
  return (
    <ol className="timeline" data-small={small || undefined} style={{ '--lanes': `${Math.max(1, lanes.length) * LANE + 3}px` } as React.CSSProperties}>
      {events.map((e, i) => {
        const decade = decadeOf(e), begins = decades && (i === 0 || decade !== decadeOf(events[i - 1]))
        return (
          <Fragment key={e.id}>
            {begins && <li id={`decade-${decade ?? 0}`} className="timeline-row scroll-mt-2"><Track lanes={lanes} on={null} at={i - 0.5} oldest={oldest} first={i === 0} /><h2 className="timeline-decade">{decade == null ? t('photos.unknown') : decadeName(t, lang, decade)}</h2></li>}
            <li className="timeline-row"><Track lanes={lanes} on={on[i]} at={i} oldest={oldest} first={i === 0 && !begins} /><Stop event={e} on={on[i]} small={small} /></li>
          </Fragment>
        )
      })}
    </ol>
  )
}

function Track({ lanes, on, at, oldest, first }: { lanes: Line[]; on: Line[] | null; at: number; oldest: Map<Line, number>; first: boolean }) {
  const { line } = useView()
  const x = (l: Line) => lanes.indexOf(l) * LANE, here = on?.length ? on : null
  return (
    <span aria-hidden="true" className="track">
      {lanes.map(l => at <= oldest.get(l)! && <span key={l} className="track-line" data-first={first || undefined} data-last={at === oldest.get(l) || undefined} style={{ left: x(l) + 4, background: line === null || line === l ? lineColour(l) : fadedColour(l) }} />)}
      {here && here.length > 1 && <span className="track-bar" style={{ left: x(here[0]) + 7, width: x(here[here.length - 1]) - x(here[0]) }} />}
      {here?.map(l => <span key={l} className="track-stop" style={{ left: x(l) }} />)}
    </span>
  )
}

/** One event: the title at the height of its station, then the day, then up to three photographs. */
function Stop({ event, on, small }: { event: FamilyEvent; on: Line[]; small?: boolean }) {
  const date = useDate(), wide = useWide()
  const photos = (useFamily().photosAt.get(event.id) ?? []).slice(0, small ? 0 : 3), high = wide ? 132 : photos.length === 1 ? 190 : 120
  return (
    <a href={href('event', event.id)} className="timeline-stop group">
      <span className="min-w-0 flex-1">
        <span className="block font-semibold leading-snug text-balance group-hover:underline">{event.title}<LineLetters lines={on} className="ml-1.5 text-sm" /></span>
        <span className="mt-0.5 block text-soft wide:text-sm">{[date(event.date), shortPlace(event.place)].filter(Boolean).join(', ')}</span>
      </span>
      {photos.length > 0 && <span className="timeline-photos">{photos.map(p => <img key={p.id} src={(photos.length > 1 ? thumbUrl : photoUrl)(p)} alt="" loading="lazy" className="min-w-0 rounded object-cover" style={{ flex: `${ratio(p)} 1 0`, maxWidth: ratio(p) * high, aspectRatio: ratio(p) }} />)}</span>}
    </a>
  )
}

export function EventPage() {
  const t = useText(), date = useDate(), labelOf = usePhotoLabel()
  const wide = useWide()
  const { id } = useRoute(), index = useFamily(), { role } = useSession(), { touches } = useDraft(), lines = useOwnLines()
  const edit = useOverlay('edit')
  const event = index.event.get(Number(id))
  if (!event) return <EmptyState icon="calendar" title={t('notFound')} hint={t('notFoundHint')} action={<a className={SECONDARY} href={href('events')}>{t('nav.events')}</a>} />
  const photos = index.photosAt.get(event.id) ?? [], people = index.peopleAt.get(event.id) ?? [], list = `event:${event.id}`, on = lines.event(event)
  const [lead, ...rest] = photos
  const change = <Button size="md" variant="primary" icon="edit" onClick={() => edit.open(`event:${event.id}`)}>{t(role === 'viewer' ? 'person.correct' : 'edit')}</Button>
  const picture = lead && (
    <button type="button" data-photo={lead.id} aria-label={labelOf(lead)} onClick={() => openOver('photo', lead.id, list)} className="block w-full" style={wide ? { maxWidth: `calc(34rem * ${ratio(lead)})` } : undefined}>
      <img src={photoUrl(lead)} alt="" className="w-full object-cover wide:rounded-lg" style={{ aspectRatio: ratio(lead), maxHeight: wide ? undefined : '30rem' }} />
    </button>
  )
  const words = <>
    <h1 className="text-[1.6rem] font-semibold leading-tight tracking-[-0.015em] text-balance">{event.title}</h1>
    <p className="mt-1.5 text-soft">{[date(event.date), event.place].filter(Boolean).join(', ')}{touches('event', event.id) && <span className="block font-medium text-ink">{t('person.changed')}</span>}</p>
  </>
  const about = event.description && <StoryText text={event.description} className="mt-5 max-w-[66ch] text-[1.05rem] leading-[1.6]" />
  const more = rest.length > 0 && <Part title={t('events.photos')}><Prints photos={rest} list={list} row={wide ? 180 : 140} plain /></Part>
  const there = people.length > 0 && <Part title={t('events.people')}>{people.map(p => <PersonRow key={p} person={index.person.get(p)!} />)}</Part>
  if (wide) return (
    <article className="grid flex-1 grid-cols-[minmax(0,1fr)_23.25rem]">
      <div className="min-w-0 px-(--edge) pt-4 pb-14">
        <div className="mb-4 flex items-center justify-between"><a href={href('events')} className="inline-flex h-control items-center gap-1.5 text-sm text-soft hover:text-ink"><Icon name="chevron-left" className="size-4" />{t('nav.events')}</a>{change}</div>
        {picture && <div className="mb-5" style={{ maxWidth: `calc(34rem * ${ratio(lead)})` }}>{picture}<LineBand lines={on} className="mt-1.5 h-1.5!" /></div>}
        {words}{about}<div className="mt-9">{more}</div>
      </div>
      <div className="border-l border-line bg-sheet px-5 pt-4 pb-10">{there}</div>
    </article>
  )
  return (
    <>
      <article className="bg-sheet pb-8">
        {picture ? <div className="pt-(--safe-top)">{picture}<LineBand lines={on} className="h-1.5!" /></div> : <div className="h-[calc(1rem+var(--safe-top))]" />}
        <div className="px-(--edge) pt-5">{words}{about}<div className="mt-8">{there}</div>{rest.length > 0 && <div className="mt-9">{more}</div>}</div>
      </article>
      <Foot className="flex justify-between"><Back to={href('events')} />{change}</Foot>
    </>
  )
}
