/** Everybody in a list, one person as a page, and the same person as a sheet over the tree. */
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { foldPlace } from '../placeKey'
import { useT } from '../SettingsContext'
import { usePositionText } from '../positions'
import { Button, EmptyState, Icon, IconButton, SearchField, SkeletonList } from '../ui'
import { ApiError, documentUrl, photoUrl } from './api'
import { Back, Foot, Head, Part, PRIMARY, SECONDARY } from './bits'
import { useFamily, useMay, useMyChanges, usePerson, type Family } from './data'
import { useGive } from './Give'
import { Access } from './Members'
import { PhotoRows } from './PhotoRows'
import { PersonRow, Portrait, shortPlace, useDate, useNameOf, useWhen, yearsOf } from './people'
import { href, openOver, useOverlay, useRoute } from './route'
import { Problem } from './states'
import { StoryText } from './Story'
import { birthOf, kinOf } from './tree/kin'
import type { DatedPhoto, Life, NameParts, OnePerson, PersonDocument, PersonLine, PortraitPhoto, TreeMember } from './types'

// ── Everybody ────────────────────────────────────────────────────────────────────

/** Somebody of the tree as every list has them, with the relatives beside the name. */
export function lineOf(family: Family, p: TreeMember): PersonLine {
  const kin = kinOf(family, p.id), told = (ids: number[]) => ids.map(i => family.person.get(i)!)
  return {
    ...p, birth_year: p.birth_year ?? null, birth_date: p.birth_date ?? null, birth_place: p.birth_place ?? null, death_year: p.death_year ?? null, death_date: p.death_date ?? null, face: p.face ?? null,
    family: { spouses: told(kin.spouses), parents: told(kin.parents), children: told(kin.children), siblings: told(kin.siblings) },
  }
}
/** So many rows are drawn at once; a family of hundreds would keep the page waiting. */
const STEP = 60

/** Everybody of the tree with all these words in their name. */
export const usePeopleCalled = (query: string) => useCalled(useFamily().data, query)
export function useCalled(family: Family | undefined, query: string): TreeMember[] {
  const nameOf = useNameOf()
  return useMemo(() => {
    if (!family) return []
    const words = foldPlace(query).split(/\s+/).filter(Boolean)
    return family.whole.people.filter(p => !p.is_placeholder).map(p => ({ p, name: nameOf(p), of: foldPlace(`${p.name ?? ''} ${nameOf(p)} ${p.nickname ?? ''}`) }))
      .filter(({ of }) => words.every(w => of.includes(w)))
      .sort((a, b) => a.name.localeCompare(b.name, 'hu') || birthOf(a.p).localeCompare(birthOf(b.p))).map(({ p }) => p)
  }, [family, query])
}

export function People() {
  const t = useT(), family = useFamily()
  const [query, setQuery] = useState(''), [most, setMost] = useState(STEP)
  const people = usePeopleCalled(query)
  if (family.error && !family.data) return <Missing error={family.error} retry={() => family.refetch()} title={t('hub.openPeople')} />
  return (
    <>
      <Head title={t('hub.openPeople')} about={family.data && t('hub.people', { n: people.length })} />
      <div className="px-4 pb-6">
        {!family.data ? <SkeletonList label={t('hub.loading')} shape="rows" />
          : !people.length ? <EmptyState icon="people" title={query ? t('hub.find.none', { q: query }) : t('hub.noPeople')} hint={query ? t('hub.find.noneHint') : undefined} />
            : <ul className="grid gap-y-1">{people.slice(0, most).map(p => <li key={p.id} className="min-w-0"><PersonRow project={family.data.whole.tree} person={lineOf(family.data, p)} href={href('person', p.id)} /></li>)}</ul>}
        {people.length > most && <Button size="md" className="mt-3 w-full" onClick={() => setMost(most + 2 * STEP)}>{t('hub.person.more', { n: people.length - most })}</Button>}
      </div>
      <Foot><SearchField size="md" label={t('hub.person.filter')} value={query} onChange={q => { setQuery(q); setMost(STEP) }} /></Foot>
    </>
  )
}

/** With a `title` it is a whole page that has nothing to show, else one thing that is not there; `back` leads to the others. */
export function Missing({ error, retry, title, back = 'people' }: { error: unknown; retry: () => void; title?: string; back?: 'people' | 'events' }) {
  const t = useT(), gone = error instanceof ApiError && error.status === 404
  return <>{title && <Head title={title} />}{gone
    ? <EmptyState icon={back === 'people' ? 'people' : 'calendar'} title={t(title ? 'hub.emptyTitle' : 'hub.goneTitle')} hint={t(title ? 'hub.empty' : 'hub.gone')} action={!title && <a className={SECONDARY} href={href(back)}>{t(back === 'people' ? 'hub.openPeople' : 'hub.events')}</a>} />
    : <Problem error={error} retry={retry} />}</>
}

