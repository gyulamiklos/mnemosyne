/**
 * The state of the mock-up, all in memory: who is signed in, the tree everybody sees, one draft per
 * person, the proposals and the upload. A reload starts over.
 *
 * Screens use the hooks below and never change the state themselves.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { displayPersonName, useSettings } from '../../src/SettingsContext'
import { useText } from '../texts'
import { acceptedOf, addChange, applyAll, dropChange, emptyPerson, emptyPhoto, isBlocked, isConflict, isDecided, subjectOf, valueOf, type Change, type Decision, type Kind, type Proposal } from './changes'
import { birthOf, indexFamily, kinOf, photoYear, type Family, type Index, type Person, type Photo } from './family'
import { COMMON_PASSWORDS, DRAFT, MEANWHILE, MEMBERS, NEWS, PASSWORD, PROPOSALS, UPLOAD, type Question, type Role } from './seed'

export interface Toast { id: number; text: string; undo?: () => void }
export type Answer =
  | { kind: 'same' } | { kind: 'two' } | { kind: 'mine' } | { kind: 'theirs' }
  | { kind: 'child'; of: number } | { kind: 'skip' } | { kind: 'keep' }
  | { kind: 'fix'; date: string } | { kind: 'drop' } | { kind: 'first' } | { kind: 'second' }

interface State {
  role: Role | null
  live: Family
  drafts: Record<Role, Change[]>
  proposals: Proposal[]
  answers: Record<string, Answer>
  uploaded: boolean
}

const start = (family: Family): State => ({
  role: 'admin', live: applyAll(family, [MEANWHILE]), drafts: { admin: [], editor: DRAFT, viewer: [] },
  proposals: PROPOSALS, answers: {}, uploaded: false,
})

interface Hub {
  state: State
  set: (change: (s: State) => State) => void
  live: Index
  /** What the signed-in person sees: live, and an editor's own draft on top of it. */
  index: Index
  toasts: Toast[]
  say: (text: string, undo?: () => void) => void
  forget: (id: number) => void
  reset: () => void
}
const HubContext = createContext<Hub | null>(null)
function useHub(): Hub {
  const hub = useContext(HubContext)
  if (!hub) throw new Error('outside of HubProvider')
  return hub
}

let nextId = 20000
const newId = () => ++nextId

export function HubProvider({ family, role, children }: { family: Family; role: Role | null; children: ReactNode }) {
  const [state, set] = useState(() => ({ ...start(family), role }))
  const [toasts, setToasts] = useState<Toast[]>([])
  const live = useMemo(() => indexFamily(state.live), [state.live])
  const draft = state.role ? state.drafts[state.role] : null
  const index = useMemo(() => draft?.length ? indexFamily(applyAll(state.live, draft)) : live, [state.live, draft, live])
  const forget = useCallback((id: number) => setToasts(all => all.filter(t => t.id !== id)), [])
  const say = useCallback((text: string, undo?: () => void) => {
    const id = newId()
    setToasts(all => [...all.slice(-1), { id, text, undo }])
    setTimeout(() => forget(id), undo ? 8000 : 5000)
  }, [forget])
  const reset = useCallback(() => { set(s => ({ ...start(family), role: s.role })); setToasts([]) }, [family])
  const hub = useMemo(() => ({ state, set, live, index, toasts, say, forget, reset }), [state, live, index, toasts, say, forget, reset])
  return <HubContext.Provider value={hub}>{children}</HubContext.Provider>
}

// ── The family ──────────────────────────────────────────────────────────────────
export const useFamily = (): Index => useHub().index
export const useReset = () => useHub().reset
export function useToasts() { const { toasts, forget } = useHub(); return { toasts, forget } }

export function useNameOf() {
  const { nameOrder } = useSettings()
  const t = useText()
  return useCallback((p: Partial<Person> | undefined) => p ? displayPersonName(p, nameOrder, t('unnamed')) : t('unnamed'), [nameOrder, t])
}

export function useAgo() {
  const t = useText()
  return (hours: number) => hours < 1 ? t('ago.now') : hours < 24 ? t('ago.hours', { n: Math.round(hours) }) : hours < 48 ? t('ago.day') : t('ago.days', { n: Math.round(hours / 24) })
}

