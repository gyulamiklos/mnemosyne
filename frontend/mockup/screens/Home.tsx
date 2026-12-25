import { EmptyState, SearchField } from '../../src/ui'
import { Sheet } from '../../src/hub/Sheet'
import { LEAD } from '../model/seed'
import { useAgo, useFamily, useHome, useNameOf, useSearch, useSession, type Day } from '../model/store'
import { shortName, shortPlace, useDate } from '../parts/people'
import { PhotoRows, photoUrl } from '../parts/pictures'
import { href, openOver, useOverlay } from '../../src/hub/route'
import { useText } from '../texts'
import { Notice, Page, PersonRow, Section } from './bits'

export function Home() {
  const t = useText(), date = useDate(), ago = useAgo(), nameOf = useNameOf()
  const index = useFamily()
  const { me } = useSession()
  const { days, news, draftSize, toReview, openQuestions, returned } = useHome()
  const search = useOverlay('search')
  const lead = index.photo.get(LEAD.photo), event = index.event.get(LEAD.event)
  const when = (d: Day) => d.inDays === 0 ? t('day.today') : d.inDays === 1 ? t('day.tomorrow') : t('day.in', { n: d.inDays })
  return (
    <Page title={t('home.hello', { name: shortName(index.person.get(me ?? 0)) })}>
      <div className="space-y-3">
        {toReview > 0 && <Notice icon="check" title={t('home.review', { n: toReview })} hint={t('home.reviewHint')} to={href('review')} />}
        {returned && <Notice icon="refresh" title={t('home.returned')} hint={returned.reply} to={href(draftSize ? 'draft' : 'home')} />}
        {draftSize > 0 && <Notice icon="edit" title={t('home.draft', { n: draftSize })} hint={t('home.draftHint')} to={href('draft')} />}
        {!!openQuestions && <Notice icon="upload" title={t('home.upload')} hint={t('home.uploadHint', { n: openQuestions })} to={href('settle')} />}
      </div>
      {lead && event && (
        <a href={href('event', event.id)} className="mt-6 block">
          <img src={photoUrl(lead)} alt="" className="w-full rounded-lg object-cover" style={{ aspectRatio: `${lead.width} / ${lead.height}` }} />
          <span className="mt-2 block text-lg font-semibold">{event.title}</span>
          <span className="block text-soft">{[date(event.date), shortPlace(event.place)].filter(Boolean).join(' · ')}</span>
        </a>
      )}
      <button type="button" onClick={() => search.open()} className="mt-6 flex h-control w-full items-center rounded-lg border border-edge bg-raised px-3 text-left text-soft">{t('search.placeholder')}</button>
      <div className="mt-8 grid gap-8 wide:grid-cols-2">
        <Section title={t('home.new')}>
          <ul className="divide-y divide-line">
            {news.map(n => {
              const by = shortName(index.person.get(n.by)), about = n.kind === 'event' || n.kind === 'photos' ? index.event.get(n.on)?.title : nameOf(index.person.get(n.on))
              return (
                <li key={n.id} className="py-3">
                  <a href={href(n.kind === 'event' || n.kind === 'photos' ? 'event' : 'person', n.on)} className="block min-h-11 hover:underline">
                    <span className="block font-medium">{t(`news.${n.kind}`, { by, n: n.photos?.length ?? 0 })}</span>
                    <span className="block text-sm text-soft">{about} · {ago(n.hoursAgo)}</span>
                  </a>
                  {n.photos && <div className="mt-2"><PhotoRows photos={n.photos.flatMap(id => index.photo.get(id) ?? [])} list={`event:${n.on}`} row={90} gap={4} /></div>}
                </li>
              )
            })}
          </ul>
        </Section>
        <Section title={t('home.days')}>
          {!days.length && <p className="text-soft">{t('home.noDays')}</p>}
          <ul className="divide-y divide-line">
            {days.map(d => (
              <li key={d.key}><a href={href(d.person ? 'person' : 'event', d.person ?? d.event)} className="flex min-h-14 items-center justify-between gap-4 py-2 hover:underline">
                <span className="min-w-0"><span className="block font-medium">{d.person ? nameOf(index.person.get(d.person)) : index.event.get(d.event!)?.title}</span><span className="block text-sm text-soft">{t(`day.${d.kind}`, { n: d.years })}</span></span>
                <span className="shrink-0 text-sm text-soft">{when(d)}</span>
              </a></li>
            ))}
          </ul>
        </Section>
      </div>
    </Page>
  )
}

/** What was typed is in the address, so that Back from a person returns to the same results. */
export function SearchSheet({ onClose }: { onClose: () => void }) {
  const t = useText(), date = useDate()
  const index = useFamily()
  const { value } = useOverlay('search')
  const query = value === '1' || value == null ? '' : value
  const found = useSearch(query)
  return (
    <Sheet title={t('search')} onClose={onClose}>
      <div className="px-5 pb-6">
        <SearchField data-autofocus size="md" label={t('search.placeholder')} value={query} onChange={q => openOver('search', q || '1')} className="mb-4" />
        {found.empty ? <p className="text-soft">{t('search.start')}</p>
          : !found.total ? <EmptyState icon="search" title={t('search.none', { q: query })} hint={t('search.noneHint')} /> : <>
            {found.people.length > 0 && <Section title={`${t('search.people')} (${found.people.length})`}>{found.people.slice(0, 8).map(p => <PersonRow key={p.id} person={p} />)}</Section>}
            {found.events.length > 0 && <Section title={t('search.events')}>{found.events.map(e => <a key={e.id} href={href('event', e.id)} className="block min-h-11 py-2 hover:underline"><span className="block font-medium">{e.title}</span><span className="block text-sm text-soft">{date(e.date)}</span></a>)}</Section>}
            {found.stories.length > 0 && <Section title={t('search.stories')}>{found.stories.map(s => <a key={s.id} href={href('person', s.person_id)} className="block min-h-11 py-2 hover:underline"><span className="block font-medium">{s.title}</span><span className="block text-sm text-soft">{index.person.get(s.person_id)?.name}</span></a>)}</Section>}
            {found.photos.length > 0 && <Section title={`${t('search.photos')} (${found.photos.length})`}><PhotoRows photos={found.photos} list="all" row={90} gap={4} max={12} /></Section>}
          </>}
      </div>
    </Sheet>
  )
}
