/** What the page asks for, and who is signed in. */
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { QueryCache, QueryClient, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from './api'
import { useT } from '../SettingsContext'
import { group, kinship, type TreePeople } from './tree/kin'
import { SIGHTS, type Choice, type Contribution, type DatedPhoto, type Me, type PersonField, type Role, type SentVerdict, type Sight, type TreeMember, type Upload, type Waiting, type WholeTree, type HidingPage } from './types'

export const SESSION = ['session']
const KEPT = ['kept'], MINUTE = 60_000
/** Who was signed in here last: tells somebody whose session has ended from somebody who comes for the first time. */
const LAST = 'hub_role'
export const lastRole = () => localStorage.getItem(LAST) as Role | null
/** An administrator has read that their changes are live at once. Told again to whoever signs in next. */
const TOLD_LIVE = 'hub_told_live'
export const toldLive = () => !!localStorage.getItem(TOLD_LIVE)
export const setToldLive = () => localStorage.setItem(TOLD_LIVE, '1')

/** `hub`: the client that knows who is signed in, for another one beside it. */
export function newClient(hub?: QueryClient): QueryClient {
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError: error => refused(hub ?? client, error) }),
    defaultOptions: {
      queries: {
        staleTime: MINUTE,
        networkMode: 'always',    // offline must become a message, not an endless wait
        retry: (count, error) => count < 1 && !(error instanceof ApiError && error.status >= 400 && error.status < 500),
      },
    },
  })
  client.setQueryDefaults(KEPT, { gcTime: Infinity, staleTime: Infinity })
  return client
}

/** A role is read again on every request: whatever is asked next can say that it is over, or another one now. */
export function refused(client: QueryClient, error: unknown) {
  if (!(error instanceof ApiError)) return
  if (error.status === 401) ended(client)
  if (error.status === 403) client.invalidateQueries({ queryKey: SESSION })
}
const ended = (client: QueryClient) => client.setQueryData(SESSION, null)
const forget = (client: QueryClient) => client.removeQueries({ predicate: q => q.queryKey[0] !== SESSION[0] })
/** Nothing of the family stays in the memory of a page that is signed out. Only once nothing is drawn
 *  from it any more, or it would be asked for again. */
export function useForgetAfterwards() {
  const client = useQueryClient()
  useEffect(() => () => forget(client), [client])
}

