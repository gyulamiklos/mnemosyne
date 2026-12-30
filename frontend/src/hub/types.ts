/** The answers of hub/home.py, of hub/people.py and of the account endpoints in hub/app.py. */
import type { Position } from '../types'

export type Role = 'administrator' | 'editor' | 'viewer' | 'newcomer'
/** How much of the tree somebody sees (hub/sight.py), the least first. */
export const SIGHTS = ['nothing', 'tree', 'photos', 'everything'] as const
export type Sight = typeof SIGHTS[number]
export interface Me {
  name: string
  role: Role
  person_id: number | null
  /** Only of somebody who came with a family code, or sees less than everything. */
  sight?: Sight
  /** Who they say they are, until an administrator has agreed. */
  claims_id?: number | null
  /** Of an editor whose work goes live without a review. */
  publishes?: boolean
  /** Of a viewer who came with a family code. `choose`: they need a new one before anything else. */
  password?: 'set' | 'choose'
  /** False while the hub has no tree; then nothing that needs one is asked for. */
  tree?: false
  /** Pages an administrator has taken out of everybody's menu. */
  hidden?: HidingPage[]
}
export const HIDING_PAGES = ['photos', 'events', 'documents', 'connections'] as const
export type HidingPage = typeof HIDING_PAGES[number]

export interface NameParts {
  is_placeholder?: boolean
  name?: string | null
  title?: string | null
  last_name?: string | null
  first_name?: string | null
  middle_name?: string | null
  nickname?: string | null
}
export interface PersonLine extends NameParts {
  id: number
  birth_year: number | null
  birth_date: string | null
  birth_place: string | null
  death_year: number | null
  death_date: string | null
  face: number | null
  family: Record<'spouses' | 'parents' | 'children' | 'siblings', NameParts[]>
}
export interface PhotoSize { id: number; width: number; height: number }
export interface EventLine { id: number; title: string | null; date: string | null; place: string | null }

/** `event`: one that is still to come, or is today; `years` is 0. */
export interface Day { kind: 'birthday' | 'anniversary' | 'event'; years: number; in_days: number; person?: PersonLine; event?: EventLine; photo?: number | null }
export interface News {
  id: string
  /** Seconds since 1970. */
  at: number
  by: { name: string; face: number | null }[]
  kind: 'photos' | 'event' | 'story' | 'document' | 'new_person' | 'person'
  count: number
  /** `id` is null while the reader's own draft does not have it yet. */
  about: ({ kind: 'person'; id: number | null } & NameParts) | { kind: 'event' | 'document'; id: number | null; title: string } | null
  photos: PhotoSize[]
}
export interface Home {
  /** The tree the numbers belong to; those of the news belong to `live`. */
  tree: string
  live: string
  /** The name of the family tree. */
  title: string
  me: PersonLine | null
  lead: { photo: PhotoSize; event: EventLine | null } | null
  days: Day[]
  news: News[]
  /** Only for an administrator, and only when an update of the server waits for one. */
  restart_due?: true
  /** The same, when the server's Python packages are older than 60 days. */
  packages_old?: true
}

/** Somebody in the tree. What is not known is not there; a placeholder has nothing but its number. */
export interface TreeMember extends NameParts {
  id: number
  sex?: string
  birth_year?: number
  birth_date?: string
  birth_place?: string
  death_year?: number
  death_date?: string
  face?: number
  /** Width by height of the face: its small picture is always pressed into a square. */
  face_shape?: number
}
export interface WholeTree {
  tree: string
  me: number | null
  start: number | null
  people: TreeMember[]
  relations: { type: string; a: number; b: number; marriage_year?: number }[]
}

type Fact = 'sex' | 'birth_date' | 'birth_place' | 'christening_date' | 'christening_place' | 'death_date' | 'death_place' | 'burial_date' | 'burial_place'
  | 'occupation' | 'religion' | 'nationality' | 'education' | 'cause_of_death'
type FactYear = 'birth_year' | 'christening_year' | 'death_year' | 'burial_year'
/** The face is at `box` of the photo: left, top, right and bottom. */
export interface PortraitPhoto extends PhotoSize { box: [number, number, number, number] }
export type Life = NameParts & { id: number; portrait?: PortraitPhoto | null; /** Instead of the portrait, for whoever does not see the photos. */ face?: number | null } & Partial<Record<Fact, string>> & Partial<Record<FactYear, number>>
  & { /** Only when one text does not say it all. */ occupations?: Position[]; educations?: Position[] }
