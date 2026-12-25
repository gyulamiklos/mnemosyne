import { useState } from 'react'
import { Button, EmptyState, Icon, IconButton, SearchField } from '../../../src/ui'
import type { Person } from '../../model/family'
import { sortPeople, useDraft, useFamily, useFamilyOf, useNameOf, useSession } from '../../model/store'
import { useWide } from '../../../src/hub/frame'
import { shortPlace, StoryText, useDate, yearsOf } from '../../parts/people'
import { DATA, RingPortrait } from '../../parts/pictures'
import { href, useOverlay, useRoute } from '../../../src/hub/route'
import { PersonRow } from '../../screens/bits'
import { useText } from '../../texts'
import { Back, Foot, Head, LineNames, NoneOnLine, Part, PRIMARY, Prints, SECONDARY } from './bits'
import { Timeline } from './Events'
import { LineKey, useOwnLines } from './lines'

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
export const matches = (p: Person, query: string) => fold(`${p.name} ${p.nickname ?? ''}`).includes(fold(query.trim()))

export function People() {
  const t = useText(), wide = useWide()
  const index = useFamily(), lines = useOwnLines()
  const [query, setQuery] = useState('')
  const onLine = index.family.persons.filter(p => lines.picked(lines.person(p)))
  const people = sortPeople(index, onLine.filter(p => matches(p, query)))
  const filter = <SearchField size="md" label={t('person.filter')} value={query} onChange={setQuery} className={wide ? 'w-72' : 'w-full'} />
  return (
    <>
      <Head title={t('nav.people')} about={t('people.n', { n: onLine.length })}>{filter}{wide && <LineKey />}</Head>
      {!people.length && (query ? <EmptyState icon="people" title={t('person.noMatch')} /> : <NoneOnLine />)}
      <ul className="grid gap-x-10 px-(--edge) pb-6 wide:grid-cols-[repeat(auto-fill,minmax(20rem,1fr))] wide:gap-y-2">{people.map(p => <li key={p.id} className="min-w-0"><PersonRow person={p} /></li>)}</ul>
      {!wide && <Foot className="py-0!"><LineKey /></Foot>}
    </>
  )
}

function useEditText() {
  const t = useText(), { role } = useSession()
  return t(role === 'viewer' ? 'person.correct' : 'edit')
}

const LifeLine = ({ person, className = '' }: { person: Person; className?: string }) =>
  <p className={`mt-1 text-soft ${className}`}>{[yearsOf(person), shortPlace(person.birth_place)].filter(Boolean).join(', ')}</p>

/**
 * The third column on a computer: the ring, the name, the lines, where to go from here, and then the
 * relatives before the facts, as in the desktop app. On the person's own page the rest is beside it.
 */
export function PersonColumn({ person, page, inTree }: { person: Person; page?: boolean; inTree?: boolean }) {
  const t = useText(), nameOf = useNameOf()
  const edit = useOverlay('edit'), editText = useEditText()
  const Name = page ? 'h1' : 'h2'
  return (
    <div className="px-5 pt-6 pb-10">
      <div className="flex items-center gap-4">
        <RingPortrait person={person} size={104} large room={1.5} />
        <div className="min-w-0 flex-1 pt-3"><Name className="text-[1.35rem] font-semibold leading-[1.2] tracking-[-0.01em] text-balance [overflow-wrap:anywhere]">{nameOf(person)}</Name><LifeLine person={person} className="text-sm" /></div>
      </div>
      <LineNames person={person} className="mt-4" />
      <div className="mt-4 mb-8 flex flex-wrap gap-2">
        {!page && <a href={href('person', person.id)} className={PRIMARY}>{t('person.open')}</a>}
        <a href={href('tree', person.id)} className={SECONDARY}>{!inTree && <Icon name="tree" />}{t(inTree ? 'tree.root' : 'nav.tree')}</a>
        {page ? <Button size="md" variant="primary" icon="edit" onClick={() => edit.open(`person:${person.id}`)}>{editText}</Button>
          : <IconButton size="md" variant="secondary" icon="edit" label={editText} onClick={() => edit.open(`person:${person.id}`)} />}
      </div>
      <Relatives person={person} />
      <Facts person={person} />
      {!page && <Rest person={person} row={96} max={6} />}
    </div>
  )
}

/** On a phone, in the tree. What fits above the fold is what one wants to know first: who, which lines, where to. */
export function PersonPeek({ person }: { person: Person }) {
  const t = useText(), nameOf = useNameOf()
  const edit = useOverlay('edit'), editText = useEditText()
  return (
    <article className="px-5 pb-8">
      <header className="flex items-center gap-4 pr-9">
        <RingPortrait person={person} size={96} large room={1.5} />
        <div className="min-w-0 flex-1"><h1 className="text-[1.3rem] font-semibold leading-[1.2] line-clamp-3 [overflow-wrap:anywhere]">{nameOf(person)}</h1><LifeLine person={person} /></div>
      </header>
      <LineNames person={person} className="mt-3.5 min-h-6" />
      <div className="mt-4 mb-7 flex gap-2">
        <a href={href('person', person.id)} className={`${PRIMARY} flex-1 px-2!`}>{t('person.open')}</a>
        <a href={href('tree', person.id)} className={`${SECONDARY} flex-1 px-2!`}>{t('tree.root')}</a>
        <IconButton size="md" variant="secondary" icon="edit" label={editText} onClick={() => edit.open(`person:${person.id}`)} />
      </div>
      <Relatives person={person} /><Rest person={person} row={110} max={6} /><Facts person={person} />
    </article>
  )
}

