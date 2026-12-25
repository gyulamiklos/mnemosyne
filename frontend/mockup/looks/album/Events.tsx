import { useEffect, useRef } from 'react'
import { useSettings } from '../../../src/SettingsContext'
import { Button, EmptyState, Icon } from '../../../src/ui'
import type { FamilyEvent, Photo } from '../../model/family'
import { useDraft, useFamily, useSession } from '../../model/store'
import { useWide } from '../../../src/hub/frame'
import { shortPlace, StoryText, useDate } from '../../parts/people'
import { photoUrl, thumbUrl, usePhotoLabel } from '../../parts/pictures'
import { href, navigate, openOver, useOverlay, useRoute } from '../../../src/hub/route'
import { PersonRow } from '../../screens/bits'
import { eventsByDecade } from '../../screens/Events'
import { decadeName, useText } from '../../texts'
import { Back, Foot, Head, Part, Prints, Register, SECONDARY } from './bits'

const ratio = (p: Photo) => p.width / p.height

export function Events() {
  const t = useText(), { lang } = useSettings(), wide = useWide()
  const { family } = useFamily()
  const decades = eventsByDecade(family.events)
  const marks = decades.map(d => ({ id: `decade-${d.decade ?? 0}`, text: d.decade == null ? t('photos.unknown') : String(d.decade), label: d.decade == null ? t('photos.unknown') : decadeName(t, lang, d.decade) }))
  const register = marks.length > 1 && <Register label={t('events.jump')} marks={marks} />
  return (
    <>
      <Head title={t('nav.events')} about={t('events.n', { n: family.events.length })} />
      {wide && register && <div className="sticky top-0 z-20 -mt-3 bg-page px-[calc(var(--edge)-0.7rem)] pb-1">{register}</div>}
      {!decades.length && <EmptyState icon="calendar" title={t('events.none')} />}
      <div className="px-(--edge) pb-10">
        {decades.map((d, i) => (
          <section key={marks[i].id} id={marks[i].id} className="scroll-mt-4 pt-3 pb-12 wide:scroll-mt-14">
            <h2 className="mb-5 text-[1.5rem] font-medium tabular-nums">{marks[i].label}</h2>
            <ul className="space-y-10 wide:flex wide:flex-wrap wide:gap-x-9 wide:gap-y-9 wide:space-y-0">{d.events.map(e => <li key={e.id} className="max-w-full"><EventPrint event={e} /></li>)}</ul>
          </section>
        ))}
      </div>
      {!wide && register && <Foot className="px-2! py-1!">{register}</Foot>}
    </>
  )
}

/** Up to three of its photographs in one mounted row, the title under them like a caption. */
function EventPrint({ event }: { event: FamilyEvent }) {
  const date = useDate(), wide = useWide()
  const photos = (useFamily().photosAt.get(event.id) ?? []).slice(0, 3)
  const sum = photos.reduce((n, p) => n + ratio(p), 0), high = wide ? 170 : 250, rim = wide ? 16 : 10, gap = wide ? 12 : 8
  const width = Math.max(sum * high + photos.length * rim + (photos.length - 1) * gap, wide ? 250 : 0)
  return (
    <a href={href('event', event.id)} className="group block max-w-full" style={wide || photos.length ? { width } : undefined}>
      {photos.length > 0 && <span className="mb-3.5 flex" style={{ gap }}>
        {photos.map(p => <span key={p.id} className="mounted h-auto! w-auto! min-w-0" style={{ flex: `${ratio(p)} 1 0`, maxWidth: ratio(p) * high + rim }}><img src={(photos.length > 1 ? thumbUrl : photoUrl)(p)} alt="" loading="lazy" className="w-full object-cover" style={{ aspectRatio: ratio(p) }} /></span>)}
      </span>}
      <span className="block font-title text-[1.25rem] font-medium leading-snug text-balance group-hover:underline wide:text-[1.15rem]">{event.title}</span>
      <span className="mt-0.5 block text-soft wide:text-sm">{[date(event.date), shortPlace(event.place)].filter(Boolean).join(', ')}</span>
    </a>
  )
}

/** An event in a list, with a small print of its first photo. */
export function EventLine({ event }: { event: FamilyEvent }) {
  const date = useDate(), photo = useFamily().photosAt.get(event.id)?.[0]
  return (
    <a href={href('event', event.id)} className="group flex min-h-16 items-center gap-4 py-2">
      <span className="grid w-16 shrink-0 place-items-center">{photo ? <span className="mounted h-13! w-16! p-[3px]!"><img src={thumbUrl(photo)} alt="" loading="lazy" className="size-full object-cover" /></span> : <Icon name="calendar" className="size-6 text-soft" />}</span>
      <span className="min-w-0"><span className="block font-title text-[1.05rem] font-medium leading-snug group-hover:underline">{event.title}</span><span className="block text-sm text-soft">{date(event.date)}</span></span>
    </a>
  )
}

/** From which side the page came; read once by the page that opens. */
let turned = 0

