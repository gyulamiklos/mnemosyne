import { useState } from 'react'
import { Button, EmptyState, Icon, IconButton, SearchField } from '../../../src/ui'
import type { Person } from '../../model/family'
import { sortPeople, useDraft, useFamily, useFamilyOf, useNameOf, useSession } from '../../model/store'
import { useWide } from '../../../src/hub/frame'
import { shortPlace, StoryText, useDate, yearsOf } from '../../parts/people'
import { DATA, PhotoRows, Portrait } from '../../parts/pictures'
import { href, useOverlay, useRoute } from '../../../src/hub/route'
import { PersonRow } from '../../screens/bits'
import { useText } from '../../texts'
import { Back, Foot, Head, Part, PRIMARY, SECONDARY } from '../../../src/hub/bits'
import { EventLine } from './Events'

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

export function People() {
  const t = useText(), wide = useWide()
  const index = useFamily()
  const [query, setQuery] = useState('')
  const people = sortPeople(index, index.family.persons.filter(p => fold(`${p.name} ${p.nickname ?? ''}`).includes(fold(query.trim()))))
  const filter = <SearchField size="md" label={t('person.filter')} value={query} onChange={setQuery} className={wide ? 'w-72' : ''} />
  return (
    <>
      <Head title={t('nav.people')} about={t('people.n', { n: index.family.persons.length })}>{wide && filter}</Head>
      {!people.length && <EmptyState icon="people" title={t('person.noMatch')} />}
      <ul className="grid gap-x-6 gap-y-1 px-4 pb-6 wide:grid-cols-[repeat(auto-fill,minmax(20rem,1fr))] wide:px-6">{people.map(p => <li key={p.id} className="min-w-0"><PersonRow person={p} /></li>)}</ul>
      {!wide && <Foot>{filter}</Foot>}
    </>
  )
}

export function PersonPage() {
  const { id } = useRoute()
  const wide = useWide()
  const index = useFamily(), t = useText(), nameOf = useNameOf()
  const { role } = useSession(), edit = useOverlay('edit'), search = useOverlay('search')
  const person = index.person.get(Number(id))
  if (!person) return <EmptyState icon="people" title={t('notFound')} hint={t('notFoundHint')} action={<a className={SECONDARY} href={href('people')}>{t('nav.people')}</a>} />
  const actions = <>
    <a href={href('tree', person.id)} className={`${SECONDARY} flex-1 wide:flex-none`}><Icon name="tree" />{t(wide ? 'person.inTree' : 'nav.tree')}</a>
    <Button size="md" variant="primary" icon="edit" className="flex-1 wide:flex-none" onClick={() => edit.open(`person:${person.id}`)}>{t(role === 'viewer' ? 'person.correct' : 'edit')}</Button>
  </>
  if (!wide) return (
    <>
      <article className="[--edge:1rem] pb-8">
        <Portrait person={person} large room={2.1} className="aspect-square w-full text-7xl" />
        <header className="px-4 pt-4"><h1 className="text-[1.75rem] font-semibold leading-[1.15] tracking-[-0.015em] text-balance">{nameOf(person)}</h1><LifeLine person={person} /></header>
        <Photos person={person} row={130} />
        <Life person={person} />
      </article>
      <Foot className="flex gap-2"><Back to={href('people')} />{actions}</Foot>
    </>
  )
  // The portrait stands in the corner, what is known under it, and the photographs run to the edge.
  return (
    <article className="person-page grid min-h-full grid-cols-[clamp(17rem,26vw,23rem)_minmax(0,1fr)] [--edge:2rem]">
      <div className="bg-rail pb-10"><Portrait person={person} large room={1.9} className="aspect-square w-full text-7xl" /><div className="mt-6"><Facts person={person} /></div></div>
      <div className="min-w-0 pb-12">
        <header className="flex flex-wrap items-start gap-3 px-8 pt-7">
          <div className="min-w-0 flex-1 basis-72"><h1 className="text-[2.1rem] font-semibold leading-tight tracking-[-0.02em] text-balance">{nameOf(person)}</h1><LifeLine person={person} /></div>
          {actions}<IconButton icon="search" size="md" variant="secondary" label={t('search')} onClick={() => search.open()} />
        </header>
        <Photos person={person} row={190} />
        <Relatives person={person} /><Rest person={person} />
      </div>
    </article>
  )
}

function LifeLine({ person }: { person: Person }) {
  const place = shortPlace(person.birth_place)
  return <p className="mt-1 text-soft tabular-nums">{[yearsOf(person), place].filter(Boolean).join(', ')}</p>
}

/** In the tree: half open it is the face, the name and what can be done; pulled up it is the page. */
export function PersonSheet({ person }: { person: Person }) {
  const t = useText(), nameOf = useNameOf()
  const { role } = useSession(), edit = useOverlay('edit')
  return (
    <article className="[--edge:1rem] pb-8">
      <header className="person-head flex">
        <Portrait person={person} large className="size-[9.25rem] shrink-0 text-5xl wide:size-44" />
        <div className="flex min-w-0 flex-1 flex-col justify-end pl-4 pr-3 pt-11 pb-1"><h1 className="text-[1.3rem] font-semibold leading-[1.15] tracking-[-0.01em] line-clamp-3 [overflow-wrap:anywhere]">{nameOf(person)}</h1><LifeLine person={person} /></div>
      </header>
      <div className="flex gap-2 px-4 pt-4">
        <a href={href('person', person.id)} className={`${PRIMARY} flex-1`}>{t('person.open')}</a>
        <a href={href('tree', person.id)} className={`${SECONDARY} flex-1`}>{t('tree.root')}</a>
        <IconButton size="md" variant="secondary" icon="edit" label={t(role === 'viewer' ? 'person.correct' : 'edit')} onClick={() => edit.open(`person:${person.id}`)} />
      </div>
      <Photos person={person} row={110} max={6} />
      <Life person={person} />
    </article>
  )
}

