import { useState, type ReactNode } from 'react'
import { Button, EmptyState, Icon, IconButton, SearchField, type IconName } from '../../../src/ui'
import type { Person } from '../../model/family'
import { sortPeople, useDraft, useFamily, useFamilyOf, useNameOf, useSession } from '../../model/store'
import { useWide } from '../../../src/hub/frame'
import { shortPlace, StoryText, useDate, yearsOf } from '../../parts/people'
import { DATA, Portrait } from '../../parts/pictures'
import { href, useOverlay, useRoute } from '../../../src/hub/route'
import { PersonRow } from '../../screens/bits'
import { useText } from '../../texts'
import { Back, Foot, Head, Part, PRIMARY, Prints, SECONDARY } from './bits'
import { EventLine } from './Events'

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

export function People() {
  const t = useText(), wide = useWide()
  const index = useFamily()
  const [query, setQuery] = useState('')
  const people = sortPeople(index, index.family.persons.filter(p => fold(`${p.name} ${p.nickname ?? ''}`).includes(fold(query.trim()))))
  const filter = <SearchField size="md" label={t('person.filter')} value={query} onChange={setQuery} className={wide ? 'w-80' : ''} />
  return (
    <>
      <Head title={t('nav.people')} about={t('people.n', { n: index.family.persons.length })}>{wide && filter}</Head>
      {!people.length && <EmptyState icon="people" title={t('person.noMatch')} />}
      <ul className="grid gap-x-10 gap-y-2 px-(--edge) pb-8 wide:grid-cols-[repeat(auto-fill,minmax(21rem,1fr))] wide:gap-y-4">{people.map(p => <li key={p.id} className="min-w-0"><PersonRow person={p} /></li>)}</ul>
      {!wide && <Foot>{filter}</Foot>}
    </>
  )
}

function useEditText() {
  const t = useText(), { role } = useSession()
  return t(role === 'viewer' ? 'person.correct' : 'edit')
}

const LEAF_ACTION = 'flex h-control w-full items-center gap-3 rounded-lg px-2.5 text-left text-sm hover:bg-veil/12'

/** The left page of the spread: the portrait, the name, and what can be done with them. */
function Leaf({ person, title, actions, className = '' }: { person: Person; title: string; actions: ReactNode; className?: string }) {
  const nameOf = useNameOf()
  return (
    <div className={`on-photo bg-leaf ${className}`}>
      <div className="sticky top-0 px-7 pt-7 pb-6">
        <Portrait person={person} large room={1.75} className="on-leaf aspect-[5/6] w-full font-title text-6xl" />
        <h1 className={`mt-6 font-medium leading-[1.2] text-balance [overflow-wrap:anywhere] ${title}`}>{nameOf(person)}</h1>
        <LifeLine person={person} />
        <div className="-mx-2.5 mt-6">{actions}</div>
      </div>
    </div>
  )
}
const LeafLink = ({ to, icon, children }: { to: string; icon: IconName; children: ReactNode }) => <a href={to} className={LEAF_ACTION}><Icon name={icon} className="size-5 text-soft" />{children}</a>
const LeafButton = ({ onClick, icon, children }: { onClick: () => void; icon: IconName; children: ReactNode }) => <button type="button" onClick={onClick} className={LEAF_ACTION}><Icon name={icon} className="size-5 text-soft" />{children}</button>