// ── One person ───────────────────────────────────────────────────────────────────

export function PersonPage() {
  const t = useT(), { id } = useRoute(), one = usePerson(Number(id)), { data } = one
  if (!data) return one.error || !Number.isSafeInteger(Number(id)) ? <Missing error={one.error ?? new ApiError(404)} retry={() => one.refetch()} />
    : <div role="status" aria-label={t('hub.loading')}><div className="aspect-square w-full bg-raised" /></div>
  const { person } = data
  return (
    <>
      <article className="[--edge:1rem] pb-8">
        <Face project={data.tree} person={person} room={2.1} className="aspect-square w-full text-7xl" />
        <header className="px-4 pt-4"><h1 className="text-title font-semibold leading-[1.15] tracking-[-0.01em] text-balance"><Name of={person} /></h1><LifeLine person={person} /><Access person={person} className="mt-2" /></header>
        <About data={data} row={130} />
      </article>
      {/* Without icons, so that the words have room beside each other. */}
      <Foot className="buttons"><Back to={href('people')} />
        <a href={href('tree', person.id)} className={`${SECONDARY} flex-1`}>{t('hub.nav.tree')}</a>
        <EditButton person={person} wide /></Foot>
    </>
  )
}

/** Half open it is the face, the name and what can be done; pulled up it is the page. `known` is there at once, from the tree. */
export function PersonSheet({ id, known, project, onHead }: { id: number; known: TreeMember; project: string; /** How high that first part is. */ onHead: (height: number) => void }) {
  const head = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const read = () => onHead(head.current!.offsetHeight), watch = new ResizeObserver(read)
    read(); watch.observe(head.current!)
    return () => watch.disconnect()
  }, [onHead])
  const t = useT(), one = usePerson(id), data = one.data, person: Life = data?.person ?? (known as Life)
  return (
    <article className="[--edge:1rem] pb-8">
      <div ref={head}>
      <header className="person-head flex">
        {data?.person.portrait ? <Face project={data.tree} person={data.person} room={1.7} className="size-[9.25rem] shrink-0 text-5xl" />
          : <Portrait plain project={project} face={known.face ?? null} name={known} className="size-[9.25rem] shrink-0 text-5xl" />}
        <div className="flex min-w-0 flex-1 flex-col justify-end pl-4 pr-3 pt-11 pb-1"><h1 className="text-heading font-semibold leading-[1.15] tracking-[-0.01em] [overflow-wrap:anywhere]"><Name of={person} /></h1><LifeLine person={person} /></div>
      </header>
      <div className="buttons px-4 pt-4">
        <a href={href('person', id)} className={`${PRIMARY} flex-1`}>{t('hub.person.open')}</a>
        <a href={href('tree', id)} className={`${SECONDARY} flex-1`}>{t('hub.tree.root')}</a>
        <EditButton person={person} />
      </div>
      <Access person={person} className="px-4 pt-1" />
      </div>
      {data ? <About data={data} row={110} max={6} /> : one.error ? <Problem error={one.error} retry={() => one.refetch()} /> : <div className="px-4 pt-8"><SkeletonList label={t('hub.loading')} shape="rows" count={3} /></div>}
    </article>
  )
}

function Name({ of }: { of: NameParts }) {
  const t = useT(), nameOf = useNameOf()
  return of.is_placeholder ? t('hub.placeholder') : nameOf(of)
}

/** Into the tree for whom it lets write; a viewer tells what they know instead. */
function EditButton({ person, wide }: { person: Life; wide?: boolean }) {
  const t = useT(), edit = useOverlay('edit'), may = useMay(), give = useGive(`person:${person.id}`)
  if (person.is_placeholder || (!give && !may.edit)) return null
  const label = t(give ? 'hub.give.open' : 'hub.person.edit'), open = give ?? (() => edit.open(person.id))
  return wide ? <Button size="md" variant="primary" className="flex-1" onClick={open}>{label}</Button>
    : <IconButton size="md" variant="secondary" icon="edit" label={label} onClick={open} />
}

function LifeLine({ person }: { person: Life }) {
  const said = [yearsOf(person), shortPlace(person.birth_place ?? null)].filter(Boolean).join(', ')
  return said ? <p className="mt-1 text-soft tabular-nums">{said}</p> : null
}

