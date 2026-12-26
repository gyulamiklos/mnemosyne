import { useState, useMemo, useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { PersonFull, Relation, PersonEvent } from '../types'
import { api } from '../api'
import { useAbilities } from '../abilities'
import { useT, useSettings, useDateLocale, formatPartialDate } from '../SettingsContext'
import { useNameOf } from './PersonSelect'
import { EVENT_TYPE_OPTIONS } from '../eventTypes'
import { EventEditor } from './EventEditor'
import { renderMarkdown, renderTitleMentions } from '../markdown'

// ── Constants ─────────────────────────────────────────────────────────────────

/** Photos in a row of the timeline before the rest become `+N`: a glance, the Events tab has them all. */
const ROW_PHOTO_LIMIT = 4

// ── Helpers ───────────────────────────────────────────────────────────────────

export function formatEventDate(date: string | null | undefined, fallbackYear: number | null | undefined, locale: string): string | null {
  if (date) return formatPartialDate(date, locale, 'short')
  return fallbackYear != null ? String(fallbackYear) : null
}

function getYear(date: string | null | undefined, fallbackYear?: number | null): number | null {
  if (date) { try { return parseInt(date.split('-')[0]) } catch { return null } }
  return fallbackYear ?? null
}

// ── EventIcon ─────────────────────────────────────────────────────────────────

export function EventIcon({ type, auto }: { type: string; auto?: boolean }) {
  const cls = `w-3.5 h-3.5 shrink-0 ${auto ? 'text-zinc-500' : 'text-brand-400'}`
  if (type === 'birth')      return <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 3v1m0 16v1M4.22 4.22l.707.707M18.36 18.36l.707.707M1 12h1M21 12h1M4.22 19.78l.707-.707M18.36 5.64l.707-.707M12 7a5 5 0 100 10A5 5 0 0012 7z" /></svg>
  if (type === 'death')      return <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" /></svg>
  if (type === 'christening') return <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M15 5v2m0 4v2m0 4v2M5 5a2 2 0 00-2 2v3a2 2 0 110 4v3a2 2 0 002 2h14a2 2 0 002-2v-3a2 2 0 110-4V7a2 2 0 00-2-2H5z" /></svg>
  if (type === 'burial')      return <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
  if (type === 'marriage')    return <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" /></svg>
  if (type === 'divorce')     return <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
  if (type === 'military')    return <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4M7.835 4.697a3.42 3.42 0 001.946-.806 3.42 3.42 0 014.438 0 3.42 3.42 0 001.946.806 3.42 3.42 0 013.138 3.138 3.42 3.42 0 00.806 1.946 3.42 3.42 0 010 4.438 3.42 3.42 0 00-.806 1.946 3.42 3.42 0 01-3.138 3.138 3.42 3.42 0 00-1.946.806 3.42 3.42 0 01-4.438 0 3.42 3.42 0 00-1.946-.806 3.42 3.42 0 01-3.138-3.138 3.42 3.42 0 00-.806-1.946 3.42 3.42 0 010-4.438 3.42 3.42 0 00.806-1.946 3.42 3.42 0 013.138-3.138z" /></svg>
  if (type === 'education')   return <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 14l9-5-9-5-9 5 9 5zm0 0l6.16-3.422a12.083 12.083 0 01.665 6.479A11.952 11.952 0 0112 20.055a11.952 11.952 0 00-6.824-2.998 12.078 12.078 0 01.665-6.479L12 14z" /></svg>
  if (type === 'emigration' || type === 'immigration' || type === 'travel')
    return <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M3.055 11H5a2 2 0 012 2v1a2 2 0 002 2 2 2 0 012 2v2.945M8 3.935V5.5A2.5 2.5 0 0010.5 8h.5a2 2 0 012 2 2 2 0 104 0 2 2 0 012-2h1.064M15 20.488V18a2 2 0 012-2h3.064M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
  return <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><circle cx="12" cy="12" r="4" /><path strokeLinecap="round" d="M12 2v2M12 20v2M2 12h2M20 12h2" /></svg>
}

// ── AutoEventRow ──────────────────────────────────────────────────────────────

interface AutoEvent {
  kind: 'auto'
  eventType: string
  year: number | null
  dateStr: string | null
  place: string | null
  label: string
  onEdit?: () => void
  onAttachPhoto?: () => void
}

function AutoEventRow({ ev, isLast, onHide }: { ev: AutoEvent; isLast: boolean; onHide?: () => void }) {
  const t = useT()
  return (
    <div className="flex gap-3 group/auto">
      <div className="flex flex-col items-center" style={{ minWidth: 48 }}>
        <span className="text-xs text-zinc-600 tabular-nums font-mono shrink-0 text-right w-full">{ev.year ?? ''}</span>
      </div>
      <div className="flex flex-col items-center">
        <div className="w-6 h-6 rounded-full bg-zinc-800 border border-zinc-700 flex items-center justify-center shrink-0 mt-0.5">
          <EventIcon type={ev.eventType} auto />
        </div>
        {!isLast && <div className="w-px flex-1 bg-zinc-800 mt-1" />}
      </div>
      <div className="pb-4 min-w-0 flex-1">
        <div className="flex items-start gap-1">
          <div className="flex-1 min-w-0">
            <p className="text-xs text-zinc-400 font-medium leading-snug">{ev.label}</p>
            {ev.dateStr && <p className="text-xs text-zinc-600 mt-0.5">{ev.dateStr}</p>}
            {ev.place && <p className="text-xs text-zinc-500 mt-0.5">{ev.place}</p>}
          </div>
          {onHide && (
            <button onClick={onHide} title={t('timeline.hideAutoEvent')}
              className="opacity-0 group-hover/auto:opacity-100 p-1 rounded text-zinc-700 hover:text-zinc-400 hover:bg-zinc-800 transition-all shrink-0 mt-0.5">
              <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
              </svg>
            </button>
          )}
        </div>
        <div className="flex gap-3 mt-1">
          {ev.onAttachPhoto && (
            <button onClick={ev.onAttachPhoto} className="text-xs text-zinc-600 hover:text-brand-400 transition-colors">{t('timeline.attachPhoto')}</button>
          )}
          {ev.onEdit && (
            <button onClick={ev.onEdit} className="text-xs text-zinc-700 hover:text-zinc-500 transition-colors">{t('timeline.editInBio')}</button>
          )}
        </div>
      </div>
    </div>
  )
}

// ── ManualEventRow ─────────────────────────────────────────────────────────────

function ManualEventRow({ ev, isLast, dimmed, onEdit, onNavToEventPage, onNavToPerson, currentPersonId }: {
  ev: PersonEvent
  isLast: boolean
  dimmed: boolean
  onEdit?: () => void
  onNavToEventPage?: () => void
  onNavToPerson?: (personId: number) => void
  currentPersonId?: number
}) {
  const t = useT()
  const dateLocale = useDateLocale()
  const typeLabel = t(EVENT_TYPE_OPTIONS.find(o => o.value === ev.event_type)?.key ?? ev.event_type)
  const dateStr = formatEventDate(ev.date, ev.year, dateLocale)
  const nameOf = useNameOf()
  const participants = ev.persons.filter(ep => ep.role === 'participant')
  const isFeatured = currentPersonId != null && ev.persons.some(ep => ep.person_id === currentPersonId && ep.featured)

  /** A mentioned name is a link to that person, wherever it was rendered. */
  function handleRefClick(e: React.MouseEvent) {
    const anchor = (e.target as Element).closest('a.note-person-ref')
    if (!anchor) return
    e.preventDefault(); e.stopPropagation()
    const m = anchor.getAttribute('href')?.match(/person-ref-(\d+)$/)
    if (m && onNavToPerson) onNavToPerson(parseInt(m[1]))
  }

  return (
    <div className={`flex gap-3 transition-opacity ${dimmed ? 'opacity-40' : ''}`}>
      <div className="flex flex-col items-center" style={{ minWidth: 48 }}>
        <span className="text-xs text-zinc-600 tabular-nums font-mono shrink-0 text-right w-full">{ev.year ?? ''}</span>
      </div>
      <div className="flex flex-col items-center">
        <div className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
          isFeatured ? 'bg-amber-900/40 border border-amber-500/50' : 'bg-zinc-900 border border-brand-600/50'
        }`}>
          <EventIcon type={ev.event_type} />
        </div>
        {!isLast && <div className="w-px flex-1 bg-zinc-800 mt-1" />}
      </div>
      <div className="pb-4 min-w-0 flex-1">
        <div className="group/ev">
          <div className="flex items-start gap-2">
            <div className="flex-1 min-w-0">
              <p className={`text-xs font-medium leading-snug ${isFeatured ? 'text-amber-100' : 'text-zinc-200'}`}>
                {isFeatured && <span className="mr-1 text-amber-400">★</span>}
                {ev.title
                  ? <span onClick={handleRefClick} dangerouslySetInnerHTML={{ __html: renderTitleMentions(ev.title) }} />
                  : typeLabel}
              </p>
              {ev.title && <p className="text-xs text-zinc-500">{typeLabel}</p>}
              {dateStr && <p className="text-xs text-zinc-500 mt-0.5">{dateStr}</p>}
              {ev.place && <p className="text-xs text-zinc-500 mt-0.5">{ev.place}</p>}
              {ev.description && (
                <div className="note-preview text-xs text-zinc-500 mt-1 leading-relaxed"
                  onClick={handleRefClick}
                  dangerouslySetInnerHTML={{ __html: renderMarkdown(ev.description, ev.description_citations) }} />
              )}
            </div>
            <div className="flex items-center gap-0.5 shrink-0 opacity-0 group-hover/ev:opacity-100 transition-all">
              {onNavToEventPage && (
                <button onClick={onNavToEventPage}
                  title={t('timeline.openInEvents')}
                  className="p-1 rounded text-zinc-600 hover:text-brand-400 hover:bg-zinc-700 transition-all">
                  <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                  </svg>
                </button>
              )}
              {onEdit && <button onClick={onEdit} aria-label={t('common.edit')}
                className="p-1 rounded text-zinc-600 hover:text-zinc-200 hover:bg-zinc-700 transition-all">
                <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536M9 13l6.586-6.586a2.25 2.25 0 012.828 2.828L11.828 15.828a2 2 0 01-1.414.586H9v-2.414a2 2 0 01.586-1.414z" />
                </svg>
              </button>}
            </div>
          </div>
          {ev.images.length > 0 && (
            <div className="flex gap-1 mt-2 flex-wrap">
              {ev.images.slice(0, ROW_PHOTO_LIMIT).map(ei => (
                <img key={ei.id} src={api.imageViewUrl(ei.image_id, 120)} alt=""
                  className="w-10 h-10 rounded-lg object-cover border border-zinc-700" />
              ))}
              {ev.images.length > ROW_PHOTO_LIMIT && (
                <div
                  title={t('timeline.morePhotos', { n: ev.images.length - ROW_PHOTO_LIMIT })}
                  className="w-10 h-10 rounded-lg border border-zinc-700 bg-zinc-800/60 flex items-center justify-center text-xs text-zinc-500 tabular-nums">
                  +{ev.images.length - ROW_PHOTO_LIMIT}
                </div>
              )}
            </div>
          )}
          {participants.length > 0 && (
            <div className="flex gap-1 mt-1.5 flex-wrap items-center">
              <span className="text-xs text-zinc-600">{t('timeline.also')}</span>
              {participants.map(ep => (
                <div key={ep.id} className="flex items-center gap-0.5">
                  {(ep.event_face_id ?? ep.thumbnail_face_id) ? (
                    <img src={api.faceThumbnailUrl((ep.event_face_id ?? ep.thumbnail_face_id)!, 32)} alt="" className="w-4 h-4 rounded-full object-cover" />
                  ) : <div className="w-4 h-4 rounded-full bg-zinc-700" />}
                  <span className="text-xs text-zinc-500">{nameOf(ep) ?? t('images.unnamed')}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// ── EventTimeline ─────────────────────────────────────────────────────────────

interface Props {
  person: PersonFull
  relations: Relation[]
  persons: PersonFull[]
  onNavigateToBio?: () => void
  onNavToEvent?: (eventId: number) => void
  /** Where a person mentioned in an event's title or description leads. */
  onNavToPerson?: (personId: number) => void
  autoPhotoEventType?: string | null
  onAutoPhotoConsumed?: () => void
}

export default function EventTimeline({ person, relations, persons, onNavigateToBio, onNavToEvent, onNavToPerson, autoPhotoEventType, onAutoPhotoConsumed }: Props) {
  const t = useT()
  const { lang } = useSettings()
  const { edit: canEdit } = useAbilities()
  const dateLocale = useDateLocale()
  const qc = useQueryClient()

  // editingEvent: the event currently open in the editor (null = no editor open)
  const [editingEvent, setEditingEvent] = useState<PersonEvent | null>(null)
  const [isCreating, setIsCreating] = useState(false)
  const [autoEventPrefill, setAutoEventPrefill] = useState<{ event_type: string; date: string; place: string } | null>(null)

  // hidden auto-events: types the user has dismissed from the timeline
  const [hiddenAutoTypes, setHiddenAutoTypes] = useState<string[]>(() => person.hidden_auto_events ?? [])
  const [showHidden, setShowHidden] = useState(false)

  useEffect(() => {
    setHiddenAutoTypes(person.hidden_auto_events ?? [])
  }, [person.id])

  const { data: manualEvents = [] } = useQuery({
    queryKey: ['person-events', person.id],
    queryFn: () => api.events.listForPerson(person.id),
    staleTime: 30_000,
  })

  const byId = useMemo(() => new Map(persons.map(p => [p.id, p])), [persons])

  function openAttachPhotoForAuto(eventType: string, date: string | null, place: string | null) {
    setAutoEventPrefill({ event_type: eventType, date: date ?? '', place: place ?? '' })
    setEditingEvent(null)
    setIsCreating(true)
  }

  function hideAutoEvent(eventType: string) {
    const updated = [...hiddenAutoTypes, eventType]
    setHiddenAutoTypes(updated)
    api.persons.update(person.id, { hidden_auto_events: updated as any })
      .then(() => qc.invalidateQueries({ queryKey: ['persons'] }))
  }

  function restoreAutoEvent(eventType: string) {
    const updated = hiddenAutoTypes.filter(et => et !== eventType)
    setHiddenAutoTypes(updated)
    api.persons.update(person.id, { hidden_auto_events: updated as any })
      .then(() => qc.invalidateQueries({ queryKey: ['persons'] }))
  }

  useEffect(() => {
    if (!autoPhotoEventType) return
    const date = autoPhotoEventType === 'birth'
      ? (person.birth_date ?? (person.birth_year ? String(person.birth_year) : null))
      : autoPhotoEventType === 'death'
      ? (person.death_date ?? (person.death_year ? String(person.death_year) : null))
      : null
    const place = autoPhotoEventType === 'birth' ? person.birth_place
      : autoPhotoEventType === 'death' ? person.death_place
      : null
    openAttachPhotoForAuto(autoPhotoEventType, date, place)
    onAutoPhotoConsumed?.()
  }, [autoPhotoEventType])

  // Build auto-events from person fields + relations
  const autoEvents = useMemo((): AutoEvent[] => {
    const evs: AutoEvent[] = []

    if (person.birth_date || person.birth_year || person.birth_place) {
      evs.push({
        kind: 'auto', eventType: 'birth',
        year: getYear(person.birth_date, person.birth_year),
        dateStr: formatEventDate(person.birth_date, person.birth_year, dateLocale),
        place: person.birth_place, label: t('timeline.born'),
        onEdit: onNavigateToBio,
        onAttachPhoto: () => openAttachPhotoForAuto('birth', person.birth_date ?? (person.birth_year ? String(person.birth_year) : null), person.birth_place),
      })
    }
    if (person.christening_date || person.christening_year || person.christening_place) {
      evs.push({
        kind: 'auto', eventType: 'christening',
        year: getYear(person.christening_date, person.christening_year),
        dateStr: formatEventDate(person.christening_date, person.christening_year, dateLocale),
        place: person.christening_place, label: t('timeline.christened'),
        onEdit: onNavigateToBio,
        onAttachPhoto: () => openAttachPhotoForAuto('christening', person.christening_date ?? (person.christening_year ? String(person.christening_year) : null), person.christening_place),
      })
    }
    for (const r of relations) {
      if (r.type !== 'spouse') continue
      if (r.person_a_id !== person.id && r.person_b_id !== person.id) continue
      const spouseId = r.person_a_id === person.id ? r.person_b_id : r.person_a_id
      const spouse = byId.get(spouseId)
      const spouseName = spouse?.name ?? t('images.unnamed')
      if (r.marriage_year || r.marriage_place) {
        evs.push({
          kind: 'auto', eventType: 'marriage',
          year: r.marriage_year, dateStr: r.marriage_year ? String(r.marriage_year) : null,
          place: r.marriage_place, label: t('timeline.married', { spouse: spouseName }),
          onEdit: onNavigateToBio,
          onAttachPhoto: () => openAttachPhotoForAuto('marriage', r.marriage_year ? String(r.marriage_year) : null, r.marriage_place),
        })
      }
      if (r.divorce_year || r.divorce_place) {
        evs.push({
          kind: 'auto', eventType: 'divorce',
          year: r.divorce_year, dateStr: r.divorce_year ? String(r.divorce_year) : null,
          place: r.divorce_place, label: t('timeline.divorced', { spouse: spouseName }),
          onEdit: onNavigateToBio,
          onAttachPhoto: () => openAttachPhotoForAuto('divorce', r.divorce_year ? String(r.divorce_year) : null, r.divorce_place),
        })
      }
    }
    if (person.death_date || person.death_year || person.death_place) {
      evs.push({
        kind: 'auto', eventType: 'death',
        year: getYear(person.death_date, person.death_year),
        dateStr: formatEventDate(person.death_date, person.death_year, dateLocale),
        place: person.death_place, label: t('timeline.died'),
        onEdit: onNavigateToBio,
        onAttachPhoto: () => openAttachPhotoForAuto('death', person.death_date ?? (person.death_year ? String(person.death_year) : null), person.death_place),
      })
    }
    if (person.burial_date || person.burial_year || person.burial_place) {
      evs.push({
        kind: 'auto', eventType: 'burial',
        year: getYear(person.burial_date, person.burial_year),
        dateStr: formatEventDate(person.burial_date, person.burial_year, dateLocale),
        place: person.burial_place, label: t('timeline.buried'),
        onEdit: onNavigateToBio,
        onAttachPhoto: () => openAttachPhotoForAuto('burial', person.burial_date ?? (person.burial_year ? String(person.burial_year) : null), person.burial_place),
      })
    }
    return evs
  }, [person, relations, byId, onNavigateToBio, lang])

  type Entry =
    | { kind: 'auto'; ev: AutoEvent; sortYear: number | null }
    | { kind: 'manual'; ev: PersonEvent; sortYear: number | null }

  const hiddenAutoEvents = useMemo(
    () => autoEvents.filter(ev => hiddenAutoTypes.includes(ev.eventType)),
    [autoEvents, hiddenAutoTypes]
  )

  const allEntries = useMemo((): Entry[] => {
    const combined: Entry[] = [
      ...autoEvents.filter(ev => !hiddenAutoTypes.includes(ev.eventType)).map(ev => ({ kind: 'auto' as const, ev, sortYear: ev.year })),
      ...manualEvents.map(ev => ({ kind: 'manual' as const, ev, sortYear: ev.year })),
    ]
    combined.sort((a, b) => {
      if (a.sortYear == null && b.sortYear == null) return 0
      if (a.sortYear == null) return 1
      if (b.sortYear == null) return -1
      return a.sortYear - b.sortYear
    })
    return combined
  }, [autoEvents, manualEvents, hiddenAutoTypes])

  const showEditor = isCreating || editingEvent !== null

  function closeEditor() {
    setEditingEvent(null)
    setIsCreating(false)
    setAutoEventPrefill(null)
  }

  return (
    <div className="px-5 py-4">
      {/* Header */}
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-xs font-bold text-zinc-500 uppercase tracking-widest">{t('timeline.heading')}</h3>
        {canEdit && (
          <button onClick={() => { setIsCreating(true); setEditingEvent(null); setAutoEventPrefill(null) }}
            className="text-xs text-zinc-600 hover:text-zinc-300 transition-colors">
            {t('timeline.addEvent')}
          </button>
        )}
      </div>

      {showEditor && (
        <EventEditor event={editingEvent} prefill={autoEventPrefill ?? undefined} personId={person.id}
          onSaved={closeEditor} onDeleted={closeEditor} onClose={closeEditor} />
      )}

      {/* Empty state */}
      {allEntries.length === 0 && (
        <p className="text-sm text-zinc-600 italic">
          {t('timeline.noEvents')}
        </p>
      )}

      {/* Timeline */}
      <div>
        {allEntries.map((entry, i) => {
          const isLast = i === allEntries.length - 1 && hiddenAutoEvents.length === 0
          if (entry.kind === 'auto') {
            return <AutoEventRow key={`a-${entry.ev.eventType}`} ev={canEdit ? entry.ev : { ...entry.ev, onEdit: undefined, onAttachPhoto: undefined }} isLast={isLast} onHide={canEdit ? () => hideAutoEvent(entry.ev.eventType) : undefined} />
          }
          const ev = entry.ev
          const isEditing = editingEvent?.id === ev.id
          return (
            <ManualEventRow
              key={`m-${ev.id}`}
              ev={ev}
              isLast={isLast}
              dimmed={isEditing}
              currentPersonId={person.id}
              onEdit={canEdit ? () => { setEditingEvent(ev); setIsCreating(false); setAutoEventPrefill(null) } : undefined}
              onNavToEventPage={onNavToEvent ? () => onNavToEvent(ev.id) : undefined}
              onNavToPerson={onNavToPerson}
            />
          )
        })}
      </div>

      {/* Hidden auto-events footer */}
      {canEdit && hiddenAutoEvents.length > 0 && (
        <div className="mt-3 border-t border-zinc-800/60 pt-2.5">
          <button onClick={() => setShowHidden(h => !h)}
            className="text-xs text-zinc-600 hover:text-zinc-400 transition-colors">
            {t('timeline.hiddenEvents', { n: hiddenAutoEvents.length })} {showHidden ? '▲' : '▼'}
          </button>
          {showHidden && (
            <div className="mt-2 space-y-1.5">
              {hiddenAutoEvents.map(ev => (
                <div key={ev.eventType} className="flex items-center gap-3">
                  <span className="text-xs text-zinc-600">{ev.label}{ev.dateStr ? ` · ${ev.dateStr}` : ''}</span>
                  <button onClick={() => restoreAutoEvent(ev.eventType)}
                    className="text-xs text-brand-500 hover:text-brand-400 transition-colors">{t('timeline.restore')}</button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
