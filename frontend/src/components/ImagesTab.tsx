import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, downloadViaBrowser } from '../api'
import type { Cluster, ImageItem, ImagePerson, PersonEvent, PersonFull } from '../types'
import { EVENT_TYPE_OPTIONS } from '../eventTypes'
import { EventEditor } from './EventEditor'
import { EventIcon, formatEventDate } from './EventTimeline'
import { useT, useDateLocale, useSettings, displayPersonName, formatPartialDate } from '../SettingsContext'
import { useNameOf } from './PersonSelect'
import { useAbilities, useArrangement } from '../abilities'
import { ImagePreviewModal } from './ImagePreviewModal'
import { PhotoDatesDialog } from './PhotoDate'
import { photoTime } from '../photoDate'
import { plainMentions } from '../markdown'
import { unitedLines } from '../familyLines'
import { LineBand, LineLetters, useLines } from '../lineMarks'
import { Button, Checkbox, Dialog, EmptyState, Icon, IconButton, PageHeader, PhotoGrid, SearchField, Segmented, Select, SelectionBar, SkeletonList, Tag, Toolbar, type Tone } from '../ui'

type FilterType = 'all' | 'done' | 'no_face' | 'error' | 'pending' | 'private' | 'missing'
type SortOrder = 'id_desc' | 'exif_date_desc' | 'exif_date_asc' | 'filename_asc'
type ViewMode = 'list' | 'grid'

const STATUS_TONE: Record<string, Tone> = { done: 'success', no_face: 'neutral', error: 'danger', pending: 'warning' }
const STATUS_KEY: Record<string, string> = {
  done:    'images.statusDone',
  no_face: 'images.statusNoFace',
  error:   'images.statusError',
  pending: 'images.statusPending',
}

function parseMeta(metaJson: string | null): { width?: number; height?: number; make?: string; model?: string } {
  if (!metaJson) return {}
  try { return JSON.parse(metaJson) } catch { return {} }
}

