/**
 * What the hub of the mock-up already holds: its members, three proposals that wait, a draft with
 * seven changes, an upload with open questions, and what is new. All invented, like the family.
 */
import { emptyEvent, emptyPerson, type Change, type Proposal } from './changes.ts'

export type Role = 'admin' | 'editor' | 'viewer'
/** Who is signed in for each role, by the id of the person in the family. */
export const MEMBERS: Record<Role, { person: number; login: string }> = {
  admin: { person: 40, login: 'eszter' },
  editor: { person: 34, login: 'peter' },
  viewer: { person: 55, login: 'dorka' },
}
/** Any account opens with it. It is written in the bar of the mock-up. */
export const PASSWORD = 'mesefalvi-ház'
export const COMMON_PASSWORDS = ['123456789012', 'jelszojelszo', 'jelszó123456', 'passwordpassword', 'password1234', 'qwertzuiopőú', 'qwertyuiop12']

const field = (id: string, on: number, name: Change['field'], before: string | null, after: string | null): Change =>
  ({ id, op: 'change', kind: 'person', on, field: name, before, after })

const PLACE = 'Képzeltvár, Rege vármegye, Magyarország'

export const DRAFT: Change[] = [
  field('d1', 19, 'occupation', 'könyvtáros', 'könyvtáros és zongoratanár'),
  field('d2', 51, 'nickname', null, 'Lili'),
  field('d3', 34, 'nickname', null, 'Peti'),
  { id: 'd4', op: 'new', kind: 'story', on: 19, add: { person_notes: [{ id: 9001, person_id: 19, title: 'A nyitott ablak', content: 'Ari néni nyáron nyitott ablaknál tanított. Az utcában mindenki tudta, ki hol tart a skálával.' }] } },
  { id: 'd5', op: 'new', kind: 'event', on: 9002, add: {
    events: [emptyEvent(9002, { title: 'Lilla első térképe', date: '2004-06-19', place: PLACE, description: 'A tó környékét rajzolta meg, a stéggel és a lángosossal együtt.' })],
    event_persons: [{ event_id: 9002, person_id: 51 }, { event_id: 9002, person_id: 34 }], event_images: [],
  } },
  field('d6', 61, 'occupation', null, 'általános iskolás'),
  { id: 'd7', op: 'change', kind: 'event', on: 14, field: 'place', before: 'Tűzkőhely, Rege vármegye, Magyarország', after: 'Csillagles-tető, Tűzkőhely, Rege vármegye, Magyarország' },
]

export const PROPOSALS: Proposal[] = [
  {
    id: 'p1', by: 42, kind: 'edit', hoursAgo: 5, status: 'submitted', decisions: {},
    message: 'Átnéztem apa iratait. A dédi születési helyében nem vagyok biztos, nézd meg, légy szíves!',
    changes: [
      field('p1-1', 12, 'education', null, 'erdészeti szakiskola'),
      { ...field('p1-2', 11, 'birth_place', 'Mesefalva, Példa vármegye, Magyarország', 'Mesefalva-Szőlőhegy, Példa vármegye, Magyarország') },
      { id: 'p1-3', op: 'new', kind: 'person', on: 9101, add: {
        persons: [emptyPerson(9101, { last_name: 'Példaházy', first_name: 'Boróka', sex: 'F', birth_date: '2014-03-09', birth_place: PLACE })] } },
      { id: 'p1-4', op: 'new', kind: 'relation', on: 9101, needs: 'p1-3', after: '42,43', add: { relations: [
        { id: 9102, type: 'parent', person_a_id: 42, person_b_id: 9101, marriage_year: null, divorce_year: null },
        { id: 9103, type: 'parent', person_a_id: 43, person_b_id: 9101, marriage_year: null, divorce_year: null }] } },
      field('p1-5', 26, 'religion', null, 'református'),
      { id: 'p1-6', op: 'delete', kind: 'event', on: 14 },
    ],
  },
  {
    id: 'p2', by: 55, kind: 'correction', hoursAgo: 27, status: 'submitted', decisions: {},
    message: 'Nagyi mesélte el, amikor nála voltam.',
    changes: [
      { id: 'p2-1', op: 'new', kind: 'story', on: 25, add: { person_notes: [{ id: 9201, person_id: 25, title: 'A kovász', content: 'A kovászt egy befőttesüvegben hozta magával, az ölében, egész úton a vonaton. Azóta is ugyanazt eteti.' }] } },
      field('p2-2', 55, 'nickname', null, 'Dorci'),
    ],
  },
  {
    id: 'p3', by: 45, kind: 'edit', hoursAgo: 52, status: 'submitted', decisions: {},
    message: '',
    changes: [
      field('p3-1', 28, 'nickname', null, 'Tomi'),
      field('p3-2', 27, 'religion', null, 'református'),
      field('p3-3', 57, 'education', null, 'gépészmérnök-hallgató'),
    ],
  },
]
/** Changed on the hub after the proposal p1 was made, so that the review has a conflict. */
export const MEANWHILE: Change = field('m1', 11, 'birth_place', null, 'Mesefalva, Petőfi utca 4., Példa vármegye, Magyarország')

