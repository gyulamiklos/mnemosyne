import { useSettings } from '../../src/SettingsContext'
import { Button, EmptyState } from '../../src/ui'
import type { FamilyEvent } from '../model/family'
import { useDraft, useFamily, useSession } from '../model/store'
import { useWide } from '../../src/hub/frame'
import { shortPlace, StoryText, useDate } from '../parts/people'
import { PhotoRows, thumbUrl } from '../parts/pictures'
import { href, useOverlay, useRoute } from '../../src/hub/route'
import { decadeName, useText } from '../texts'
import { Page, PersonRow, Section } from './bits'

/** Events by decade, the newest first; those without a year last. */
export function eventsByDecade(events: FamilyEvent[]): { decade: number | null; events: FamilyEvent[] }[] {
  const found = new Map<number | null, FamilyEvent[]>()
  for (const e of [...events].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))) {
    const decade = e.year == null ? null : Math.floor(e.year / 10) * 10
    found.set(decade, [...(found.get(decade) ?? []), e])
  }
  return [...found].map(([decade, list]) => ({ decade, events: list }))
}

export function Events() {
  const t = useText(), date = useDate(), { lang } = useSettings()
  const index = useFamily()
  const decades = eventsByDecade(index.family.events)
  const name = (d: number | null) => d == null ? t('photos.unknown') : decadeName(t, lang, d)
  return (
    <Page title={t('nav.events')} about={t('events.n', { n: index.family.events.length })} actions={
      <select aria-label={t('events.jump')} className="h-control rounded-lg border border-edge bg-raised px-2" value="" onChange={e => document.getElementById(`decade-${e.target.value}`)?.scrollIntoView()}>
        <option value="">{t('events.jump')}</option>
        {decades.map(d => <option key={d.decade ?? 0} value={d.decade ?? 0}>{name(d.decade)}</option>)}
      </select>}>
      {!decades.length && <EmptyState icon="calendar" title={t('events.none')} />}
      {decades.map(d => (
        <section key={d.decade ?? 0} id={`decade-${d.decade ?? 0}`} className="mb-6 scroll-mt-3">
          <h2 className="mb-1 text-lg font-semibold tabular-nums">{name(d.decade)}</h2>
          <ul>
            {d.events.map(e => {
              const photo = index.photosAt.get(e.id)?.[0]
              return (
                <li key={e.id} className="border-b border-line"><a href={href('event', e.id)} className="flex items-center gap-4 py-3 hover:bg-veil/8">
                  {photo ? <img src={thumbUrl(photo)} alt="" loading="lazy" className="size-20 shrink-0 rounded object-cover" /> : <span className="size-20 shrink-0 rounded bg-raised" />}
                  <span className="min-w-0"><span className="block font-medium">{e.title}</span><span className="block text-sm text-soft">{[date(e.date), shortPlace(e.place)].filter(Boolean).join(' · ')}</span></span>
                </a></li>
              )
            })}
          </ul>
        </section>
      ))}
    </Page>
  )
}

export function EventPage() {
  const t = useText(), date = useDate()
  const wide = useWide()
  const { id } = useRoute(), index = useFamily(), { role } = useSession(), { touches } = useDraft()
  const edit = useOverlay('edit')
  const event = index.event.get(Number(id))
  if (!event) return <EmptyState icon="calendar" title={t('notFound')} hint={t('notFoundHint')} action={<a className="text-link underline" href={href('events')}>{t('nav.events')}</a>} />
  const photos = index.photosAt.get(event.id) ?? [], people = index.peopleAt.get(event.id) ?? []
  return (
    <Page title={event.title} about={<>{[date(event.date), event.place].filter(Boolean).join(' · ')}{touches('event', event.id) && <span className="ml-2 text-link">{t('person.changed')}</span>}</>}
      actions={<Button size="md" icon="edit" onClick={() => edit.open(`event:${event.id}`)}>{t(role === 'viewer' ? 'person.correct' : 'edit')}</Button>}>
      {event.description && <StoryText text={event.description} className="mb-6 max-w-prose" />}
      {photos.length > 0 && <Section title={t('events.photos')}><PhotoRows photos={photos} list={`event:${event.id}`} row={wide ? 260 : 200} gap={4} /></Section>}
      {people.length > 0 && <Section title={t('events.people')}><div className="gap-x-8 wide:columns-2">{people.map(p => <div key={p} className="break-inside-avoid"><PersonRow person={index.person.get(p)!} /></div>)}</div></Section>}
    </Page>
  )
}