export function EventPage() {
  const t = useText(), date = useDate(), labelOf = usePhotoLabel()
  const wide = useWide()
  const { id } = useRoute(), index = useFamily(), { role } = useSession(), { touches } = useDraft()
  const edit = useOverlay('edit')
  const from = useRef(turned)
  useEffect(() => { turned = 0 }, [])
  const all = eventsByDecade(index.family.events).flatMap(d => d.events), at = all.findIndex(e => e.id === Number(id))
  const event = all[at], newer = all[at - 1], older = all[at + 1]
  // Turning a page is not a step: Back leads to the timeline.
  const turn = (to: FamilyEvent | undefined, side: 1 | -1) => { if (to) { turned = side; navigate(href('event', to.id), { replace: true }) } }
  const finger = useRef<{ x: number; y: number } | null>(null)
  if (!event) return <EmptyState icon="calendar" title={t('notFound')} hint={t('notFoundHint')} action={<a className={SECONDARY} href={href('events')}>{t('nav.events')}</a>} />
  const photos = index.photosAt.get(event.id) ?? [], people = index.peopleAt.get(event.id) ?? [], list = `event:${event.id}`
  const [lead, ...rest] = photos
  const change = <Button size="md" variant="primary" icon="edit" onClick={() => edit.open(`event:${event.id}`)}>{t(role === 'viewer' ? 'person.correct' : 'edit')}</Button>
  const picture = lead && (
    <button type="button" data-photo={lead.id} aria-label={labelOf(lead)} onClick={() => openOver('photo', lead.id, list)} className="mx-auto block w-full" style={{ maxWidth: `calc(${wide ? 34 : 24}rem * ${ratio(lead)})` }}>
      <img src={photoUrl(lead)} alt="" className="on-leaf w-full object-cover" style={{ aspectRatio: ratio(lead) }} />
    </button>
  )
  const words = <>
    <h1 className="text-[1.9rem] font-medium leading-[1.2] text-balance wide:text-[2.2rem]">{event.title}</h1>
    <p className="mt-2 text-soft">{[date(event.date), event.place].filter(Boolean).join(', ')}{touches('event', event.id) && <span className="block text-link">{t('person.changed')}</span>}</p>
  </>
  const about = event.description && <StoryText text={event.description} className="max-w-[62ch] font-title text-[1.1rem] leading-[1.65]" />
  const more = rest.length > 0 && <Part title={t('events.photos')}><Prints photos={rest} list={list} row={wide ? 200 : 150} /></Part>
  const there = people.length > 0 && <Part title={t('events.people')}><div className="grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-1 wide:grid-cols-[repeat(auto-fill,minmax(19rem,1fr))]">{people.map(p => <PersonRow key={p} person={index.person.get(p)!} />)}</div></Part>
  const page = (to: FamilyEvent | undefined, side: 1 | -1) => to
    ? <button type="button" onClick={() => turn(to, side)} className={`group flex min-h-16 min-w-0 items-center gap-2.5 ${side > 0 ? 'justify-end text-right' : 'text-left'}`}>
        {side < 0 && <Icon name="chevron-left" className="size-5 shrink-0 text-soft" />}
        <span className="min-w-0"><span className="line-clamp-2 font-title font-medium leading-snug group-hover:underline">{to.title}</span><span className="block text-sm text-soft">{to.year}</span></span>
        {side > 0 && <Icon name="chevron-right" className="size-5 shrink-0 text-soft" />}
      </button>
    : <span />
  const pages = <nav aria-label={t('nav.events')} className="mt-12 grid grid-cols-2 gap-6 border-t border-line pt-4">{page(newer, -1)}{page(older, 1)}</nav>
  if (wide) return (
    <div className="leaf-turn flex-1" style={{ '--from': `${from.current * 32}px` } as React.CSSProperties}>
      <div className={lead ? 'grid grid-cols-[minmax(0,1.45fr)_minmax(24rem,1fr)]' : ''}>
        {lead && <div className="on-photo grid place-items-center bg-leaf p-[clamp(2rem,4vw,4rem)]">{picture}</div>}
        <div className={`min-w-0 bg-sheet px-10 py-10 ${lead ? '' : 'mx-(--edge)'}`}><a href={href('events')} className="mb-5 inline-flex items-center gap-1.5 text-sm text-soft hover:text-ink"><Icon name="chevron-left" className="size-4" />{t('nav.events')}</a>{words}<div className="mt-6 mb-7">{about}</div>{change}</div>
      </div>
      <div className="px-(--edge) pt-10 pb-14">{more}{there}{pages}</div>
    </div>
  )
  return (
    <>
      <article className="leaf-turn touch-pan-y touch-pinch-zoom pb-6" style={{ '--from': `${from.current * 64}px` } as React.CSSProperties}
        onTouchStart={e => { const f = e.touches[0]; finger.current = e.touches.length === 1 && f.clientX > 24 && f.clientX < innerWidth - 24 ? { x: f.clientX, y: f.clientY } : null }}
        onTouchEnd={e => {
          const f = e.changedTouches[0], a = finger.current
          finger.current = null
          if (!a || Math.abs(f.clientX - a.x) < 80 || Math.abs(f.clientY - a.y) > 50) return
          if (f.clientX < a.x) turn(older, 1); else turn(newer, -1)
        }}>
        {lead
          ? <header className="on-photo bg-leaf px-5 pt-[calc(1.5rem+var(--safe-top))] pb-8">{picture}<div className="mt-7">{words}</div></header>
          : <header className="px-(--edge) pt-[calc(1.75rem+var(--safe-top))]">{words}</header>}
        <div className="px-(--edge) pt-8">{about && <div className="mb-10">{about}</div>}{more}{there}{pages}</div>
      </article>
      <Foot className="flex justify-between"><Back to={href('events')} />{change}</Foot>
    </>
  )
}