export function PersonPage() {
  const { id } = useRoute()
  const wide = useWide()
  const index = useFamily(), t = useText(), nameOf = useNameOf()
  const edit = useOverlay('edit'), editText = useEditText()
  const person = index.person.get(Number(id))
  if (!person) return <EmptyState icon="people" title={t('notFound')} hint={t('notFoundHint')} action={<a className={SECONDARY} href={href('people')}>{t('nav.people')}</a>} />
  if (wide) return (
    <article className="person-page grid min-h-full flex-1 grid-cols-[clamp(18rem,27vw,25rem)_minmax(0,1fr)]">
      <Leaf person={person} title="text-[1.9rem]" actions={<>
        <LeafLink to={href('tree', person.id)} icon="tree">{t('person.inTree')}</LeafLink>
        <LeafButton onClick={() => edit.open(`person:${person.id}`)} icon="edit">{editText}</LeafButton>
      </>} />
      <div className="min-w-0 bg-sheet px-12 pt-8 pb-14"><Life person={person} row={170} /></div>
    </article>
  )
  return (
    <>
      <article className="pb-10">
        <header className="on-photo bg-leaf px-8 pt-[calc(2rem+var(--safe-top))] pb-8">
          <Portrait person={person} large room={1.75} className="on-leaf mx-auto aspect-[5/6] w-[min(100%,16.5rem)] font-title text-7xl" />
          <h1 className="mt-7 text-center text-[1.9rem] font-medium leading-[1.2] text-balance [overflow-wrap:anywhere]">{nameOf(person)}</h1>
          <LifeLine person={person} className="text-center text-[1.05rem]" />
        </header>
        <div className="px-(--edge) pt-6"><Life person={person} row={140} /></div>
      </article>
      <Foot className="flex gap-2"><Back to={href('people')} />
        <a href={href('tree', person.id)} className={`${SECONDARY} flex-1`}><Icon name="tree" />{t('nav.tree')}</a>
        <Button size="md" variant="primary" icon="edit" className="flex-1" onClick={() => edit.open(`person:${person.id}`)}>{editText}</Button>
      </Foot>
    </>
  )
}

function LifeLine({ person, className = '' }: { person: Person; className?: string }) {
  return <p className={`mt-1.5 text-soft tabular-nums ${className}`}>{[yearsOf(person), shortPlace(person.birth_place)].filter(Boolean).join(', ')}</p>
}

/** In the tree. Two pages side by side if there is room; otherwise the leaf on top, which is all a half open sheet shows. */
export function PersonSheet({ person, spread }: { person: Person; spread: boolean }) {
  const t = useText(), nameOf = useNameOf()
  const edit = useOverlay('edit'), editText = useEditText()
  if (spread) return (
    <article className="grid min-h-full grid-cols-[15.5rem_minmax(0,1fr)]">
      <Leaf person={person} title="text-[1.5rem]" actions={<>
        <LeafLink to={href('person', person.id)} icon="people">{t('person.open')}</LeafLink>
        <LeafLink to={href('tree', person.id)} icon="tree">{t('tree.root')}</LeafLink>
        <LeafButton onClick={() => edit.open(`person:${person.id}`)} icon="edit">{editText}</LeafButton>
      </>} />
      <div className="min-w-0 px-7 pt-12 pb-10"><Life person={person} row={100} max={6} /></div>
    </article>
  )
  return (
    <article className="stacked pb-8">
      <header className="leaf-head on-photo flex items-center gap-5 bg-leaf px-5 pt-7 pb-5">
        <Portrait person={person} large room={1.6} className="on-leaf h-32 w-[6.7rem] shrink-0 border-[5px]! font-title text-3xl" />
        <div className="min-w-0 flex-1 pr-9"><h1 className="text-[1.4rem] font-medium leading-[1.2] line-clamp-3 [overflow-wrap:anywhere]">{nameOf(person)}</h1><LifeLine person={person} /></div>
      </header>
      <div className="flex gap-2 px-5 pt-4">
        <a href={href('person', person.id)} className={`${PRIMARY} flex-1`}>{t('person.open')}</a>
        <a href={href('tree', person.id)} className={`${SECONDARY} flex-1`}>{t('tree.root')}</a>
        <IconButton size="md" variant="secondary" icon="edit" label={editText} onClick={() => edit.open(`person:${person.id}`)} />
      </div>
      <div className="px-5 pt-6"><Life person={person} row={110} max={6} /></div>
    </article>
  )
}

