/**
 * What relatives sent: each contribution beside what it is about, to accept as it is,
 * accept after editing, or reject. Nothing here changes the project; `accept` in the
 * backend does, in one step per contribution.
 */
import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api'
import { displayPersonName, formatPartialDate, useDateLocale, useSettings, useT } from '../SettingsContext'
import { FamilyContextLines, personLifeSummary } from '../familyContext'
import { PersonFilterCombobox, usePersonDirectory } from './PersonSelect'
import PlaceInput from './PlaceInput'
import VocabInput from './VocabInput'
import { errorText, FIELD, PRIMARY, QUIET } from './hubShared'
import type { HubAcceptance, HubContribution } from '../types'

type Directory = ReturnType<typeof usePersonDirectory>

function Labelled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 min-w-0">
      <span className="text-[11px] text-zinc-500">{label}</span>
      {children}
    </label>
  )
}

/** Not a <label>: a click in its list would otherwise land on its button again. */
function Who({ label, id, onChange, people, empty }: {
  label: string; id: number | null; onChange: (id: number | null) => void; people: Directory; empty?: string
}) {
  const t = useT()
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[11px] text-zinc-500">{label}</span>
      <PersonFilterCombobox persons={people.persons} familyMap={people.familyMap} value={id} onChange={onChange}
        emptyLabel={empty ?? t('share.pickSomeone')} />
    </div>
  )
}

function Person({ id, people }: { id: number; people: Directory }) {
  const p = people.persons.find(x => x.id === id)
  if (!p) return null
  const life = personLifeSummary(p)
  return (
    <div className="min-w-0">
      <span className="block text-sm text-zinc-100">{displayPersonName(p, people.nameOrder)}</span>
      {life && <span className="block text-[11px] text-zinc-500">{life}</span>}
      <FamilyContextLines fam={people.familyMap.get(id)} dim />
    </div>
  )
}

function Conflict({ children }: { children: React.ReactNode }) {
  return <div role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">{children}</div>
}

const NEW_PERSON = ['last_name', 'first_name', 'birth_date', 'birth_place', 'death_date'] as const
type NewPerson = Partial<Record<(typeof NEW_PERSON)[number], string>>

function ValueInput({ field, value, onChange }: { field: string; value: string; onChange: (v: string) => void }) {
  if (field.endsWith('_place')) return <PlaceInput value={value} onChange={onChange} className={FIELD} />
  if (field === 'occupation') return <VocabInput field="occupation" value={value} onChange={onChange} className={FIELD} />
  return <input value={value} onChange={e => onChange(e.target.value)} className={FIELD} />
}

function NewPersonFields({ value, onChange, fields }: {
  value: NewPerson; onChange: (v: NewPerson) => void; fields: readonly (typeof NEW_PERSON)[number][]
}) {
  const t = useT()
  return (
    <div className="grid grid-cols-2 gap-2">
      {fields.map(f => (
        <Labelled key={f} label={t(`hub.field.${f}`)}>
          <ValueInput field={f} value={value[f] ?? ''} onChange={v => onChange({ ...value, [f]: v })} />
        </Labelled>
      ))}
    </div>
  )
}

// ── One contribution ──────────────────────────────────────────────────────────