export const useSession = () => useQuery({
  queryKey: SESSION,
  queryFn: async () => {
    const me = await api.session()
    if (me) localStorage.setItem(LAST, me.role)
    return me
  },
  // Whoever waits to be let in gets in without doing anything, and the first tree appears by itself.
  refetchInterval: q => q.state.data?.sight === 'nothing' || q.state.data?.tree === false ? 5_000 : MINUTE, staleTime: 5_000,
})
/** For everything behind the door. Given from above, so that nothing in there is drawn once more without it. */
export const MeContext = createContext<Me>({ name: '', role: 'viewer', person_id: null })
export const useMe = () => useContext(MeContext)
/** What the page offers whom. The hub decides it again with every request. */
export const mayOf = ({ role, sight = 'everything', password }: Me) => {
  const sees = (what: Sight) => SIGHTS.indexOf(sight) >= SIGHTS.indexOf(what)
  const edit = role === 'administrator' || role === 'editor'
  return { edit, /** Signs in with name and password; the others have a personal link. */ password: edit || password === 'set', /** Not before they are approved. */ send: role !== 'newcomer', seesPhotos: sees('photos'), seesAll: sees('everything') }
}
export const useMay = () => mayOf(useMe())
/** Without a tree the hub has no answer to most questions, so they are not asked. */
export const useHasTree = () => useMe().tree !== false
/** An administrator has let them in, or lets them see more or less now: what the page has is of before. */
export function useOtherMe() {
  const client = useQueryClient(), { role, sight, person_id, tree } = useMe(), now = `${role} ${sight} ${person_id} ${tree}`, before = useRef(now)
  useEffect(() => {
    if (before.current === now) return
    before.current = now
    client.removeQueries({ type: 'inactive', predicate: q => q.queryKey[0] !== SESSION[0] && q.queryKey[0] !== KEPT[0] })
    void newAnswers(client)
  }, [now, client])
}
/** One's own name is another one now, on this page and for the others. */
export function useRename() {
  const client = useQueryClient()
  return async (name: string, password: string) => {
    try { await api.rename(name, password) } catch (error) { refused(client, error); throw error }
    client.setQueryData<Me | null>(SESSION, me => me && { ...me, name })
    await newAnswers(client)
  }
}
/** Another password. It ends the sessions elsewhere and the key of the own desktop app. */
export function useNewOwnPassword() {
  const client = useQueryClient()
  return async (password: string, current: string) => {
    try { await api.choosePassword(password, current) } catch (error) { refused(client, error); throw error }
    void client.invalidateQueries({ queryKey: ['app-key'] })
  }
}
/** What is said another way to an editor whose work goes live without a review: `key.own` instead of `key`. */
const SAID_TO_PUBLISHERS = new Set([
  'hub.draft.submit', 'hub.draft.again', 'hub.draft.submitHint', 'hub.draft.noneHint',
  'hub.draft.returnedHint', 'hub.draft.conflicts', 'hub.draft.conflictsOne', 'hub.draft.earlier',
  'hub.start.draftHint', 'hub.start.returnedHint', 'hub.settle.first', 'hub.edit.draft',
  'hub.send.aboutEditor', 'hub.send.afterEditor', 'hub.state.accepted', 'hub.review.accepted',
  'hub.review.after', 'hub.review.takeTheirs',
])
export function useOwnT(): ReturnType<typeof useT> {
  const t = useT(), { publishes } = useMe()
  return (key, ...rest) => t(publishes && SAID_TO_PUBLISHERS.has(key) ? `${key}.own` : key, ...rest)
}
/** Which pages are in the menus, for everybody. The others notice within a minute. */
export function useHidePages() {
  const client = useQueryClient()
  return async (hidden: HidingPage[]) => {
    try { await api.hidePages(hidden) } catch (error) { refused(client, error); throw error }
    client.setQueryData<Me | null>(SESSION, me => me && { ...me, hidden })
  }
}
export function useSayWho() {
  const client = useQueryClient()
  return async (tree: string, person: number) => {
    await api.sayWhoIAm(tree, person)
    // It says with whom it begins. `startOf` would take the one of before.
    client.removeQueries({ queryKey: TREE, type: 'inactive' })
    await client.invalidateQueries({ queryKey: SESSION })
  }
}

export function useSignIn() {
  const client = useQueryClient()
  return (me: Me) => {
    localStorage.setItem(LAST, me.role)
    localStorage.removeItem(TOLD_LIVE)
    client.setQueryData(SESSION, me)
  }
}
export function useSignOut() {
  const client = useQueryClient()
  return async () => {
    try { await api.signOut() } catch (error) { if (!(error instanceof ApiError && error.status === 401)) throw error }
    localStorage.removeItem(LAST)
    ended(client)
  }
}

/** The reader's own day, `2026-12-24`: a birthday begins at their midnight. */
export function dayOf(now: Date): string {
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
}
export function useHome() {
  const today = dayOf(new Date())
  return useQuery({ queryKey: ['home', today], queryFn: () => api.home(today), enabled: useHasTree() })
}
export const useSearch = (q: string) => useQuery({ queryKey: ['search', q], queryFn: () => api.search(q), enabled: !!q, placeholderData: before => q ? before : undefined })
const UPLOAD = ['upload']
/** What one's own desktop app has sent, until it is settled. While there is nothing the question costs nothing. */
export function useUpload(soon = false) {
  const { edit } = useMay(), hasTree = useHasTree()
  return useQuery({ queryKey: UPLOAD, queryFn: api.upload, enabled: edit && hasTree, refetchOnMount: soon ? 'always' : true, refetchInterval: q => q.state.data ? false : soon ? 5_000 : MINUTE })
}
/** The answer of the hub is the whole list anew: one answer can open or close another question. */
export const useNewUpload = () => { const client = useQueryClient(); return (upload: Upload) => client.setQueryData(UPLOAD, upload) }
/** A code that is there and was never used waits for the app: the page notices when it connects. */
export const useAppKey = (enabled = true) => useQuery({ queryKey: ['app-key'], queryFn: api.appKey, enabled, refetchOnMount: 'always', refetchInterval: q => q.state.data?.created_at && !q.state.data.used_at ? 5_000 : false })
/** What waits: an upload to settle, the own draft, the proposals and the people for an administrator. `draft` is what an
 *  editor works in; `own` is there too for an administrator who still has one from when they were an editor. */
