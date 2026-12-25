import { useSettings } from '../../../src/SettingsContext'
import { Button, EmptyState } from '../../../src/ui'
import type { FamilyEvent, Photo } from '../../model/family'
import { useDraft, useFamily, useSession } from '../../model/store'
import { useWide } from '../../../src/hub/frame'
import { shortPlace, StoryText, useDate } from '../../parts/people'
import { PhotoRows, photoUrl, thumbUrl, usePhotoLabel } from '../../parts/pictures'
import { href, openOver, useOverlay, useRoute } from '../../../src/hub/route'
import { PersonRow } from '../../screens/bits'
import { eventsByDecade } from '../../screens/Events'
import { decadeName, useText } from '../../texts'
import { Back, Foot, Head, Part, SECONDARY, TimeScale } from '../../../src/hub/bits'

const ratio = (p: Photo) => p.width / p.height

export function Events() {
  const t = useText(), { lang } = useSettings(), wide = useWide()
  const { family } = useFamily()
  const decades = eventsByDecade(family.events)
  const marks = decades.map(d => ({ id: `decade-${d.decade ?? 0}`, text: d.decade == null ? t('photos.unknown') : decadeName(t, lang, d.decade), count: d.events.length }))
  const scale = <TimeScale label={t('events.jump')} marks={marks} />
  return (
    <>
      <Head title={t('nav.events')} about={t('events.n', { n: family.events.length })}>{wide && <div className="w-[clamp(15rem,23vw,20rem)] shrink-0">{scale}</div>}</Head>
      {!decades.length && <EmptyState icon="calendar" title={t('events.none')} />}
      {decades.map((d, i) => (
        <section key={marks[i].id} id={marks[i].id} className="mb-10 scroll-mt-3 wide:flex wide:scroll-mt-20 wide:px-6">
          <h2 className="mb-3 px-4 text-[1.35rem] font-semibold tabular-nums wide:w-44 wide:shrink-0 wide:px-0 wide:text-[1.6rem] wide:leading-none">{marks[i].text}</h2>
          <ul className="space-y-8 wide:flex wide:min-w-0 wide:flex-wrap wide:gap-x-6 wide:gap-y-8 wide:space-y-0">{d.events.map(e => <li key={e.id} className="max-w-full"><EventPrint event={e} /></li>)}</ul>
        </section>
      ))}
      {!wide && <Foot className="px-2!">{scale}</Foot>}
    </>
  )
}

/** Its photographs in one row, whole; a single upright one has the words beside it. */
function EventPrint({ event }: { event: FamilyEvent }) {
  const date = useDate(), wide = useWide()
  const photos = (useFamily().photosAt.get(event.id) ?? []).slice(0, 3)
  const sum = photos.reduce((n, p) => n + ratio(p), 0), beside = !wide && photos.length > 0 && sum < 1.25
  return (
    <a href={href('event', event.id)} className={`group block ${beside ? 'flex items-end' : ''}`} style={wide ? { width: Math.max(230, sum * 190 + 2 * (photos.length - 1)), maxWidth: '100%' } : undefined}>
      {photos.length > 0 && <span className={`flex gap-0.5 ${beside ? 'w-[46%] shrink-0' : ''}`}>
        {photos.map(p => <img key={p.id} src={(photos.length > 1 || wide ? thumbUrl : photoUrl)(p)} alt="" loading="lazy" className="min-w-0 object-cover" style={{ flex: `${ratio(p)} 1 0`, aspectRatio: ratio(p), maxWidth: wide ? ratio(p) * 190 : undefined }} />)}
      </span>}
      <span className={`block min-w-0 px-4 wide:px-0 ${beside ? '' : 'pt-2.5'}`}><span className="block text-[1.1rem] font-semibold leading-snug group-hover:underline wide:text-base">{event.title}</span><span className="block text-soft wide:text-sm">{[date(event.date), shortPlace(event.place)].filter(Boolean).join(', ')}</span></span>
    </a>
  )
}

/** An event in a list, with a small print of its first photo. */
export function EventLine({ event }: { event: FamilyEvent }) {
  const date = useDate(), photo = useFamily().photosAt.get(event.id)?.[0]
  return (
    <a href={href('event', event.id)} className="flex min-h-14 items-center gap-3 py-1.5 hover:bg-veil/6">
      {photo ? <img src={thumbUrl(photo)} alt="" loading="lazy" className="size-14 shrink-0 rounded-md object-cover" /> : <span className="size-14 shrink-0 rounded-md bg-raised" />}
      <span className="min-w-0"><span className="block font-medium">{event.title}</span><span className="block text-sm text-soft">{date(event.date)}</span></span>
    </a>
  )
}

export function EventPage() {
  const t = useText(), date = useDate(), labelOf = usePhotoLabel()
  const wide = useWide()
  const { id } = useRoute(), index = useFamily(), { role } = useSession(), { touches } = useDraft()
  const edit = useOverlay('edit')
  const event = index.event.get(Number(id))
  if (!event) return <EmptyState icon="calendar" title={t('notFound')} hint={t('notFoundHint')} action={<a className={SECONDARY} href={href('events')}>{t('nav.events')}</a>} />
  const photos = index.photosAt.get(event.id) ?? [], people = index.peopleAt.get(event.id) ?? [], list = `event:${event.id}`
  const [lead, ...rest] = photos
  const facts = <>{[date(event.date), event.place].filter(Boolean).join(', ')}{touches('event', event.id) && <span className="block text-link">{t('person.changed')}</span>}</>
  const change = <Button size="md" variant="primary" icon="edit" onClick={() => edit.open(`event:${event.id}`)}>{t(role === 'viewer' ? 'person.correct' : 'edit')}</Button>
  const pictures = lead && <>
    <button type="button" data-photo={lead.id} aria-label={labelOf(lead)} onClick={() => openOver('photo', lead.id, list)} className="mb-0.5 block w-full"><img src={photoUrl(lead)} alt="" className="w-full bg-raised object-cover" style={{ aspectRatio: Math.max(ratio(lead), wide ? 1.3 : 0.8) }} /></button>
    {rest.length > 0 && <PhotoRows photos={rest} list={list} row={wide ? 260 : 170} gap={2} />}
  </>
  const about = event.description && <StoryText text={event.description} className="mb-8 max-w-[66ch] leading-relaxed" />
  const there = people.length > 0 && <Part title={t('events.people')}>{people.map(p => <PersonRow key={p} person={index.person.get(p)!} />)}</Part>
  if (wide) return (
    <>
      <Head title={event.title}>{change}</Head>
      <div className={`grid flex-1 pb-12 ${lead ? 'grid-cols-[minmax(0,1fr)_25rem]' : 'max-w-3xl'}`}>
        {lead && <div className="min-w-0">{pictures}</div>}
        <div className="min-w-0 px-6"><p className="mb-4 text-soft">{facts}</p>{about}{there}</div>
      </div>
    </>
  )
  return (
    <>
      {pictures}
      <div className={`px-4 pb-8 ${lead ? 'pt-5' : 'pt-[calc(1rem+var(--safe-top))]'}`}>
        <h1 className="text-[1.75rem] font-semibold leading-[1.15] tracking-[-0.015em] text-balance">{event.title}</h1>
        <p className="mt-1.5 mb-5 text-soft">{facts}</p>
        {about}{there}
      </div>
      <Foot className="flex justify-between"><Back to={href('events')} />{change}</Foot>
    </>
  )
}