/** The face cut out of its photo, so that more of it is seen, and sharper, than in the lists. `room`: 1 is the face alone. */
function Face({ project, person, room, className }: { project: string; person: Life; room: number; className: string }) {
  const [failed, setFailed] = useState(false), photo = person.portrait
  if (!photo || failed) return <Portrait plain project={project} face={person.face ?? null} name={person} className={className} />
  const { width: w, height: h } = photo, [x1, y1, x2, y2] = photo.box
  const side = Math.min(Math.max(x2 - x1, y2 - y1) * room, w, h)
  const left = Math.min(Math.max((x1 + x2 - side) / 2, 0), w - side), top = Math.min(Math.max((y1 + y2 - side) / 2, 0), h - side)
  return (
    <span aria-hidden="true" className={`portrait relative block overflow-hidden bg-raised ${className}`}>
      <span className="portrait-square">
        <img src={photoUrl(project, photo.id, sharp(photo, side))} alt="" draggable={false} onError={() => setFailed(true)} className="absolute max-w-none"
          style={{ width: `${w / side * 100}%`, height: `${h / side * 100}%`, left: `${-left / side * 100}%`, top: `${-top / side * 100}%` }} />
      </span>
    </span>
  )
}
/** How large the whole photo has to be for its cut-out to be sharp as wide as a phone. */
function sharp({ width, height }: PortraitPhoto, side: number): 640 | 1280 | 2560 {
  const need = Math.max(width, height) / side * 700
  return need <= 640 ? 640 : need <= 1280 ? 1280 : 2560
}

/** Everything under the name. */
function About({ data, row, max }: { data: OnePerson; row: number; max?: number }) {
  const t = useT(), { person } = data, may = useMay()
  if (person.is_placeholder) return <><p className="px-(--edge) pt-6 text-soft">{t('hub.placeholderBody')}</p><Relatives data={data} /></>
  return <>{may.seesPhotos && <Photos data={data} row={row} max={max} />}<Facts person={person} /><Relatives data={data} /><Rest data={data} /></>
}

function Photos({ data, row, max }: { data: OnePerson; row: number; max?: number }) {
  const t = useT(), date = useDate(), photos = data.photos ?? []
  const label = (p: DatedPhoto) => [t('hub.photo'), date(p.date)].filter(Boolean).join(', ')
  return (
    <Part title={t('hub.nav.photos')} bleed action={photos.length > 0 && <span className="text-sm text-soft tabular-nums">{t('hub.photos', { n: photos.length })}</span>}>
      {photos.length ? <PhotoRows photos={photos} src={p => photoUrl(data.tree, p.id, 320)} label={label} onOpen={p => openOver('photo', p.id, `person:${data.person.id}`)} row={row} gap={2} max={max} />
        : <p className="px-(--edge) text-soft">{t('hub.person.noPhotos')}</p>}
    </Part>
  )
}

function Facts({ person: p }: { person: Life }) {
  const t = useT(), date = useDate(), work = usePositionText().lines, changed = useMyChanges().get(p.id)
  const day = (kind: 'birth' | 'christening' | 'death' | 'burial') => date(p[`${kind}_date`] ?? p[`${kind}_year`]?.toString())
  // A day and its place belong together. The fields are those a change can name.
  const facts = ([
    ['birth', ['birth_date', 'birth_year', 'birth_place'], day('birth'), p.birth_place], ['christening', ['christening_date', 'christening_year', 'christening_place'], day('christening'), p.christening_place],
    ['nickname', ['nickname'], p.nickname], ['occupation', ['occupation'], work(p.occupations ?? p.occupation)], ['education', ['education'], work(p.educations ?? p.education)], ['religion', ['religion'], p.religion], ['nationality', ['nationality'], p.nationality],
    ['death', ['death_date', 'death_year', 'death_place'], day('death'), p.death_place], ['causeOfDeath', ['cause_of_death'], p.cause_of_death], ['burial', ['burial_date', 'burial_year', 'burial_place'], day('burial'), p.burial_place],
  ] as [string, string[], string | null | undefined, (string | null)?][]).filter(([, , value, place]) => value || place)
  return (
    <div className="mt-8 px-(--edge)">
      <Part title={t('hub.life')}>
        {!facts.length && <p className="text-soft">{t('hub.person.none')}</p>}
        <dl className="grid grid-cols-[7.25rem_minmax(0,1fr)] gap-x-3 gap-y-3">
          {facts.map(([name, fields, value, place]) => (
            <div key={name} className="contents">
              <dt className="text-soft [overflow-wrap:anywhere]">{t(name === 'nickname' ? 'hub.field.nickname' : `person.${name}`)}</dt>
              <dd className="min-w-0 whitespace-pre-line [overflow-wrap:anywhere]">{value}{place && <span className={value ? 'block text-soft' : ''}>{place}</span>}
                {changed?.some(f => f != null && fields.includes(f)) && <span className="mt-0.5 flex items-center gap-1.5 text-sm text-link"><Icon name="edit" className="size-3.5" />{t('hub.person.changed')}</span>}</dd>
            </div>
          ))}
        </dl>
      </Part>
    </div>
  )
}