export interface DatedPhoto extends PhotoSize { date: string | null }
export interface AllPhotos { tree: string; photos: DatedPhoto[] }
/** `box` in pixels of the photo: left, top, right and bottom. */
export interface PhotoFace { id: number; box: [number, number, number, number]; person: PersonLine | null }
export interface OnePhoto { tree: string; photo: DatedPhoto; faces: PhotoFace[]; events: EventLine[]; texts: { id: number; title: string }[] }
export interface AllEvents { tree: string; events: (EventLine & { photos: PhotoSize[] })[] }
export interface OneEvent { tree: string; event: EventLine & { description: string | null }; photos: DatedPhoto[]; people: PersonLine[] }

/** What a viewer can say about somebody or about a photo, named by their number. */
type Subject = { person: number } | { photo: number }
export type Contribution = { kind: 'identify'; photo: number; box: number[] } & ({ person: number } | { name: string })
  | { kind: 'story'; text: string } & Subject
  | { kind: 'correction'; field: string; seen?: string; value: string; reason?: string } & Subject

export interface PersonDocument {
  id: number
  title: string
  date: string | null
  description: string | null
  /** `text` is written in the app; the others are the first half of the file's type. */
  type: string
  has_file: boolean
  /** The files after the first one. */
  pages: number[]
}
export interface OnePerson {
  tree: string
  person: Life
  family: Record<'parents' | 'children' | 'siblings', PersonLine[]> & { spouses: (PersonLine & { marriage_year?: number; marriage_place?: string; divorce_year?: number })[] }
  /** Not there for a placeholder, as everything below. */
  photos?: DatedPhoto[]
  stories?: { id: number; title: string; content: string }[]
  events?: EventLine[]
  documents?: PersonDocument[]
}

/** What somebody may write into the tree on a phone. */
export const PERSON_FIELDS = ['last_name', 'first_name', 'nickname', 'birth_date', 'birth_place', 'death_date', 'death_place', 'occupation'] as const
export type PersonField = typeof PERSON_FIELDS[number]
/** What is sent of somebody: the fields that changed, and a list of occupations or schools as a whole. */
export type PersonFields = Partial<Record<PersonField, string | null>> & { occupations?: Position[]; educations?: Position[] }
export interface Change { id: string; kind: string; number: number | null; action: string; field?: string | null }
export interface KnownPlace { value: string; key: string; count: number; is_settlement: boolean }
export interface KnownValue { value: string; key: string; count: number; is_part: boolean }

interface Some<T> { total: number; items: T[] }
export interface Found {
  tree: string
  people: Some<PersonLine>
  events: Some<EventLine>
  documents: Some<{ id: number; title: string; date: string | null; people: NameParts[] }>
}

export interface Draft { state: 'draft' | 'submitted' | 'returned' | null; count?: number; conflicts?: number; message?: string | null; answer?: string | null; submitted_at?: string | null }

// ── The review (hub/review.py, hub/contributed.py, hub/history.py) ───────────────
/** What tells a record from others of its kind. The number is one of the tree `project`; what is kept after a decision has neither. */
export interface Brief extends NameParts {
  kind: string
  key: string
  project?: string
  number?: number | null
  sex?: string | null
  birth_year?: number | null
  death_year?: number | null
  birth_place?: string | null
  [field: string]: unknown
}
export type Card = Brief & { portrait?: { project: string; number: number } | null; family: Record<'spouses' | 'parents' | 'children' | 'siblings', Brief[]> }
/** For a conflict one of the two sides, or a third value. */
export type Choice = 'accept' | 'refuse' | 'draft' | 'live' | { value: string }
/** One change. `before` and `after` are values if it is of one `field`, else whole records. */
export interface Said {
  id: string
  kind: string
  action: 'new' | 'changed' | 'deleted' | 'restored'
  field: string | null
  before: unknown
  after: unknown
  live?: unknown
  /** What goes with a deletion, or comes back with a restored record. */
  along: Brief[]
  record: Brief
  conflict: boolean
  /** Who has made the value in live: those who proposed it, or an administrator directly. */
  live_by?: { names?: string[]; direct?: boolean } | null
  needs: string[]
  people: string[]
  decision?: Choice
  /** Only in one's own draft: what is undone with it. */
  undone_with?: string[]
}
export interface Told { items: Said[]; people: Record<string, Card>; groups: { about: Brief; items: string[] }[] }
export type ProposalState = 'submitted' | 'accepted' | 'partly accepted' | 'returned' | 'rejected'
export interface Proposal {
  what: 'proposal'
  id: string
  state: ProposalState
  author: { name: string; person: Card | null }
  message: string | null
  answer: string | null
  submitted_at: string | null
  decided_at: string | null
  count?: number
  conflicts?: number
}
export interface OneProposal extends Proposal, Told { version?: string }
export interface Decided extends Told { id: string; state: ProposalState; message: string | null; answer: string | null; submitted_at: string; decided_at: string }