export function useWork() {
  const { role } = useMe(), hasTree = useHasTree()
  const draft = useQuery({ queryKey: ['draft'], queryFn: api.draft, enabled: useMay().edit && hasTree }).data
  const own = draft?.state && (role === 'editor' || draft.count) ? draft : null
  const review = useQuery({ queryKey: ['review', 'count'], queryFn: api.waiting, enabled: role === 'administrator' && hasTree, refetchInterval: MINUTE }).data
  const newcomers = useCodes().data?.reduce((n, c) => n + c.waiting, 0) ?? 0
  const upload = useUpload().data ?? null
  return { upload, own, draft: role === 'editor' ? own : null, toReview: role === 'administrator' ? review?.total ?? 0 : 0, newcomers }
}

/** The tree with everybody at hand by number, and what the layout needs. */
export interface Family extends TreePeople { whole: WholeTree; person: ReadonlyMap<number, TreeMember> }
export const familyOf = (whole: WholeTree): Family => {
  const person = new Map(whole.people.map(p => [p.id, p]))
  return { whole, person, kin: kinship(person, whole.relations) }
}
const TREE = ['tree']
export const useFamily = () => useQuery({ queryKey: TREE, queryFn: api.tree, select: familyOf })
export const usePerson = (id: number) => useQuery({ queryKey: ['person', id], queryFn: () => api.person(id), enabled: Number.isSafeInteger(id) })
export const useDocumentText = (tree: string, id: number) => useQuery({ queryKey: ['document', tree, id], queryFn: () => api.documentText(tree, id) })
/** Which tree the reader works on. Only asked again when something has changed: another answer begins the page anew. */
export const useMemberTree = () => useQuery({ queryKey: ['member-tree'], queryFn: api.memberTree, staleTime: Infinity, refetchOnMount: 'always' })
/** With whom the tree begins. */
export const startOf = (client: QueryClient) => client.ensureQueryData({ queryKey: TREE, queryFn: api.tree }).then(whole => whole.start)
/** What the family has written into these fields before. */
export const useKnown = (tree: string | undefined) => ({
  places: useQuery({ queryKey: ['places', tree], queryFn: () => api.places(tree!), enabled: !!tree }).data,
  values: useQuery({ queryKey: ['field-values', tree], queryFn: () => api.fieldValues(tree!), enabled: !!tree }).data,
})
/** What the reader's own draft changes about whom: nothing for anybody but an editor. */
export function useMyChanges(): ReadonlyMap<number, (string | null | undefined)[]> {
  const { draft } = useWork()
  const changes = useQuery({ queryKey: ['draft', 'changes'], queryFn: api.draftChanges, enabled: !!draft }).data
  return useMemo(() => group((draft && changes || []).flatMap(c => c.kind === 'persons' && c.number != null ? [[c.number, c.field] as const] : [])), [draft, changes])
}
/** Everything the page has may be another one after a change: the first one of a draft gives the reader another tree. */
export const newAnswers = (client: QueryClient) => client.invalidateQueries({ predicate: q => q.queryKey[0] !== SESSION[0] && q.queryKey[0] !== KEPT[0] })
export function useChangePerson() {
  const client = useQueryClient()
  const again = () => newAnswers(client)
  return {
    again,
    change: async (tree: string, id: number, fields: Partial<Record<PersonField, string | null>>) => {
      try { await api.changePerson(tree, id, fields) } catch (error) { refused(client, error); throw error }
      await again()
    },
  }
}
/** `hub`: from inside the page on a computer, whose client is another one. `soon`: whoever comes in meanwhile appears by themselves. */
export function useMembers(hub?: QueryClient, soon = false) {
  const { role } = useMe()
  return useQuery({ queryKey: ['members'], queryFn: api.members, enabled: role === 'administrator', staleTime: 5_000, refetchOnMount: soon ? 'always' : true, refetchInterval: soon ? 15_000 : false }, hub)
}
/** `soon`: as in `useMembers`, or the page would say of a code that nobody has come with it, beside whoever has. */
export function useCodes(soon = false) {
  const { role } = useMe(), hasTree = useHasTree()
  return useQuery({ queryKey: ['codes'], queryFn: api.codes, enabled: role === 'administrator' && hasTree, staleTime: 5_000, refetchOnMount: soon ? 'always' : true, refetchInterval: soon ? 15_000 : MINUTE })
}
export const useGatherings = () => useQuery({ queryKey: ['gatherings'], queryFn: api.gatherings })