// ── Signing in ──────────────────────────────────────────────────────────────────
export function useSession() {
  const { state, set } = useHub()
  const tries = useRef(0)
  return {
    role: state.role,
    /** The person in the tree who is signed in; the tree opens on them. */
    me: state.role ? MEMBERS[state.role].person : null,
    become: (role: Role | null) => set(s => ({ ...s, role })),
    signOut: () => set(s => ({ ...s, role: null })),
    /** Null when it worked, otherwise which error to show. */
    signIn(login: string, password: string): null | 'missing' | 'wrong' | 'slow' {
      if (!login.trim() || !password) return 'missing'
      const role = (Object.keys(MEMBERS) as Role[]).find(r => MEMBERS[r].login === login.trim().toLowerCase())
      if (tries.current >= 5) return 'slow'
      if (!role || password !== PASSWORD) { tries.current++; return 'wrong' }
      tries.current = 0
      set(s => ({ ...s, role }))
      return null
    },
    checkPassword(password: string, again: string): null | { error: 'short'; missing: number } | { error: 'common' | 'differs' } {
      if (password.length < 12) return { error: 'short', missing: 12 - password.length }
      if (COMMON_PASSWORDS.includes(password.toLowerCase())) return { error: 'common' }
      return password === again ? null : { error: 'differs' }
    },
  }
}

