/**
 * The last look at an archive before it is sent: every person, photo, document,
 * event and note in it, each with "Keep at home".
 *
 * The lists come from `/api/share-profiles/contents`, which reads them out of
 * the same filtered database the export ships. Nothing here works out what
 * travels, so nothing here can disagree with it.
 *
 * A choice is saved to the profile at once, as a decision about that record
 * (`api.share.decide`), and the rules shown here are what the server answers. The
 * action (download, publish) uses the saved profile, and stays off while a save
 * or a new listing is under way.
 *
 * The family hub passes its own `load`, which lists the package that would be sent.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api'
import { displayPersonName, formatPartialDate, useDateLocale, useSettings, useT } from '../SettingsContext'
import { FamilyContextLines, personLifeSummary, type useFamilyContext } from '../familyContext'
import { plainMentions } from '../markdown'
import { Button } from '../ui'
import { useRecordOptions } from '../shareRecords'
import { keepAtHome, keptAtHome, sendAfterAll } from '../shareRules'
import type { PersonFull, PullKind, ShareBefore, ShareContents, ShareKind, ShareNameInText, ShareOptions, ShareProfile, ShareRules } from '../types'

const TABS: { kind: ShareKind; label: string }[] = [
  { kind: 'persons', label: 'share.countPersons' },
  { kind: 'images', label: 'share.countImages' },
  { kind: 'documents', label: 'share.countDocuments' },
  { kind: 'events', label: 'share.countEvents' },
  { kind: 'notes', label: 'share.countNotes' },
]

const PULLED_KINDS: [PullKind, string][] = [
  ['persons', 'pull.kind.persons'], ['relations', 'pull.kind.relations'], ['images', 'pull.kind.images'],
  ['documents', 'pull.kind.documents'], ['events', 'pull.kind.events'], ['person_notes', 'pull.kind.person_notes'],
  ['sources', 'pull.kind.sources'],
]

/** Tables whose rows are items of the review, so a warning about one can offer the button. */
const TABLE_KIND: Record<string, ShareKind> = {
  documents: 'documents', events: 'events', person_notes: 'notes', images: 'images',
}
const NAMED_TABLES = ['persons', 'relations', 'document_notes', 'document_files', 'sources']

const PAGE = 100
const WARNING_ROWS = 5
const NOTICE_PHOTOS = 12
/** Building the list copies the database, so a run of clicks asks for it once. */
const RELIST_DELAY = 600

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

// ── Pieces ────────────────────────────────────────────────────────────────────

function KeepButton({ onClick, label }: { onClick: () => void; label?: string }) {
  const t = useT()
  return (
    <button onClick={onClick}
      className="shrink-0 px-2 py-1 text-xs rounded-lg border border-zinc-700 text-zinc-300 hover:border-amber-500/60 hover:text-amber-300 transition-colors">
      {label ?? t('review.keepAtHome')}
    </button>
  )
}

function UndoButton({ onClick }: { onClick: () => void }) {
  const t = useT()
  return (
    <button onClick={onClick}
      className="shrink-0 px-2 py-1 text-xs rounded-lg text-brand-300 hover:text-brand-200 hover:bg-zinc-800 transition-colors">
      {t('review.undo')}
    </button>
  )
}

function Thumb({ id, className }: { id: number; className: string }) {
  return (
    <img src={api.imageViewUrl(id, 300)} alt="" loading="lazy"
      className={`object-cover bg-zinc-800 ${className}`} />
  )
}

function Tag({ children, title }: { children: React.ReactNode; title?: string }) {
  return (
    <span title={title} className="px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 text-xs whitespace-nowrap">
      {children}
    </span>
  )
}

export function Warning({ title, desc, rows }: { title: string; desc: string; rows: React.ReactNode[] }) {
  const t = useT()
  const [all, setAll] = useState(false)
  return (
    <section className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 flex flex-col gap-1.5">
      <h4 className="text-sm font-semibold text-amber-300">{title}</h4>
      <p className="text-xs text-zinc-400 leading-snug">{desc}</p>
      <div className="flex flex-col divide-y divide-zinc-800/70">{all ? rows : rows.slice(0, WARNING_ROWS)}</div>
      {!all && rows.length > WARNING_ROWS && (
        <button onClick={() => setAll(true)} className="self-start text-xs text-brand-300 hover:text-brand-200">
          {t('review.showAll', { n: rows.length })}
        </button>
      )}
    </section>
  )
}

// ── Review ────────────────────────────────────────────────────────────────────

