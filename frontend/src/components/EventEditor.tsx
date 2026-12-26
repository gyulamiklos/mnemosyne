/**
 * The one editor of an event: the Events tab, a person's timeline and "add to event" of the photos
 * open this window. Everything in it is a draft, photos and people too, also for an event that does
 * not exist yet. Save writes what differs from the stored event.
 */
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { useInfiniteQuery, useQueries, useQueryClient } from '@tanstack/react-query'
import { useAbilities } from '../abilities'
import { api } from '../api'
import { EVENT_TYPE_OPTIONS } from '../eventTypes'
import { FamilyContextLines, personLifeSummary } from '../familyContext'
import { MentionInput } from '../mentions'
import { displayPersonName, useSettings, useT } from '../SettingsContext'
import type { NoteCitation, PersonEvent } from '../types'
import { Avatar, Button, Dialog, EditGroup, EditWindow, EmptyState, Field, Icon, IconButton, Select, type IconName } from '../ui'
import { FIELD } from '../ui/Field'
import { DatePartPicker } from './DatePartPicker'
import { DescriptionField, persistDescriptionCitations } from './DescriptionField'
import { PersonFilterCombobox, PersonMultiSelect, usePersonDirectory } from './PersonSelect'
import PlaceInput from './PlaceInput'

/** The rest are behind a button and not cut off: every photo has to stay within reach to be taken off. */
const PHOTO_LIMIT = 9

/** A photo of a birth or a marriage makes an event of that type, which cannot be chosen otherwise. */
const LIFE_TYPES: Record<string, string> = {
  birth: 'person.birth', christening: 'person.christening', marriage: 'person.marriagePrefix',
  divorce: 'person.divorcePrefix', death: 'person.death', burial: 'person.burial',
}

interface Participant { person_id: number; role: string; featured: boolean; name: string | null; face: number | null }
interface Draft { type: string; title: string; date: string; place: string; description: string; people: Participant[]; photos: number[] }
export interface EventPrefill { event_type?: string; date?: string; place?: string; title?: string; photos?: number[] }

const TEXTS = { type: 'event_type', title: 'title', place: 'place', description: 'description' } as const

function draftOf(ev: PersonEvent | null, prefill: EventPrefill = {}): Draft {
  if (!ev) return { type: prefill.event_type ?? 'custom', title: prefill.title ?? '', date: prefill.date ?? '', place: prefill.place ?? '', description: '', people: [], photos: prefill.photos ?? [] }
  return {
    type: ev.event_type, title: ev.title ?? '', place: ev.place ?? '', description: ev.description ?? '',
    date: ev.date ?? (ev.year != null ? String(ev.year) : ''),
    people: ev.persons.map(p => ({ person_id: p.person_id, role: p.role, featured: p.featured, name: p.person_name, face: p.event_face_id ?? p.thumbnail_face_id })),
    photos: ev.images.map(i => i.image_id),
  }
}

/** Two drafts that would be stored the same are the same; neither the order nor a face counts. */
const signature = (d: Draft, citations: NoteCitation[]) => JSON.stringify([
  d.type, d.title.trim(), d.date, d.place.trim(), d.description.trim(), [...d.photos].sort(),
  d.people.map(p => `${p.person_id} ${p.role} ${p.featured}`).sort(), citations.map(c => c.id).sort(),
])