// ── Search ──────────────────────────────────────────────────────────────────────
const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Every word has to occur somewhere; accents do not matter. */
export function useSearch(query: string) {
  const index = useFamily()
  return useMemo(() => {
    const words = fold(query).split(/\s+/).filter(Boolean)
    const has = (...parts: (string | number | null | undefined)[]) => { const text = fold(parts.filter(v => v != null).join(' ')); return words.every(w => text.includes(w)) }
    if (!words.length) return { empty: true, people: [], events: [], stories: [], photos: [], total: 0 }
    const { family } = index
    const people = family.persons.filter(p => has(p.name, p.title, p.nickname, p.birth_year, p.death_year, p.occupation, p.birth_place?.split(',')[0]))
      .sort((a, b) => Number(!fold(a.name).startsWith(words[0])) - Number(!fold(b.name).startsWith(words[0])) || a.name.localeCompare(b.name, 'hu'))
    const events = family.events.filter(e => has(e.title, e.year, e.place, e.description))
    const stories = family.person_notes.filter(n => has(n.title, n.content.replace(/\(#pid-\d+\)/g, '')))
    const named = new Set(people.map(p => p.id))
    const photos = family.images.filter(i => words.every(w => String(photoYear(i) ?? '').startsWith(w) && w.length > 2) || (index.facesOn.get(i.id) ?? []).some(f => f.person_id != null && named.has(f.person_id)))
    return { empty: false, people, events, stories, photos, total: people.length + events.length + stories.length + photos.length }
  }, [index, query])
}

// ── Home ────────────────────────────────────────────────────────────────────────
export interface Day { key: string; kind: 'birthday' | 'anniversary'; person?: number; event?: number; years: number; inDays: number }

export function useHome() {
  const { live, state } = useHub()
  const index = useFamily()
  const days = useMemo(() => {
    const today = new Date(), midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate())
    const next = (date: string) => {
      const [year, month, day] = date.split('-').map(Number)
      let at = new Date(midnight.getFullYear(), month - 1, day)
      if (at < midnight) at = new Date(midnight.getFullYear() + 1, month - 1, day)
      return { years: at.getFullYear() - year, inDays: Math.round((at.getTime() - midnight.getTime()) / 86400000) }
    }
    const full = (date: string | null) => date?.length === 10
    const all: Day[] = [
      ...index.family.persons.filter(p => full(p.birth_date) && !p.death_date && !p.death_year)
        .map(p => ({ key: `p${p.id}`, kind: 'birthday' as const, person: p.id, ...next(p.birth_date!) })),
      ...index.family.events.filter(e => full(e.date)).map(e => ({ key: `e${e.id}`, kind: 'anniversary' as const, event: e.id, ...next(e.date!) })),
    ]
    return all.filter(d => d.inDays <= 45 && d.years > 0).sort((a, b) => a.inDays - b.inDays).slice(0, 5)
  }, [index])
  const waiting = state.proposals.filter(p => p.status === 'submitted')
  return {
    days,
    news: NEWS.filter(n => n.kind === 'event' ? live.event.has(n.on) : live.person.has(n.on) || n.kind === 'photos'),
    /** What is waiting for the person who is signed in. */
    draftSize: state.role === 'editor' ? state.drafts.editor.length : 0,
    toReview: state.role === 'admin' ? waiting.length : 0,
    openQuestions: state.role === 'editor' && !state.uploaded ? UPLOAD.questions.length - Object.keys(state.answers).length : null,
    returned: state.role && state.role !== 'admin' ? state.proposals.find(p => p.by === MEMBERS[state.role!].person && p.status === 'returned') ?? null : null,
  }
}

// ── Editing: live for the administrator, a draft for an editor, a proposal for a viewer ──────
export type NewChange = Omit<Change, 'id'>

export function useEditing() {
  const { state, set, say, index } = useHub()
  const t = useText()
  const { role } = state
  const mode = role === 'admin' ? 'live' as const : role === 'editor' ? 'draft' as const : 'proposal' as const
  return {
    mode,
    /** Keeps a set of changes where they belong for this role, and says so. */
    keep(changes: NewChange[], message = '') {
      if (!role) return
      const real = changes.filter(c => c.op !== 'change' || valueOf(index.family, c) !== (c.after || null))
        .map(c => ({ ...c, id: `c${newId()}`, before: c.op === 'change' ? valueOf(index.family, c) : null }))
      if (!real.length) return say(t('saved.nothing'))
      const before = state
      if (mode === 'live') set(s => ({ ...s, live: applyAll(s.live, real) }))
      else if (mode === 'draft') set(s => ({ ...s, drafts: { ...s.drafts, editor: real.reduce(addChange, s.drafts.editor) } }))
      else set(s => ({ ...s, proposals: [{ id: `p${newId()}`, by: MEMBERS[role].person, kind: 'correction', hoursAgo: 0, message, changes: real, decisions: {}, status: 'submitted' }, ...s.proposals] }))
      say(t(`saved.${mode}`), mode === 'proposal' ? undefined : () => set(s => ({ ...s, live: before.live, drafts: before.drafts })))
    },
    newId,
  }
}

export function useDraft() {
  const { state, set, say, live } = useHub()
  const t = useText()
  const changes = state.role === 'editor' ? state.drafts.editor : []
  return {
    changes,
    /** The tree without the draft, to show what a value was. */
    live,
    /** Fields of a person or an event that this draft changes. */
    touches: (kind: Kind, id: number, field?: string) => changes.some(c => c.kind === kind && c.on === id && (!field || c.field === field)),
    mine: state.role ? state.proposals.filter(p => p.by === MEMBERS[state.role!].person) : [],
    drop(id: string) {
      const before = state.drafts
      set(s => ({ ...s, drafts: { ...s.drafts, editor: dropChange(s.drafts.editor, id) } }))
      return () => set(s => ({ ...s, drafts: before }))
    },
    submit(message: string) {
      set(s => ({
        ...s, drafts: { ...s.drafts, editor: [] },
        proposals: [{ id: `p${newId()}`, by: MEMBERS.editor.person, kind: 'edit', hoursAgo: 0, message, changes: s.drafts.editor, decisions: {}, status: 'submitted' }, ...s.proposals.filter(p => !(p.by === MEMBERS.editor.person && p.status === 'returned'))],
      }))
      say(t('draft.sent'))
    },
  }
}

// ── Review ──────────────────────────────────────────────────────────────────────
export interface ReviewItem {
  change: Change
  /** What the hub says now: not `before` when somebody else changed it meanwhile. */
  live: string | null
  conflict: boolean
  /** The refused change it depends on. */
  blockedBy: Change | null
  decision: Decision | null
}
export interface ReviewGroup { key: string; kind: Kind; id: number; items: ReviewItem[] }

export function useProposals() {
  const { state } = useHub()
  return { waiting: state.proposals.filter(p => p.status === 'submitted'), done: state.proposals.filter(p => p.status !== 'submitted') }
}

export function useReview(id: string | null) {
  const { state, set, live, say } = useHub()
  const t = useText()
  const proposal = state.proposals.find(p => p.id === id) ?? null
  /** The tree as it would be with everything in the proposal: new people have a name here. */
  const after = useMemo(() => proposal && proposal.status === 'submitted' ? indexFamily(applyAll(state.live, proposal.changes.filter(c => c.op === 'new'))) : live, [proposal, state.live, live])
  const groups = useMemo<ReviewGroup[]>(() => {
    const found = new Map<string, ReviewGroup>()
    for (const change of proposal?.changes ?? []) {
      const about = subjectOf(after.family, change), key = `${about.kind}:${about.id}`
      const group = found.get(key) ?? { key, ...about, items: [] }
      const blocked = isBlocked(proposal!, change)
      group.items.push({
        change, live: valueOf(state.live, change), conflict: proposal!.status === 'submitted' && isConflict(state.live, change),
        blockedBy: blocked ? proposal!.changes.find(c => c.id === change.needs) ?? null : null,
        decision: blocked ? 'refuse' : proposal!.decisions[change.id] ?? null,
      })
      found.set(key, group)
    }
    return [...found.values()]
  }, [proposal, after, state.live])

  const update = (change: (p: Proposal) => Proposal) => set(s => ({ ...s, proposals: s.proposals.map(p => p.id === id ? change(p) : p) }))
  const left = proposal ? proposal.changes.filter(c => !isDecided(proposal, c)).length : 0
  return {
    proposal, groups, left, after,
    decide: (changeId: string, decision: Decision | null) => update(p => {
      const decisions = { ...p.decisions }
      if (decision) decisions[changeId] = decision
      else delete decisions[changeId]
      return { ...p, decisions }
    }),
    /** Accepts what is still open, but never a conflict: that is decided by hand. */
    acceptRest: () => update(p => ({ ...p, decisions: {
      ...Object.fromEntries(p.changes.filter(c => !isConflict(state.live, c)).map(c => [c.id, 'accept' as const])), ...p.decisions } })),
    finish() {
      if (!proposal || left) return
      const taken = acceptedOf(proposal)
      set(s => ({
        ...s, live: applyAll(s.live, taken),
        proposals: s.proposals.map(p => p.id === id ? { ...p, status: taken.length === p.changes.length ? 'accepted' : taken.length ? 'partly' : 'rejected' } : p),
      }))
      say(taken.length ? t('review.applied', { n: taken.length }) : t('review.appliedNone'))
    },
    sendBack(message: string) {
      if (!proposal) return
      set(s => ({
        ...s,
        proposals: s.proposals.map(p => p.id === id ? { ...p, status: 'returned', reply: message } : p),
        // An editor goes on where they were.
        drafts: proposal.by === MEMBERS.editor.person ? { ...s.drafts, editor: [...proposal.changes, ...s.drafts.editor] } : s.drafts,
      }))
      say(t('review.returned'))
    },
  }
}

// ── Settling an upload ──────────────────────────────────────────────────────────
export function useUpload() {
  const { state, set, say } = useHub()
  const t = useText()
  const left = UPLOAD.questions.filter(q => !state.answers[q.id]).length
  return {
    ...UPLOAD, answers: state.answers, left, sent: state.uploaded,
    answer: (id: string, answer: Answer | null) => set(s => {
      const answers = { ...s.answers }
      if (answer) answers[id] = answer
      else delete answers[id]
      return { ...s, answers }
    }),
    submit() {
      if (left || state.uploaded) return
      const changes = UPLOAD.questions.flatMap(q => settled(q, state.answers[q.id]))
      set(s => ({ ...s, uploaded: true, proposals: [{ id: `p${newId()}`, by: MEMBERS.editor.person, kind: 'upload', hoursAgo: 0, message: UPLOAD.file, changes, decisions: {}, status: 'submitted' }, ...s.proposals] }))
      say(t('settle.sent'))
    },
  }
}

/** What an answer means for the tree. */
function settled(q: Question, a: Answer): Change[] {
  const from = ({ family: _, ...rest }: Question['theirs'], fix: Partial<Person> = {}) => {
    const id = newId()
    return { id, change: { id: `c${newId()}`, op: 'new', kind: 'person', on: id, add: { persons: [emptyPerson(id, { ...rest, ...fix })] } } satisfies Change }
  }
  const child = (parent: number, of: number, needs: string): Change => ({ id: `c${newId()}`, op: 'new', kind: 'relation', on: of, needs, after: String(parent),
    add: { relations: [{ id: newId(), type: 'parent', person_a_id: parent, person_b_id: of, marriage_year: null, divorce_year: null }] } })
  switch (a.kind) {
    case 'two': case 'keep': return [from(q.theirs).change]
    case 'theirs': return q.kind === 'date' ? [{ id: `c${newId()}`, op: 'change', kind: 'person', on: q.person, field: q.field, after: q.theirs[q.field] }] : []
    case 'child': { const p = from(q.theirs); return [p.change, child(a.of, p.id, p.change.id)] }
    case 'fix': return q.kind === 'impossible' ? [from(q.theirs, { [q.field]: a.date }).change] : []
    case 'drop': return q.kind === 'impossible' ? [from(q.theirs, { [q.field]: null }).change] : []
    case 'first': case 'second': {
      if (q.kind !== 'loop') return []
      const one = from(q.theirs), two = from(q.other), [parent, kid] = a.kind === 'first' ? [one, two] : [two, one]
      return [parent.change, kid.change, child(parent.id, kid.id, kid.change.id)]
    }
    default: return []
  }
}

// ── Sending photos ──────────────────────────────────────────────────────────────
export interface Sending { id: number; name: string; url: string; progress: number; state: 'chosen' | 'sending' | 'sent' | 'failed' }

/** Pretends to send: the bytes go nowhere. Of three or more, the second one fails the first time. */
export function useSending() {
  const { set, state } = useHub()
  const [items, setItems] = useState<Sending[]>([])
  const [running, setRunning] = useState(false)
  const note = useRef('')
  const failedOnce = useRef(false)
  const phase = !items.length ? 'choose' as const : running ? 'sending' as const
    : items.every(i => i.state === 'sent') ? 'done' as const : items.some(i => i.state === 'failed') ? 'failed' as const : 'chosen' as const

  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setItems(all => {
      const busy = all.filter(i => i.state === 'sending').slice(0, 2).map(i => i.id)
      return all.map((item, at) => {
        if (!busy.includes(item.id)) return item
        const progress = Math.min(1, item.progress + 0.18)
        if (all.length > 2 && at === 1 && progress > 0.6 && !failedOnce.current) return { ...item, progress: 0, state: 'failed' }
        return { ...item, progress, state: progress === 1 ? 'sent' : 'sending' }
      })
    }), 120)
    return () => clearInterval(timer)
  }, [running])
  useEffect(() => {
    if (!running || items.some(i => i.state === 'sending')) return
    setRunning(false)
    if (items.some(i => i.state === 'failed')) { failedOnce.current = true; return }
    const by = state.role ? MEMBERS[state.role].person : '?'
    Promise.all(items.map(async item => {
      const img = new Image()
      img.src = item.url
      await img.decode().catch(() => {})
      const id = newId()
      return { id: `c${newId()}`, op: 'new', kind: 'photo', on: id, add: { images: [emptyPhoto(id, { file: item.url, width: img.naturalWidth || 4, height: img.naturalHeight || 3 })] } } satisfies Change
    })).then(changes => set(s => ({ ...s, proposals: [{ id: `p${newId()}`, by, kind: 'photos', hoursAgo: 0, message: note.current, changes, decisions: {}, status: 'submitted' }, ...s.proposals] })))
  }, [running, items, set, state.role])

  return {
    items, phase, sent: items.filter(i => i.state === 'sent').length, failed: items.filter(i => i.state === 'failed').length,
    add: (files: { name: string; url: string }[]) => setItems(all => [...all, ...files.map(f => ({ ...f, id: newId(), progress: 0, state: 'chosen' as const }))]),
    remove: (id: number) => setItems(all => all.filter(i => i.id !== id)),
    /** Also sends the failed ones again. */
    send(message?: string) {
      if (message != null) note.current = message
      setItems(all => all.map(i => i.state === 'sent' ? i : { ...i, state: 'sending', progress: 0 }))
      setRunning(true)
    },
    clear() { setItems([]); note.current = ''; failedOnce.current = false },
  }
}