export default function ShareReview({
  profile, persons, familyMap, actionLabel, onAction, onBack, onSort,
  load = api.share.contents, intro, listing, extra,
}: {
  profile: ShareProfile
  persons: PersonFull[]
  familyMap: ReturnType<typeof useFamilyContext>
  actionLabel: string
  onAction: (profile: ShareProfile, contents: ShareContents) => void
  /** With the profile as it is after what was decided here. */
  onBack: (profile: ShareProfile) => void
  /** The same, to decide about what waits. */
  onSort: (profile: ShareProfile) => void
  load?: (rules: ShareRules, options: ShareOptions, profileId: number) => Promise<ShareContents>
  intro?: string
  /** Shown while the contents are being listed. */
  listing?: string
  /** More to show above the warnings. */
  extra?: (contents: ShareContents) => React.ReactNode
}) {
  const t = useT()
  const qc = useQueryClient()
  const { nameOrder } = useSettings()
  const dateLocale = useDateLocale()

  const [rules, setRules] = useState<ShareRules>(profile.rules)
  const [asked, setAsked] = useState<ShareRules>(profile.rules)
  const [options, setOptions] = useState<ShareOptions>(profile.options)
  const [askedOptions, setAskedOptions] = useState<ShareOptions>(profile.options)
  const [tab, setTab] = useState<ShareKind>('persons')
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [saving, setSaving] = useState(0)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [allNew, setAllNew] = useState(false)
  const saved = useRef(profile)
  const waiting = useRef<(() => Promise<ShareProfile>)[]>([])
  const queue = useRef<Promise<void>>(Promise.resolve())
  // What a choice made here replaced, so that taking it back also brings back an earlier one.
  const before = useRef(new Map<string, ShareBefore>())

  // Saves go out one after the other, and one that failed holds back those after it: in the
  // wrong order an older choice, with one item fewer held back, could end up on the profile.
  async function flush() {
    try {
      while (waiting.current.length > 0) {
        saved.current = await waiting.current[0]()
        waiting.current.shift()
        setSaving(waiting.current.length)
      }
      setSaveError(null)
      setRules(saved.current.rules)
      setOptions(saved.current.options)
      qc.invalidateQueries({ queryKey: ['share-profiles'] })
    } catch (e) {
      setSaveError(String((e as Error).message ?? e))
    }
  }
  function save(step?: () => Promise<ShareProfile>) {
    if (step) waiting.current.push(step)
    setSaving(waiting.current.length)
    queue.current = queue.current.then(flush)
  }
  async function decide(kind: ShareKind, id: number, answer: 'always' | 'never') {
    const done = await api.share.decide(profile.id, { kind, ids: [id], answer })
    before.current.set(`${kind}-${id}`, done.before)
    return done.profile
  }
  function keep(kind: ShareKind, id: number) {
    setRules(r => keepAtHome(r, kind, id))
    save(() => decide(kind, id, 'never'))
  }
  function undo(kind: ShareKind, id: number) {
    const key = `${kind}-${id}`
    setRules(r => sendAfterAll(r, kind, id))
    save(async () => {
      const was = before.current.get(key)
      const done = was ? await api.share.restore(profile.id, was)
        : await api.share.update(profile.id, { rules: sendAfterAll(saved.current.rules, kind, id) })
      before.current.delete(key)
      return done
    })
  }
  function saveOptions(change: (o: ShareOptions) => ShareOptions) {
    setOptions(change)
    save(() => api.share.update(profile.id, { options: change(saved.current.options) }))
  }

  function passOn(kind: PullKind, id: number, on: boolean) {
    saveOptions(o => {
      const ids = (o.pulled?.[kind] ?? []).filter(x => x !== id)
      return { ...o, pulled: { ...o.pulled, [kind]: on ? [...ids, id] : ids } }
    })
  }

  useEffect(() => {
    if (saving > 0 || asked === rules && askedOptions === options) return
    const id = window.setTimeout(() => { setAsked(rules); setAskedOptions(options) }, RELIST_DELAY)
    return () => window.clearTimeout(id)
  }, [saving, rules, asked, options, askedOptions])

  const { data, error, isFetching, isPlaceholderData } = useQuery({
    queryKey: ['share-contents', profile.id, asked, askedOptions],
    queryFn: () => load(asked, askedOptions, profile.id),
    placeholderData: keepPreviousData,
    staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: false,
  })
  const upToDate = !!data && !error && asked === rules && askedOptions === options && !isFetching && !isPlaceholderData

  const personById = useMemo(() => new Map(persons.map(p => [p.id, p])), [persons])
  // The owner's own names, also for somebody who travels as "?".
  const nameOf = (id: number) => {
    const p = personById.get(id)
    return p ? displayPersonName(p, nameOrder) : `#${id}`
  }

  const home = useMemo(() => Object.fromEntries(
    TABS.map(({ kind }) => [kind, new Set(keptAtHome(rules, kind))]),
  ) as Record<ShareKind, Set<number>>, [rules])
  const homeRecords = useRecordOptions(
    tab !== 'persons' && tab !== 'images' && home[tab].size > 0 ? tab : undefined, persons)

  // Taken off the list at the click; the server's answer follows.
  const going = useMemo(() => ({
    persons: (data?.people ?? []).filter(p => !home.persons.has(p.id)),
    images: (data?.photos ?? []).filter(p => !home.images.has(p.id)),
    documents: (data?.documents ?? []).filter(d => !home.documents.has(d.id)),
    events: (data?.events ?? []).filter(e => !home.events.has(e.id)),
    notes: (data?.notes ?? []).filter(n => !home.notes.has(n.id)),
  }), [data, home])

  const heldOnPhoto = useMemo(
    () => new Map((data?.photos_with_held_back_people ?? []).map(p => [p.image_id, p.person_ids])), [data])

  const q = fold(search.trim())
  const hit = (...texts: (string | null | undefined)[]) => !q || texts.some(s => s && fold(s).includes(q))
  const when = (r: { date?: string | null; year?: number | null }) =>
    r.date ? formatPartialDate(r.date, dateLocale) : r.year != null ? String(r.year) : ''

  function pick(kind: ShareKind) { setTab(kind); setSearch(''); setLimit(PAGE) }

  function personLines(id: number) {
    const p = personById.get(id)
    const life = p && personLifeSummary(p)
    return (
      <>
        {life && <span className="block text-xs text-zinc-500 truncate">{life}</span>}
        <FamilyContextLines fam={familyMap.get(id)} dim />
      </>
    )
  }

  function row(key: React.Key, main: React.ReactNode, action: React.ReactNode) {
    return (
      <div key={key} className="flex items-center gap-3 py-2">
        <div className="min-w-0 flex-1">{main}</div>
        {action}
      </div>
    )
  }
  const line = (label: string, hint?: string) => (
    <>
      <span className="block text-sm text-zinc-200 truncate">{label || t('share.untitledRecord')}</span>
      {hint && <span className="block text-xs text-zinc-500 truncate">{hint}</span>}
    </>
  )

  // ── warnings ────────────────────────────────────────────────────────────────

  function textPlace(w: ShareNameInText): string {
    const kind = TABLE_KIND[w.table]
    if (kind === 'documents') {
      const d = going.documents.find(x => x.id === w.id)
      return d ? plainMentions(d.title || '') || d.filename : ''
    }
    if (kind === 'events') return plainMentions(going.events.find(x => x.id === w.id)?.title || '')
    if (kind === 'images') return going.images.find(x => x.id === w.id)?.filename ?? ''
    if (kind === 'notes') {
      const n = going.notes.find(x => x.id === w.id)
      return n ? [plainMentions(n.title || ''), nameOf(n.person_id)].filter(Boolean).join(' · ') : ''
    }
    return w.table === 'persons' ? nameOf(w.id) : ''
  }

  const splitRows = (data?.splits_tree ?? []).map(ids => (
    <div key={ids.join('-')} className="py-1.5 flex flex-col gap-1.5">
      {ids.map(id => row(id,
        <><span className="block text-sm text-zinc-200 truncate">{nameOf(id)}</span>{personLines(id)}</>,
        home.persons.has(id) && <UndoButton onClick={() => undo('persons', id)} />))}
    </div>
  ))

  const photoRows = going.images.filter(p => heldOnPhoto.has(p.id)).map(p => (
    <div key={p.id} className="flex items-center gap-3 py-2">
      <Thumb id={p.id} className="w-14 h-14 rounded-lg shrink-0" />
      <div className="min-w-0 flex-1">
        {line(p.filename)}
        {heldOnPhoto.get(p.id)!.map(id => (
          <div key={id} className="mt-1">
            <span className="block text-xs text-amber-300 truncate">{nameOf(id)}</span>
            {personLines(id)}
          </div>
        ))}
      </div>
      <KeepButton onClick={() => keep('images', p.id)} />
    </div>
  ))

  // One row per place and person: a name can stand in several fields of it.
  const inTexts = [...new Map((data?.texts_with_held_back_names ?? [])
    .filter(w => !TABLE_KIND[w.table] || !home[TABLE_KIND[w.table]].has(w.id))
    .map(w => [`${w.table}-${w.id}-${w.person_id}`, w])).entries()]
  const textRows = inTexts.map(([key, w]) => {
    const kind = TABLE_KIND[w.table]
    const where = t(`review.where.${kind ?? (NAMED_TABLES.includes(w.table) ? w.table : 'other')}`)
    return row(key,
      <>
        <span className="block text-sm text-zinc-200 truncate">{nameOf(w.person_id)}</span>
        {personLines(w.person_id)}
        <span className="block text-xs text-amber-300 truncate">
          {[where, textPlace(w)].filter(Boolean).join(': ')}
        </span>
      </>,
      kind && <KeepButton onClick={() => keep(kind, w.id)} />)
  })

  // ── an old profile, whose events now keep their photos at home ───────────────

  const newlyHome = options.events_take_photos === 'new' ? data?.newly_home ?? [] : []

  // ── from somebody else's branch ─────────────────────────────────────────────

  const pulledItems = PULLED_KINDS.flatMap(([kind, label]) => (data?.pulled?.[kind] ?? []).map(item => ({ kind, label, item })))
  const passedOn = pulledItems.filter(({ kind, item }) => options.pulled?.[kind]?.includes(item.id)).length

  // ── lists ───────────────────────────────────────────────────────────────────

  const placeholders = going.persons.filter(p => p.is_placeholder && hit('?', nameOf(p.id)))

  function list(): { total: number; rows: React.ReactNode[] } {
    if (tab === 'persons') {
      const people = going.persons.filter(p => !p.is_placeholder && hit(nameOf(p.id), p.nickname))
      return {
        total: people.length,
        rows: people.slice(0, limit).map(p => row(p.id,
          <>
            <span className="flex items-center gap-2 min-w-0">
              <span className="text-sm text-zinc-200 truncate">{nameOf(p.id)}</span>
              {p.redacted && <Tag title={t('review.nameOnlyDesc')}>{t('review.nameOnly')}</Tag>}
            </span>
            {personLines(p.id)}
          </>,
          <KeepButton onClick={() => keep('persons', p.id)} />)),
      }
    }
    if (tab === 'documents') {
      const docs = going.documents.filter(d => hit(d.title, d.filename))
      return {
        total: docs.length,
        rows: docs.slice(0, limit).map(d => row(d.id,
          line(plainMentions(d.title || '') || d.filename,
            [when(d), d.person_id != null ? nameOf(d.person_id) : ''].filter(Boolean).join(' · ')),
          <KeepButton onClick={() => keep('documents', d.id)} />)),
      }
    }
    if (tab === 'events') {
      const events = going.events.filter(e => hit(e.title))
      return {
        total: events.length,
        rows: events.slice(0, limit).map(e => row(e.id, line(plainMentions(e.title || ''), when(e)),
          <KeepButton onClick={() => keep('events', e.id)} />)),
      }
    }
    const notes = going.notes.filter(n => hit(n.title, nameOf(n.person_id)))
    return {
      total: notes.length,
      rows: notes.slice(0, limit).map(n => row(n.id, line(plainMentions(n.title || ''), nameOf(n.person_id)),
        <KeepButton onClick={() => keep('notes', n.id)} />)),
    }
  }

  const photos = tab === 'images' ? going.images.filter(p => hit(p.filename)) : []
  const shown = tab === 'images' ? { total: photos.length, rows: [] } : list()
  const atHome = [...home[tab]]

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-zinc-500 leading-snug">{intro ?? t('review.intro')}</p>

      {error && <p className="text-sm text-rose-400">{t('review.failed')} {String((error as Error).message ?? error)}</p>}
      {!data && !error && <p className="text-sm text-zinc-500 py-6 text-center">{listing ?? t('review.listing')}</p>}

      {data && (
        <>
          {extra?.(data)}
          {data.waiting.images + data.waiting.documents > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              <p className="min-w-0 flex-1 text-sm text-amber-300">{t('review.waiting', { n: data.waiting.images + data.waiting.documents })}</p>
              <Button size="md" onClick={async () => { await queue.current; onSort(saved.current) }}>{t('review.decide')}</Button>
            </div>
          )}
          {newlyHome.length > 0 && (
            <section className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 flex flex-col gap-3" data-notice="events-take-photos">
              <p className="text-sm text-zinc-200">{t('review.newlyHome', { n: newlyHome.length })}</p>
              <div className="grid grid-cols-4 gap-2">
                {(allNew ? newlyHome : newlyHome.slice(0, NOTICE_PHOTOS)).map(id => (
                  <div key={id} className="flex flex-col gap-1 min-w-0">
                    <Thumb id={id} className="w-full aspect-square rounded-lg" />
                    <KeepButton label={t('review.sendAnyway')} onClick={() => save(() => decide('images', id, 'always'))} />
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between gap-2">
                {!allNew && newlyHome.length > NOTICE_PHOTOS ? (
                  <button onClick={() => setAllNew(true)} className="text-sm text-brand-300 hover:text-brand-200">
                    {t('review.showAll', { n: newlyHome.length })}
                  </button>
                ) : <span />}
                <button onClick={() => saveOptions(({ events_take_photos: _, ...rest }) => rest)}
                  className="px-4 py-2 text-sm font-medium rounded-lg border border-zinc-700 text-zinc-200 hover:border-brand-400 transition-colors">
                  {t('review.allRight')}
                </button>
              </div>
            </section>
          )}
          {splitRows.length > 0 && (
            <Warning title={t('review.splits')} desc={t('review.splitsDesc')} rows={splitRows} />
          )}
          {photoRows.length > 0 && (
            <Warning title={t('review.photosWithHeld', { n: photoRows.length })}
              desc={t('review.photosWithHeldDesc')} rows={photoRows} />
          )}
          {textRows.length > 0 && (
            <Warning title={t('review.namesInText', { n: textRows.length })}
              desc={t('review.namesInTextDesc')} rows={textRows} />
          )}

          {pulledItems.length > 0 && (
            <details className="rounded-xl border border-zinc-800 p-3">
              <summary className="text-sm font-semibold text-zinc-300 cursor-pointer">
                {t('review.pulled', { n: passedOn, total: pulledItems.length })}
              </summary>
              <p className="text-xs text-zinc-500 leading-snug mt-1.5">{t('review.pulledDesc')}</p>
              <div className="max-h-72 overflow-y-auto flex flex-col divide-y divide-zinc-800/70">
                {pulledItems.map(({ kind, label, item }) => (
                  <label key={`${kind}-${item.id}`} className="flex items-start gap-3 py-2 cursor-pointer">
                    <input type="checkbox" className="mt-0.5 accent-brand-500 shrink-0"
                      checked={options.pulled?.[kind]?.includes(item.id) ?? false}
                      onChange={e => passOn(kind, item.id, e.target.checked)} />
                    {kind === 'images' && <Thumb id={item.id} className="w-10 h-10 rounded shrink-0" />}
                    <span className="min-w-0 flex-1">
                      {kind === 'persons'
                        ? <><span className="block text-sm text-zinc-200 truncate">{nameOf(item.id)}</span>{personLines(item.id)}</>
                        : line(kind === 'relations' ? item.person_ids.map(nameOf).join(' – ') : plainMentions(item.label),
                          [t(label), kind === 'relations' ? '' : item.person_ids.map(nameOf).join(', ')].filter(Boolean).join(' · '))}
                    </span>
                  </label>
                ))}
              </div>
            </details>
          )}

          {data.sources.length > 0 && (
            <details className="rounded-xl border border-zinc-800 p-3">
              <summary className="text-sm font-semibold text-zinc-300 cursor-pointer">
                {t('review.sources', { n: data.sources.length })}
              </summary>
              <p className="text-xs text-zinc-500 leading-snug mt-1.5">{t('review.sourcesDesc')}</p>
              <div className="max-h-72 overflow-y-auto flex flex-col divide-y divide-zinc-800/70">
                {data.sources.map(s => row(s.id, line(plainMentions(s.title), [s.author, s.year].filter(Boolean).join(' · ')), null))}
              </div>
            </details>
          )}

          <div className="flex border-b border-zinc-800" role="tablist">
            {TABS.map(({ kind, label }) => (
              <button key={kind} role="tab" aria-selected={tab === kind} onClick={() => pick(kind)}
                className={`flex-1 py-2 text-sm transition-colors ${tab === kind
                  ? 'text-zinc-100 border-b-2 border-brand-400 -mb-px' : 'text-zinc-500 hover:text-zinc-300'}`}>
                <span className="tabular-nums font-medium">{going[kind].length}</span> {t(label)}
              </button>
            ))}
          </div>

          <input value={search} onChange={e => { setSearch(e.target.value); setLimit(PAGE) }}
            placeholder={t('common.search')}
            className="bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-1.5 text-sm text-zinc-100 placeholder-zinc-500 outline-none focus:border-brand-400" />

          {tab === 'persons' && placeholders.length > 0 && (
            <section className="rounded-xl border border-zinc-800 p-3">
              <h4 className="text-sm font-semibold text-zinc-300">{t('review.placeholders', { n: placeholders.length })}</h4>
              <p className="text-xs text-zinc-500 leading-snug">{t('review.placeholdersDesc')}</p>
              <div className="flex flex-col divide-y divide-zinc-800/70">
                {placeholders.map(p => row(p.id,
                  <>
                    <span className="block text-sm text-zinc-200 truncate">? <span className="text-zinc-500">({nameOf(p.id)})</span></span>
                    {personLines(p.id)}
                  </>,
                  <KeepButton label={t('review.leaveOut')} onClick={() => keep('persons', p.id)} />))}
              </div>
            </section>
          )}

          {tab === 'images' ? (
            <div className="grid grid-cols-4 gap-2">
              {photos.slice(0, limit).map(p => (
                <div key={p.id} className="flex flex-col gap-1 min-w-0">
                  <Thumb id={p.id} className="w-full aspect-square rounded-lg" />
                  <span className="text-xs text-zinc-500 truncate" title={p.filename}>{p.filename}</span>
                  {heldOnPhoto.has(p.id) && (
                    <Tag title={heldOnPhoto.get(p.id)!.map(nameOf).join(', ')}>
                      {t('review.heldOnPhoto', { n: heldOnPhoto.get(p.id)!.length })}
                    </Tag>
                  )}
                  <KeepButton onClick={() => keep('images', p.id)} />
                </div>
              ))}
            </div>
          ) : (
            <div className="flex flex-col divide-y divide-zinc-800/70">{shown.rows}</div>
          )}
          {shown.total === 0 && <p className="text-xs text-zinc-600 italic">{t(q ? 'docs.noResults' : 'review.nothing')}</p>}
          {shown.total > limit && (
            <button onClick={() => setLimit(n => n + PAGE)} className="self-start text-xs text-brand-300 hover:text-brand-200">
              {t('review.showMore', { n: shown.total - limit })}
            </button>
          )}

          {atHome.length > 0 && (
            <section className="rounded-xl border border-zinc-800 p-3">
              <h4 className="text-sm font-semibold text-zinc-300">{t('review.atHome', { n: atHome.length })}</h4>
              <div className="flex flex-col divide-y divide-zinc-800/70">
                {atHome.map(id => {
                  const button = <UndoButton onClick={() => undo(tab, id)} />
                  if (tab === 'persons') {
                    return row(id, <><span className="block text-sm text-zinc-400 truncate">{nameOf(id)}</span>{personLines(id)}</>, button)
                  }
                  if (tab === 'images') return row(id, <Thumb id={id} className="w-14 h-14 rounded-lg opacity-60" />, button)
                  const r = homeRecords.rows.find(x => x.id === id)
                  return row(id, line(r?.label ?? '', r?.hint), button)
                })}
              </div>
            </section>
          )}
        </>
      )}

      <div className="sticky -bottom-5 -mb-5 pb-5 bg-sheet flex items-center justify-end gap-2 border-t border-zinc-800 pt-3">
        {saveError ? (
          <span className="mr-auto text-xs text-rose-400">
            {t('review.notSaved')} {saveError}{' '}
            <button onClick={() => save()} className="underline">{t('review.retry')}</button>
          </span>
        ) : data && !error && !upToDate && (
          <span className="mr-auto text-xs text-zinc-500">{listing ?? t('review.listing')}</span>
        )}
        <button onClick={async () => { await queue.current; onBack(saved.current) }} className="px-3 py-1.5 text-sm text-zinc-400 hover:text-zinc-200 transition-colors">
          {t('common.back')}
        </button>
        <button
          onClick={() => data && onAction({ ...profile, rules, options }, data)}
          disabled={!upToDate || saving > 0 || !!saveError || going.persons.length === 0}
          className="px-4 py-1.5 text-sm font-medium rounded-lg bg-brand-500 hover:bg-brand-400 disabled:opacity-40 disabled:cursor-not-allowed text-white transition-colors">
          {actionLabel}
        </button>
      </div>
    </div>
  )
}