// ── The review ───────────────────────────────────────────────────────────────────
const PAGE = 60, MOST = 200
/** Everything that waits, also after a feast with hundreds of photos: a page of the server is at most 200. */
export const useWaiting = () => useQuery({
  queryKey: ['review', 'waiting'],
  queryFn: async () => {
    const items: Waiting[] = []
    for (;;) {
      const page = await api.review('waiting', items.length, MOST)
      items.push(...page.items)
      if (!page.items.length || items.length >= page.total) return { live: page.live, items: [...new Map(items.map(i => [i.id, i])).values()] }
    }
  },
  refetchOnMount: 'always',
})
export const useDecided = () => useInfiniteQuery({
  queryKey: ['review', 'decided'], initialPageParam: 0, refetchOnMount: 'always',
  queryFn: ({ pageParam }) => api.review('decided', pageParam, PAGE),
  getNextPageParam: (last, all) => { const n = all.reduce((sum, p) => sum + p.items.length, 0); return n < last.total ? n : undefined },
})
/** Photos that wait and look like another one, found a few at a time. */
export const useAlike = (enabled: boolean) => useQuery({ queryKey: ['review', 'alike'], queryFn: api.alike, enabled, refetchOnMount: 'always', refetchInterval: q => q.state.data?.left ? 300 : false })
/** Where somebody else has written too, for an editor who says themselves what stays. */
export const useUndecided = (enabled: boolean) => useQuery({ queryKey: ['draft', 'undecided'], queryFn: api.undecided, enabled, refetchOnMount: 'always' })
/** `again`: also when it is there already. What is asked over the page is about what the page shows. */
export const useProposal = (id: string | null, again = true) => useQuery({ queryKey: ['review', 'one', id], queryFn: () => api.proposal(id!), enabled: !!id, refetchOnMount: again ? 'always' : true })
export const useHistory = () => useInfiniteQuery({
  queryKey: ['history'], initialPageParam: 0, refetchOnMount: 'always',
  queryFn: ({ pageParam }) => api.history(pageParam, PAGE),
  getNextPageParam: (last, all) => last.items.length === PAGE ? all.length * PAGE : undefined,
})
/** `at` is that of its last change: the one of today can go on. */
export const useEntry = (id: string, at: string, open: boolean) => useQuery({ queryKey: ['history', id, at], queryFn: () => api.historyEntry(id), enabled: open, staleTime: Infinity })
/** The own draft as the administrator will read it, and what became of the earlier ones. */
export const useTold = (enabled: boolean) => useQuery({ queryKey: ['draft', 'told'], queryFn: api.draftTold, enabled, refetchOnMount: 'always' })
export const useOwnDecided = () => useQuery({ queryKey: ['draft', 'decided'], queryFn: api.draftDecided, refetchOnMount: 'always' })

/** What was clicked and is not carried out yet, by the id of a change, and why the hub did not take one.
 *  An id is made of the values, so a click on something that has changed since counts no more. */
/** `why.page` is about all of it. */
interface Clicked<T> { choices: Record<string, T>; why: Record<string, string> }
function useClicked<T>(id: string) {
  const client = useQueryClient(), key = [...KEPT, 'clicked', id]
  const { data } = useQuery<Clicked<T>>({ queryKey: key, queryFn: () => ({ choices: {}, why: {} }), enabled: false, initialData: { choices: {}, why: {} } })
  return {
    ...data,
    /** Null takes a choice back. */
    choose: (some: Record<string, T | null>) => client.setQueryData<Clicked<T>>(key, (now = { choices: {}, why: {} }) => {
      const choices = { ...now.choices }, why = { ...now.why }
      delete why.page
      for (const [item, choice] of Object.entries(some)) { delete why[item]; if (choice == null) delete choices[item]; else choices[item] = choice }
      return { choices, why }
    }),
    explain: (why: Record<string, string>) => client.setQueryData<Clicked<T>>(key, (now = { choices: {}, why: {} }) => ({ ...now, why })),
    clear: () => client.setQueryData<Clicked<T>>(key, { choices: {}, why: {} }),
  }
}
export const useChoices = (proposal: string) => useClicked<Choice>(proposal)
export const useVerdicts = () => useClicked<SentVerdict>('sent')

