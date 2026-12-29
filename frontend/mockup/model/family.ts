/**
 * The invented family as scripts/sample_archive.py --web writes it, and questions about it.
 * Free of React, so that scripts/browser/mockup.mjs can run it in Node.
 */
import { birthOf, group, kinOf, kinship, type Kin } from '../../src/hub/tree/kin.ts'
export { birthOf, kinOf, type Kin }

export interface Person {
  id: number
  stable_id: string
  name: string
  title: string | null
  last_name: string | null
  first_name: string | null
  middle_name: string | null
  nickname: string | null
  sex: string | null
  birth_year: number | null
  birth_date: string | null
  birth_place: string | null
  death_year: number | null
  death_date: string | null
  death_place: string | null
  occupation: string | null
  religion: string | null
  education: string | null
  thumbnail_face_id: number | null
}
export interface Relation {
  id: number
  type: 'spouse' | 'parent'
  /** The parent, or one of the two spouses. */
  person_a_id: number
  person_b_id: number
  marriage_year: number | null
  divorce_year: number | null
}
export interface Photo {
  id: number
  exif_date: string | null
  width: number
  height: number
  file: string
  thumb: string
  /** Sent in the mock-up: the address of a file on this device. */
  mine?: boolean
}
export interface Face { id: number; image_id: number; person_id: number | null; box: [number, number, number, number] }
export interface FamilyEvent { id: number; title: string; date: string | null; year: number | null; place: string | null; description: string | null }
export interface Story { id: number; person_id: number; title: string; content: string }
export interface Doc { id: number; title: string; doc_type: string; year: number | null; date: string | null; description: string | null; is_text: number; mime_type: string; file: string | null }

export interface Family {
  title: string
  start: number
  persons: Person[]
  relations: Relation[]
  images: Photo[]
  faces: Face[]
  events: FamilyEvent[]
  event_persons: { event_id: number; person_id: number }[]
  event_images: { event_id: number; image_id: number }[]
  documents: Doc[]
  document_files: { document_id: number; file: string }[]
  document_persons: { document_id: number; person_id: number }[]
  person_notes: Story[]
}

/** The file has faces by cluster and clusters by person; here a face knows its person. */
export function readFamily(raw: any): Family {
  const owner = new Map<number, number | null>(raw.clusters.map((c: any) => [c.id, c.person_id]))
  return { ...raw, faces: raw.faces.map((f: any) => ({ id: f.id, image_id: f.image_id, box: f.box, person_id: owner.get(f.cluster_id) ?? null })) }
}

/** Everything that is looked up more than once, worked out when the family changes. */
export interface Index {
  family: Family
  person: Map<number, Person>
  photo: Map<number, Photo>
  event: Map<number, FamilyEvent>
  document: Map<number, Doc>
  kin: Map<number, Kin>
  photosOf: Map<number, Photo[]>
  facesOn: Map<number, Face[]>
  portrait: Map<number, Face>
  eventsOf: Map<number, FamilyEvent[]>
  peopleAt: Map<number, number[]>
  photosAt: Map<number, Photo[]>
  eventsOn: Map<number, FamilyEvent[]>
  storiesOf: Map<number, Story[]>
  documentsOf: Map<number, Doc[]>
}

export const photoDate = (p: Photo) => p.exif_date?.slice(0, 10) ?? null
export const photoYear = (p: Photo) => p.exif_date ? Number(p.exif_date.slice(0, 4)) : null

export function indexFamily(family: Family): Index {
  const person = new Map(family.persons.map(p => [p.id, p]))
  const photo = new Map(family.images.map(i => [i.id, i]))
  const event = new Map(family.events.map(e => [e.id, e]))
  const document = new Map(family.documents.map(d => [d.id, d]))
  const known = <T>(map: Map<number, T>, id: number): T[] => { const it = map.get(id); return it ? [it] : [] }

  const kin = kinship(person, family.relations.map(r => ({ type: r.type, a: r.person_a_id, b: r.person_b_id, marriage_year: r.marriage_year })))

  const faces = family.faces.filter(f => photo.has(f.image_id))
  const faceById = new Map(faces.map(f => [f.id, f]))
  const byDate = (a: Photo, b: Photo) => (a.exif_date ?? '9999').localeCompare(b.exif_date ?? '9999') || a.id - b.id
  const photosOf = group(faces.flatMap(f => f.person_id == null ? [] : [[f.person_id, photo.get(f.image_id)!] as const]))
  const photosAt = group(family.event_images.flatMap(e => known(photo, e.image_id).map(p => [e.event_id, p] as const)))
  for (const list of [...photosOf.values(), ...photosAt.values()]) list.sort(byDate)
  const eventsOf = group(family.event_persons.flatMap(e => known(event, e.event_id).map(v => [e.person_id, v] as const)))
  for (const list of eventsOf.values()) list.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))

  return {
    family, person, photo, event, document, kin, photosOf, photosAt, eventsOf,
    facesOn: group(faces.map(f => [f.image_id, f] as const)),
    portrait: new Map(family.persons.flatMap(p => {
      const face = faceById.get(p.thumbnail_face_id ?? -1) ?? faces.find(f => f.person_id === p.id)
      return face ? [[p.id, face] as const] : []
    })),
    peopleAt: group(family.event_persons.filter(e => person.has(e.person_id)).map(e => [e.event_id, e.person_id] as const)),
    eventsOn: group(family.event_images.flatMap(e => known(event, e.event_id).map(v => [e.image_id, v] as const))),
    storiesOf: group(family.person_notes.map(n => [n.person_id, n] as const)),
    documentsOf: group(family.document_persons.flatMap(d => known(document, d.document_id).map(v => [d.person_id, v] as const))),
  }
}