export function EventEditor({ event, prefill, personId, onSaved, onDeleted, onClose }: {
  /** null makes a new one. */
  event: PersonEvent | null
  prefill?: EventPrefill
  /** Whose timeline it is: the subject of a new event, and the first choice among the photos. */
  personId?: number
  onSaved: (ev: PersonEvent) => void
  onDeleted?: () => void
  onClose: () => void
}) {
  const t = useT(), qc = useQueryClient(), { persons, nameOrder } = usePersonDirectory()
  const byId = useMemo(() => new Map(persons.map(p => [p.id, p])), [persons])

  // What the server holds. A save that broke off half way moves it on, so the next one continues.
  const stored = useRef(event)
  const [first] = useState<Draft>(() => {
    const draft = draftOf(event, prefill)
    if (!event && personId != null) draft.people = [{ person_id: personId, role: 'primary', featured: false, name: null, face: null }]
    return draft
  })
  const [draft, setDraft] = useState(first)
  const [citations, setCitations] = useState<NoteCitation[]>(event?.description_citations ?? [])
  const [before] = useState(() => signature(first, citations))
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [tried, setTried] = useState(false)
  const [picking, setPicking] = useState<'photos' | 'people' | null>(null), [allPhotos, setAllPhotos] = useState(false)

  const change = (part: Partial<Draft>) => setDraft(d => ({ ...d, ...part }))
  const wrongYear = !!draft.date && !/^\d{4}$/.test(draft.date.split('-')[0])

  function addPeople(added: { person_id: number; face?: number | null; name?: string | null }[]) {
    setDraft(d => ({ ...d, people: [...d.people, ...added.filter(a => !d.people.some(p => p.person_id === a.person_id))
      .map(a => ({ person_id: a.person_id, role: 'participant', featured: false, name: a.name ?? null, face: a.face ?? null }))] }))
  }
  const editPerson = (id: number, part: Partial<Participant>) => setDraft(d => ({ ...d, people: d.people.map(p => p.person_id === id ? { ...p, ...part } : p) }))
  const nameOf = (id: number, known: string | null) => { const p = byId.get(id); return (p ? displayPersonName(p, nameOrder) : known) || t('images.unnamed') }

  // Whoever is on a photo that was just added was probably there.
  const [oldPhotos] = useState(() => new Set(event?.images.map(i => i.image_id)))
  const onPhotos = useQueries({
    queries: draft.photos.filter(id => !oldPhotos.has(id)).map(id => ({ queryKey: ['image-persons', id], queryFn: () => api.images.persons(id), staleTime: 60_000 })),
    combine: all => [...new Map(all.flatMap(q => q.data ?? []).map(p => [p.person_id, p])).values()],
  }).filter(p => !draft.people.some(d => d.person_id === p.person_id)).map(p => ({ person_id: p.person_id, name: p.person_name, face: p.face_id }))

  const read = async (id: number) => (await api.events.list()).find(e => e.id === id) ?? null
  function refresh() {
    for (const key of ['events', 'events-all', 'person-events', 'images-with-events', 'image-events', 'places']) qc.invalidateQueries({ queryKey: [key] })
  }

  async function save() {
    setTried(true)
    if (wrongYear) return
    if (event && stored.current === event && signature(draft, citations) === before) { onClose(); return }
    setBusy(true); setError(null)
    try {
      let ev = stored.current
      const year = draft.date ? parseInt(draft.date) : null
      if (!ev) {
        ev = stored.current = await api.events.create({
          event_type: draft.type, title: draft.title.trim() || undefined, date: draft.date || undefined,
          place: draft.place.trim() || undefined, description: draft.description.trim() || undefined, person_id: personId,
          extra_person_ids: draft.people.filter(p => p.role !== 'primary').map(p => p.person_id),
        })
      } else {
        const was = draftOf(ev), fields: Parameters<typeof api.events.update>[1] = {}
        for (const key of Object.keys(TEXTS) as (keyof typeof TEXTS)[]) {
          const now = draft[key].trim()
          if (now !== was[key].trim()) Object.assign(fields, { [TEXTS[key]]: now || null })
        }
        if (draft.date !== was.date) Object.assign(fields, { date: draft.date || null, year })
        if (Object.keys(fields).length) await api.events.update(ev.id, fields)
      }
      const id = ev.id, there = new Map(ev.persons.map(p => [p.person_id, p])), wanted = new Set(draft.people.map(p => p.person_id))
      for (const p of ev.persons) if (!wanted.has(p.person_id)) await api.events.removePerson(p.id)
      for (const p of draft.people) {
        let row = there.get(p.person_id)
        if (!row) row = (await api.events.addPerson(id, p.person_id, p.role)).persons.find(x => x.person_id === p.person_id)
        if (row && row.featured !== p.featured) await api.events.patchEventPerson(row.id, { featured: p.featured })
      }
      const photos = new Set(ev.images.map(i => i.image_id))
      for (const i of ev.images) if (!draft.photos.includes(i.image_id)) await api.events.removeImage(i.id)
      for (const photo of draft.photos) if (!photos.has(photo)) await api.events.addImage(id, photo)
      await persistDescriptionCitations({ kind: 'event', id }, ev.description_citations, citations)
      const saved = await read(id) ?? ev
      refresh()
      onSaved(saved)
    } catch (e) {
      setError(t('eventEdit.failed', { why: e instanceof Error ? e.message : String(e) }))
      const now = stored.current && await read(stored.current.id).catch(() => null)
      if (now) {
        stored.current = now
        // What did arrive has its real number now; sending it again would double it.
        setCitations(cs => cs.map(c => c.id < 0 ? now.description_citations.find(d => d.marker === c.marker) ?? c : c))
        refresh()
      }
      setBusy(false)
    }
  }

  async function remove() {
    if (!stored.current) return
    setBusy(true); setError(null)
    try { await api.events.delete(stored.current.id); refresh(); onDeleted?.() }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false) }
  }

  const life = LIFE_TYPES[first.type]
  const shown = allPhotos ? draft.photos : draft.photos.slice(0, PHOTO_LIMIT), hidden = draft.photos.length - PHOTO_LIMIT

  const aside = (
    <>
      <EditGroup title={t('timeline.photosSection')} action={shown.length > 0 && <Button size="md" icon="plus" onClick={() => setPicking('photos')}>{t('eventEdit.addPhotos')}</Button>}>
        {shown.length === 0 && <AddFirst icon="photo" onClick={() => setPicking('photos')}>{t('eventEdit.addPhotos')}</AddFirst>}
        {shown.length > 0 && (
          <div className="grid grid-cols-3 gap-1.5" data-event-photos>
            {shown.map(id => (
              <div key={id} className="relative aspect-square overflow-hidden rounded-lg bg-raised">
                <img src={api.imageViewUrl(id, 400)} alt="" className="h-full w-full object-cover" />
                <span className="on-photo absolute right-1.5 top-1.5 rounded-lg bg-black/70">
                  <IconButton icon="close" label={t('eventEdit.removePhoto')} onClick={() => change({ photos: draft.photos.filter(x => x !== id) })} className="text-white" />
                </span>
              </div>
            ))}
          </div>
        )}
        {hidden > 0 && <Button variant="quiet" size="md" onClick={() => setAllPhotos(v => !v)}>{allPhotos ? t('timeline.showFewerPhotos') : t('timeline.morePhotos', { n: hidden })}</Button>}
      </EditGroup>

      <EditGroup title={t('eventEdit.who')} action={draft.people.length > 0 && <Button size="md" icon="plus" onClick={() => setPicking('people')}>{t('eventEdit.addPeople')}</Button>}>
        {draft.people.length === 0 && <AddFirst icon="people" onClick={() => setPicking('people')}>{t('eventEdit.addPeople')}</AddFirst>}
        {draft.people.length > 0 && (
          <ul className="divide-y divide-line" data-event-people>
            {draft.people.map(p => {
              const name = nameOf(p.person_id, p.name), isStored = !!event?.persons.some(e => e.person_id === p.person_id)
              return (
                <PersonLine key={p.person_id} id={p.person_id} name={name} face={p.face}>
                  {/* Who an event is about is settled when they are added to it. */}
                  {isStored || p.person_id === personId ? p.role === 'primary' && <span className="text-xs text-soft">{t('events.rolePrimary')}</span>
                    : <Button variant="quiet" active={p.role === 'primary'} onClick={() => editPerson(p.person_id, { role: p.role === 'primary' ? 'participant' : 'primary' })}>{t('events.rolePrimary')}</Button>}
                  <IconButton icon="star" size="md" active={p.featured} label={t('eventEdit.keyEvent', { name })} onClick={() => editPerson(p.person_id, { featured: !p.featured })} />
                  {(p.role !== 'primary' || !isStored && p.person_id !== personId) &&
                    <IconButton icon="close" size="md" label={t('eventEdit.removePerson', { name })} onClick={() => change({ people: draft.people.filter(x => x.person_id !== p.person_id) })} />}
                </PersonLine>
              )
            })}
          </ul>
        )}
        {onPhotos.length > 0 && (
          <div className="rounded-lg border border-line p-3" data-event-suggested>
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-medium text-ink">{t('eventEdit.onPhotos')}</p>
              {onPhotos.length > 1 && <Button onClick={() => addPeople(onPhotos)}>{t('eventEdit.addAll')}</Button>}
            </div>
            <ul className="divide-y divide-line">
              {onPhotos.map(p => {
                const name = nameOf(p.person_id, p.name)
                return <PersonLine key={p.person_id} id={p.person_id} name={name} face={p.face}>
                  <IconButton icon="plus" size="md" variant="secondary" label={t('eventEdit.addPerson', { name })} onClick={() => addPeople([p])} />
                </PersonLine>
              })}
            </ul>
          </div>
        )}
      </EditGroup>
    </>
  )

  return (
    <EditWindow title={event ? t('events.editEvent') : t('events.newEvent')} dirty={signature(draft, citations) !== before} aside={aside}
      busy={busy} error={error} onSave={save} onClose={onClose}
      onDelete={event && onDeleted ? remove : undefined} deleteQuestion={t('eventEdit.deleteAsk')}>
      <EditGroup title={t('eventEdit.what')}>
        <Field label={t('eventEdit.title')} hint={t('eventEdit.titleHint')}>
          {ids => <MentionInput field={{ ...ids, ...!event && { 'data-autofocus': '' } }} value={draft.title} onChange={title => change({ title })} onMentionPerson={p => addPeople([{ person_id: p.id }])} className={FIELD} />}
        </Field>
        <Field label={t('eventEdit.type')}>
          {ids => (
            <Select {...ids} size="md" className="w-full" value={draft.type} onChange={e => change({ type: e.target.value })}>
              {life && <option value={first.type}>{t(life)}</option>}
              {EVENT_TYPE_OPTIONS.map(o => <option key={o.value} value={o.value}>{t(o.key)}</option>)}
            </Select>
          )}
        </Field>
      </EditGroup>

      <EditGroup title={t('eventEdit.whenWhere')}>
        <Field label={t('eventEdit.date')} error={tried && wrongYear ? t('eventEdit.wrongYear') : undefined}>
          {ids => <DatePartPicker size="md" field={ids} value={draft.date} onChange={date => change({ date })} />}
        </Field>
        <Field label={t('eventEdit.place')}>
          {ids => <PlaceInput field={ids} value={draft.place} onChange={place => change({ place })} className={FIELD} />}
        </Field>
      </EditGroup>

      <EditGroup title={t('eventEdit.story')}>
        <DescriptionField
          owner={{ kind: 'event', id: event?.id ?? null }} label={t('eventEdit.story')}
          value={draft.description} onChange={description => change({ description })}
          citations={citations} onCitationsChange={setCitations}
          onMentionPerson={p => addPeople([{ person_id: p.id }])} placeholder=""
          className={`${FIELD} h-44! min-h-28 resize-y py-2 leading-relaxed`} />
      </EditGroup>

      {picking === 'photos' && (
        <PhotosDialog taken={new Set(draft.photos)} personId={personId} onClose={() => setPicking(null)}
          onAdd={ids => { change({ photos: [...draft.photos, ...ids] }); setAllPhotos(true); setPicking(null) }} />
      )}
      {picking === 'people' && (
        <PeopleDialog taken={new Set(draft.people.map(p => p.person_id))} onClose={() => setPicking(null)}
          onAdd={ids => { addPeople(ids.map(person_id => ({ person_id }))); setPicking(null) }} />
      )}
    </EditWindow>
  )
}

