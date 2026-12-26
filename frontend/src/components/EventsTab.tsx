import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createPortal } from 'react-dom'
import type { PersonEvent, PersonFull, EventImage, NoteCitation } from '../types'
import { api } from '../api'
import { EventEditor, EventIcon, EVENT_TYPE_OPTIONS, formatEventDate } from './EventTimeline'
import { useAbilities } from '../abilities'
import { useT, useDateLocale } from '../SettingsContext'
import { useNameOf } from './PersonSelect'
import { ImagePreviewModal } from './ImagePreviewModal'
import { DescriptionField, persistDescriptionCitations, linkMentionedPersons } from './DescriptionField'
import { renderMarkdown, renderTitleMentions, plainMentions } from '../markdown'
import { Button, EmptyState, PageHeader, Segmented, SkeletonList, Toolbar } from '../ui'


// ── EventDetailView ────────────────────────────────────────────────────────────

function EventDetailView({ ev, persons, onBack, onEdit, onEventUpdated, onNavToCluster, onNavToGenealogy, onExportStart, onExportEnd }: {
  ev: PersonEvent
  persons: PersonFull[]
  onBack: () => void
  onEdit: () => void
  onEventUpdated: (updated: PersonEvent) => void
  onNavToCluster?: (clusterId: number) => void
  onNavToGenealogy?: (personId: number) => void
  onExportStart?: (cancelFn: () => void) => void
  onExportEnd?: (error?: string) => void
}) {
  const t = useT()
  const dateLocale = useDateLocale()
  const nameOf = useNameOf()
  const qc = useQueryClient(), can = useAbilities()
  const [previewIdx, setPreviewIdx] = useState<number | null>(null)
  const [exportingZip, setExportingZip] = useState(false)

  // Event-specific face crops now arrive on EventPerson.event_face_id, so the
  // per-image person lookups this view used to fire are no longer needed.

  async function handleExportZip() {
    if (exportingZip || ev.images.length === 0) return
    setExportingZip(true)
    const controller = new AbortController()
    onExportStart?.(() => controller.abort())
    try {
      const blob = await api.events.exportImagesZip(ev.id, controller.signal)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      const safe = (plainMentions(ev.title ?? '') || 'event').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '_') || 'event'
      a.href = url
      a.download = `event_${ev.id}_${safe}.zip`
      a.click()
      URL.revokeObjectURL(url)
      onExportEnd?.()
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') onExportEnd?.()
      else onExportEnd?.(String(e))
    } finally {
      setExportingZip(false)
    }
  }
  const [editingDesc, setEditingDesc] = useState(false)
  const [descDraft, setDescDraft] = useState('')
  const [descCitations, setDescCitations] = useState<NoteCitation[]>([])
  const [descLinkedIds, setDescLinkedIds] = useState<Set<number>>(new Set())
  const [savingDesc, setSavingDesc] = useState(false)
  const [togglingSource, setTogglingSource] = useState(false)

  const typeLabel = t(EVENT_TYPE_OPTIONS.find(o => o.value === ev.event_type)?.key ?? ev.event_type)
  const dateStr = formatEventDate(ev.date, ev.year, dateLocale)

  function startEditDesc() {
    setDescDraft(ev.description ?? '')
    setDescCitations(ev.description_citations)
    setDescLinkedIds(new Set(ev.persons.map(ep => ep.person_id)))
    setEditingDesc(true)
  }

  async function saveDesc() {
    setSavingDesc(true)
    try {
      const owner = { kind: 'event' as const, id: ev.id }
      const updated = await api.events.update(ev.id, { description: descDraft.trim() || null })
      // Someone named in the description belongs in the event, the same way a
      // person mentioned in a document's description is linked to it. One-way:
      // deleting the mention later leaves the participant alone.
      await linkMentionedPersons(owner, new Set(ev.persons.map(ep => ep.person_id)), descLinkedIds)
      await persistDescriptionCitations(owner, ev.description_citations, descCitations)
      // Re-read: the citations now carry server ids and the participant list
      // may have grown, and both are on screen the moment the editor closes.
      const fresh = (await api.events.list()).find(e => e.id === ev.id)
      onEventUpdated(fresh ?? updated)
      qc.invalidateQueries({ queryKey: ['events'] })
      for (const pid of descLinkedIds) qc.invalidateQueries({ queryKey: ['person-events', pid] })
      setEditingDesc(false)
    } finally {
      setSavingDesc(false)
    }
  }

  /** A mentioned name is a link to that person's page. */
  function handleRefClick(e: React.MouseEvent) {
    const anchor = (e.target as Element).closest('a.note-person-ref')
    if (!anchor) return
    e.preventDefault()
    const m = anchor.getAttribute('href')?.match(/person-ref-(\d+)$/)
    if (m && onNavToGenealogy) onNavToGenealogy(parseInt(m[1]))
  }

  async function handleToggleSource() {
    if (togglingSource) return
    setTogglingSource(true)
    try {
      if (ev.source_id) {
        await api.sources.delete(ev.source_id)
        onEventUpdated({ ...ev, source_id: null })
      } else {
        const source = await api.events.promoteToSource(ev.id, plainMentions(ev.title ?? '') || typeLabel, 'event')
        onEventUpdated({ ...ev, source_id: source.id })
      }
      qc.invalidateQueries({ queryKey: ['sources'] })
    } finally {
      setTogglingSource(false)
    }
  }

  return (
    <div className="ui-page">
     <div className="max-w-5xl mx-auto">
      {/* Breadcrumb */}
      <PageHeader onBack={onBack} backLabel={t('events.heading')} title={plainMentions(ev.title ?? '') || typeLabel} actions={can.edit && <>
        <Button icon={ev.source_id ? 'check' : undefined} active={!!ev.source_id} onClick={handleToggleSource} busy={togglingSource}
          title={ev.source_id ? t('events.sourceOnTip') : t('events.sourceOffTip')}>
          {ev.source_id ? t('events.usedAsSource') : t('events.useAsSource')}
        </Button>
        {can.privacy && <Button icon={ev.is_private ? 'lock' : 'lock-open'} active={ev.is_private} title={ev.is_private ? t('events.privacyOn') : t('events.privacyOff')}
          onClick={async () => {
            await api.events.togglePrivacy(ev.id, !ev.is_private)
            onEventUpdated({ ...ev, is_private: !ev.is_private })
          }}>
          {ev.is_private ? t('events.private') : t('events.makePrivate')}
        </Button>}
        {can.share && <can.share key={ev.id} kind="events" ids={[ev.id]} />}
      </>} primary={can.edit && <Button variant="primary" icon="edit" onClick={onEdit}>{t('events.editEvent')}</Button>} />

      {/* Header card */}
      <div className="rounded-2xl overflow-hidden mb-6 bg-sheet border border-veil/7">
        {/* Cover photo strip */}
        {ev.images.length > 0 && (
          <div
            className={`grid gap-px ${
              ev.images.length === 1 ? 'grid-cols-1'
              : ev.images.length === 2 ? 'grid-cols-2'
              : ev.images.length === 3 ? 'grid-cols-3'
              : 'grid-cols-4'
            }`}
            style={{ height: ev.images.length === 1 ? 260 : 180 }}
          >
            {ev.images.slice(0, 4).map((ei, i) => (
              <button
                key={ei.id}
                onClick={() => setPreviewIdx(i)}
                className="relative overflow-hidden bg-zinc-800 hover:opacity-90 transition-opacity group"
              >
                <img src={api.imageViewUrl(ei.image_id, 600)} alt="" className="w-full h-full object-cover" />
                {i === 3 && ev.images.length > 4 && (
                  <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
                    <span className="text-white font-semibold text-lg">+{ev.images.length - 4}</span>
                  </div>
                )}
                <div className="absolute inset-0 bg-black/0 group-hover:bg-black/10 transition-colors flex items-center justify-center">
                  <div className="opacity-0 group-hover:opacity-100 w-9 h-9 rounded-full bg-black/40 flex items-center justify-center transition-opacity">
                    <svg className="w-4 h-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                    </svg>
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}

        {/* Title + actions */}
        <div className="px-6 py-4">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 mb-1">
                <EventIcon type={ev.event_type} />
                {ev.title
                  ? <h1 className="text-xl font-bold text-zinc-100" onClick={handleRefClick}
                      dangerouslySetInnerHTML={{ __html: renderTitleMentions(ev.title) }} />
                  : <h1 className="text-xl font-bold text-zinc-100">{typeLabel}</h1>}
              </div>
              {ev.title && <p className="text-sm text-zinc-500 ml-7">{typeLabel}</p>}
              {(dateStr || ev.place) && (
                <p className="text-base text-zinc-400 mt-1 ml-7">
                  {[dateStr, ev.place].filter(Boolean).join(' · ')}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Body — two column */}
      <div className="grid grid-cols-3 gap-6">

        {/* Left — description + full photo grid */}
        <div className="col-span-2 space-y-6">

          {/* Description */}
          <div className="rounded-xl overflow-hidden bg-tile border border-veil/6">
            <div className="flex items-center justify-between px-5 py-3 border-b border-veil/5">
              <h2 className="text-sm font-semibold text-ink">{t('events.description')}</h2>
              {can.edit && !editingDesc && (
                <Button variant="quiet" onClick={startEditDesc}>{ev.description ? t('events.edit') : t('events.addDesc')}</Button>
              )}
            </div>

            {editingDesc ? (
              <div className="px-5 py-3 space-y-2">
                <DescriptionField
                  owner={{ kind: 'event', id: ev.id }}
                  value={descDraft} onChange={setDescDraft}
                  citations={descCitations} onCitationsChange={setDescCitations}
                  onMentionPerson={pp => setDescLinkedIds(prev => prev.has(pp.id) ? prev : new Set(prev).add(pp.id))}
                  placeholder={t('events.mdPlaceholder')}
                  autoFocus
                  className="w-full min-h-[160px] max-h-[50vh] bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-zinc-200 placeholder-zinc-600 outline-none focus:border-brand-400 resize-y leading-relaxed"
                />
                <div className="flex items-center gap-2 pt-1">
                  <Button variant="primary" onClick={saveDesc} busy={savingDesc}>{savingDesc ? t('events.saving') : t('events.save')}</Button>
                  <Button variant="quiet" onClick={() => setEditingDesc(false)}>{t('events.cancel')}</Button>
                </div>
              </div>
            ) : ev.description ? (
              <div
                className="note-content px-5 py-4 text-sm text-zinc-300 leading-relaxed"
                onClick={handleRefClick}
                dangerouslySetInnerHTML={{ __html: renderMarkdown(ev.description, ev.description_citations) }}
              />
            ) : (
              <div className="px-5 py-6">
                <p className="text-sm text-zinc-600 italic">{t('events.noDescription')}</p>
              </div>
            )}
          </div>

          {/* Full photo grid */}
          {ev.images.length > 0 && (
            <div className="rounded-xl overflow-hidden bg-tile border border-veil/6">
              <div className="flex items-center justify-between px-5 py-3 border-b border-veil/5">
                <h2 className="text-sm font-semibold text-ink">
                  {t('events.photos', { n: ev.images.length })}
                </h2>
                {can.transfer && <Button icon="download" onClick={handleExportZip} busy={exportingZip} title={t('events.exportZipTitle')}>
                  {exportingZip ? t('events.exportZipBusy') : t('events.exportZipLabel')}
                </Button>}
              </div>
              <div className="p-4">
                <div className="grid grid-cols-3 gap-2">
                  {ev.images.map((ei, i) => (
                    <button
                      key={ei.id}
                      onClick={() => setPreviewIdx(i)}
                      className="relative overflow-hidden rounded-lg bg-zinc-800 hover:ring-2 hover:ring-brand-400 transition-all group"
                      style={{ aspectRatio: '4/3' }}
                    >
                      <img
                        src={api.imageViewUrl(ei.image_id, 400)}
                        alt=""
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right — people + no-photo note */}
        <div className="space-y-4">
          {ev.persons.length > 0 && (
            <div className="rounded-xl overflow-hidden bg-tile border border-veil/6">
              <div className="px-4 py-3 border-b border-veil/5">
                <h2 className="text-sm font-semibold text-ink">{t('events.people')}</h2>
              </div>
              <div className="p-4 space-y-3">
                {ev.persons.map(ep => {
                  const eventFaceId = ep.event_face_id ?? ep.thumbnail_face_id
                  return (
                  <div key={ep.id} className="flex items-center gap-3">
                    <div className="relative shrink-0">
                      {eventFaceId ? (
                        <img src={api.faceThumbnailUrl(eventFaceId, 64)} alt=""
                          className={`w-10 h-10 rounded-full object-cover border ${ep.featured ? 'border-amber-500/70' : 'border-zinc-700'}`} />
                      ) : (
                        <div className={`w-10 h-10 rounded-full bg-zinc-700 flex items-center justify-center text-sm text-zinc-400 font-medium border ${ep.featured ? 'border-amber-500/70' : 'border-transparent'}`}>
                          {(nameOf(ep) ?? '?')[0]}
                        </div>
                      )}
                      {ep.featured && (
                        <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-zinc-900 flex items-center justify-center">
                          <span className="text-xs text-amber-400">★</span>
                        </span>
                      )}
                    </div>
                    <div>
                      <p className={`text-sm ${ep.featured ? 'text-amber-100' : 'text-zinc-200'}`}>
                        {ep.featured && <span className="mr-1 text-amber-400 text-xs">★</span>}
                        {nameOf(ep) ?? t('images.unnamed')}
                      </p>
                      <p className="text-xs text-zinc-600">
                        {ep.role === 'primary' ? t('events.rolePrimary') : t('events.roleParticipant')}
                      </p>
                    </div>
                  </div>
                )})}
              </div>
            </div>
          )}

          {ev.images.length === 0 && (
            <div className="rounded-xl p-4 text-center bg-tile border border-veil/6">
              <p className="text-sm text-zinc-600 italic">{t('events.noPhotos')}</p>
              {can.edit && <button onClick={onEdit}
                className="mt-2 text-xs text-brand-500 hover:text-brand-400 transition-colors">
                {t('events.attachPhotos')}
              </button>}
            </div>
          )}
        </div>
      </div>

      {/* Image preview modal */}
      {previewIdx !== null && (
        <ImagePreviewModal
          imageIds={ev.images.map(i => i.image_id)}
          startIdx={previewIdx}
          onClose={() => setPreviewIdx(null)}
          onNavToCluster={onNavToCluster}
        />
      )}
     </div>
    </div>
  )
}

// ── EventCard ─────────────────────────────────────────────────────────────────

function EventCard({ ev, onClick, onEdit, onTogglePrivacy, onNavToGenealogy }: {
  ev: PersonEvent
  onClick: () => void
  onEdit?: () => void
  onTogglePrivacy?: (evId: number, isPrivate: boolean) => void
  onNavToGenealogy?: (personId: number) => void
}) {
  const t = useT()
  const dateLocale = useDateLocale()
  const nameOf = useNameOf()
  const typeLabel = t(EVENT_TYPE_OPTIONS.find(o => o.value === ev.event_type)?.key ?? ev.event_type)
  const dateStr = formatEventDate(ev.date, ev.year, dateLocale)

  const imgs = ev.images.slice(0, 4)
  const extra = ev.images.length - 4

  return (
    <div
      onClick={onClick}
      className="rounded-xl overflow-hidden transition-all cursor-pointer group bg-sheet border border-veil/7 hover:border-veil/14"
    >
      {ev.images.length > 0 ? (
        <div className="relative overflow-hidden" style={{ height: ev.images.length === 1 ? 160 : 120 }}>
          {imgs.length === 1 ? (
            <img src={api.imageViewUrl(imgs[0].image_id, 400)} alt=""
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" />
          ) : (
            <div className={`grid h-full gap-px ${imgs.length === 2 ? 'grid-cols-2' : imgs.length === 3 ? 'grid-cols-3' : 'grid-cols-2 grid-rows-2'}`}>
              {imgs.map((ei, i) => (
                <div key={ei.id} className="relative overflow-hidden bg-zinc-800">
                  <img src={api.imageViewUrl(ei.image_id, 280)} alt="" className="w-full h-full object-cover" />
                  {i === 3 && extra > 0 && (
                    <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
                      <span className="text-white font-semibold text-sm">+{extra}</span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="h-16 bg-zinc-800/50 flex items-center justify-center">
          <EventIcon type={ev.event_type} />
        </div>
      )}

      <div className="px-3 py-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <EventIcon type={ev.event_type} />
              {ev.title ? (
                <p className="text-xs font-semibold text-zinc-100 truncate"
                  onClick={e => {
                    const anchor = (e.target as Element).closest('a.note-person-ref')
                    if (!anchor) return
                    e.preventDefault(); e.stopPropagation()
                    const m = anchor.getAttribute('href')?.match(/person-ref-(\d+)$/)
                    if (m && onNavToGenealogy) onNavToGenealogy(parseInt(m[1]))
                  }}
                  dangerouslySetInnerHTML={{ __html: renderTitleMentions(ev.title) }} />
              ) : (
                <p className="text-xs font-semibold text-zinc-100 truncate">{typeLabel}</p>
              )}
            </div>
            {ev.title && <p className="text-xs text-zinc-500 mt-0.5 ml-5">{typeLabel}</p>}
            {dateStr && <p className="text-xs text-zinc-500 mt-0.5 ml-5">{dateStr}</p>}
            {ev.place && <p className="text-xs text-zinc-500 truncate mt-0.5 ml-5">{ev.place}</p>}
          </div>
          <div className="flex items-center gap-0.5 shrink-0">
            {onTogglePrivacy && <button
              onClick={e => { e.stopPropagation(); onTogglePrivacy(ev.id, !ev.is_private) }}
              title={ev.is_private ? t('events.privacyOn') : t('events.privacyOff')}
              className={`p-1 rounded transition-all ${ev.is_private ? 'text-amber-400 hover:bg-zinc-700' : 'text-zinc-700 hover:text-zinc-300 hover:bg-zinc-700 opacity-0 group-hover:opacity-100'}`}
            >
              {ev.is_private ? (
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <rect x="3" y="11" width="18" height="11" rx="2" /><path strokeLinecap="round" d="M7 11V7a5 5 0 0110 0v4" />
                </svg>
              ) : (
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <rect x="3" y="11" width="18" height="11" rx="2" /><path strokeLinecap="round" d="M7 11V7a5 5 0 019.9-1" />
                </svg>
              )}
            </button>}
            {onEdit && <button aria-label={t('events.editEvent')}
              onClick={e => { e.stopPropagation(); onEdit() }}
              className="shrink-0 p-1 rounded text-zinc-700 hover:text-zinc-200 hover:bg-zinc-700 opacity-0 group-hover:opacity-100 transition-all">
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536M9 13l6.586-6.586a2.25 2.25 0 012.828 2.828L11.828 15.828a2 2 0 01-1.414.586H9v-2.414a2 2 0 01.586-1.414z" />
              </svg>
            </button>}
          </div>
        </div>

        {ev.persons.length > 0 && (
          <div className="flex items-center gap-1 mt-2">
            <div className="flex -space-x-1.5">
              {ev.persons.slice(0, 4).map(ep => (
                (ep.event_face_id ?? ep.thumbnail_face_id) ? (
                  <img key={ep.id} src={api.faceThumbnailUrl((ep.event_face_id ?? ep.thumbnail_face_id)!, 32)} alt=""
                    className={`w-5 h-5 rounded-full object-cover border ${ep.featured ? 'border-amber-500/80' : 'border-zinc-900'}`} />
                ) : (
                  <div key={ep.id} className={`w-5 h-5 rounded-full bg-zinc-700 border flex items-center justify-center text-[8px] text-zinc-400 ${ep.featured ? 'border-amber-500/80' : 'border-zinc-900'}`}>
                    {(nameOf(ep) ?? '?')[0]}
                  </div>
                )
              ))}
            </div>
            <span className="text-xs text-zinc-600 ml-1 truncate">
              {ev.persons[0] && nameOf(ev.persons[0])}
              {ev.persons.length > 1 ? ` +${ev.persons.length - 1}` : ''}
            </span>
          </div>
        )}
      </div>
    </div>
  )
}

// ── EventsTab ─────────────────────────────────────────────────────────────────

export default function EventsTab({ eventId, onEvent, navTarget, onNavConsumed, onNavToCluster, onNavToGenealogy, onExportStart, onExportEnd }: {
  /** The open event, null for the list, where the caller keeps it, as the hub does in its address. */
  eventId?: number | null
  onEvent?: (id: number | null) => void
  navTarget?: { eventId: number; key: number } | null
  onNavConsumed?: () => void
  onNavToCluster?: (clusterId: number) => void
  /** Where a person mentioned in an event's title or description leads. */
  onNavToGenealogy?: (personId: number) => void
  onExportStart?: (cancelFn: () => void) => void
  onExportEnd?: (error?: string) => void
}) {
  const t = useT()
  const qc = useQueryClient(), can = useAbilities()
  const [filter, setFilter] = useState<'all' | 'with_photos'>(eventId === undefined ? 'with_photos' : 'all')
  const [viewingEvent, setViewing] = useState<PersonEvent | null>(null)
  const setViewingEvent = (ev: PersonEvent | null) => { setViewing(ev); if ((ev?.id ?? null) !== eventId) onEvent?.(ev?.id ?? null) }
  const [editingEvent, setEditingEvent] = useState<PersonEvent | null>(null)
  const [isCreating, setIsCreating] = useState(false)
  const [pendingNavEventId, setPendingNavEventId] = useState<number | null>(null)
  const prevNavKey = useRef<number | null>(null)

  const { data: events = [], isLoading, isFetching, refetch } = useQuery({
    queryKey: ['events', filter],
    queryFn: () => api.events.list(filter === 'with_photos'),
    staleTime: 15_000,
  })

  useEffect(() => {
    if (!navTarget || navTarget.key === prevNavKey.current) return
    prevNavKey.current = navTarget.key
    setFilter('all')
    setPendingNavEventId(navTarget.eventId)
    onNavConsumed?.()
  }, [navTarget]) // eslint-disable-line

  useEffect(() => {
    if (pendingNavEventId === null || isLoading || events.length === 0) return
    const ev = events.find(e => e.id === pendingNavEventId)
    if (ev) {
      setViewingEvent(ev)
      closeEditor()
      setPendingNavEventId(null)
    }
  }, [pendingNavEventId, events, isLoading]) // eslint-disable-line

  useEffect(() => {
    if (eventId === undefined || eventId === (viewingEvent?.id ?? null)) return
    setIsCreating(false); setEditingEvent(null)
    if (eventId === null) setViewing(null)
    else { setFilter('all'); setPendingNavEventId(eventId) }
  }, [eventId]) // eslint-disable-line
  // Not there any more: the address goes back to the list.
  useEffect(() => {
    if (onEvent && pendingNavEventId !== null && !isFetching && filter === 'all' && !events.some(e => e.id === pendingNavEventId)) { setPendingNavEventId(null); onEvent(null) }
  }, [pendingNavEventId, events, isFetching, filter]) // eslint-disable-line

  const { data: persons = [] } = useQuery<PersonFull[]>({
    queryKey: ['persons'],
    queryFn: api.persons.list,
    staleTime: 60_000,
  })

  const showEditor = isCreating || editingEvent !== null
  const editorIsNew = isCreating && editingEvent === null

  function closeEditor() {
    // If we navigated to editor from a detail view, restore it with latest saved data
    if (!isCreating && viewingEvent !== null && editingEvent !== null) {
      setViewingEvent(editingEvent)
    }
    setEditingEvent(null)
    setIsCreating(false)
  }

  function handleSaved(saved: PersonEvent) {
    if (editorIsNew) {
      setIsCreating(false)
      setEditingEvent(saved)
    } else {
      // Update on an existing event exits the editor, back to wherever it was opened from
      if (viewingEvent !== null) setViewingEvent(saved)
      setEditingEvent(null)
      setIsCreating(false)
    }
    refetch()
    qc.invalidateQueries({ queryKey: ['images-with-events'] })
  }

  function handleEditorDeleted() {
    closeEditor()
    setViewingEvent(null)
    refetch()
    qc.invalidateQueries({ queryKey: ['images-with-events'] })
  }

  function openEdit(ev: PersonEvent) {
    // Don't clear viewingEvent — closeEditor will restore it on back
    setIsCreating(false)
    setEditingEvent(ev)
  }

  // ── Mode A: full-page editor ─────────────────────────────────────────────────
  if (showEditor) {
    const editorTitle = editorIsNew
      ? t('events.newEvent')
      : (plainMentions(editingEvent?.title ?? '') || (t(EVENT_TYPE_OPTIONS.find(o => o.value === editingEvent?.event_type)?.key ?? '') || t('events.editEvent')))

    return (
      <div className="ui-page">
       <div className="max-w-2xl mx-auto">
        <PageHeader onBack={closeEditor} title={editorTitle}
          backLabel={viewingEvent !== null && !isCreating ? editorTitle : t('events.heading')} />

        <EventEditor
          event={editingEvent}
          persons={persons}
          onSaved={handleSaved}
          onDeleted={handleEditorDeleted}
          onCancel={closeEditor}
        />
       </div>
      </div>
    )
  }

  // ── Mode B: full-page event detail ───────────────────────────────────────────
  if (viewingEvent) {
    return (
      <EventDetailView
        ev={viewingEvent}
        persons={persons}
        onBack={() => setViewingEvent(null)}
        onEdit={() => openEdit(viewingEvent)}
        onEventUpdated={updated => setViewingEvent(updated)}
        onNavToCluster={onNavToCluster}
        onNavToGenealogy={onNavToGenealogy}
        onExportStart={onExportStart}
        onExportEnd={onExportEnd}
      />
    )
  }

  const newEvent = can.edit && <Button variant="primary" icon="plus" onClick={() => { setIsCreating(true); setEditingEvent(null) }}>{t('events.newEvent')}</Button>

  // ── Mode C: events grid ──────────────────────────────────────────────────────
  return (
    <div className="ui-page">

      <PageHeader
        title={t('events.heading')}
        meta={!isLoading && (events.length !== 1 ? t('events.countPlural', { n: events.length }) : t('events.countSingular', { n: events.length }))}
        primary={newEvent}
      />
      <Toolbar label={t('ui.filters')} className="mb-4">
        <Segmented<'with_photos' | 'all'> label={t('ui.filters')} value={filter} onChange={setFilter}
          options={[{ value: 'with_photos', label: t('events.filterWithPhotos') }, { value: 'all', label: t('events.filterAll') }]} />
      </Toolbar>

      {isLoading && <SkeletonList label={t('common.loading')} shape="cards" />}

      {!isLoading && events.length === 0 && (
        <EmptyState icon="calendar" title={filter === 'with_photos' ? t('events.noEventsPhotos') : t('events.noEvents')}
          action={can.edit && <Button size="md" onClick={() => setIsCreating(true)}>{t('events.newEvent')}</Button>} />
      )}

      {!isLoading && events.length > 0 && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3">
          {events.map(ev => (
            <EventCard
              key={ev.id}
              ev={ev}
              onClick={() => setViewingEvent(ev)}
              onEdit={can.edit ? () => openEdit(ev) : undefined}
              onTogglePrivacy={!can.privacy ? undefined : async (evId, isPrivate) => {
                await api.events.togglePrivacy(evId, isPrivate)
                refetch()
              }}
              onNavToGenealogy={onNavToGenealogy}
            />
          ))}
        </div>
      )}
    </div>
  )
}