/** What is new, the newest first. */
export const NEWS: { id: string; by: number; hoursAgo: number; kind: 'photos' | 'story' | 'person' | 'event'; on: number; photos?: number[] }[] = [
  { id: 'n1', by: 40, hoursAgo: 3, kind: 'photos', on: 25, photos: [83, 84, 85] },
  { id: 'n2', by: 42, hoursAgo: 30, kind: 'story', on: 11 },
  { id: 'n3', by: 34, hoursAgo: 75, kind: 'event', on: 14 },
  { id: 'n4', by: 45, hoursAgo: 170, kind: 'person', on: 57 },
]
/** The photo that opens the home page. */
export const LEAD = { photo: 83, event: 25 }

/** An upload from a desktop app. `person` is somebody of the hub, `theirs` comes with the upload. */
interface Theirs { last_name: string; first_name: string; sex: 'M' | 'F'; birth_date: string | null; death_date: string | null; birth_place: string | null; occupation: string | null; family: { parents?: string; spouse?: string; children?: string } }
export type Question = { id: string; theirs: Theirs } & (
  | { kind: 'same'; person: number }
  | { kind: 'date'; person: number; field: 'birth_date' | 'death_date' }
  | { kind: 'alone' }
  | { kind: 'impossible'; field: 'birth_date' | 'death_date' }
  | { kind: 'loop'; other: Theirs }
)
const theirs = (last_name: string, first_name: string, sex: 'M' | 'F', birth_date: string | null, death_date: string | null, rest: Partial<Theirs> = {}): Theirs =>
  ({ last_name, first_name, sex, birth_date, death_date, birth_place: PLACE, occupation: null, family: {}, ...rest })
export const UPLOAD: { file: string; people: number; photos: number; certain: number; questions: Question[] } = {
  file: 'Képzeletfy-ág', people: 34, photos: 12, certain: 28,
  questions: [
    { id: 'q1', kind: 'same', person: 5, theirs: theirs('Képzeletfi', 'Döme', 'M', '1878-05-30', '1949', { occupation: 'patikus', family: { spouse: 'Álomszegi Hermina', children: 'Ödön, Aranka' } }) },
    { id: 'q2', kind: 'same', person: 7, theirs: theirs('Meseszőllősy', 'Lőrinc', 'M', '1902', '1971', { birth_place: 'Szőllősvár, Példa vármegye, Magyarország', family: { parents: 'Meseszőllősy Antal' } }) },
    { id: 'q3', kind: 'date', person: 19, field: 'birth_date', theirs: theirs('Képzeletfy', 'Aranka', 'F', '1913-02-08', '1999-10-30', { family: { parents: 'Dr. Képzeletfy Döme, Álomszegi Hermina' } }) },
    { id: 'q4', kind: 'alone', theirs: theirs('Ködvári', 'Emil', 'M', '1890', null, { occupation: 'órásmester' }) },
    { id: 'q5', kind: 'impossible', field: 'death_date', theirs: theirs('Ködvári', 'Emília', 'F', '1919-04-02', '1891-12-10', { family: { parents: 'Ködvári Emil' } }) },
    { id: 'q6', kind: 'loop', theirs: theirs('Holdfényi', 'Sámuel', 'M', '1850', '1921'), other: theirs('Holdfényi', 'Sándor', 'M', '1881', '1944') },
  ],
}
export type { Theirs }
