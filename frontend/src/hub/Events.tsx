/** What happened in the family: a line of time by decades, the newest first, and one event with its photos and people. */
import { useMemo } from 'react'
import { useSettings, useT } from '../SettingsContext'
import { Button, EmptyState, SkeletonList } from '../ui'
import { ApiError, photoUrl } from './api'
import { Back, Foot, Head, Part } from './bits'
import { useEvent, useEvents, useMe } from './data'
import { decadeName } from './dates'
import { PersonRow, useDate, useWhen } from './people'
import { Missing } from './Person'
import { PhotoRows } from './PhotoRows'
import { href, openOver, useRoute } from './route'
import { StoryText } from './Story'
import type { AllEvents, DatedPhoto, PhotoSize } from './types'
import { YearScale } from './YearScale'

type Line = AllEvents['events'][number]
const ratio = (p: PhotoSize) => p.width / p.height

export function Events() {
  const t = useT(), { lang } = useSettings(), all = useEvents(), events = all.data?.events
  const decades = useMemo(() => {
    const found: { id: string; text: string; count: number; events: Line[] }[] = []
    for (const e of events ?? []) {
      const decade = e.date ? Math.floor(Number(e.date.slice(0, 4)) / 10) * 10 : null, id = `decade-${decade ?? 0}`, last = found[found.length - 1]
      if (last?.id === id) { last.events.push(e); last.count++ }
      else found.push({ id, text: decade == null ? t('hub.person.noDate') : decadeName(decade, lang), count: 1, events: [e] })
    }
    return found
  }, [events, lang, t])
  if (all.error && !events) return <Missing error={all.error} retry={() => all.refetch()} title={t('hub.events')} />
  return (
    <div className="flex flex-1">
      <div className="min-w-0 flex-1 pb-6">
        <Head title={t('hub.events')} about={events && t('hub.events.n', { n: events.length })} />
        {!events ? <div className="px-4"><SkeletonList label={t('hub.loading')} shape="rows" /></div> : !events.length && <EmptyState icon="calendar" title={t('hub.events.none')} />}
        {decades.map(d => (
          <section key={d.id} id={d.id} className="mb-10 scroll-mt-3">
            <h2 className="mb-3 px-4 text-heading font-semibold tabular-nums">{d.text}</h2>
            <ul className="space-y-8">{d.events.map(e => <li key={e.id}><EventPrint project={all.data!.tree} event={e} /></li>)}</ul>
          </section>
        ))}
      </div>
      {!!events?.length && <YearScale label={t('hub.events.jump')} marks={decades} />}
    </div>
  )
}

/** Its first photos in one row, whole; a single upright one has the words beside it. */
function EventPrint({ project, event }: { project: string; event: Line }) {
  const t = useT(), when = useWhen(), { photos } = event
  const beside = photos.length > 0 && photos.reduce((n, p) => n + ratio(p), 0) < 1.25
  return (
    <a href={href('event', event.id)} className={beside ? 'flex items-end' : 'block'}>
      {photos.length > 0 && <span className={`flex gap-0.5 ${beside ? 'w-[46%] shrink-0' : ''}`}>
        {photos.map(p => <img key={p.id} src={photoUrl(project, p.id, photos.length > 1 ? 640 : 1280)} alt="" loading="lazy" decoding="async" className="min-w-0 bg-raised object-cover" style={{ flex: `${ratio(p)} 1 0`, aspectRatio: ratio(p) }} />)}
      </span>}
      <span className={`block min-h-11 min-w-0 px-4 ${beside ? '' : photos.length ? 'pt-2.5' : ''}`}><span className="block font-semibold leading-snug">{event.title ?? t('hub.event')}</span><span className="block text-soft">{when(event)}</span></span>
    </a>
  )
}

export function EventPage() {
  const t = useT(), date = useDate(), { id } = useRoute(), one = useEvent(Number(id)), { data } = one, { role } = useMe()
  if (!data) return one.error || !Number.isSafeInteger(Number(id)) ? <Missing error={one.error ?? new ApiError(404)} retry={() => one.refetch()} back="events" />
    : <div role="status" aria-label={t('hub.loading')}><div className="aspect-3/2 w-full bg-raised" /></div>
  const { tree, event, photos: [lead, ...rest], people } = data
  const label = (p: DatedPhoto) => [t('hub.photo'), date(p.date)].filter(Boolean).join(', '), open = (p: DatedPhoto) => openOver('photo', p.id, `event:${event.id}`)
  return (
    <>
      {lead && <button type="button" data-photo={lead.id} aria-label={label(lead)} onClick={() => open(lead)} className="mb-0.5 block w-full"><img src={photoUrl(tree, lead.id, 1280)} alt="" className="w-full bg-raised object-cover" style={{ aspectRatio: Math.max(ratio(lead), 0.8) }} /></button>}
      {rest.length > 0 && <PhotoRows photos={rest} src={p => photoUrl(tree, p.id, 640)} label={label} onOpen={open} row={170} gap={2} />}
      <article className={`px-4 pb-8 ${lead ? 'pt-5' : 'pt-[calc(1rem+var(--safe-top))]'}`}>
        <h1 className="text-title font-semibold leading-[1.15] tracking-[-0.01em] text-balance">{event.title ?? t('hub.event')}</h1>
        <p className="mt-1.5 mb-5 text-soft">{[date(event.date), event.place].filter(Boolean).join(', ')}</p>
        {event.description && <StoryText text={event.description} className="mb-8 max-w-[66ch] leading-relaxed" />}
        {people.length > 0 && <Part title={t('hub.events.people')}>{people.map(p => <PersonRow key={p.id} project={tree} person={p} href={href('person', p.id)} />)}</Part>}
      </article>
      <Foot className="buttons"><Back to={href('events')} />{role === 'administrator' && <Button size="md" icon="share" onClick={() => openOver('gathering', `new:${event.id}`)}>{t('hub.gathering.forGuests')}</Button>}</Foot>
    </>
  )
}