/** Where there is nothing yet, the button is the place itself. */
function AddFirst({ icon, onClick, children }: { icon: IconName; onClick: () => void; children: string }) {
  return (
    <button type="button" onClick={onClick}
      className="flex h-32 w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-edge text-sm font-medium text-soft transition-colors hover:border-soft hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
      <Icon name={icon} className="h-6 w-6" />{children}
    </button>
  )
}

function PersonLine({ id, name, face, children }: { id: number; name: string; face: number | null; children: ReactNode }) {
  const { persons, familyMap } = usePersonDirectory(), p = persons.find(x => x.id === id), about = p && personLifeSummary(p)
  return (
    <li className="flex items-center gap-3 py-2.5">
      <Avatar faceId={face ?? p?.thumbnail_face_id} initials={name[0] ?? '?'} size={40} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-ink">{name}</p>
        {about && <p className="truncate text-xs text-soft">{about}</p>}
        <FamilyContextLines fam={familyMap.get(id)} />
      </div>
      <div className="flex shrink-0 items-center gap-1">{children}</div>
    </li>
  )
}

/** People to add, several at once, each with years and relatives. */
function PeopleDialog({ taken, onAdd, onClose }: { taken: Set<number>; onAdd: (ids: number[]) => void; onClose: () => void }) {
  const t = useT(), { persons, familyMap } = usePersonDirectory(), [chosen, setChosen] = useState<Set<number>>(new Set())
  return (
    <Dialog title={t('eventEdit.addPeople')} onClose={onClose} footer={<>
      <Button size="md" onClick={onClose}>{t('common.cancel')}</Button>
      <Button size="md" variant="primary" disabled={!chosen.size} onClick={() => onAdd([...chosen])}>{chosen.size ? t('eventEdit.addN', { n: chosen.size }) : t('eventEdit.add')}</Button>
    </>}>
      <PersonMultiSelect roomy persons={persons.filter(p => !taken.has(p.id))} familyMap={familyMap} selectedIds={chosen}
        onToggle={id => setChosen(was => { const now = new Set(was); if (!now.delete(id)) now.add(id); return now })} />
    </Dialog>
  )
}