const Life = ({ person }: { person: Person }) => <><Facts person={person} /><Relatives person={person} /><Rest person={person} /></>

function Photos({ person, row, max }: { person: Person; row: number; max?: number }) {
  const t = useText(), photos = useFamily().photosOf.get(person.id) ?? []
  return <Part title={t('person.photos')} bleed action={photos.length > 0 && <span className="text-sm text-soft tabular-nums">{t('photos.n', { n: photos.length })}</span>}>{photos.length ? <PhotoRows photos={photos} list={`person:${person.id}`} row={row} gap={2} max={max} /> : <p className="px-(--edge) text-soft">{t('person.noPhotos')}</p>}</Part>
}

function Facts({ person }: { person: Person }) {
  const t = useText(), date = useDate(), { touches } = useDraft()
  const day = (kind: 'birth' | 'death') => date(person[`${kind}_date`] ?? (person[`${kind}_year`] ? String(person[`${kind}_year`]) : null))
  // A day and its place belong together.
  const facts = ([
    ['birth_date', day('birth'), person.birth_place, 'birth_place'], ['death_date', day('death'), person.death_place, 'death_place'],
    ['nickname', person.nickname], ['occupation', person.occupation], ['religion', person.religion], ['education', person.education],
  ] as const).filter(([, value, place]) => value || place)
  return (
    <div className="mt-8 px-(--edge) first:mt-0">
      <Part title={t('person.life')}>
        {!facts.length && <p className="text-soft">{t('person.none')}</p>}
        <dl className="grid grid-cols-[7.25rem_minmax(0,1fr)] gap-x-3 gap-y-3">
          {facts.map(([field, value, place, placeField]) => (
            <div key={field} className="contents">
              <dt className="text-soft">{t(`field.${field}`)}</dt>
              <dd className="min-w-0 [overflow-wrap:anywhere]">{value}{place && <span className={value ? 'block text-soft' : ''}>{place}</span>}{(touches('person', person.id, field) || (placeField && touches('person', person.id, placeField))) && <span className="mt-0.5 flex items-center gap-1.5 text-sm text-link"><Icon name="edit" className="size-3.5" />{t('person.changed')}</span>}</dd>
            </div>
          ))}
        </dl>
      </Part>
    </div>
  )
}

function Relatives({ person }: { person: Person }) {
  const t = useText(), family = useFamilyOf(person.id)
  const groups = ([['parents', family.parents], ['spouses', family.spouses], ['children', family.children], ['siblings', family.siblings]] as const).filter(([, people]) => people.length)
  if (!groups.length) return null
  return (
    <div className="mt-8 px-(--edge)">
      <Part title={t('person.family')}>
        <div className="grid gap-x-10 gap-y-4 [.person-page_&]:grid-cols-[repeat(auto-fit,minmax(19rem,1fr))]">
          {groups.map(([kind, people]) => <div key={kind} className="min-w-0"><h3 className="text-sm text-soft">{t(`person.${kind}`)}</h3>{people.map(p => <PersonRow key={p.id} person={p} />)}</div>)}
        </div>
      </Part>
    </div>
  )
}

/** Stories, events and documents. */
function Rest({ person }: { person: Person }) {
  const t = useText(), date = useDate()
  const index = useFamily(), edit = useOverlay('edit')
  const stories = index.storiesOf.get(person.id) ?? [], events = index.eventsOf.get(person.id) ?? [], documents = index.documentsOf.get(person.id) ?? []
  return (
    <div className="mt-8 px-(--edge)">
      <Part title={t('person.stories')} action={<Button size="sm" variant="quiet" icon="plus" className="-mr-2.5" onClick={() => edit.open(`story:${person.id}`)}>{t('person.addStory')}</Button>}>
        {!stories.length && <p className="text-soft">{t('person.noStories')}</p>}
        {stories.map(s => <div key={s.id} className="mb-6 max-w-[66ch]"><h3 className="mb-1 font-semibold">{s.title}</h3><StoryText text={s.content} className="leading-relaxed" /></div>)}
      </Part>
      {events.length > 0 && <Part title={t('person.events')}>{events.map(e => <EventLine key={e.id} event={e} />)}</Part>}
      {documents.length > 0 && <Part title={t('person.documents')}><div className="grid gap-6 [.person-page_&]:grid-cols-2">{documents.map(d => (
        <div key={d.id} className="flex min-w-0 gap-4">
          {d.file && d.mime_type.startsWith('image/')
            ? <a href={DATA + d.file} target="_blank" rel="noreferrer" className="shrink-0"><img src={DATA + d.file} alt={d.title} loading="lazy" className="w-24" /></a>
            : <span className="grid h-32 w-24 shrink-0 place-items-center bg-raised text-soft"><Icon name="document" className="size-7" /></span>}
          <div className="min-w-0"><h3 className="font-medium">{d.title}</h3><p className="text-sm text-soft">{date(d.date)}</p>{d.description && !d.is_text && <StoryText text={d.description} className="mt-1 text-sm" />}</div>
        </div>
      ))}</div></Part>}
    </div>
  )
}