function Card({ item, people, words, onDone }: {
  item: HubContribution; people: Directory; words: Map<number, HubAcceptance>; onDone: () => void
}) {
  const t = useT()
  const locale = useDateLocale()
  const { nameOrder } = useSettings()
  const said = item.payload
  const field = said.field ?? ''
  // A correction that has no field of its own to go into is kept as a text.
  const asText = item.kind === 'story' || (item.kind === 'correction' && (item.about_photo || field === 'other'))
  const spoken = item.kind === 'story' && !!item.file

  const [text, setText] = useState(() => {
    if (item.kind === 'story') return said.text ?? ''
    if (item.kind === 'correction') return [`${field === 'other' ? '' : `${t(`hub.field.${field}`)}: `}${said.value ?? ''}`, said.reason].filter(Boolean).join('\n\n')
    return said.note ?? ''
  })
  const [title, setTitle] = useState(() => t(item.kind === 'story' ? 'hubTab.storyFrom' : 'hubTab.wordsFrom', { name: item.author }))
  const [value, setValue] = useState(item.suggested_value ?? said.value ?? '')
  const [personId, setPersonId] = useState(item.person_id)
  const [existing, setExisting] = useState<number | null>(null)
  const [isNew, setIsNew] = useState(item.kind === 'identify' && !!said.name)
  const [person, setPerson] = useState<NewPerson>(() => {
    if (item.kind === 'relative') return Object.fromEntries(NEW_PERSON.map(f => [f, said[f] ?? '']))
    const words = (said.name ?? '').split(/\s+/).filter(Boolean)
    if (words.length < 2) return { first_name: words[0] ?? '' }
    // A guess to correct: the sender most likely writes names in the order used here.
    return nameOrder === 'hu' ? { last_name: words[0], first_name: words.slice(1).join(' ') }
      : { last_name: words[words.length - 1], first_name: words.slice(0, -1).join(' ') }
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [broken, setBroken] = useState(false)

  const isDate = field.endsWith('_date')
  const faceTaken = item.kind === 'identify' && item.face_person_id != null && (isNew || item.face_person_id !== personId)
  const valueTaken = item.kind === 'correction' && !asText && item.conflict && value !== item.present_value
  const hasName = !!(person.last_name?.trim() || person.first_name?.trim())

  function settled(): HubAcceptance {
    if (item.kind === 'photo') return { title, text }
    if (item.kind === 'identify') {
      return { ...(isNew ? { new_person: person as Record<string, string> } : { person_id: personId }), ...(faceTaken ? { replaces: String(item.face_person_id) } : {}) }
    }
    if (item.kind === 'relative') {
      return { person_id: personId, title, text, ...(existing != null ? { existing_person_id: existing } : { new_person: person as Record<string, string> }) }
    }
    if (asText) return { title, text, ...(item.about_person ? { person_id: personId } : {}) }
    return { person_id: personId, value, ...(valueTaken ? { replaces: item.present_value ?? '' } : {}) }
  }

  // "Accept all photos" goes by what stands in the cards.
  if (item.kind === 'photo') words.set(item.id, settled())

  const ready = !(item.file && !item.file.saved) && !broken && (
    item.kind === 'photo' ? true
      : item.kind === 'identify' ? item.face_id != null && (isNew ? hasName : personId != null)
        : item.kind === 'relative' ? personId != null && (existing != null || hasName)
          : asText ? (spoken || !!text.trim()) && (item.about_photo ? item.image_id != null : personId != null)
            : personId != null && !!value.trim())

  async function run(work: () => Promise<unknown>) {
    setBusy(true)
    setError(null)
    try {
      await work()
      onDone()
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  const shownDate = (v: string) => (isDate && /^\d{4}(-\d\d){0,2}$/.test(v) ? formatPartialDate(v, locale) : v) || t('hubTab.nothing')

  const picture = item.kind === 'photo'
    ? (broken || !item.file?.saved ? null : <img src={api.hub.fileUrl(item.id)} alt="" loading="lazy" onError={() => setBroken(true)} className="max-w-full max-h-64 self-start rounded-xl bg-zinc-800" />)
    : item.image_id != null && <img src={api.imageViewUrl(item.image_id, 600)} alt="" loading="lazy" className="max-w-full max-h-64 self-start rounded-xl bg-zinc-800" />

  return (
    <article className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 flex flex-col gap-3">
      <header className="flex items-baseline gap-2 text-xs">
        <span className="font-semibold text-brand-300">{t(`hubTab.kind.${item.kind}`)}</span>
        <span className="text-zinc-300">{item.author}</span>
        {item.sent_at && <span className="text-zinc-500 ml-auto">{new Date(item.sent_at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}</span>}
      </header>

      <div className="flex flex-wrap gap-4">
        {picture && (
          <div className="w-52 shrink-0 flex flex-col gap-2">
            {picture}
            {item.face_id != null && <img src={api.faceThumbnailUrl(item.face_id)} alt="" className="w-20 h-20 rounded-lg object-cover bg-zinc-800" />}
          </div>
        )}
        <div className="flex-1 min-w-64 flex flex-col gap-3">
          {item.file && !item.file.saved && <Conflict>{t('hubTab.fileNotHere')}</Conflict>}
          {broken && <Conflict>{t('hubTab.damaged')}</Conflict>}
          {item.known_image_id != null && <p className="text-xs text-zinc-400">{t('hubTab.knownPhoto')}</p>}

          {item.kind === 'identify' && (
            <>
              {item.face_id == null && <Conflict>{t('hubTab.faceGone')}</Conflict>}
              {said.name && <p className="text-sm text-zinc-200">{t('hubTab.saysIsName', { name: said.name })}</p>}
              {!isNew && <Who label={t('hubTab.whoIsIt')} id={personId} onChange={setPersonId} people={people} />}
              {!isNew && personId != null && <Person id={personId} people={people} />}
              {isNew && <NewPersonFields value={person} onChange={setPerson} fields={['last_name', 'first_name']} />}
              <button onClick={() => setIsNew(v => !v)} className="self-start text-xs text-brand-300 hover:text-brand-200">
                {t(isNew ? 'hubTab.pickExisting' : 'hubTab.makeNew')}
              </button>
              {faceTaken && <Conflict>{t('hubTab.faceTaken')}<Person id={item.face_person_id!} people={people} /></Conflict>}
            </>
          )}

          {item.kind !== 'identify' && item.about_person && (
            <>
              {personId != null
                ? <Person id={personId} people={people} />
                : <Who label={t('hubTab.personGone')} id={null} onChange={setPersonId} people={people} />}
            </>
          )}
          {item.about_photo && item.image_id == null && <Conflict>{t('hubTab.photoGone')}</Conflict>}

          {item.kind === 'relative' && (
            <>
              <p className="text-sm text-zinc-200">{t('hubTab.missingRelative')}: <strong>{t(`hub.relation.${said.relation}`)}</strong></p>
              <Who label={t('hubTab.inTreeAlready')} id={existing} onChange={setExisting} people={people} empty={t('hubTab.notInTree')} />
              {existing != null ? <Person id={existing} people={people} /> : <NewPersonFields value={person} onChange={setPerson} fields={NEW_PERSON} />}
            </>
          )}

          {item.kind === 'correction' && !asText && (
            <>
              <p className="text-xs text-zinc-400">
                {t(`hub.field.${field}`)} · {t('hubTab.now')}: <strong className="text-zinc-200">{shownDate(item.present_value ?? '')}</strong>
              </p>
              <Labelled label={t('hubTab.newValue')}><ValueInput field={field} value={value} onChange={setValue} /></Labelled>
              {isDate && value && !/^\d{4}(-\d\d){0,2}$/.test(value) && <p className="text-[11px] text-amber-300">{t('hubTab.dateForm')}</p>}
              {said.reason && <p className="text-xs text-zinc-400">{t('hubTab.reason')}: <span className="text-zinc-200 whitespace-pre-wrap">{said.reason}</span></p>}
              {valueTaken && <Conflict>{t('hubTab.valueTaken', { seen: shownDate(said.seen ?? ''), now: shownDate(item.present_value ?? '') })}</Conflict>}
            </>
          )}

          {spoken && item.file?.saved && <audio controls preload="none" src={api.hub.fileUrl(item.id)} className="w-full [color-scheme:dark]" />}
          {(asText || item.kind === 'photo' || item.kind === 'relative') && (
            <>
              <Labelled label={t(spoken ? 'hubTab.description' : asText ? 'hubTab.text' : 'hubTab.note')}>
                <textarea rows={asText && !spoken ? 5 : 2} value={text} onChange={e => setText(e.target.value)} className={FIELD} />
              </Labelled>
              {(asText || text.trim()) && <Labelled label={t('hubTab.noteTitle')}><input value={title} onChange={e => setTitle(e.target.value)} className={FIELD} /></Labelled>}
              <p className="text-[11px] text-zinc-500">
                {t(spoken ? 'hubTab.becomesRecording' : item.about_photo || item.kind === 'photo' ? 'hubTab.becomesDocument' : 'hubTab.becomesNote')}
              </p>
            </>
          )}
        </div>
      </div>

      {error && <p role="alert" className="text-xs text-rose-400">{error}</p>}
      <footer className="flex justify-end gap-2">
        <button disabled={busy} onClick={() => run(() => api.hub.decide(item.id, 'reject'))} className={QUIET}>{t('hubTab.reject')}</button>
        <button disabled={busy || !ready} onClick={() => run(() => api.hub.accept(item.id, settled()))} className={PRIMARY}>
          {t(faceTaken || valueTaken ? 'hubTab.acceptAnyway' : 'hubTab.accept')}
        </button>
      </footer>
    </article>
  )
}

// ── List ──────────────────────────────────────────────────────────────────────

const PAGE = 20

export default function HubInbox() {
  const t = useT()
  const qc = useQueryClient()
  const people = usePersonDirectory()
  const [limit, setLimit] = useState(PAGE)
  const [bulk, setBulk] = useState<{ done: number; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { data: items } = useQuery({ queryKey: ['hub-inbox', 'new'], queryFn: () => api.hub.inbox('new') })
  const { data: rejected = [] } = useQuery({ queryKey: ['hub-inbox', 'rejected'], queryFn: () => api.hub.inbox('rejected') })
  const { data: job } = useQuery({
    queryKey: ['hub-inbox-job'], queryFn: api.hub.inboxStatus,
    refetchInterval: q => (q.state.data?.running ? 700 : 5_000),
  })
  const { data: scan } = useQuery({ queryKey: ['scan-pending'], queryFn: api.scan.pending })
  const { data: scanStatus } = useQuery({ queryKey: ['scan-status'], queryFn: api.scan.status, refetchInterval: 1_000 })
  const scanning = !!scanStatus?.running
  const wasScanning = useRef(false)
  useEffect(() => {
    if (!scanStatus) return
    if (wasScanning.current && !scanStatus.running) qc.invalidateQueries()
    wasScanning.current = scanStatus.running
  }, [scanStatus, qc])
  const fetching = !!job?.running && job.kind === 'fetch'

  async function look() {
    setError(null)
    try {
      qc.setQueryData(['hub-inbox-job'], await api.hub.fetchInbox())
    } catch (e) {
      setError(errorText(e))
    }
  }
  useEffect(() => { look() }, [])
  // The list follows every job that ends.
  useEffect(() => {
    if (job && !job.running) {
      qc.invalidateQueries({ queryKey: ['hub-inbox'] })
      qc.invalidateQueries({ queryKey: ['hub-status'] })
    }
  }, [job?.id, job?.running, qc])

  // Accepting can touch people, photos, notes, documents and the tree: everything on screen.
  const refresh = () => { qc.invalidateQueries() }

  const [words] = useState(() => new Map<number, HubAcceptance>())
  const photos = (items ?? []).filter(i => i.kind === 'photo' && i.file?.saved)
  async function acceptPhotos() {
    let failed = 0
    for (const [done, item] of photos.entries()) {
      setBulk({ done, total: photos.length })
      try {
        await api.hub.accept(item.id, words.get(item.id) ?? { title: t('hubTab.wordsFrom', { name: item.author }) })
      } catch { failed++ }
    }
    setBulk(null)
    setError(failed > 0 ? t('hubTab.someFailed', { n: failed }) : null)
    refresh()
  }
  async function findFaces() {
    try {
      await api.hub.findFaces()
      await qc.invalidateQueries({ queryKey: ['scan-status'] })
    } catch (e) {
      setError(errorText(e))
    }
  }

  const problem = error ?? (!scanning && scanStatus?.error ? t('scan.failed', { error: scanStatus.error }) : null) ?? (job && !job.running && job.kind === 'fetch' ? job.error?.message ?? job.result?.errors[0] : null)
  return (
    <div className="flex flex-col gap-4 max-w-3xl">
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={look} disabled={fetching} className={QUIET}>
          {fetching ? t('hubTab.fetching', { n: job.done ?? 0, total: job.total ?? 0 }) : t('hubTab.fetch')}
        </button>
        {photos.length > 1 && (
          <button onClick={acceptPhotos} disabled={!!bulk} className={PRIMARY}>
            {bulk ? t('hubTab.acceptingPhotos', { n: bulk.done, total: bulk.total }) : t('hubTab.acceptPhotos', { n: photos.length })}
          </button>
        )}
        {!!scan?.pending && !bulk && (
          <button onClick={findFaces} disabled={scanning} className={QUIET}>
            {scanning ? t('images.pendingScanning', { n: scanStatus.processed, total: scanStatus.total }) : t('hubTab.findFaces', { n: scan.pending })}
          </button>
        )}
      </div>
      {problem && <p role="alert" className="text-xs text-rose-400">{problem}</p>}
      {!!job?.result?.unknown && <p className="text-xs text-amber-300">{t('hubTab.unknown', { n: job.result.unknown })}</p>}
      {job?.result?.reviewed_there && !fetching && <p role="status" className="rounded-xl border border-zinc-800 bg-zinc-900/60 px-4 py-3 text-sm text-zinc-200">{t('hubTab.reviewedThere')}</p>}
      {items?.length === 0 && !fetching && !job?.result?.reviewed_there && <p className="text-sm text-zinc-500 py-8 text-center">{t('hubTab.inboxEmpty')}</p>}
      {/* A card starts from the item it was given, so it is a new card when that changes. */}
      {!!items?.length && (
        <div inert={!!bulk} className={`flex flex-col gap-4 ${bulk ? 'opacity-40' : ''}`}>
          {items.slice(0, limit).map(i => (
            <Card key={`${i.id}-${i.present_value}-${i.face_person_id}-${i.person_id}-${i.file?.saved}`} item={i} people={people} words={words} onDone={refresh} />
          ))}
        </div>
      )}
      {(items?.length ?? 0) > limit && (
        <button onClick={() => setLimit(n => n + PAGE)} className="self-start text-xs text-brand-300 hover:text-brand-200">
          {t('review.showMore', { n: items!.length - limit })}
        </button>
      )}
      {rejected.length > 0 && (
        <details className="rounded-xl border border-zinc-800 p-3">
          <summary className="text-xs text-zinc-400 cursor-pointer">{t('hubTab.rejected', { n: rejected.length })}</summary>
          <div className="flex flex-col divide-y divide-zinc-800 mt-2">
            {rejected.map(i => (
              <div key={i.id} className="flex items-center gap-3 py-2 text-xs">
                <span className="text-zinc-300">{t(`hubTab.kind.${i.kind}`)}</span>
                <span className="flex-1 min-w-0 truncate text-zinc-500">
                  {[i.author, i.file?.name, i.payload.text ?? i.payload.value ?? i.payload.name ?? i.payload.first_name].filter(Boolean).join(' · ')}
                </span>
                <button onClick={() => api.hub.decide(i.id, 'reopen').then(refresh).catch(e => setError(errorText(e)))} className={QUIET}>{t('hubTab.putBack')}</button>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  )
}
