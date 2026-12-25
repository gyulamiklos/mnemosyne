/**
 * What somebody wants to change, and what the family looks like with it. A draft and a proposal are
 * lists of changes, so that the review can show and decide each one. Pure, like family.ts.
 */
import type { Family, FamilyEvent, Person, Photo } from './family.ts'

export type Kind = 'person' | 'event' | 'photo' | 'face'
export const PERSON_FIELDS = ['last_name', 'first_name', 'nickname', 'birth_date', 'birth_place', 'death_date', 'death_place', 'occupation', 'religion', 'education'] as const
export type PersonField = typeof PERSON_FIELDS[number]
export type EventField = 'title' | 'date' | 'place' | 'description'
export type Field = PersonField | EventField | 'exif_date' | 'person_id'

/** Rows that come with a new thing: a person brings their relation, a photo its event. */
export type Rows = { [K in 'persons' | 'relations' | 'images' | 'faces' | 'events' | 'event_persons' | 'event_images' | 'person_notes']?: Family[K] }

export interface Change {
  id: string
  op: 'new' | 'change' | 'delete'
  kind: Kind | 'story' | 'relation'
  /** The row it is about. A new story or relation names its person. */
  on: number
  field?: Field
  before?: string | null
  after?: string | null
  add?: Rows
  /** Another change of the same proposal, without which this one makes no sense. */
  needs?: string
}

const TABLE = { person: 'persons', event: 'events', photo: 'images', face: 'faces' } as const

export function valueOf(family: Family, change: Pick<Change, 'kind' | 'on' | 'field'>): string | null {
  if (change.kind === 'story' || change.kind === 'relation' || !change.field) return null
  const row = (family[TABLE[change.kind]] as { id: number }[]).find(r => r.id === change.on) as Record<string, unknown> | undefined
  const value = row?.[change.field]
  return value == null ? null : String(value)
}

/** The value was changed on the hub after this change was made, and to something else. */
export const isConflict = (live: Family, c: Change) =>
  c.op === 'change' && valueOf(live, c) !== (c.before ?? null) && valueOf(live, c) !== (c.after ?? null)

const YEAR = { birth_date: 'birth_year', death_date: 'death_year', date: 'year' } as const

export function applyChange(family: Family, c: Change): Family {
  if (c.op === 'new') {
    const next = { ...family } as any
    for (const [table, rows] of Object.entries(c.add ?? {})) next[table] = [...next[table], ...rows!]
    return next
  }
  if (c.op === 'delete') {
    if (c.kind === 'story') return { ...family, person_notes: family.person_notes.filter(n => n.id !== c.on) }
    if (c.kind === 'relation') return { ...family, relations: family.relations.filter(r => r.id !== c.on) }
    const table = TABLE[c.kind]
    return { ...family, [table]: (family[table] as { id: number }[]).filter(r => r.id !== c.on) }
  }
  if (c.kind === 'story' || c.kind === 'relation' || !c.field) return family
  const field = c.field, after = c.after ?? null
  const set = (row: any) => {
    if (row.id !== c.on) return row
    const next = { ...row, [field]: field === 'person_id' ? (after == null ? null : Number(after)) : after }
    if (field in YEAR) next[YEAR[field as keyof typeof YEAR]] = after ? Number(after.slice(0, 4)) : null
    if (field === 'last_name' || field === 'first_name') next.name = [next.last_name, next.first_name, next.middle_name].filter(Boolean).join(' ')
    return next
  }
  const table = TABLE[c.kind]
  return { ...family, [table]: (family[table] as { id: number }[]).map(set) }
}

export const applyAll = (family: Family, changes: Change[]) => changes.reduce(applyChange, family)

/** Adds a change to a draft. A second edit of a field replaces the first; back at the start it goes away. */
export function addChange(draft: Change[], c: Change): Change[] {
  if (c.op !== 'change') return [...draft, c]
  const at = draft.findIndex(d => d.op === 'change' && d.kind === c.kind && d.on === c.on && d.field === c.field)
  const before = at < 0 ? c.before ?? null : draft[at].before ?? null
  const after = c.after || null
  if (before === after) return at < 0 ? draft : draft.filter((_, i) => i !== at)
  const next = { ...c, before, after }
  return at < 0 ? [...draft, next] : draft.map((d, i) => i === at ? { ...next, id: d.id } : d)
}

/** Without a change and everything that needs it. */
export function dropChange(draft: Change[], id: string): Change[] {
  const gone = new Set([id])
  for (let size = 0; size !== gone.size;) { size = gone.size; for (const c of draft) if (c.needs && gone.has(c.needs)) gone.add(c.id) }
  return draft.filter(c => !gone.has(c.id))
}

export type Decision = 'accept' | 'refuse'
export type Status = 'submitted' | 'accepted' | 'partly' | 'returned' | 'rejected'
export interface Proposal {
  id: string
  /** Somebody of the hub, or a guest by name. */
  by: number | string
  kind: 'edit' | 'correction' | 'upload' | 'photos'
  /** Hours before now, so that the mock-up never looks old. */
  hoursAgo: number
  message: string
  changes: Change[]
  decisions: Record<string, Decision>
  status: Status
  reply?: string
}

/** A change whose basis is refused cannot be accepted: a child relation of a refused person. */
export function isBlocked(p: Proposal, c: Change): boolean {
  const basis = c.needs && p.changes.find(o => o.id === c.needs)
  return !!basis && (p.decisions[basis.id] === 'refuse' || isBlocked(p, basis))
}
export const isDecided = (p: Proposal, c: Change) => isBlocked(p, c) || !!p.decisions[c.id]
export const acceptedOf = (p: Proposal) => p.changes.filter(c => p.decisions[c.id] === 'accept' && !isBlocked(p, c))

/** Who or what a change belongs to in the review: the person first, else the event or the photo. */
export function subjectOf(family: Family, c: Change): { kind: Kind; id: number } {
  if (c.kind === 'face') return { kind: 'photo', id: family.faces.find(f => f.id === c.on)?.image_id ?? 0 }
  if (c.kind === 'story' && c.op === 'delete') return { kind: 'person', id: family.person_notes.find(n => n.id === c.on)?.person_id ?? 0 }
  if (c.kind === 'story' || c.kind === 'relation') return { kind: 'person', id: c.on }
  return { kind: c.kind, id: c.on }
}

export const emptyPerson = (id: number, given: Partial<Person>): Person => ({
  id, stable_id: `new-${id}`, title: null, last_name: null, first_name: null, middle_name: null, nickname: null, sex: null,
  birth_year: given.birth_date ? Number(given.birth_date.slice(0, 4)) : null, birth_date: null, birth_place: null,
  death_year: given.death_date ? Number(given.death_date.slice(0, 4)) : null, death_date: null, death_place: null,
  occupation: null, religion: null, education: null, thumbnail_face_id: null,
  name: [given.last_name, given.first_name].filter(Boolean).join(' '), ...given,
})
export const emptyEvent = (id: number, given: Partial<FamilyEvent>): FamilyEvent =>
  ({ id, title: '', date: null, place: null, description: null, ...given, year: given.date ? Number(given.date.slice(0, 4)) : null })
export const emptyPhoto = (id: number, given: Pick<Photo, 'file' | 'width' | 'height'> & Partial<Photo>): Photo =>
  ({ id, exif_date: null, thumb: given.file, mine: true, ...given })