/** What somebody with a link has sent. */
export interface Sent {
  what: 'contribution'
  id: string
  version: string
  kind: 'photo' | 'identify' | 'story' | 'correction' | 'relative'
  author: string
  sent_at: string
  status: 'new' | 'accepted' | 'rejected'
  decided_at: string | null
  payload: Record<string, unknown>
  file: { name: string; type: string; saved: boolean } | null
  /** Of a photo: the day the camera wrote into it. */
  taken: string | null
  /** The link of a gathering it came through, and the event that link is for. */
  gathering: { id: string; name: string } | null
  event: EventLine | null
  about_person: boolean
  about_photo: boolean
  person_id: number | null
  image_id: number | null
  face_id: number | null
  known_image_id: number | null
  present_value: string | null
  suggested_value: string | null
  conflict: boolean
  person: Card | null
  photo: Brief | null
  face_person: Card | null
  /** In the history a correction has it still, everything else is over. */
  face_person_id: number | null
}
/** `person_id` is who it is; `replaces` the value one has seen and lets go. `date` and `event_id` are of a photo. */
export interface SentVerdict { decision: 'accept' | 'refuse' | 'reopen'; person_id?: number; value?: string; replaces?: string; date?: string; event_id?: number }
export type Waiting = Proposal | Sent
export interface WaitingPage { live: string; total: number; items: Waiting[] }

/** Photos that look like each other. `same`: the very same file as one before it. `left` have not been looked at yet. */
export interface Alike { tree: string; left: number; groups: { sent: { id: string; same: boolean }[]; tree: DatedPhoto[] }[] }

/** `direct`: what an administrator has written straight into the tree on one day. */
export interface Entry { id: string; at: string; what: 'proposal' | 'contributions' | 'back'; done_by: string; proposed_by: string[]; count: number; can_go_back: boolean; direct: boolean; back_to: { id: string; at: string } | null }
export interface HistoryPage { live: string; items: Entry[] }

export interface Member extends Me { id: string; created_at: string; expires_at?: string; code_id?: string | null }
/** `handed_out` is withdrawn when they are removed or no administrator any more; who is in `let_in` stays. */
export interface Account extends Member { handed_out: Record<'invitations' | 'codes' | 'links', number>; let_in: string[] }
export interface Members {
  tree: string | null
  accounts: Account[]
  viewers: Member[]
  /** Personal links of which nobody knows who made them. */
  links_without_maker: number
  /** Came with a family code and are not approved yet. */
  newcomers: Member[]
  invitations: Member[]
  /** Who the members are in the tree. */
  people: PersonLine[]
}
export interface Invited { id: string; link: string; /** An SVG. */ qr: string; expires_at: string | null }
/** One code for the whole family. The link itself is told only once. */
export type CodeEntry = 'at once' | 'after approval'
export interface FamilyCode { id: string; name: string; role: 'viewer' | 'editor'; entry: CodeEntry; sight: Exclude<Sight, 'nothing'>; created_at: string; expires_at: string; withdrawn_at: string | null; /** In with it, those who wait included. */ members: number; waiting: number }
/** What the page behind the code learns. `me`: this browser is somebody already. */
export interface Scanned { me: Me | null; entry: CodeEntry; sight: Sight; title: string | null }
/** A link with which guests send photos. The link itself is told only once. */
export interface Gathering { id: string; name: string; event: EventLine | null; created_at: string; expires_at: string; photos: number; waiting: number }
export interface Gatherings { tree: string; gatherings: Gathering[] }

/** What an account's own desktop app has sent and is not settled yet (`told` in hub/uploads.py). */
export type SentCard = Card & { facts: Record<string, string | null> }
export type UploadAnswer = string | { date: string } | Partial<Record<'child' | 'parent' | 'spouse', Brief>>
export interface UploadQuestion {
  id: string
  kind: 'same' | 'differs' | 'loop' | 'parents' | 'alone' | 'impossible'
  answer: UploadAnswer | null
  /** The answers it takes. A relation of `options` by its id: that one is not true. */
  says: string[]
  /** `future`, `too_young`, `after_death`, or `death_date<birth_date`: the first is before the second. */
  why: string | null
  field: string | null
  here: SentCard | null
  theirs: SentCard | null
  record: Brief | null
  values: { here: unknown; upload: unknown } | null
  /** Who comes along with somebody without a connection. */
  others: Brief[]
  options: { relation: string; parent: SentCard; child: SentCard }[]
}
export interface Upload {
  title: string
  received_at: string
  /** The tree the numbers in `here` belong to. */
  project: string
  people: number
  photos: number
  certain: number
  /** Differences of small weight, for which the shared tree keeps its own. */
  kept: number
  open: number
  /** How many changes it brings. */
  taken: number
  /** What the draft has already and would be submitted too. */
  draft_changes: number
  /** An administrator's: it does not wait for a review. */
  at_once: boolean
  questions: UploadQuestion[]
}
export interface AppKey { created_at: string | null; used_at: string | null }