export default function ImagesTab({
  title,
  navFilter,
  openImageTarget,
  onImageTargetConsumed,
  onNavToCluster,
  onNavToEvent,
  onExportStart,
  onExportEnd,
}: {
  /** The name of the page, where it is called something else. */
  title?: string
  navFilter?: { personIds: number[]; status?: 'missing'; key: number } | null
  /** `select`: tick it where it stands and do not open it. */
  openImageTarget?: { imageId: number; personIds: number[]; select?: boolean; key: number } | null
  onImageTargetConsumed?: () => void
  onNavToCluster?: (clusterId: number) => void
  onNavToEvent?: (eventId: number) => void
  onExportStart?: (cancelFn: () => void) => void
  onExportEnd?: (error?: string) => void
}) {
  const qc = useQueryClient()
  const t = useT()
  const [filter, setFilter] = useState<FilterType>('all')
  const [search, setSearch] = useState('')
  const lines = useLines()
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [bulkDeleting, setBulkDeleting] = useState(false)
  const [dating, setDating] = useState(false)
  const [bulkPrivacying, setBulkPrivacying] = useState(false)
  const [previewIdx, setPreviewIdx] = useState<number | null>(null)
  const [includePersonIds, setIncludePersonIds] = useState<Set<number>>(new Set())
  const [excludePersonIds, setExcludePersonIds] = useState<Set<number>>(new Set())
  const [includeMode, setIncludeMode] = useState<'or' | 'and'>('or')
  const [showPersonFilter, setShowPersonFilter] = useState(false)
  const [personFilterSearch, setPersonFilterSearch] = useState('')
  const [showAttachModal, setShowAttachModal] = useState(false)

  // Apply external navigation filter (e.g. from Connections edge click → AND mode)
  const prevNavKey = useRef<number | null>(null)
  useEffect(() => {
    if (!navFilter || navFilter.key === prevNavKey.current) return
    prevNavKey.current = navFilter.key
    setIncludePersonIds(new Set(navFilter.personIds))
    setExcludePersonIds(new Set())
    setIncludeMode('and')
    // Where the person stands beside the gallery, their name in the toolbar is enough.
    setShowPersonFilter(navFilter.personIds.length > 0 && !lines)
    setFilter(navFilter.status ?? 'all')
    setPage(1)
    setSelected(new Set())
  }, [navFilter])

  // Direct image open from external navigation (e.g. "Open in Images" from Clusters)
  const [pendingOpenImageId, setPendingOpenImageId] = useState<number | null>(null)
  const prevOpenKey  = useRef<number | null>(null)
  const isDragging   = useRef(false)
  const dragAction   = useRef<'add' | 'remove'>('add')
  const pressTimer   = useRef<ReturnType<typeof setTimeout> | null>(null)
  const wasLongPress = useRef(false)
  useEffect(() => {
    if (!openImageTarget || openImageTarget.key === prevOpenKey.current) return
    prevOpenKey.current = openImageTarget.key
    // Apply person filter so the image shows in context with navigation
    if (openImageTarget.personIds.length > 0) {
      setIncludePersonIds(new Set(openImageTarget.personIds))
      setExcludePersonIds(new Set())
      setIncludeMode('or')
      setShowPersonFilter(true)
      setFilter('all')
      setSelected(new Set())
    }
    // Always start the search from the first page — the walk below only goes
    // forward, so beginning mid-way could step straight past the target.
    setPage(1)
    setPendingOpenImageId(openImageTarget.imageId)
    onImageTargetConsumed?.()
  }, [openImageTarget?.key]) // eslint-disable-line

  useEffect(() => {
    const stop = () => {
      isDragging.current = false
      if (pressTimer.current) { clearTimeout(pressTimer.current); pressTimer.current = null }
    }
    window.addEventListener('mouseup', stop)
    return () => window.removeEventListener('mouseup', stop)
  }, [])

  const [exportingZip, setExportingZip] = useState(false)
  const [exportingSelected, setExportingSelected] = useState(false)

  const { nameOrder } = useSettings()
  const look = useArrangement(), can = useAbilities()
  const [ownViewMode, setViewMode] = useState(() => (localStorage.getItem('img_view_mode') as ViewMode | null) ?? 'grid')
  // The list is one of files.
  const viewMode = can.files ? ownViewMode : 'grid'
  const [pageSize, setPageSize] = useState<number>(() =>
    Number(localStorage.getItem('img_page_size')) || 50
  )
  const [sort, setSort] = useState<SortOrder>(() =>
    (localStorage.getItem('img_sort') as SortOrder) ?? 'id_desc'
  )

  const { data: clusters = [] } = useQuery<Cluster[]>({
    queryKey: ['clusters'],
    queryFn: api.cluster.list,
    staleTime: 30_000,
  })
  const namedClusters = clusters.filter(c => c.label !== -1 && c.person_id != null && c.person_name != null)

  const incArr = [...includePersonIds].sort()
  const excArr = [...excludePersonIds].sort()

  const { data, isLoading, isFetching } = useQuery({
    queryKey: ['images', page, pageSize, filter, search, sort, includeMode, incArr, excArr],
    queryFn: () => api.images.list(page, pageSize, filter, search, sort, incArr, excArr, includeMode),
    staleTime: 10_000,
    placeholderData: prev => prev,
  })

  const { data: imagesWithEventsRaw = [] } = useQuery({
    queryKey: ['images-with-events'],
    queryFn: () => api.images.withEvents(),
    staleTime: 30_000,
  })
  const imagesWithEvents = new Set(imagesWithEventsRaw)

  function invalidate() {
    qc.invalidateQueries({ queryKey: ['images'] })
    qc.invalidateQueries({ queryKey: ['clusters'] })
    qc.invalidateQueries({ queryKey: ['connections'] })
    qc.invalidateQueries({ queryKey: ['library-roots'] })
  }

  // "Recheck": run the background missing-files check now and refresh once
  // it reports done. Shares the status key with ProjectSwitcher's watcher.
  const [rechecking, setRechecking] = useState(false)
  const { data: recheckStatus } = useQuery({
    queryKey: ['maintenance-status'],
    queryFn: api.scan.maintenanceStatus,
    enabled: rechecking,
    refetchInterval: 800,
  })
  useEffect(() => {
    if (rechecking && recheckStatus && !recheckStatus.running) {
      setRechecking(false)
      invalidate()
    }
  }, [rechecking, recheckStatus]) // eslint-disable-line

  async function recheckMissing() {
    if (rechecking) return
    const { started } = await api.scan.runMaintenance()
    if (started) {
      await qc.invalidateQueries({ queryKey: ['maintenance-status'] })
      setRechecking(true)
    }
  }

  // Photos the face scan has not looked at. The scan may also have been started on the Scan page.
  const [scanning, setScanning] = useState(false)
  const [scanError, setScanError] = useState<string | null>(null)
  const { data: scanStatus } = useQuery({
    queryKey: ['scan-status'],
    queryFn: api.scan.status,
    enabled: can.files && filter === 'pending',
    refetchInterval: 1_000,
  })
  useEffect(() => {
    if (!scanStatus) return
    if (scanStatus.running) setScanning(true)
    else if (scanning) {
      setScanning(false)
      invalidate()
      qc.invalidateQueries({ queryKey: ['stats'] })
      qc.invalidateQueries({ queryKey: ['scan-pending'] })
    }
  }, [scanning, scanStatus]) // eslint-disable-line

  async function scanPending() {
    setScanError(null)
    try {
      await api.scan.startPending()
      await qc.invalidateQueries({ queryKey: ['scan-status'] })
      setScanning(true)
    } catch (e) {
      setScanError(String((e as Error).message))
    }
  }

  const [removingMissing, setRemovingMissing] = useState(false)
  async function removeAllMissing() {
    if (removingMissing) return
    const rows = await api.scan.missingImages(search, incArr, excArr, includeMode)
    // Some files are back since the last check, or their folder is away.
    const outdated = rows.length !== data?.missing_count
    if (!rows.length) return recheckMissing()
    if (!confirm(t('images.removeMissingConfirm', { n: rows.length }))) return
    setRemovingMissing(true)
    try {
      await api.images.bulkDelete(rows.map(r => r.id))
      setSelected(new Set())
      invalidate()
      if (outdated) recheckMissing()
    } catch (e) {
      can.report(t('images.deleteFailed', { e: String(e) }))
    } finally {
      setRemovingMissing(false)
    }
  }

  async function deleteSingle(id: number) {
    try {
      await api.images.delete(id)
      setSelected(prev => { const n = new Set(prev); n.delete(id); return n })
      invalidate()
    } catch (e) {
      can.report(t('images.deleteFailed', { e: String(e) }))
    }
  }

  async function deleteSelected() {
    if (!selected.size || bulkDeleting) return
    const n = selected.size
    if (!confirm(t(can.files ? 'images.deleteConfirm' : 'images.deleteFromTree', { n }))) return
    setBulkDeleting(true)
    try {
      await api.images.bulkDelete([...selected])
      setSelected(new Set())
      invalidate()
    } catch (e) {
      can.report(t('images.deleteFailed', { e: String(e) }))
    } finally {
      setBulkDeleting(false)
    }
  }

  async function markSelectedPrivate(isPrivate: boolean) {
    if (!selected.size || bulkPrivacying) return
    setBulkPrivacying(true)
    try {
      await Promise.all([...selected].map(id => api.images.togglePrivacy(id, isPrivate)))
      invalidate()
    } finally {
      setBulkPrivacying(false)
    }
  }

  async function togglePrivacySingle(id: number, isPrivate: boolean) {
    await api.images.togglePrivacy(id, isPrivate)
    qc.invalidateQueries({ queryKey: ['image-detail', id] })     // the open photo shows it too
    invalidate()
  }

  function toggleItem(id: number) {
    setSelected(prev => {
      const n = new Set(prev)
      n.has(id) ? n.delete(id) : n.add(id)
      return n
    })
  }

  function togglePageAll() {
    const ids = (data?.items ?? []).map(i => i.id)
    const allSel = ids.length > 0 && ids.every(id => selected.has(id))
    setSelected(prev => {
      const n = new Set(prev)
      if (allSel) ids.forEach(id => n.delete(id))
      else ids.forEach(id => n.add(id))
      return n
    })
  }

  async function exportZip() {
    if (exportingZip || total === 0) return
    // Native download — the browser streams to disk and owns the progress UI.
    downloadViaBrowser(api.images.exportUrl(filter, search, sort, incArr, excArr, includeMode))
  }

  async function exportSelected() {
    if (exportingSelected || selected.size === 0) return
    setExportingSelected(true)
    const controller = new AbortController()
    onExportStart?.(() => controller.abort())
    try {
      const blob = await api.images.exportSelectedZip([...selected], controller.signal)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url; a.download = `images_selected_${selected.size}.zip`; a.click()
      URL.revokeObjectURL(url)
      onExportEnd?.()
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') onExportEnd?.()
      else onExportEnd?.(String(e))
    } finally {
      setExportingSelected(false)
    }
  }

  function changeFilter(f: FilterType) { setFilter(f); setPage(1); setSelected(new Set()) }
  function changeSearch(s: string)     { setSearch(s);  setPage(1); setSelected(new Set()) }

  function changeSort(s: SortOrder) {
    setSort(s); setPage(1)
    localStorage.setItem('img_sort', s)
  }
  function changeViewMode(m: ViewMode) {
    setViewMode(m)
    localStorage.setItem('img_view_mode', m)
  }
  function changePageSize(s: number) {
    setPageSize(s); setPage(1)
    localStorage.setItem('img_page_size', String(s))
  }

  function cyclePerson(personId: number) {
    const isInc = includePersonIds.has(personId)
    const isExc = excludePersonIds.has(personId)
    if (!isInc && !isExc) {
      setIncludePersonIds(prev => new Set([...prev, personId]))
    } else if (isInc) {
      setIncludePersonIds(prev => { const n = new Set(prev); n.delete(personId); return n })
      setExcludePersonIds(prev => new Set([...prev, personId]))
    } else {
      setExcludePersonIds(prev => { const n = new Set(prev); n.delete(personId); return n })
    }
    setPage(1)
    setSelected(new Set())
  }

  function clearPersonFilter() {
    setIncludePersonIds(new Set())
    setExcludePersonIds(new Set())
    setIncludeMode('or')
    setPage(1)
  }

  const activePersonFilters = includePersonIds.size + excludePersonIds.size
  const counts = data?.status_counts
  const total = data?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const pageItems = data?.items ?? []

  // In Album the photo stands beside the list, which may change meanwhile: the page stays with its
  // photo, and closes when the photo is no longer in the list.
  const beside = look === 'album'
  const openId = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (!beside || previewIdx === null) return
    const at = pageItems.findIndex(i => i.id === openId.current)
    if (at !== previewIdx) setPreviewIdx(at < 0 ? null : at)
  }, [pageItems]) // eslint-disable-line
  useEffect(() => { openId.current = previewIdx === null ? undefined : pageItems[previewIdx]?.id }, [previewIdx]) // eslint-disable-line
  const allPageSelected = pageItems.length > 0 && pageItems.every(i => selected.has(i.id))

  const dateLocale = useDateLocale()
  const gallery = useMemo(() => pageItems.map(img => {
    const { width, height } = parseMeta(img.meta_json)
    return {
      id: img.id, img, ratio: width && height ? width / height : undefined,
      label: [img.date && formatPartialDate(img.date, dateLocale, 'short'), can.files && img.filename].filter(Boolean).join(', ') || t('images.noDate'),
      stand: img.missing || img.unavailable ? <MissingThumb unavailable={img.unavailable} /> : undefined,
    }
  }), [data, dateLocale, can.files]) // eslint-disable-line react-hooks/exhaustive-deps

  // Once filtered images load, find the pending image and open it in the preview modal.
  // If it is not on this page, walk forward until it is: an unfiltered library
  // paginates, so a target arriving from elsewhere (e.g. an assistant link) is
  // usually several pages in, and stopping here would just show the gallery.
  useEffect(() => {
    if (pendingOpenImageId === null || isFetching || !pageItems.length) return
    const idx = pageItems.findIndex(img => img.id === pendingOpenImageId)
    if (idx >= 0) {
      if (openImageTarget?.select) {
        setSelected(new Set([pendingOpenImageId]))
        requestAnimationFrame(() => document.querySelector(`[data-photo="${idx}"]`)?.scrollIntoView({ block: 'center' }))
      } else setPreviewIdx(idx)
      setPendingOpenImageId(null)
      return
    }
    if (page < totalPages) setPage(p => p + 1)
    else setPendingOpenImageId(null)   // not in the current filter — give up quietly
  }, [pageItems, pendingOpenImageId, isFetching, page, totalPages])

  function handleDragMouseDown(id: number) {
    return (e: React.MouseEvent) => {
      if (e.button !== 0 || !can.edit) return
      e.preventDefault()
      wasLongPress.current = false
      pressTimer.current = setTimeout(() => {
        pressTimer.current = null
        wasLongPress.current = true
        isDragging.current = true
        const adding = !selected.has(id)
        dragAction.current = adding ? 'add' : 'remove'
        setSelected(prev => {
          const next = new Set(prev)
          if (adding) next.add(id); else next.delete(id)
          return next
        })
      }, 280)
    }
  }

  function handleDragMouseEnter(id: number) {
    if (!isDragging.current) return
    setSelected(prev => {
      const next = new Set(prev)
      if (dragAction.current === 'add') next.add(id); else next.delete(id)
      return next
    })
  }

  function dragPreview(fn: () => void): () => void {
    return () => {
      if (wasLongPress.current) { wasLongPress.current = false; return }
      fn()
    }
  }

  const filterTabs: { key: FilterType; label: string; count: number | undefined; amber?: boolean }[] = [
    { key: 'all',     label: t('images.filterAll'),      count: counts ? counts.done + counts.no_face + counts.error + counts.pending : undefined },
    { key: 'done',    label: t('images.filterHasFaces'), count: counts?.done },
    { key: 'no_face', label: t('images.filterNoFace'),   count: counts?.no_face },
    { key: 'error',   label: t('images.filterError'),    count: counts?.error },
    { key: 'pending', label: t('images.filterPending'),  count: counts?.pending },
    { key: 'private', label: t('images.filterPrivate'),  count: data?.private_count, amber: true },
    // Only offered while there is something in it (or it is the open filter).
    ...((data?.missing_count ?? 0) > 0 || filter === 'missing'
      ? [{ key: 'missing' as FilterType, label: t('images.filterMissing'), count: data?.missing_count, amber: true }]
      : []),
  ]

  // It stands with the page numbers, so that the tools fit in one row.
  const pageSizes = (
    <Select value={pageSize} onChange={e => changePageSize(Number(e.target.value))} aria-label={t('ui.pageSize')}>
      {[50, 100, 200].map(n => <option key={n} value={n}>{t('images.perPage', { n })}</option>)}
    </Select>
  )

  return (
    <div className={`space-y-4 ${selected.size > 0 ? 'pb-20' : ''}`}>
      <PageHeader
        title={title ?? t('tab.images')}
        meta={counts && total.toLocaleString()}
        primary={can.addPhotos && <Button variant="primary" icon="plus" onClick={can.addPhotos}>{t('images.add')}</Button>}
        actions={can.transfer && total > 0 && (
          <Button icon="download" onClick={exportZip} busy={exportingZip} title={t('images.exportTitle', { n: total.toLocaleString() })}>
            {exportingZip ? t('images.buildingZip') : t('images.exportN', { n: total.toLocaleString() })}
          </Button>
        )}
      />

      <Toolbar label={t('ui.filters')} end={<>
        {isFetching && !isLoading && <span className="text-xs text-soft">{t('images.refreshing')}</span>}
        {namedClusters.length > 0 && (
          <Button icon="people" active={showPersonFilter || activePersonFilters > 0} onClick={() => setShowPersonFilter(s => !s)}>
            {t('images.filterByPerson')}{activePersonFilters > 0 && ` (${activePersonFilters})`}
          </Button>
        )}
        <Select value={sort} onChange={e => changeSort(e.target.value as SortOrder)} aria-label={t('ui.sort')}>
          <option value="id_desc">{t(can.files ? 'images.sortRecentScanned' : 'images.sortRecentAdded')}</option>
          <option value="exif_date_desc">{t('images.sortNewestFirst')}</option>
          <option value="exif_date_asc">{t('images.sortOldestFirst')}</option>
          {can.files && <option value="filename_asc">{t('images.sortFilename')}</option>}
        </Select>
        {can.files && <Segmented<ViewMode> label={t('ui.view')} value={viewMode} onChange={changeViewMode}
          options={[{ value: 'grid', label: t('images.gridView'), icon: 'grid' }, { value: 'list', label: t('images.listView'), icon: 'list' }]} />}
        {can.files && <SearchField label={t('images.searchPlaceholder')} value={search} onChange={changeSearch} className={look === 'base' ? 'w-52' : 'w-36 min-[1500px]:w-56'} />}
      </>}>
        {lines && [...includePersonIds].map(id => {
          const person = lines.personOf(id)
          return person && (
            <Button key={id} active iconEnd="close" title={t('images.clickToRemoveFilter')} onClick={() => { setIncludePersonIds(prev => new Set([...prev].filter(p => p !== id))); setPage(1); setSelected(new Set()) }}>
              {displayPersonName(person, nameOrder)}
            </Button>
          )
        })}
        {can.files && <Segmented<FilterType> label={t('ui.filters')} variant="plain" value={filter} onChange={changeFilter}
          options={filterTabs.map(f => ({ value: f.key, label: f.label, count: f.count, tone: f.amber ? 'warning' : undefined, icon: f.key === 'private' ? 'lock' : f.amber ? 'photo-off' : undefined, withText: true }))} />}
      </Toolbar>

      {/* Person filter panel */}
      {showPersonFilter && namedClusters.length > 0 && (
        <div className="photo-people bg-sheet border border-line rounded-xl p-3 space-y-2.5">
          {/* Top row: instruction + AND/OR toggle + clear */}
          <div className="flex items-center gap-3 flex-wrap">
            <p className="text-xs text-soft flex-1 min-w-0">
              {t('images.personFilterHintOnce')} <span className="text-green-400">{t('images.personFilterHintInclude')}</span>, {t('images.personFilterHintAgain')} <span className="text-red-400">{t('images.personFilterHintExclude')}</span>{t('images.personFilterHintSuffix')}
            </p>
            {namedClusters.length > 6 && (
              <SearchField label={t('images.searchByName')} value={personFilterSearch} onChange={setPersonFilterSearch} className="w-48" />
            )}

            {/* AND / OR toggle — only shown when persons are included */}
            {includePersonIds.size > 1 && (
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-xs text-soft">{t('images.includedMatch')}</span>
                <Segmented<'or' | 'and'> label={t('images.includedMatch')} value={includeMode} onChange={m => { setIncludeMode(m); setPage(1) }}
                  options={[
                    { value: 'or', label: t('images.matchAny'), title: t('images.matchAnyTitle') },
                    { value: 'and', label: t('images.matchAll'), title: t('images.matchAllTitle') },
                  ]} />
              </div>
            )}

            {activePersonFilters > 0 && (
              <Button variant="quiet" onClick={clearPersonFilter}>{t('images.clearAll')}</Button>
            )}
          </div>

          {/* Person chips */}
          <div className="flex flex-wrap gap-1.5">
            {namedClusters.filter(c =>
              !personFilterSearch || (c.person_name ?? '').toLowerCase().includes(personFilterSearch.toLowerCase())
            ).map(c => {
              const pid = c.person_id!
              const isInc = includePersonIds.has(pid)
              const isExc = excludePersonIds.has(pid)
              return (
                <button
                  key={pid}
                  onClick={() => cyclePerson(pid)}
                  title={isInc ? t('images.clickToExclude') : isExc ? t('images.clickToRemoveFilter') : t('images.clickToInclude')}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-all ${
                    isInc ? 'bg-green-900/40 border-green-700/60 text-green-300' :
                    isExc ? 'bg-red-900/40 border-red-700/60 text-red-300' :
                    'bg-zinc-800 border-zinc-700 text-zinc-400 hover:border-zinc-500 hover:text-zinc-200'
                  }`}
                >
                  {c.preview_face_ids[0] != null && (
                    <img src={api.faceThumbnailUrl(c.preview_face_ids[0], 32)} className="w-4 h-4 rounded-full object-cover" alt="" />
                  )}
                  {isInc && <Icon name="check" className="w-3 h-3" />}
                  {isExc && <Icon name="close" className="w-3 h-3" />}
                  {c.person ? displayPersonName(c.person, nameOrder) : c.person_name}
                </button>
              )
            })}
          </div>

          {/* Active filter hint */}
          {includePersonIds.size > 0 && (
            <p className="text-xs text-soft">
              {includeMode === 'and' && includePersonIds.size > 1
                ? t('images.showImagesAll', { n: includePersonIds.size })
                : t('images.showImagesAny')}
            </p>
          )}
        </div>
      )}

      {/* Missing photos: what it means and what to do */}
      {filter === 'missing' && (
        <div className="flex items-start gap-3 px-4 py-3 rounded-xl bg-zinc-900 border border-amber-900/60 text-sm text-zinc-300">
          <Icon name="photo-off" className="w-4 h-4 mt-0.5 text-amber-400" />
          <p className="flex-1">{t('images.missingHint')}</p>
          <div className="flex items-center gap-2 shrink-0">
            <Button icon="refresh" onClick={recheckMissing} busy={rechecking}>{rechecking ? t('images.rechecking') : t('images.recheck')}</Button>
            <Button variant="danger" onClick={removeAllMissing} busy={removingMissing} disabled={!data?.missing_count}>
              {t('images.removeAllMissing', { n: (data?.missing_count ?? 0).toLocaleString() })}
            </Button>
          </div>
        </div>
      )}

      {filter === 'pending' && (scanning || !!counts?.pending) && (
        <div className="flex flex-wrap items-center gap-3 px-4 py-3 rounded-xl bg-sheet border border-line text-sm text-ink">
          <div className="flex-1 min-w-52">
            <p>{t('images.pendingHint')}</p>
            {!scanning && !!scanStatus?.not_found && <p className="mt-1 text-soft">{t('images.pendingNotFound', { n: scanStatus.not_found.toLocaleString() })}</p>}
            {!scanning && scanStatus?.error && <p role="alert" className="mt-1 text-red-400">{t('scan.failed', { error: scanStatus.error })}</p>}
            {scanError && <p role="alert" className="mt-1 text-red-400">{scanError}</p>}
          </div>
          <Button size="md" variant="primary" icon="faces" onClick={scanPending} busy={scanning}>
            {scanning ? t('images.pendingScanning', { n: scanStatus?.processed ?? 0, total: scanStatus?.total ?? 0 }) : t('images.pendingScan')}
          </Button>
        </div>
      )}

      {/* Content */}
      {isLoading ? <SkeletonList label={t('images.loading')} shape={viewMode === 'grid' ? 'photos' : 'rows'} count={12} />
      : pageItems.length === 0 ? (
        <EmptyState icon="photo" title={search.trim() ? t('images.noMatchSearch', { q: search }) : t(filter === 'pending' && counts?.pending === 0 && !activePersonFilters ? 'images.pendingNone' : 'images.noMatchFilter')} />
      ) : viewMode === 'list' ? (
        <div className="bg-sheet border border-line rounded-xl overflow-hidden">
          {/* List header */}
          <div className="flex items-center gap-3 px-4 py-2.5 border-b border-line text-xs text-soft font-medium">
            <Checkbox hideLabel label={t('ui.selectAll')} checked={allPageSelected} mixed={!allPageSelected && pageItems.some(i => selected.has(i.id))} onChange={togglePageAll} />
            <span className="w-24 shrink-0" />
            <span className="flex-1">{t('images.headerFile')}</span>
            <span className="w-24 text-center shrink-0">{t('images.headerStatus')}</span>
            <span className="w-14 text-right shrink-0">{t('images.headerFaces')}</span>
            <span className="w-8 shrink-0" />
          </div>

            <div className="divide-y divide-zinc-800/70">
              {pageItems.map((img, i) => (
                <ImageRow
                  key={img.id}
                  img={img}
                  selected={selected.has(img.id)}
                  hasEvent={imagesWithEvents.has(img.id)}
                  onToggle={() => toggleItem(img.id)}
                  onDelete={() => deleteSingle(img.id)}
                  onPreview={dragPreview(() => setPreviewIdx(i))}
                  onDragMouseDown={handleDragMouseDown(img.id)}
                  onDragMouseEnter={() => handleDragMouseEnter(img.id)}
                  onTogglePrivacy={togglePrivacySingle}
                />
              ))}
            </div>
        </div>
      ) : (
        <PhotoGrid
          label={t('tab.images')}
          photos={gallery}
          selected={selected}
          openId={beside && previewIdx !== null ? pageItems[previewIdx]?.id : undefined}
          onOpen={i => dragPreview(() => setPreviewIdx(i))()}
          photoProps={p => ({ onMouseDown: handleDragMouseDown(p.id), onMouseEnter: () => handleDragMouseEnter(p.id) })}
          caption={look === 'album' ? p => p.img.date && formatPartialDate(p.img.date, dateLocale, 'short') : lines ? p => {
            const shown = unitedLines(lines.of, p.img.person_ids)
            return <>
              <LineBand lines={shown} />
              <span className="mt-1 flex items-baseline justify-between gap-2 text-xs text-soft">
                <span className="truncate">{p.img.date ? formatPartialDate(p.img.date, dateLocale, 'short') : t('images.noDate')}</span>
                <LineLetters lines={shown} className="shrink-0" />
              </span>
            </>
          } : undefined}
          overlay={p => (
            <PhotoMarks img={p.img} canEdit={can.edit} showName={can.files} selected={selected.has(p.id)} selecting={selected.size > 0} hasEvent={imagesWithEvents.has(p.id)}
              onToggle={() => toggleItem(p.id)} onDelete={() => deleteSingle(p.id)} onTogglePrivacy={togglePrivacySingle} />
          )}
        />
      )}

      {/* Pagination */}
      {(totalPages > 1 || total > 50) && (
        <div className="flex items-center justify-between gap-3">
          {pageSizes}
          <span className="text-xs text-soft tabular-nums">
            {t('images.pageRange', {
              from: ((page - 1) * pageSize + 1).toLocaleString(),
              to: Math.min(page * pageSize, total).toLocaleString(),
              total: total.toLocaleString(),
            })}
          </span>
          <div className="flex items-center gap-1">
            <IconButton icon="first" label={t('ui.firstPage')} onClick={() => setPage(1)} disabled={page === 1} />
            <IconButton icon="chevron-left" label={t('ui.previousPage')} onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1} />
            <span className="px-2 text-sm text-soft tabular-nums">{page} / {totalPages}</span>
            <IconButton icon="chevron-right" label={t('ui.nextPage')} onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages} />
            <IconButton icon="last" label={t('ui.lastPage')} onClick={() => setPage(totalPages)} disabled={page === totalPages} />
          </div>
        </div>
      )}

      {/* Floating bulk toolbar */}
      {selected.size > 0 && (() => {
        const selItems = pageItems.filter(i => selected.has(i.id))
        const allPrivate = selItems.length > 0 && selItems.every(i => i.is_private)
        return (
        <SelectionBar count={t('images.selected', { n: selected.size })}>
          <Button icon="calendar" onClick={() => setShowAttachModal(true)} disabled={bulkDeleting || exportingSelected}>{t('images.addToEvent')}</Button>
          <Button icon="edit" onClick={() => setDating(true)} disabled={bulkDeleting || exportingSelected}>{t('photoDate.set')}</Button>
          {can.transfer && <Button variant="primary" icon="download" onClick={exportSelected} busy={exportingSelected} disabled={bulkDeleting}>
            {exportingSelected ? t('images.buildingZip') : t('images.exportN', { n: selected.size })}
          </Button>}
          {can.privacy && <Button icon={allPrivate ? 'lock-open' : 'lock'} onClick={() => markSelectedPrivate(!allPrivate)} busy={bulkPrivacying} disabled={bulkDeleting || exportingSelected}>
            {bulkPrivacying ? t('images.saving') : allPrivate ? t('images.makePublic') : t('images.makePrivate')}
          </Button>}
          {can.share && <can.share kind="images" ids={[...selected]} />}
          <Button variant="danger" icon="trash" onClick={deleteSelected} busy={bulkDeleting} disabled={exportingSelected || bulkPrivacying}>
            {bulkDeleting ? t('images.deleting') : t('images.deleteN', { n: selected.size })}
          </Button>
          <Button variant="quiet" onClick={() => setSelected(new Set())}>{t('images.clearSelection')}</Button>
        </SelectionBar>
        )
      })()}

      {dating && <PhotoDatesDialog ids={[...selected]} onClose={() => setDating(false)} onDone={() => { setDating(false); setSelected(new Set()) }} />}

      {showAttachModal && (
        <AttachToEventModal
          imageIds={[...selected]}
          onClose={() => setShowAttachModal(false)}
          onDone={() => { setShowAttachModal(false); setSelected(new Set()) }}
        />
      )}

      {previewIdx !== null && (
        <ImagePreviewModal
          imageIds={pageItems.map(img => img.id)}
          startIdx={previewIdx}
          onClose={() => setPreviewIdx(null)}
          onNavToCluster={onNavToCluster}
          onNavToEvent={onNavToEvent}
          onTogglePrivacy={can.privacy ? togglePrivacySingle : undefined}
          onIndex={beside ? setPreviewIdx : undefined}
        />
      )}

    </div>
  )
}

// ── On a photograph ─────────────────────────────────────────────────────

/** Stands in for the thumbnail of a photo whose file is not on disk right now,
 *  or whose whole folder is not available on this computer. */
function MissingThumb({ compact = false, unavailable = false }: { compact?: boolean; unavailable?: boolean }) {
  const t = useT()
  return (
    <div className="w-full h-full flex flex-col items-center justify-center gap-1 text-amber-300">
      <svg className={compact ? 'w-4 h-4' : 'w-6 h-6'} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909M3 3l18 18" />
      </svg>
      {!compact && <span className="text-xs font-medium">{unavailable ? t('images.unavailable') : t('images.missing')}</span>}
    </div>
  )
}

/** What lies on a photograph of the gallery: its marks, and the controls that come with the pointer. */
function PhotoMarks({ img, canEdit, showName, selected, selecting, hasEvent, onToggle, onDelete, onTogglePrivacy }: {
  img: ImageItem
  canEdit: boolean
  showName: boolean
  selected: boolean
  selecting: boolean
  hasEvent: boolean
  onToggle: () => void
  onDelete: () => void
  onTogglePrivacy: (id: number, isPrivate: boolean) => void
}) {
  const t = useT()
  const quiet = (e: React.MouseEvent) => e.stopPropagation()        // a press here starts no drag
  const plate = 'on-photo pointer-events-auto bg-black/70 rounded-md'
  return (
    <div className="absolute inset-0 pointer-events-none">
      {canEdit && <span onMouseDown={quiet} className={`absolute top-1.5 left-1.5 flex p-1 ${plate} ${selecting ? '' : 'photo-on-hover'}`}>
        <Checkbox hideLabel label={t('ui.select')} checked={selected} onChange={onToggle} />
      </span>}
      <span className="absolute top-1.5 right-1.5 flex gap-1">
        {hasEvent && <span className={`${plate} p-1`} title={t('images.linkedToEvent')}><Icon name="calendar" className="w-3.5 h-3.5" /></span>}
        {img.scan_status === 'error' && <span className={`${plate} p-1 text-red-300`} title={img.error_msg ?? t('images.statusError')}><Icon name="warning" className="w-3.5 h-3.5" /></span>}
        {img.is_private && (
          <button type="button" onMouseDown={quiet} onClick={() => onTogglePrivacy(img.id, false)} title={t('images.privacyOn')}
            className={`${plate} flex items-center gap-1 px-1.5 text-xs font-medium text-amber-300 hover:text-amber-200`}>
            <Icon name="lock" className="w-3 h-3" />{t('images.private')}
          </button>
        )}
      </span>
      <span className={`absolute bottom-1.5 inset-x-1.5 flex items-end justify-between gap-2 photo-on-hover`}>
        {showName ? <span className={`${plate} min-w-0 px-1.5 py-0.5 text-xs truncate`}>{img.filename}</span> : <span />}
        {canEdit && showName && <span onMouseDown={quiet} className={plate}><IconButton icon="trash" label={t('images.removeFromDb')} onClick={onDelete} /></span>}
      </span>
    </div>
  )
}

// ── ImageRow (list view) ──────────────────────────────────────────────────────

function ImageRow({
  img,
  selected,
  hasEvent,
  onToggle,
  onDelete,
  onPreview,
  onDragMouseDown,
  onDragMouseEnter,
  onTogglePrivacy,
}: {
  img: ImageItem
  selected: boolean
  hasEvent: boolean
  onToggle: () => void
  onDelete: () => void
  onPreview: () => void
  onDragMouseDown: (e: React.MouseEvent) => void
  onDragMouseEnter: () => void
  onTogglePrivacy: (id: number, isPrivate: boolean) => void
}) {
  const t = useT()
  const dateLocale = useDateLocale()

  return (
    <div
      className={`flex items-center gap-3 px-4 py-2 group transition-colors ${
        selected ? 'bg-brand-900/30' : 'hover:bg-zinc-800/40'
      }`}
      onMouseDown={onDragMouseDown}
      onMouseEnter={onDragMouseEnter}
    >
      <input
        type="checkbox"
        checked={selected}
        onChange={onToggle}
        onClick={e => e.stopPropagation()}
        onMouseDown={e => e.stopPropagation()}
        className="ui-check w-4 h-4 rounded accent-brand-400 shrink-0"
      />

      {/* Thumbnail */}
      <button
        onClick={onPreview}
        className="w-24 h-16 rounded-lg overflow-hidden bg-zinc-800 shrink-0 hover:ring-2 hover:ring-brand-400 transition-all focus:outline-none focus:ring-2 focus:ring-brand-400"
        title={t('images.clickToPreview')}
      >
        {img.missing || img.unavailable ? <MissingThumb compact unavailable={img.unavailable} /> : (
          <img
            src={api.imageViewUrl(img.id, 160)}
            alt=""
            loading="lazy"
            className="w-full h-full object-cover"
          />
        )}
      </button>

      {/* Filename + folder + date */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <p className="text-sm font-medium text-zinc-200 truncate" title={img.path}>
            {img.filename}
          </p>
          {hasEvent && (
            <Tag icon="calendar" title={t('images.linkedToEvent')} className="shrink-0">{t('images.event')}</Tag>
          )}
          {img.is_private && (
            <span className="shrink-0 inline-flex" onMouseDown={e => e.stopPropagation()}>
              <Tag tone="warning" icon="lock" title={t('images.privacyOn')} onClick={() => onTogglePrivacy(img.id, false)}>{t('images.private')}</Tag>
            </span>
          )}
        </div>
        <p className="text-xs text-zinc-600 truncate" title={img.folder}>
          {img.folder}
        </p>
        {img.date && (
          <p className="text-xs text-zinc-500 tabular-nums">
            {[formatPartialDate(img.date, dateLocale, 'short'), photoTime(img.date, dateLocale)].filter(Boolean).join(' ')}
          </p>
        )}
        {img.error_msg && (
          <p className="text-xs text-red-400 truncate mt-0.5" title={img.error_msg}>
            {img.error_msg}
          </p>
        )}
      </div>

      {/* Status badge */}
      <div className="w-24 flex justify-center shrink-0">
        <Tag tone={STATUS_TONE[img.scan_status]}>{t(STATUS_KEY[img.scan_status] ?? img.scan_status)}</Tag>
      </div>

      {/* Face count */}
      <div className="w-14 text-right shrink-0">
        {img.face_count > 0 && (
          <span className="text-sm tabular-nums text-zinc-400">{img.face_count}</span>
        )}
      </div>

      {/* Delete */}
      <div className="w-8 flex justify-center shrink-0">
        <span onMouseDown={e => e.stopPropagation()} className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
          <IconButton icon="trash" label={t('images.removeFromDb')} onClick={onDelete} />
        </span>
      </div>
    </div>
  )
}

// ── AttachToEventModal ────────────────────────────────────────────────────────

interface ParticipantCandidate {
  person_id: number
  person_name: string | null
  face_id: number | null
  manual: boolean
}

function AttachToEventModal({ imageIds, onClose, onDone }: {
  imageIds: number[]
  onClose: () => void
  onDone: () => void
}) {
  const qc = useQueryClient()
  const t = useT()
  const dateLocale = useDateLocale()
  const { nameOrder } = useSettings()
  const nameOf = useNameOf()
  const [search, setSearch] = useState('')
  const [selectedEventId, setSelectedEventId] = useState<number | null>(null)
  const [attaching, setAttaching] = useState(false)
  const [step, setStep] = useState<'select' | 'persons' | 'success'>('select')
  const [attachedCount, setAttachedCount] = useState(0)
  const [participants, setParticipants] = useState<ParticipantCandidate[]>([])
  const [includedPersonIds, setIncludedPersonIds] = useState<Set<number>>(new Set())
  const [primaryPersonIds, setPrimaryPersonIds] = useState<Set<number>>(new Set())
  const [showCreate, setShowCreate] = useState(false)
  const [showPersonSearch, setShowPersonSearch] = useState(false)
  const [personSearchQ, setPersonSearchQ] = useState('')

  const { data: events = [], refetch: refetchEvents } = useQuery<PersonEvent[]>({
    queryKey: ['events-all'],
    queryFn: () => api.events.list(false),
    staleTime: 10_000,
  })

  const { data: allPersons = [] } = useQuery<PersonFull[]>({
    queryKey: ['persons'],
    queryFn: api.persons.list,
    staleTime: 60_000,
  })

  const filtered = events.filter(ev => {
    const q = search.toLowerCase()
    if (!q) return true
    const typeLabel = EVENT_TYPE_OPTIONS.find(o => o.value === ev.event_type)?.label ?? ''
    return plainMentions(ev.title ?? '').toLowerCase().includes(q)
      || typeLabel.toLowerCase().includes(q)
      || (ev.place ?? '').toLowerCase().includes(q)
  })

  const selectedEvent = events.find(e => e.id === selectedEventId)

  async function handleAttach() {
    if (!selectedEventId || attaching) return
    setAttaching(true)

    // 1. Attach images
    let count = 0
    for (const imgId of imageIds) {
      try { await api.events.addImage(selectedEventId, imgId); count++ } catch { /* skip dupes */ }
    }
    setAttachedCount(count)
    qc.invalidateQueries({ queryKey: ['events'] })
    qc.invalidateQueries({ queryKey: ['images-with-events'] })

    // 2. Discover persons in these images not already in the event
    const existingPersonIds = new Set(selectedEvent?.persons.map(ep => ep.person_id) ?? [])
    const personMap = new Map<number, ImagePerson>()
    await Promise.all(imageIds.map(async imgId => {
      try {
        const persons = await api.images.persons(imgId)
        for (const p of persons) {
          if (!existingPersonIds.has(p.person_id) && !personMap.has(p.person_id)) {
            personMap.set(p.person_id, p)
          }
        }
      } catch { /* ignore */ }
    }))

    setAttaching(false)
    const candidates: ParticipantCandidate[] = [...personMap.values()].map(p => ({
      person_id: p.person_id, person_name: p.person_name, face_id: p.face_id, manual: false,
    }))
    if (candidates.length > 0) {
      setParticipants(candidates)
      setIncludedPersonIds(new Set(candidates.map(p => p.person_id)))
      setPrimaryPersonIds(new Set())
      setStep('persons')
    } else {
      setStep('success')
      setTimeout(onDone, 1400)
    }
  }

  async function handleConfirmPersons() {
    if (!selectedEventId) return
    setAttaching(true)
    for (const pid of includedPersonIds) {
      const role = primaryPersonIds.has(pid) ? 'primary' : 'participant'
      try { await api.events.addPerson(selectedEventId, pid, role) } catch { /* ignore dupes */ }
    }
    qc.invalidateQueries({ queryKey: ['events'] })
    setAttaching(false)
    setStep('success')
    setTimeout(onDone, 1400)
  }

  function toggleIncluded(pid: number) {
    const wasIncluded = includedPersonIds.has(pid)
    setIncludedPersonIds(prev => {
      const next = new Set(prev)
      wasIncluded ? next.delete(pid) : next.add(pid)
      return next
    })
    if (wasIncluded) {
      setPrimaryPersonIds(prev => {
        if (!prev.has(pid)) return prev
        const next = new Set(prev)
        next.delete(pid)
        return next
      })
    }
  }

  function togglePrimary(pid: number) {
    setPrimaryPersonIds(prev => {
      const next = new Set(prev)
      next.has(pid) ? next.delete(pid) : next.add(pid)
      return next
    })
  }

  const existingParticipantIds = new Set(participants.map(p => p.person_id))
  const extraSearchResults = personSearchQ.trim()
    ? allPersons.filter(p => !existingParticipantIds.has(p.id) && displayPersonName(p, nameOrder).toLowerCase().includes(personSearchQ.trim().toLowerCase())).slice(0, 8)
    : []

  function addExtraPerson(p: PersonFull) {
    setParticipants(prev => [...prev, { person_id: p.id, person_name: displayPersonName(p, nameOrder), face_id: p.thumbnail_face_id, manual: true }])
    setIncludedPersonIds(prev => new Set(prev).add(p.id))
    setPersonSearchQ('')
    setShowPersonSearch(false)
  }

  function removeParticipant(pid: number) {
    setParticipants(prev => prev.filter(p => p.person_id !== pid))
    setIncludedPersonIds(prev => { const next = new Set(prev); next.delete(pid); return next })
    setPrimaryPersonIds(prev => { const next = new Set(prev); next.delete(pid); return next })
  }

  function handleCreated(ev: PersonEvent) {
    // The photos were in the editor, and so were the people on them.
    setShowCreate(false)
    setSelectedEventId(ev.id)
    setAttachedCount(ev.images.length)
    refetchEvents()
    setStep('success')
    setTimeout(onDone, 1400)
  }

  const footer = step === 'persons' ? (
    <>
      <Button size="md" onClick={() => { setStep('success'); setTimeout(onDone, 1400) }}>{t('images.skip')}</Button>
      <Button size="md" variant="primary" onClick={handleConfirmPersons} busy={attaching}>
        {attaching ? t('images.adding') : includedPersonIds.size > 0 ? t('images.addParticipants', { n: includedPersonIds.size }) : t('images.confirmNone')}
      </Button>
    </>
  ) : step === 'select' ? (
    <>
      <Button size="md" onClick={onClose}>{t('common.cancel')}</Button>
      <Button size="md" variant="primary" onClick={handleAttach} busy={attaching} disabled={!selectedEventId}>
        {attaching ? t('images.attaching') : selectedEventId ? t('images.attachN', { n: imageIds.length }) : t('images.selectEventFirst')}
      </Button>
    </>
  ) : undefined

  if (showCreate) return (
    <EventEditor event={null} prefill={{ title: search.trim(), photos: imageIds }} onSaved={handleCreated} onClose={() => setShowCreate(false)} />
  )

  return (
    <Dialog title={step === 'persons' ? t('images.whoElse') : t('images.addToEvent')} onClose={onClose} footer={footer} padded={false}
      description={step === 'persons' ? t('images.nAttached', { n: attachedCount }) : t('images.nChosen', { n: imageIds.length })}>
        {/* ── Success ── */}
        {step === 'success' && (
          <div className="flex-1 flex flex-col items-center justify-center py-16 gap-3">
            <div className="w-14 h-14 rounded-full bg-green-900/40 border border-green-700/50 flex items-center justify-center">
              <svg className="w-7 h-7 text-green-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <p className="text-sm font-medium">{t('images.nAdded', { n: attachedCount })}</p>
            {selectedEvent && (
              <p className="text-xs text-zinc-500">
                {plainMentions(selectedEvent.title ?? '') || (EVENT_TYPE_OPTIONS.find(o => o.value === selectedEvent.event_type)?.label ?? selectedEvent.event_type)}
              </p>
            )}
          </div>
        )}

        {/* ── Who else was there? ── */}
        {step === 'persons' && (
            <div className="px-5 pb-4 space-y-3">
              <p className="text-xs text-zinc-400 leading-relaxed">
                {t('images.whoElseHint')}
              </p>
              <div className="space-y-1">
                {participants.map(p => {
                  const included = includedPersonIds.has(p.person_id)
                  const isPrimary = primaryPersonIds.has(p.person_id)
                  return (
                    <div key={p.person_id} className="flex items-center gap-3 px-3 py-2 rounded-xl hover:bg-zinc-800 transition-colors">
                      <input type="checkbox" checked={included} onChange={() => toggleIncluded(p.person_id)}
                        className="w-4 h-4 accent-brand-500 shrink-0 cursor-pointer" />
                      {p.face_id != null ? (
                        <img src={api.faceThumbnailUrl(p.face_id, 48)} alt=""
                          className="w-8 h-8 rounded-full object-cover shrink-0 border border-zinc-700" />
                      ) : (
                        <div className="w-8 h-8 rounded-full bg-zinc-700 shrink-0 flex items-center justify-center text-xs text-zinc-400 border border-zinc-700">
                          {(nameOf(p) ?? '?')[0]}
                        </div>
                      )}
                      <span className="text-sm text-zinc-200 flex-1 min-w-0 truncate">{nameOf(p) ?? t('images.unnamed')}</span>
                      <button
                        onClick={() => togglePrimary(p.person_id)}
                        disabled={!included}
                        className={`shrink-0 px-2 py-1 rounded-full text-xs font-medium border transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${
                          isPrimary
                            ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                            : 'border-zinc-700 text-zinc-500 hover:text-zinc-300 hover:border-zinc-600'
                        }`}
                      >
                        {isPrimary ? t('timeline.primary') : t('images.setPrimary')}
                      </button>
                      {p.manual && (
                        <button onClick={() => removeParticipant(p.person_id)}
                          className="shrink-0 text-zinc-600 hover:text-red-400 transition-colors text-xs">✕</button>
                      )}
                    </div>
                  )
                })}
              </div>

              {showPersonSearch ? (
                <div className="relative">
                  <input
                    autoFocus
                    value={personSearchQ}
                    onChange={e => setPersonSearchQ(e.target.value)}
                    placeholder={t('docs.searchPersons')}
                    className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-600 outline-none focus:border-brand-400"
                  />
                  {extraSearchResults.length > 0 && (
                    <div className="absolute left-0 right-0 top-full mt-1 bg-zinc-800 border border-zinc-700 rounded-xl shadow-xl z-20 overflow-hidden">
                      {extraSearchResults.map(p => (
                        <button key={p.id} onClick={() => addExtraPerson(p)}
                          className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-zinc-700 text-left transition-colors">
                          {p.thumbnail_face_id
                            ? <img src={api.faceThumbnailUrl(p.thumbnail_face_id, 32)} alt="" className="w-5 h-5 rounded-full object-cover shrink-0" />
                            : <div className="w-5 h-5 rounded-full bg-zinc-600 shrink-0 flex items-center justify-center text-xs text-zinc-400">{(p.name ?? '?')[0]}</div>}
                          <span className="text-xs text-zinc-200 truncate">{displayPersonName(p, nameOrder)}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  <button onClick={() => { setShowPersonSearch(false); setPersonSearchQ('') }}
                    className="mt-1 text-xs text-zinc-600 hover:text-zinc-400 transition-colors">
                    {t('timeline.cancelSearch')}
                  </button>
                </div>
              ) : (
                <button onClick={() => setShowPersonSearch(true)}
                  className="text-xs text-zinc-600 hover:text-brand-400 transition-colors">
                  {t('images.addPerson')}
                </button>
              )}
            </div>
        )}

        {/* ── Select event ── */}
        {step === 'select' && (
            <>
              <div className="sticky top-0 z-10 px-5 pt-1 pb-3 bg-sheet">
                <div className="flex gap-2">
                  <SearchField size="md" autoFocus label={t('images.searchEvents')} value={search} onChange={setSearch} className="flex-1" />
                  <Button size="md" onClick={() => setShowCreate(true)}>{t('images.newEvent')}</Button>
                </div>
              </div>

              <div className="px-5 pb-3 space-y-1">
                {filtered.length === 0 ? (
                  <EmptyState title={search ? t('images.noEventMatches', { q: search }) : t('images.noEventsYet')} className="py-8!" />
                ) : filtered.map(ev => {
                  const typeLabel = EVENT_TYPE_OPTIONS.find(o => o.value === ev.event_type)?.label ?? ev.event_type
                  const dateStr = formatEventDate(ev.date, ev.year, dateLocale)
                  const isSelected = ev.id === selectedEventId
                  return (
                    <button
                      key={ev.id}
                      onClick={() => setSelectedEventId(isSelected ? null : ev.id)}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-all ${
                        isSelected
                          ? 'bg-brand-500/20 border border-brand-500/40'
                          : 'border border-transparent hover:border-zinc-700 hover:bg-zinc-800/50'
                      }`}
                    >
                      <div className="shrink-0"><EventIcon type={ev.event_type} /></div>
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-medium text-zinc-100 truncate">{plainMentions(ev.title ?? '') || typeLabel}</p>
                        {ev.title && <p className="text-xs text-zinc-500">{typeLabel}</p>}
                        {(dateStr || ev.place) && (
                          <p className="text-xs text-zinc-500 truncate">{[dateStr, ev.place].filter(Boolean).join(' · ')}</p>
                        )}
                      </div>
                      {ev.images.length > 0 && (
                        <span className="text-xs text-zinc-600 shrink-0 tabular-nums">
                          {t('images.photoCount', { n: ev.images.length })}
                        </span>
                      )}
                      {isSelected && (
                        <div className="w-5 h-5 rounded-full bg-brand-500 flex items-center justify-center shrink-0">
                          <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                          </svg>
                        </div>
                      )}
                    </button>
                  )
                })}
              </div>

            </>
        )}
    </Dialog>
  )
}