/** The right page: photographs first, then the life. */
function Life({ person, row, max }: { person: Person; row: number; max?: number }) {
  const t = useText(), photos = useFamily().photosOf.get(person.id) ?? []
  return (
    <>
      <Part title={t('person.photos')} action={photos.length > 0 && <span className="text-sm text-soft tabular-nums">{t('photos.n', { n: photos.length })}</span>}>{photos.length ? <Prints photos={photos} list={`person:${person.id}`} row={row} max={max} /> : <p className="text-soft">{t('person.noPhotos')}</p>}</Part>
      <Facts person={person} /><Relatives person={person} /><Rest person={person} />
    </>
  )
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
    <Part title={t('person.life')}>
      {!facts.length && <p className="text-soft">{t('person.none')}</p>}
      <dl className="grid grid-cols-[7.25rem_minmax(0,1fr)] gap-x-4 gap-y-3.5">
        {facts.map(([field, value, place, placeField]) => (
          <div key={field} className="contents">
            <dt className="text-soft">{t(`field.${field}`)}</dt>
            <dd className="min-w-0 [overflow-wrap:anywhere]">{value}{place && <span className={value ? 'block text-soft' : ''}>{place}</span>}{(touches('person', person.id, field) || (placeField && touches('person', person.id, placeField))) && <span className="mt-0.5 flex items-center gap-1.5 text-sm text-link"><Icon name="edit" className="size-3.5" />{t('person.changed')}</span>}</dd>
          </div>
        ))}
      </dl>
    </Part>
  )
}

function Relatives({ person }: { person: Person }) {
  const t = useText(), family = useFamilyOf(person.id)
  const groups = ([['parents', family.parents], ['spouses', family.spouses], ['children', family.children], ['siblings', family.siblings]] as const).filter(([, people]) => people.length)
  if (!groups.length) return null
  return (
    <Part title={t('person.family')}>
      <div className="grid gap-x-10 gap-y-6 [.person-page_&]:grid-cols-[repeat(auto-fit,minmax(19rem,1fr))]">
        {groups.map(([kind, people]) => <div key={kind} className="min-w-0"><h3 className="mb-1 font-sans! text-sm text-soft">{t(`person.${kind}`)}</h3>{people.map(p => <PersonRow key={p.id} person={p} />)}</div>)}
      </div>
    </Part>
  )
}

/** Stories, events and documents. */
function Rest({ person }: { person: Person }) {
  const t = useText(), date = useDate()
  const index = useFamily(), edit = useOverlay('edit')
  const stories = index.storiesOf.get(person.id) ?? [], events = index.eventsOf.get(person.id) ?? [], documents = index.documentsOf.get(person.id) ?? []
  return (
    <>
      <Part title={t('person.stories')} action={<Button size="sm" variant="quiet" icon="plus" className="-mr-2.5" onClick={() => edit.open(`story:${person.id}`)}>{t('person.addStory')}</Button>}>
        {!stories.length && <p className="text-soft">{t('person.noStories')}</p>}
        {stories.map(s => <div key={s.id} className="mb-7 max-w-[62ch] font-title"><h3 className="mb-1.5 text-[1.1rem] font-semibold">{s.title}</h3><StoryText text={s.content} className="text-[1.05rem] leading-[1.65]" /></div>)}
      </Part>
      {events.length > 0 && <Part title={t('person.events')}>{events.map(e => <EventLine key={e.id} event={e} />)}</Part>}
      {documents.length > 0 && <Part title={t('person.documents')}><div className="grid gap-7 [.person-page_&]:grid-cols-2">{documents.map(d => (
        <div key={d.id} className="flex min-w-0 gap-4">
          {d.file && d.mime_type.startsWith('image/')
            ? <a href={DATA + d.file} target="_blank" rel="noreferrer" className="group h-fit w-26 shrink-0"><span className="mounted min-h-30"><img src={DATA + d.file} alt={d.title} loading="lazy" className="w-full" /></span></a>
            : <span className="grid h-32 w-26 shrink-0 place-items-center bg-raised text-soft"><Icon name="document" className="size-7" /></span>}
          <div className="min-w-0"><h3 className="font-semibold leading-snug">{d.title}</h3><p className="mt-0.5 text-sm text-soft">{date(d.date)}</p>{d.description && !d.is_text && <StoryText text={d.description} className="mt-1 text-sm" />}</div>
        </div>
      ))}</div></Part>}
    </>
  )
}