export function PersonPage() {
  const { id } = useRoute()
  const wide = useWide()
  const index = useFamily(), t = useText(), nameOf = useNameOf()
  const edit = useOverlay('edit'), editText = useEditText()
  const person = index.person.get(Number(id))
  if (!person) return <EmptyState icon="people" title={t('notFound')} hint={t('notFoundHint')} action={<a className={SECONDARY} href={href('people')}>{t('nav.people')}</a>} />
  if (wide) return (
    <article className="grid flex-1 grid-cols-[minmax(0,1fr)_23.25rem]">
      <div className="min-w-0 px-(--edge) pt-4 pb-14"><Rest person={person} row={170} /></div>
      <div className="border-l border-line bg-sheet"><PersonColumn person={person} page /></div>
    </article>
  )
  return (
    <>
      <article className="bg-sheet px-(--edge) pt-[calc(1.25rem+var(--safe-top))] pb-10">
        <header>
          <RingPortrait person={person} size={176} large room={1.6} className="mx-auto" />
          <h1 className="mt-4 text-center text-[1.7rem] font-semibold leading-[1.15] tracking-[-0.015em] text-balance [overflow-wrap:anywhere]">{nameOf(person)}</h1>
          <LifeLine person={person} className="text-center text-[1.05rem]" />
          <LineNames person={person} className="mt-4 mb-7 justify-center text-center" />
        </header>
        <Relatives person={person} /><Rest person={person} row={140} /><Facts person={person} />
      </article>
      <Foot className="flex gap-2"><Back to={href('people')} />
        <a href={href('tree', person.id)} className={`${SECONDARY} flex-1`}><Icon name="tree" />{t('nav.tree')}</a>
        <Button size="md" variant="primary" icon="edit" className="flex-1" onClick={() => edit.open(`person:${person.id}`)}>{editText}</Button>
      </Foot>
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
      <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-4 gap-y-3 wide:text-sm">
        {facts.map(([field, value, place, placeField]) => (
          <div key={field} className="contents">
            <dt className="text-soft">{t(`field.${field}`)}</dt>
            <dd className="min-w-0 [overflow-wrap:anywhere]">{value}{place && <span className={value ? 'block text-soft' : ''}>{place}</span>}{(touches('person', person.id, field) || (placeField && touches('person', person.id, placeField))) && <span className="mt-0.5 flex items-center gap-1.5 text-sm font-medium"><Icon name="edit" className="size-3.5" />{t('person.changed')}</span>}</dd>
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
      <div className="space-y-4">{groups.map(([kind, people]) => <div key={kind} className="min-w-0"><h3 className="text-sm text-soft">{t(`person.${kind}`)}</h3>{people.map(p => <PersonRow key={p.id} person={p} />)}</div>)}</div>
    </Part>
  )
}

/** Photographs, stories, the timeline and documents: what there is to look at and to read. */
function Rest({ person, row, max }: { person: Person; row: number; max?: number }) {
  const t = useText(), date = useDate()
  const index = useFamily(), edit = useOverlay('edit')
  const photos = index.photosOf.get(person.id) ?? [], stories = index.storiesOf.get(person.id) ?? [], events = index.eventsOf.get(person.id) ?? [], documents = index.documentsOf.get(person.id) ?? []
  return (
    <>
      <Part title={t('person.photos')} action={photos.length > 0 && <span className="text-sm text-soft tabular-nums">{t('photos.n', { n: photos.length })}</span>}>{photos.length ? <Prints photos={photos} list={`person:${person.id}`} row={row} max={max} plain={!!max} /> : <p className="text-soft">{t('person.noPhotos')}</p>}</Part>
      <Part title={t('person.stories')} action={<Button size="sm" variant="quiet" icon="plus" className="-mr-2.5" onClick={() => edit.open(`story:${person.id}`)}>{t('person.addStory')}</Button>}>
        {!stories.length && <p className="text-soft">{t('person.noStories')}</p>}
        {stories.map(s => <div key={s.id} className="mb-6 max-w-[66ch]"><h3 className="mb-1 font-semibold">{s.title}</h3><StoryText text={s.content} className="leading-[1.6]" /></div>)}
      </Part>
      {events.length > 0 && <Part title={t('person.events')}><Timeline events={[...events].reverse()} small /></Part>}
      {documents.length > 0 && <Part title={t('person.documents')}><div className={`grid gap-6 ${max ? '' : 'wide:grid-cols-2'}`}>{documents.map(d => (
        <div key={d.id} className="flex min-w-0 gap-4">
          {d.file && d.mime_type.startsWith('image/')
            ? <a href={DATA + d.file} target="_blank" rel="noreferrer" className="h-28 w-22 shrink-0 overflow-hidden rounded border border-line"><img src={DATA + d.file} alt={d.title} loading="lazy" className="size-full object-cover" /></a>
            : <span className="grid h-28 w-22 shrink-0 place-items-center rounded bg-raised text-soft"><Icon name="document" className="size-7" /></span>}
          <div className="min-w-0"><h3 className="font-semibold leading-snug">{d.title}</h3><p className="mt-0.5 text-sm text-soft">{date(d.date)}</p>{d.description && !d.is_text && <StoryText text={d.description} className="mt-1 text-sm" />}</div>
        </div>
      ))}</div></Part>}
    </>
  )
}