const PAGE = 60
type Sort = 'exif_date_desc' | 'exif_date_asc' | 'id_desc' | 'filename_asc'

/** Photos to add, several at once. On a timeline it begins with the photos of that person. */
function PhotosDialog({ taken, personId, onAdd, onClose }: { taken: Set<number>; personId?: number; onAdd: (ids: number[]) => void; onClose: () => void }) {
  const t = useT(), { files } = useAbilities(), { lang } = useSettings(), { persons, familyMap } = usePersonDirectory()
  const [who, setWho] = useState<number | null>(personId ?? null), [sort, setSort] = useState<Sort>('exif_date_desc'), [chosen, setChosen] = useState<number[]>([])
  const { data, isLoading, hasNextPage, fetchNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: ['images', 'event-photos', who, sort], initialPageParam: 1,
    queryFn: ({ pageParam }) => api.images.list(pageParam, PAGE, 'all', '', sort, who != null ? [who] : []),
    getNextPageParam: (last, pages) => pages.length * PAGE < last.total ? pages.length + 1 : undefined,
  })
  const photos = data?.pages.flatMap(p => p.items) ?? []
  return (
    <Dialog size="lg" title={t('eventEdit.addPhotos')} onClose={onClose} footer={<>
      <Button size="md" onClick={onClose}>{t('common.cancel')}</Button>
      <Button size="md" variant="primary" disabled={!chosen.length} onClick={() => onAdd(chosen)}>{chosen.length ? t('eventEdit.addN', { n: chosen.length }) : t('eventEdit.add')}</Button>
    </>}>
      <div className="mb-3 flex flex-wrap gap-2">
        <div className="w-64 max-w-full"><PersonFilterCombobox block persons={persons} familyMap={familyMap} value={who} onChange={setWho} /></div>
        <Select size="md" value={sort} aria-label={t('eventEdit.order')} onChange={e => setSort(e.target.value as Sort)}>
          <option value="exif_date_desc">{t('timeline.sortNewest')}</option>
          <option value="exif_date_asc">{t('timeline.sortOldest')}</option>
          <option value="id_desc">{t('timeline.sortRecent')}</option>
          {files && <option value="filename_asc">{t('timeline.sortByName')}</option>}
        </Select>
      </div>
      <div className="min-h-72">
        {!isLoading && photos.length === 0 && <EmptyState icon="photo" title={t('timeline.noPhotos')} />}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-1.5">
          {photos.map((img, i) => {
            const there = taken.has(img.id), on = there || chosen.includes(img.id)
            return (
              <button key={img.id} type="button" disabled={there} aria-pressed={on} title={there ? t('timeline.alreadyAdded') : undefined}
                aria-label={img.date?.slice(0, 10) ?? new Intl.NumberFormat(lang).format(i + 1)}
                onClick={() => setChosen(was => was.includes(img.id) ? was.filter(x => x !== img.id) : [...was, img.id])}
                className={`relative aspect-square overflow-hidden rounded-lg bg-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${on ? 'ring-3 ring-action' : ''}`}>
                <img src={api.imageViewUrl(img.id, 400)} alt="" loading="lazy" className={`h-full w-full object-cover ${there ? 'opacity-40' : ''}`} />
                {on && <span className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-action text-on-action"><Icon name="check" /></span>}
              </button>
            )
          })}
        </div>
        {hasNextPage && <div className="mt-4 flex justify-center"><Button size="md" busy={isFetchingNextPage} onClick={() => fetchNextPage()}>{t('eventEdit.morePhotos')}</Button></div>}
      </div>
    </Dialog>
  )
}