function Relatives({ data: { tree, family } }: { data: OnePerson }) {
  const t = useT()
  const married = (s: OnePerson['family']['spouses'][number]) => {
    const wedding = [s.marriage_year, shortPlace(s.marriage_place ?? null)].filter(Boolean).join(', ')
    return [wedding && `${t('person.marriagePrefix')}: ${wedding}`, s.divorce_year && `${t('hub.divorced')}: ${s.divorce_year}`].filter(Boolean).join(' · ') || undefined
  }
  const group = (title: string, people: ReactNode[]) => people.length > 0 && <div className="mb-4 min-w-0"><h3 className="text-sm text-soft">{t(title)}</h3>{people}</div>
  const row = (p: PersonLine, note?: string) => <PersonRow key={p.id} project={tree} person={p} note={note} href={href('person', p.id)} />
  const nobody = !family.parents.length && !family.spouses.length && !family.children.length && !family.siblings.length
  return (
    <div className="mt-8 px-(--edge)">
      <Part title={t('hub.family')}>
        {nobody && <p className="text-soft">{t('hub.noFamily')}</p>}
        {group('hub.parents', family.parents.map(p => row(p)))}{group('hub.spouse', family.spouses.map(p => row(p, married(p))))}
        {group('hub.children', family.children.map(p => row(p)))}{group('hub.siblings', family.siblings.map(p => row(p)))}
      </Part>
    </div>
  )
}

/** Stories, events and documents. */
function Rest({ data }: { data: OnePerson }) {
  const t = useT(), when = useWhen(), may = useMay(), { stories = [], events = [], documents = [] } = data
  return (
    <div className="mt-8 px-(--edge)">
      {may.seesAll && <Part title={t('hub.stories')}>
        {!stories.length && <p className="text-soft">{t('hub.person.noStories')}</p>}
        {stories.map(s => <div key={s.id} className="mb-6">{s.title && <h3 className="mb-1 font-semibold">{s.title}</h3>}<StoryText text={s.content} className="leading-relaxed" /></div>)}
      </Part>}
      {events.length > 0 && <Part title={t('hub.events')}>{events.map(e => <a key={e.id} href={href('event', e.id)} className="block min-h-11 py-2 hover:bg-veil/8"><span className="block font-medium">{e.title ?? t('hub.event')}</span>{when(e) && <span className="block text-sm text-soft">{when(e)}</span>}</a>)}</Part>}
      {documents.length > 0 && <Part title={t('hub.documents')}><div className="grid gap-6">{documents.map(d => <OneDocument key={d.id} tree={data.tree} document={d} />)}</div></Part>}
    </div>
  )
}

function OneDocument({ tree, document: d }: { tree: string; document: PersonDocument }) {
  const t = useT(), date = useDate(), text = useOverlay('text'), [failed, setFailed] = useState(false)
  const picture = d.type === 'image' && d.has_file && !failed
  const cover = <span className="grid h-32 w-24 shrink-0 place-items-center overflow-hidden bg-raised text-soft">{picture
    ? <img src={documentUrl(tree, d.id)} alt="" loading="lazy" onError={() => setFailed(true)} className="size-full object-cover" /> : <Icon name={d.type === 'text' ? 'text' : 'document'} className="size-7" />}</span>
  const read = () => text.open(`${d.id}:${d.title}`), label = t('hub.openFile', { name: d.title })
  return (
    <div className="flex min-w-0 gap-4">
      {d.type === 'text' ? <button type="button" aria-label={label} onClick={read}>{cover}</button>
        : d.has_file ? <a href={documentUrl(tree, d.id)} target="_blank" rel="noreferrer" aria-label={label}>{cover}</a> : cover}
      <div className="min-w-0 flex-1">
        <h3 className="font-medium [overflow-wrap:anywhere]">{d.title}</h3>
        {d.date && <p className="text-sm text-soft">{date(d.date)}</p>}
        {d.description && <StoryText text={d.description} className="mt-1 text-sm" />}
        {d.type === 'text' && <Button size="md" variant="quiet" className="-ml-3.5" onClick={read}>{t('hub.openText')}</Button>}
        {d.pages.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{d.pages.map((page, i) => <a key={page} href={documentUrl(tree, d.id, page)} target="_blank" rel="noreferrer" className={SECONDARY}>{t('hub.person.page', { n: i + 2 })}</a>)}</div>}
      </div>
    </div>
  )
}