/** Does something that changes a tree or a draft; afterwards everything the page has may be another one. */
export function useDoing() {
  const client = useQueryClient(), [busy, setBusy] = useState(false)
  return {
    busy,
    /** The error, if it did not work. */
    async run(what: () => Promise<unknown>): Promise<ApiError | null> {
      setBusy(true)
      try { await what(); await newAnswers(client); return null } catch (error) {
        refused(client, error)
        const said = error instanceof ApiError ? error : new ApiError(500)
        if (said.status === 409 || said.status === 404) await newAnswers(client)
        return said
      } finally { setBusy(false) }
    },
  }
}

// ── Photos and events ────────────────────────────────────────────────────────────
export const usePhotos = (enabled = true) => useQuery({ queryKey: ['photos'], queryFn: api.photos, enabled })
export const usePhoto = (id: number) => useQuery({ queryKey: ['photo', id], queryFn: () => api.photo(id), enabled: Number.isSafeInteger(id) })
export const useEvents = () => useQuery({ queryKey: ['events'], queryFn: api.events })
export const useEvent = (id: number) => useQuery({ queryKey: ['event', id], queryFn: () => api.event(id), enabled: Number.isSafeInteger(id) })

/** The photos the viewer turns through: of `person:40`, of `event:6`, or all of them, also where `id` is not among those. */
export function usePhotosOf(list: string, id: number): { photos?: DatedPhoto[]; tree?: string; error: unknown; retry: () => void } {
  const of = (kind: string) => Number(list.match(new RegExp(`^${kind}:(\\d+)$`))?.[1] ?? NaN)
  const person = usePerson(of('person')), event = useEvent(of('event'))
  const some = Number.isNaN(of('person')) ? event : person, found = some.data?.photos?.some(p => p.id === id)
  const wanted = list === 'all' || !!some.data || !!some.error || (Number.isNaN(of('person')) && Number.isNaN(of('event')))
  const all = usePhotos(wanted && !found), from = found ? some : all
  return { photos: from.data?.photos, tree: from.data?.tree, error: from.error, retry: () => { void from.refetch() } }
}

// ── What is sent from here ───────────────────────────────────────────────────────

/** What was typed stays while the reader looks around, and goes with them. */
export function useKept<T>(key: string[], start: T): [T, (value: T) => void] {
  const client = useQueryClient(), whole = [...KEPT, ...key], [value, setValue] = useState<T>(() => client.getQueryData<T>(whole) ?? start)
  return [value, next => { setValue(next); client.setQueryData(whole, next) }]
}
/** The faces this reader has named: the hub does not tell what waits. */
export function useSentFaces(hub?: QueryClient): [number[], (face: number) => void] {
  const client = useQueryClient(hub), key = [...KEPT, 'faces']
  const { data } = useQuery<number[]>({ queryKey: key, queryFn: () => [], enabled: false, initialData: [] }, client)
  return [data, face => client.setQueryData<number[]>(key, (all = []) => [...all, face])]
}

/** `crypto.randomUUID` is not there without HTTPS, and a hub at home has none. */
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
/** The hub knows by the id what it has already, so the same words keep theirs until they have arrived, also when the sheet was closed meanwhile. */
export function useContribute() {
  const client = useQueryClient()
  return async (tree: string, what: Contribution) => {
    const key = [...KEPT, 'sending', JSON.stringify(what)], id = client.getQueryData<string>(key) ?? newId()
    client.setQueryData(key, id)
    try { await api.contribute(tree, id, what); client.removeQueries({ queryKey: key, exact: true }) } catch (error) { refused(client, error); if (error instanceof ApiError && error.status === 409) await newAnswers(client); throw error }
  }
}
/** Says who somebody on a photo is: a face that is there by its number, a new one by its box. */
export function useNameFace() {
  const client = useQueryClient()
  return async (tree: string, person: number, what: { face: number } | { photo: number; box: number[] }) => {
    try { await ('face' in what ? api.nameFace(tree, what.face, person) : api.addFace(tree, what.photo, what.box, person)) } catch (error) { refused(client, error); if (error instanceof ApiError && error.status === 409) await newAnswers(client); throw error }
    await newAnswers(client)
  }
}
