/**
 * All that shows the tree on a computer, from the tree itself to the connections: the components of the desktop app on the data
 * of the hub. What the hub does not have is switched off here and nowhere else, by the abilities.
 */
import { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query'
import { AbilitiesContext, useAbilities, type Abilities } from '../../abilities'
import { api as desktop } from '../../api'
import ConnectionsTab from '../../components/ConnectionsTab'
import DocumentsTab from '../../components/DocumentsTab'
import EventsTab from '../../components/EventsTab'
import FamilyTreeTab, { NewPersonModal } from '../../components/FamilyTreeTab'
import ImagesTab from '../../components/ImagesTab'
import PersonPanel from '../../components/PersonPanel'
import { useT } from '../../SettingsContext'
import type { PersonFull, Relation } from '../../types'
import { Button, EmptyState, PageHeader, SearchField, SkeletonList, Tag, Toolbar } from '../../ui'
import { HeaderSlotsContext } from '../../ui/PageHeader'
import { DRAFT_FROZEN, isShown } from '../api'
import { SearchButton } from '../bits'
import { familyOf, newAnswers, newClient, refused, startOf, useMay, useMe, useMemberTree, useTold, useWork } from '../data'
import { useGive } from '../Give'
import { Access } from '../Members'
import { lineOf, Missing, useCalled } from '../Person'
import { PersonRow } from '../people'
import { href, navigate, useRoute, type Screen } from '../route'
import { Scroller } from '../Scroller'
import { Problem, say } from '../states'
import type { WholeTree } from '../types'
import { DeskBar, type View } from './DeskBar'
import { openTree, treeNow, type Host } from './calls'
import { Day, HubClient, Known } from './OnePhoto'
import { useHeldWhileWriting } from './writing'

const ONE_PHOTO = { Day, Known }, sendPhotos = () => navigate(href('send'))

export default function Desk() {
  useHeldWhileWriting()
  const t = useT(), hub = useQueryClient(), { role } = useMe(), may = useMay(), { screen } = useRoute()
  const own = useMemberTree(), { draft } = useWork(), told = useTold(!!draft).data
  const [view, setView] = useState<View>('draft'), looksAtLive = view === 'live' && !!own.data?.draft
  // Undoing something gives the draft another number, and the page may only know the one before.
  const shown = !own.isFetchedAfterMount ? undefined : looksAtLive ? own.data!.live : own.data?.id
  const host = useMemo((): Host => ({
    start: () => startOf(hub),
    words: error => t(error.status === 0 ? 'hub.offline' : error.status === 404 ? 'hub.gone' : error.status === 507 ? 'hub.send.full' : error.status === 422 || error.status === 413 || error.status === 415 ? 'hub.desk.notTaken'
      : error.status !== 409 ? 'hub.error' : error.detail === DRAFT_FROZEN ? 'hub.edit.frozen' : error.detail.startsWith('Such a relation') ? 'hub.desk.impossible' : 'hub.edit.again'),
    lost: () => { void hub.invalidateQueries({ queryKey: ['member-tree'] }) },
    settled: () => { void newAnswers(hub) },
    failed: error => { refused(hub, error); say(error.message) },
    sees: what => what === 'photos' ? may.seesPhotos : may.seesAll,
    begun: () => { if (role === 'editor') say(t('hub.edit.inDraft')) },
  }), [hub, role, t, may.seesPhotos, may.seesAll])
  // Every tree has answers of its own. The first change of a draft does not come by here: the calls follow it, and the page goes on.
  const [open, setOpen] = useState<{ client: QueryClient; key: number } | null>(null)
  const { live, draft: hasDraft } = own.data ?? {}, before = useRef<{ shown: string; draft: boolean; client: QueryClient } | null>(null)
  useEffect(() => {
    if (!shown) return
    const was = before.current, other = shown !== treeNow()
    const change = (client: QueryClient, same = false) => {
      openTree(shown, host, same)
      before.current = { shown, draft: !!hasDraft, client }
    }
    // The calls follow the first change of a draft before this page has heard of it. Drawn again meanwhile, it would lead them back.
    if (was?.shown === shown) { openTree(treeNow(), host, true); before.current = { ...was, draft: !!hasDraft }; return }
    if (was && !other) return change(was.client)
    // The draft was begun elsewhere, by a photo or on the phone: the page and what is open on it go on in there.
    if (was && !was.draft && hasDraft && was.shown === live) { change(was.client, true); void was.client.invalidateQueries(); return }
    const anew = () => { const client = newClient(hub); change(client); setOpen(now => ({ client, key: (now?.key ?? 0) + 1 })) }
    if (!was || !isWriting()) return anew()
    // What is typed would go with the page. Until it is closed the hub refuses it, and says why.
    const wait = setInterval(() => { if (!isWriting()) { clearInterval(wait); anew() } }, 300)
    return () => clearInterval(wait)
  }, [shown, live, hasDraft, host, hub])

  const abilities = useMemo((): Abilities => ({
    edit: may.edit && !looksAtLive && draft?.state !== 'submitted',
    privacy: false, faces: false, files: false, reading: false, share: null, shareDialog: null, transfer: false, project: false, arrangement: 'base',
    shows: isShown,
    addPhotos: !may.edit || looksAtLive || draft?.state === 'submitted' ? null : sendPhotos,
    photo: ONE_PHOTO,
    sees: { photos: may.seesPhotos, everything: may.seesAll },
    changed: new Set((told?.items ?? []).flatMap(i => i.people).flatMap(key => told?.people[key]?.number ?? [])),
    report: () => { /* said already, see `failed` */ },
  }), [may.edit, may.seesPhotos, may.seesAll, looksAtLive, draft?.state, told])

  const [title, setTitle] = useState<HTMLElement | null>(null), [action, setAction] = useState<HTMLElement | null>(null)
  const slots = useMemo(() => ({ title, action }), [title, action])
  return (
    <div className="desk flex h-full flex-col">
      <DeskBar view={looksAtLive ? 'live' : 'draft'} onView={setView} />
      <header className="flex min-h-16 shrink-0 items-center gap-3 px-6 py-2.5">
        <div ref={setTitle} className="min-w-0 flex-1" /><div ref={setAction} className="empty:hidden" /><SearchButton />
      </header>
      <div className="relative flex min-h-0 flex-1">
        {own.error && !own.data ? <div className="flex-1"><Problem error={own.error} retry={() => own.refetch()} /></div>
          : open && <QueryClientProvider key={open.key} client={open.client}><AbilitiesContext value={abilities}><HeaderSlotsContext value={slots}><HubClient value={hub}>{screen === 'tree' || screen === 'people' || screen === 'person' ? <Room tree={screen === 'tree'} /> : <Pictures />}</HubClient></HeaderSlotsContext></AbilitiesContext></QueryClientProvider>}
      </div>
    </div>
  )
}

/** Something of the desktop app lies over the page, or somebody is in a field of it. */
const isWriting = () => !!document.querySelector('body > .fixed:not(.hub-over), .desk .fixed') || !!document.activeElement?.closest('.desk input, .desk textarea')

/** The tree or the list, and beside it whoever is chosen. The address says who that is. */
function Room({ tree }: { tree: boolean }) {
  const t = useT(), { id } = useRoute(), chosen = id && /^\d+$/.test(id) ? Number(id) : null
  const persons = useQuery({ queryKey: ['persons'], queryFn: desktop.persons.list }), relations = useQuery({ queryKey: ['relations'], queryFn: desktop.relations.list }).data ?? []
  const person = persons.data?.find(p => p.id === chosen && !p.is_placeholder), alone = tree ? 'tree' : 'people'
  const choose = (to: number | null) => navigate(to == null ? href(alone) : href(tree ? 'tree' : 'person', to))
  if (persons.error && !persons.data) return <div className="flex-1"><Missing error={persons.error} retry={() => persons.refetch()} /></div>
  return (
    <>
      <div className="min-w-0 flex-1">
        {tree ? <FamilyTreeTab title={t('hub.nav.tree')} personId={person ? chosen : null} onPerson={choose} /> : <Everybody persons={persons.data} relations={relations} chosen={person?.id} onPerson={choose} />}
      </div>
      {person && (
        <aside aria-label={t('shell.chosen')} className="contents"
          onKeyDown={e => { if (e.key === 'Escape' && !e.defaultPrevented && !(e.target as HTMLElement).closest('input, textarea, select, .fixed')) choose(null) }}>
          <PersonPanel key={person.id} person={person} persons={persons.data!} relations={relations} onClose={() => choose(null)} onDeleted={() => choose(null)} onNavigateTo={choose}
            onNavToEvent={toEvent} onNavToDocument={toDocument} links={<Links person={person} tree={tree} />} />
        </aside>
      )}
    </>
  )
}

const toPerson = (id: number) => navigate(href('person', id)), toEvent = (id: number) => navigate(href('event', id))
const toDocument = (id: number, edit?: boolean) => navigate(href('documents', edit ? `${id}-edit` : id))

/** Photos, events, documents and who is on photos with whom. The address says which one is open. */
function Pictures() {
  const t = useT(), { screen, id } = useRoute(), number = id && /^\d+$/.test(id) ? Number(id) : null
  const persons = useQuery({ queryKey: ['persons'], queryFn: desktop.persons.list }).data
  // The photos of the people in the address: whoever comes from the connections wants to see those two together.
  const filter = useMemo(() => screen === 'photos' && id && /^\d+(,\d+)*$/.test(id) ? { personIds: id.split(',').map(Number), key: 1 } : null, [screen, id])
  const edit = useMemo(() => screen === 'documents' && id && /^\d+-edit$/.test(id) ? { docId: parseInt(id), editMode: true, key: 1 } : null, [screen, id])
  // One photo to be deleted, from the list of the desktop app (hub_home.py): ticked, with what can be done with it.
  const photo = useMemo(() => { const one = screen === 'photos' && id?.match(/^photo-(\d+)$/); return one ? { imageId: Number(one[1]), personIds: [], select: true, key: 1 } : null }, [screen, id])
  const toGroup = (group: number) => { const one = persons?.find(p => p.clusters.some(c => c.id === group)); if (one) toPerson(one.id) }
  const wrong = useWrong(LIST[screen])
  const list = () => {
    if (screen === 'documents') return <main className="h-full"><DocumentsTab openId={number} onOpen={to => navigate(href('documents', to), { replace: to == null })} onNavToGenealogy={toPerson} navTarget={edit} onNavConsumed={() => navigate(href('documents'), { replace: true })} /></main>
    if (screen === 'connections') return <main className="h-full px-6 pt-1 pb-5"><ConnectionsTab onEdgeClick={ids => navigate(href('photos', ids.join()))} onNodeClick={toPerson} /></main>
    return <Scroller className="h-full">
      {screen === 'photos' ? <div className="ui-page"><ImagesTab key={id ?? ''} title={t('hub.nav.photos')} navFilter={filter} openImageTarget={photo} onNavToCluster={toGroup} onNavToEvent={toEvent} /></div>
        : <EventsTab eventId={number} onEvent={to => navigate(to == null ? href('events') : href('event', to))} onNavToCluster={toGroup} onNavToGenealogy={toPerson} />}
    </Scroller>
  }
  return <div className="relative min-w-0 flex-1">{list()}{wrong && <div className="absolute inset-0 z-10 bg-page"><Problem error={wrong.error} retry={wrong.retry} /></div>}</div>
}

/** The list each page lives on: the first part of its query key in the component. */
const LIST: Partial<Record<Screen, string>> = { photos: 'images', events: 'events', event: 'events', documents: 'docs-all', connections: 'connections' }
/** The tabs of the desktop app show a list that has not come as an empty one: their server is on the same computer. */
function useWrong(list: string | undefined) {
  const client = useQueryClient(), cache = client.getQueryCache()
  const error = useSyncExternalStore(heard => cache.subscribe(heard), () => cache.findAll({ queryKey: [list], type: 'active' }).find(q => q.state.status === 'error' && q.state.data === undefined)?.state.error)
  return error ? { error, retry: () => { void client.refetchQueries({ queryKey: [list], type: 'active' }) } } : null
}

function Links({ person, tree }: { person: PersonFull; tree: boolean }): ReactNode {
  const { id } = person, t = useT(), hub = useContext(HubClient), give = useGive(`person:${id}`)
  return <>
    {!tree && <Button size="md" icon="tree" onClick={() => navigate(href('tree', id))}>{t('shell.inTree')}</Button>}
    {give && <Button size="md" icon="edit" onClick={give}>{t('hub.give.open')}</Button>}
    <Access person={person} hub={hub} />
  </>
}

/** So many are drawn at once. */
const STEP = 120
const wholeOf = (persons: PersonFull[], relations: Relation[]): WholeTree => ({
  tree: treeNow(), me: null, start: null,
  people: persons.map(p => ({ ...p, sex: p.sex ?? undefined, birth_year: p.birth_year ?? undefined, birth_date: p.birth_date ?? undefined, birth_place: p.birth_place ?? undefined, death_year: p.death_year ?? undefined, death_date: p.death_date ?? undefined, face: p.thumbnail_face_id ?? undefined })),
  relations: relations.map(r => ({ type: r.type, a: r.person_a_id, b: r.person_b_id, marriage_year: r.marriage_year ?? undefined })),
})

function Everybody({ persons, relations, chosen, onPerson }: { persons?: PersonFull[]; relations: Relation[]; chosen?: number; onPerson: (id: number) => void }) {
  const t = useT(), can = useAbilities(), [query, setQuery] = useState(''), [most, setMost] = useState(STEP), [making, setMaking] = useState(false)
  const family = useMemo(() => persons && familyOf(wholeOf(persons, relations)), [persons, relations]), people = useCalled(family, query)
  // Somebody found by the search, or in the panel, is brought into sight in the list.
  const list = useRef<HTMLUListElement>(null), ready = !!family
  useEffect(() => { list.current?.querySelector('[data-here]')?.scrollIntoView({ block: 'nearest' }) }, [chosen, ready])
  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t('hub.openPeople')} meta={family && t('hub.people', { n: people.length })}
        primary={can.edit && <Button variant="primary" icon="plus" onClick={() => setMaking(true)}>{t('tree.newPerson')}</Button>} />
      <div className="shrink-0 px-6 pb-3"><Toolbar label={t('ui.tools')}><SearchField size="md" className="w-72" label={t('hub.person.filter')} value={query} onChange={q => { setQuery(q); setMost(STEP) }} /></Toolbar></div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
        {!family ? <div className="px-2"><SkeletonList label={t('hub.loading')} shape="rows" /></div>
          : !people.length ? <EmptyState icon="people" title={query ? t('hub.find.none', { q: query }) : t('hub.noPeople')} hint={query ? t('hub.find.noneHint') : undefined} />
            : <ul ref={list} className="grid grid-cols-[repeat(auto-fill,minmax(min(20rem,100%),1fr))] gap-x-3 gap-y-1">{people.slice(0, most).map(p => (
              <li key={p.id} data-here={p.id === chosen || undefined} className="min-w-0 rounded-lg px-2 data-here:bg-raised">
                <PersonRow project={family.whole.tree} person={lineOf(family, p)} href={href('person', p.id)} note={can.changed.has(p.id) && <Tag tone="accent" icon="edit" className="my-0.5">{t('hub.person.changed')}</Tag>} />
              </li>))}</ul>}
        {people.length > most && <Button size="md" className="mt-3 w-full" onClick={() => setMost(most + 2 * STEP)}>{t('hub.person.more', { n: people.length - most })}</Button>}
      </div>
      {making && <NewPersonModal onClose={() => setMaking(false)} onCreated={p => { setMaking(false); onPerson(p.id) }} />}
    </div>
  )
}