// ── Small questions many screens ask ────────────────────────────────────────────
/** People in the order of a list: by name, or by birth with `byAge`. */
export function sortPeople(index: Index, people: Person[], byAge = false): Person[] {
  return [...people].sort((a, b) => byAge ? birthOf(a).localeCompare(birthOf(b)) : a.name.localeCompare(b.name, 'hu'))
}

/** Photos by year, the newest first; those without a date last. */
export function photosByYear(photos: Photo[]): { year: number | null; photos: Photo[] }[] {
  const years = new Map<number | null, Photo[]>()
  for (const p of photos) { const y = photoYear(p); years.set(y, [...(years.get(y) ?? []), p]) }
  return [...years].map(([year, list]) => ({ year, photos: list.sort((a, b) => (b.exif_date ?? '').localeCompare(a.exif_date ?? '')) }))
    .sort((a, b) => (b.year ?? -1) - (a.year ?? -1))
}

/** The photos the viewer turns through: `all`, `person:40`, `event:6`. */
export function photosOfList(index: Index, list: string): Photo[] {
  const [kind, id] = list.split(':')
  if (kind === 'person') return index.photosOf.get(Number(id)) ?? []
  if (kind === 'event') return index.photosAt.get(Number(id)) ?? []
  return photosByYear(index.family.images).flatMap(y => y.photos)
}

export function useFamilyOf(id: number) {
  const index = useFamily()
  return useMemo(() => {
    const kin = kinOf(index, id), of = (ids: number[]) => ids.map(i => index.person.get(i)!)
    return { parents: of(kin.parents), spouses: of(kin.spouses), children: of(kin.children), siblings: of(kin.siblings) }
  }, [index, id])
}
