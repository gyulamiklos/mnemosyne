import { useState, useMemo, useRef, useEffect, useLayoutEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Avatar, Button, Dialog, EmptyState, Field, Icon, IconButton, Input, Menu, PageHeader, SearchField, Segmented, Select, Tag, Toolbar } from '../ui'
import { LineKeyRow, LineLetters, RingAvatar, useLines } from '../lineMarks'
import { FamilyContextLines, personLifeSummary, personMatches, useFamilyContext } from '../familyContext'
import { api, downloadViaBrowser } from '../api'
import { useAbilities } from '../abilities'
import type { PersonFull, Relation } from '../types'
import TreeView from './TreeView'
import PersonPanel from './PersonPanel'
import ExportModal from './ExportModal'
import LockIcon from './LockIcon'
import StatisticsView from './StatisticsView'
import GedcomImportModal from './GedcomImportModal'
import NameEditor, { NameParts, deriveDisplayName } from './NameEditor'
import { useSettings, displayPersonName, displayInitials, useT } from '../SettingsContext'
import { useBackdropClose } from '../modalBackdrop'

// ── GEDCOM export modal ───────────────────────────────────────────────────────

type GedcomOpts = {
  photoMode: 'none' | 'primary' | 'all'
  includeDocuments: boolean
  includeEvents: boolean
  includeSources: boolean
  includeNotes: boolean
}

function GedcomExportModal({ onExport, onClose }: { onExport: (opts: GedcomOpts) => void; onClose: () => void }) {
  const t = useT()
  const [photoMode, setPhotoMode] = useState<GedcomOpts['photoMode']>('primary')
  const [includeDocuments, setIncludeDocuments] = useState(true)
  const [includeEvents, setIncludeEvents] = useState(true)
  const [includeSources, setIncludeSources] = useState(true)
  const [includeNotes, setIncludeNotes] = useState(true)

  function submit(e: React.FormEvent) {
    e.preventDefault()
    onExport({ photoMode, includeDocuments, includeEvents, includeSources, includeNotes })
  }

  const radioBase = 'w-4 h-4 accent-brand-500 shrink-0'
  const optionLabel = 'flex items-start gap-3 cursor-pointer'

  const photoModes: Array<[GedcomOpts['photoMode'], string, string]> = [
    ['none',    t('gedcomExport.noPhotos'),    t('gedcomExport.skipPhotos')],
    ['primary', t('gedcomExport.primaryOnly'), t('gedcomExport.primaryOnlyDesc')],
    ['all',     t('gedcomExport.allPhotos'),   t('gedcomExport.allPhotosDesc')],
  ]

  const includeOpts = [
    { id: 'Documents', label: t('gedcomExport.documents'), checked: includeDocuments, setter: setIncludeDocuments },
    { id: 'Events',    label: t('gedcomExport.events'),    checked: includeEvents,    setter: setIncludeEvents },
    { id: 'Sources',   label: t('gedcomExport.sources'),   checked: includeSources,   setter: setIncludeSources },
    { id: 'Notes',     label: t('gedcomExport.notes'),     checked: includeNotes,     setter: setIncludeNotes },
  ]

  const backdrop = useBackdropClose(onClose)

  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4" {...backdrop}>
      <form
        onSubmit={submit}
        className="rounded-2xl p-6 w-full max-w-sm shadow-2xl bg-sheet border border-veil/8"
        onClick={e => e.stopPropagation()}
      >
        <h2 className="text-sm font-semibold text-zinc-100 mb-1">{t('gedcomExport.heading')}</h2>
        <p className="text-xs text-zinc-500 mb-5">{t('gedcomExport.desc')}</p>

        <div className="space-y-4">
          {/* Photo mode */}
          <div>
            <p className="text-xs text-zinc-400 mb-2">{t('gedcomExport.photos')}</p>
            <div className="space-y-2">
              {photoModes.map(([val, label, desc]) => (
                <label key={val} className={optionLabel}>
                  <input
                    type="radio"
                    name="photoMode"
                    value={val}
                    checked={photoMode === val}
                    onChange={() => setPhotoMode(val)}
                    className={`mt-0.5 ${radioBase}`}
                  />
                  <div>
                    <p className="text-sm text-zinc-200">{label}</p>
                    <p className="text-xs text-zinc-500">{desc}</p>
                  </div>
                </label>
              ))}
            </div>
          </div>

          {/* Content toggles */}
          <div className="pt-4 space-y-3 border-t border-veil/7">
            <p className="text-xs text-zinc-400">{t('gedcomExport.include')}</p>
            {includeOpts.map(({ id, label, checked, setter }) => (
              <label key={id} className={optionLabel}>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={e => setter(e.target.checked)}
                  className={`mt-0.5 ${radioBase}`}
                />
                <p className="text-sm text-zinc-200">{label}</p>
              </label>
            ))}
          </div>
        </div>

        <div className="flex gap-3 mt-6">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 px-4 py-2 text-sm text-zinc-400 hover:text-zinc-200 bg-zinc-800 hover:bg-zinc-700 rounded-lg transition-colors"
          >
            {t('gedcomExport.cancel')}
          </button>
          <button
            type="submit"
            className="flex-1 px-4 py-2 text-sm font-medium text-white bg-brand-500 hover:bg-brand-400 rounded-lg transition-colors"
          >
            {t('gedcomExport.export')}
          </button>
        </div>
      </form>
    </div>
  )
}

// ── Connected components ──────────────────────────────────────────────────────

interface FamilyGroup {
  key: string
  persons: PersonFull[]
  autoName: string
}

function computeGroups(persons: PersonFull[], relations: Relation[]): FamilyGroup[] {
  if (!persons.length) return []
  const adj = new Map<number, Set<number>>()
  const byId = new Map(persons.map(p => [p.id, p]))
  for (const p of persons) adj.set(p.id, new Set())
  for (const r of relations) {
    adj.get(r.person_a_id)?.add(r.person_b_id)
    adj.get(r.person_b_id)?.add(r.person_a_id)
  }
  const visited = new Set<number>()
  const groups: FamilyGroup[] = []
  for (const p of persons) {
    if (visited.has(p.id)) continue
    const members: PersonFull[] = []
    const q = [p.id]
    while (q.length) {
      const id = q.shift()!
      if (visited.has(id)) continue
      visited.add(id)
      const person = byId.get(id)
      if (person) members.push(person)
      for (const nid of adj.get(id) ?? []) {
        if (!visited.has(nid)) q.push(nid)
      }
    }
    if (!members.length) continue
    const key = String(Math.min(...members.map(m => m.id)))
    const top = [...members].sort((a, b) => b.face_count - a.face_count).slice(0, 2)
    const autoName = top.map(m => m.name?.split(' ')[0] ?? '?').join(' & ')
    groups.push({ key, persons: members, autoName })
  }
  // Skip single-person groups — they appear only in "All"
  return groups.filter(g => g.persons.length >= 2).sort((a, b) => b.persons.length - a.persons.length)
}

const GROUP_NAMES = 'mnemosyne_group_names'

/** The names given to the groups, by project: a group is known by the id of a person, and ids start from 1 in every project. */
function storedGroupNames(): Record<string, unknown> {
  try { return Object(JSON.parse(localStorage.getItem(GROUP_NAMES) ?? '{}')) }
  catch { return {} }
}

/**
 * The names in one project. They used to stand in the same object without a project; those go to the
 * first one that asks, in a single write, so they are never in two projects or in none.
 */
function groupNamesOf(project: string): Record<string, string> {
  const stored = Object.entries(storedGroupNames())
  const old = Object.fromEntries(stored.filter(([, value]) => typeof value === 'string')) as Record<string, string>
  const byProject = Object.fromEntries(stored.filter(([, value]) => typeof value !== 'string')) as Record<string, Record<string, string>>
  const names = { ...byProject[project], ...old }
  if (Object.keys(old).length) localStorage.setItem(GROUP_NAMES, JSON.stringify({ ...byProject, [project]: names }))
  return names
}

// ── FamilyDropdown ────────────────────────────────────────────────────────────

function FamilyDropdown({
  groups, groupNames, selectedKey, allCount,
  onSelect, onRename,
}: {
  groups: FamilyGroup[]
  groupNames: Record<string, string>
  selectedKey: string | null
  allCount: number
  onSelect: (key: string | null) => void
  onRename?: (key: string, name: string) => void
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [renamingKey, setRenamingKey] = useState<string | null>(null)
  const [renameVal, setRenameVal] = useState('')
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const handler = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) { setOpen(false); setRenamingKey(null) }
    }
    window.addEventListener('mousedown', handler)
    return () => window.removeEventListener('mousedown', handler)
  }, [open])

  const selectedGroup = selectedKey ? groups.find(g => g.key === selectedKey) : null
  const currentLabel = selectedGroup
    ? (groupNames[selectedGroup.key] ?? selectedGroup.autoName)
    : t('tree.allFamilies')

  if (!groups.length) return null

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        onClick={() => setOpen(o => !o)}
        className={`tree-family h-7 pl-3 pr-2 flex items-center gap-1.5 rounded-full text-xs font-medium border transition-colors ${open ? 'bg-zinc-700 border-zinc-600 text-zinc-100' : 'bg-zinc-800 border-zinc-700 text-zinc-300 hover:text-zinc-100 hover:bg-zinc-700'}`}
      >
        <span className="max-w-[140px] truncate">{currentLabel}</span>
        <svg width="10" height="6" viewBox="0 0 10 6" fill="none" className={`shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}>
          <path d="M1 1l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </button>

      {open && (
        <div className="absolute top-full left-0 mt-1.5 bg-zinc-800 border border-zinc-700 rounded-xl shadow-2xl z-30 overflow-hidden" style={{ minWidth: 200 }}>

          {/* All */}
          <button
            onClick={() => { onSelect(null); setOpen(false) }}
            className={`w-full flex items-center justify-between px-3.5 py-2 text-left text-sm hover:bg-zinc-700 transition-colors ${!selectedKey ? 'text-brand-300 font-medium' : 'text-zinc-200'}`}
          >
            <span>{t('tree.allFamilies')}</span>
            <span className="text-xs text-zinc-500 tabular-nums ml-3">{allCount}</span>
          </button>

          {groups.length > 0 && <div className="h-px bg-zinc-700/50 mx-2" />}

          {groups.map(g => {
            const name = groupNames[g.key] ?? g.autoName
            return (
              <div key={g.key} className="flex items-center group/row">
                {renamingKey === g.key ? (
                  <div className="flex-1 px-3 py-1.5">
                    <input
                      autoFocus
                      value={renameVal}
                      onChange={e => setRenameVal(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') { onRename?.(g.key, renameVal.trim() || name); setRenamingKey(null) }
                        if (e.key === 'Escape') setRenamingKey(null)
                      }}
                      onBlur={() => { onRename?.(g.key, renameVal.trim() || name); setRenamingKey(null) }}
                      className="w-full bg-zinc-700 border border-brand-400/60 rounded-lg px-2.5 py-1 text-sm text-zinc-100 outline-none"
                    />
                  </div>
                ) : (
                  <>
                    <button
                      onClick={() => { onSelect(g.key); setOpen(false) }}
                      className={`flex-1 flex items-center justify-between px-3.5 py-2 text-left text-sm hover:bg-zinc-700 transition-colors ${selectedKey === g.key ? 'text-brand-300 font-medium' : 'text-zinc-200'}`}
                    >
                      <span className="truncate max-w-[130px]">{name}</span>
                      <span className="text-xs text-zinc-500 tabular-nums ml-3 shrink-0">{g.persons.length}</span>
                    </button>
                    {onRename && <button
                      onClick={() => { setRenamingKey(g.key); setRenameVal(name) }}
                      className="pr-3 py-2 opacity-0 group-hover/row:opacity-100 text-zinc-500 hover:text-zinc-200 transition-opacity text-xs shrink-0"
                      title={t('tree.rename')}
                    >✎</button>}
                  </>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ── PersonAvatar ──────────────────────────────────────────────────────────────

function PersonAvatar({ person, size = 36 }: { person: PersonFull; size?: number }) {
  return <Avatar faceId={person.thumbnail_face_id} initials={displayInitials(person)} size={size} />
}

// ── NewPersonModal ────────────────────────────────────────────────────────────

const EMPTY_NAME: NameParts = { title: '', first_name: '', last_name: '', middle_name: '', nickname: '' }

export function NewPersonModal({ onClose, onCreated }: { onClose: () => void; onCreated: (p: PersonFull) => void }) {
  const t = useT()
  const [nameParts, setNameParts] = useState<NameParts>(EMPTY_NAME)
  const [sex, setSex]             = useState<'' | 'M' | 'F'>('')
  const [birthYear, setBirthYear] = useState('')
  const [deathYear, setDeathYear] = useState('')
  const qc = useQueryClient()

  const displayName = deriveDisplayName(nameParts)
  const canSubmit = displayName.trim().length > 0

  const mut = useMutation({
    mutationFn: () => api.persons.create({
      name:        displayName.trim(),
      first_name:  nameParts.first_name.trim()  || null,
      last_name:   nameParts.last_name.trim()   || null,
      middle_name: nameParts.middle_name.trim() || null,
      title:       nameParts.title.trim()       || null,
      nickname:    nameParts.nickname.trim()    || null,
      sex:         sex || null,
      birth_year:  birthYear ? parseInt(birthYear) : null,
      death_year:  deathYear ? parseInt(deathYear) : null,
    }),
    // The title typed here is a suggestion in every other name editor from
    // now on — the create path has to say so, not only the edit path.
    onSuccess: p => {
      qc.invalidateQueries({ queryKey: ['persons'] })
      qc.invalidateQueries({ queryKey: ['field-values'] })
      onCreated(p)
    },
  })

  const nameField = (key: 'first_name' | 'last_name' | 'middle_name' | 'title', label: string, placeholder: string, autoFocus = false) => (
    <Field label={label}>
      {ids => <Input {...ids} autoFocus={autoFocus} value={nameParts[key]} placeholder={placeholder}
        onChange={e => setNameParts(p => ({ ...p, [key]: e.target.value }))} />}
    </Field>
  )

  return (
    <Dialog title={t('newPerson.heading')} onClose={onClose} footer={<>
      <Button size="md" onClick={onClose}>{t('newPerson.cancel')}</Button>
      <Button size="md" variant="primary" onClick={() => mut.mutate()} busy={mut.isPending} disabled={!canSubmit}>{mut.isPending ? t('newPerson.saving') : t('newPerson.create')}</Button>
    </>}>
      <div className="grid grid-cols-2 gap-3">
        {nameField('first_name', t('newPerson.firstName'), t('newPerson.firstNamePh'), true)}
        {nameField('last_name', t('newPerson.lastName'), t('newPerson.lastNamePh'))}
        {nameField('middle_name', t('newPerson.middleName'), t('newPerson.middleNamePh'))}
        {nameField('title', t('newPerson.titleSuffix'), t('newPerson.titlePh'))}
      </div>
      {displayName && (
        <p className="mt-2 text-xs text-soft">{t('newPerson.displayedAs')} <span className="text-ink font-medium">{displayName}</span></p>
      )}
      <div className="grid grid-cols-3 gap-3 mt-4">
        <Field label={t('newPerson.birthYear')}>
          {ids => <Input {...ids} type="number" value={birthYear} onChange={e => setBirthYear(e.target.value)} placeholder={t('newPerson.birthYearPh')} />}
        </Field>
        <Field label={t('newPerson.deathYear')}>
          {ids => <Input {...ids} type="number" value={deathYear} onChange={e => setDeathYear(e.target.value)} placeholder={t('newPerson.deathYearPh')} />}
        </Field>
        <Field label={t('newPerson.sex')}>
          {ids => (
            <Select {...ids} size="md" value={sex} onChange={e => setSex(e.target.value as '' | 'M' | 'F')} className="w-full">
              <option value="">{t('newPerson.sexNone')}</option>
              <option value="M">{t('newPerson.sexMale')}</option>
              <option value="F">{t('newPerson.sexFemale')}</option>
            </Select>
          )}
        </Field>
      </div>
      {mut.error && <p className="mt-3 text-xs text-red-300">{String(mut.error)}</p>}
    </Dialog>
  )
}

// ── FamilyTreeTab ─────────────────────────────────────────────────────────────

export default function FamilyTreeTab({
  onExportStart,
  onExportEnd,
  navTarget,
  onNavConsumed,
  onNavToEvent,
  onNavToDocument,
  personId = null,
  onPerson,
  title,
}: {
  onExportStart?: (cancelFn: () => void) => void
  onExportEnd?: (error?: string) => void
  navTarget?: { personId: number; key: number } | null
  onNavConsumed?: () => void
  onNavToEvent?: (eventId: number) => void
  onNavToDocument?: (docId: number, editMode?: boolean) => void
  /** The person chosen for every tab (`branches`). With `onPerson` the shell shows them, and this tab has no panel. */
  personId?: number | null
  onPerson?: (id: number | null) => void
  /** Where the page has another name than here. */
  title?: string
}) {
  const { nameOrder } = useSettings()
  const can = useAbilities()
  const lines = useLines()
  const t = useT()
  const [activeView, setActiveView] = useState<'tree' | 'stats'>('tree')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [selectedGroupKey, setSelectedGroupKey] = useState<string | null>(null)
  const [showExportModal, setShowExportModal] = useState(false)
  const [showShareModal, setShowShareModal] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportingGedcom, setExportingGedcom] = useState(false)
  const [showGedcomModal, setShowGedcomModal] = useState(false)
  const [showGedcomImport, setShowGedcomImport] = useState(false)
  const [gedcomRollbackExpiry, setGedcomRollbackExpiry] = useState<number | null>(() => {
    try {
      const v = localStorage.getItem('mnemosyne_gedcom_rollback')
      if (!v) return null
      const { expires_at } = JSON.parse(v)
      return typeof expires_at === 'number' && expires_at > Date.now() ? expires_at : null
    } catch { return null }
  })
  const [rollingBack, setRollingBack] = useState(false)
  const { data: projects } = useQuery({ queryKey: ['projects'], queryFn: api.project.list, staleTime: 10_000 })
  const project = projects?.find(p => p.is_active)?.id
  const [groupNames, setGroupNames] = useState<Record<string, string>>({})
  useLayoutEffect(() => setGroupNames(project ? groupNamesOf(project) : {}), [project])
  const [ownId, setOwnId] = useState<number | null>(null)
  const [selectedId, setSelectedId] = onPerson ? [personId, onPerson] : [ownId, setOwnId]

  useEffect(() => {
    if (!navTarget) return
    setSelectedId(navTarget.personId)
    onNavConsumed?.()
  }, [navTarget?.key])
  const [showNew, setShowNew] = useState(false)
  const [search, setSearch] = useState('')
  const [showOnlyUnlinked, setShowOnlyUnlinked] = useState(false)
  const [personFilter, setPersonFilter] = useState<{ ids: Set<number>; label: string } | null>(null)

  const queryClient = useQueryClient()
  const { data: persons = [], isLoading } = useQuery({ queryKey: ['persons'], queryFn: api.persons.list })
  const { data: relations = [] } = useQuery({ queryKey: ['relations'], queryFn: api.relations.list })
  const familyMap = useFamilyContext(persons, relations, nameOrder)

  const groups = useMemo(() => computeGroups(persons, relations), [persons, relations])

  // IDs that have at least one relation
  const linkedIds = useMemo(() => {
    const ids = new Set<number>()
    for (const r of relations) { ids.add(r.person_a_id); ids.add(r.person_b_id) }
    return ids
  }, [relations])

  const activeGroup = useMemo(
    () => selectedGroupKey ? groups.find(g => g.key === selectedGroupKey) ?? null : null,
    [selectedGroupKey, groups],
  )
  const displayPersons = useMemo(
    () => activeGroup ? activeGroup.persons : persons,
    [activeGroup, persons],
  )
  const displayRelations = useMemo(() => {
    if (!activeGroup) return relations
    const ids = new Set(activeGroup.persons.map(p => p.id))
    return relations.filter(r => ids.has(r.person_a_id) && ids.has(r.person_b_id))
  }, [activeGroup, relations])

  // Sidebar list: search + optional unlinked filter + a filter set applied from Statistics
  const sidebarPersons = (selectedGroupKey ? displayPersons : persons)
    .filter(p => !showOnlyUnlinked || !linkedIds.has(p.id))
    .filter(p => !personFilter || personFilter.ids.has(p.id))
    .filter(p => !search.trim() || personMatches(p, search, nameOrder))

  // Statistics → clicking a stat bar/row jumps here with the matching people isolated
  function applyStatsFilter(ids: number[], label: string) {
    setSearch('')
    setActiveView('tree')
    setPersonFilter({ ids: new Set(ids), label })
    setSidebarOpen(true)
  }
  // A share profile's preview, isolated on the tree so the selection can be
  // *looked at* before an archive built from it is in somebody else's hands.
  // Reuses the same chip the statistics view hands its person sets to; the
  // group filter is cleared because a shared branch can reach across one.
  function applySharePreview(ids: number[], label: string) {
    setSelectedGroupKey(null)
    applyStatsFilter(ids, label)
  }

  function selectPersonFromStats(id: number) {
    setPersonFilter(null)
    setSelectedId(id)
    setActiveView('tree')
    setSidebarOpen(true)
  }

  // A placeholder can stand in the tree but has no profile to open.
  const selected = persons.find(p => p.id === selectedId && !p.is_placeholder) ?? null

  function renameGroup(key: string, name: string) {
    if (!project) return
    const next = { ...groupNamesOf(project), [key]: name }
    setGroupNames(next)
    localStorage.setItem(GROUP_NAMES, JSON.stringify({ ...storedGroupNames(), [project]: next }))
  }

  const unlinkedCount = persons.filter(p => !linkedIds.has(p.id)).length

  async function handleTreeExport({ name, excludeLiving, includeNotes, includeSources, includeEvents, includeDocuments, includeImages, includeFaceless }: { name: string; includeGenealogy: boolean; excludeLiving: boolean; includeNotes: boolean; includeSources: boolean; includeEvents: boolean; includeDocuments: boolean; includeImages: boolean; includeFaceless: boolean }) {
    if (!activeGroup || exporting) return
    setShowExportModal(false)
    let personIds = activeGroup.persons.map(p => p.id)
    if (excludeLiving) {
      personIds = activeGroup.persons
        .filter(p => p.death_year != null || p.death_date != null)
        .map(p => p.id)
    }
    // Native download — the browser streams to disk and owns the progress UI.
    downloadViaBrowser(
      api.project.exportUrl(undefined, name, true, personIds, includeFaceless, includeNotes, includeSources, includeEvents, includeDocuments, includeImages),
    )
  }

  function setRollbackExpiry(expiresAt: number | null) {
    setGedcomRollbackExpiry(expiresAt)
    if (expiresAt) {
      localStorage.setItem('mnemosyne_gedcom_rollback', JSON.stringify({ expires_at: expiresAt }))
    } else {
      localStorage.removeItem('mnemosyne_gedcom_rollback')
    }
  }

  async function handleRollback() {
    if (rollingBack) return
    setRollingBack(true)
    try {
      await api.project.rollbackGedcomImport()
      setRollbackExpiry(null)
      queryClient.invalidateQueries({ queryKey: ['persons'] })
      queryClient.invalidateQueries({ queryKey: ['relations'] })
      setSelectedId(null)
    } catch (e) {
      alert(`${t('merge.undoFailed')} (${e})`)
    } finally {
      setRollingBack(false)
    }
  }

  async function handleGedcomExport(opts: GedcomOpts) {
    setShowGedcomModal(false)
    if (exportingGedcom) return
    setExportingGedcom(true)
    const controller = new AbortController()
    onExportStart?.(() => controller.abort())
    try {
      const blob = await api.project.exportGedcom({
        photoMode: opts.photoMode,
        includeDocuments: opts.includeDocuments,
        includeEvents: opts.includeEvents,
        includeSources: opts.includeSources,
        includeNotes: opts.includeNotes,
      }, controller.signal)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'family_gedcom.zip'
      a.click()
      URL.revokeObjectURL(url)
      onExportEnd?.()
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') onExportEnd?.()
      else onExportEnd?.(String(e))
    } finally {
      setExportingGedcom(false)
    }
  }

  const personPanel = !onPerson && activeView === 'tree' && selectedId && selected && (
    <PersonPanel
      key={selectedId}
      person={selected}
      persons={persons}
      relations={relations}
      onClose={() => setSelectedId(null)}
      onNavigateTo={id => setSelectedId(id)}
      onNavToEvent={onNavToEvent}
      onNavToDocument={onNavToDocument}
      onDeleted={() => setSelectedId(null)}
    />
  )

  return (
    // Beside the tree the panel is as high as the page: the tools belong to the column of the tree.
    <div className="h-full relative flex overflow-hidden">
    <div className="flex-1 min-w-0 h-full flex flex-col">

      {/* ── Rollback banner ── */}
      {can.transfer && gedcomRollbackExpiry && gedcomRollbackExpiry > Date.now() && (
        <div className="shrink-0 flex items-center gap-3 px-4 py-2 bg-amber-950/60 border-b border-amber-800/50 text-xs">
          <span className="text-amber-300 font-medium">{t('tree.rollbackTitle')}</span>
          <span className="text-amber-500">{t('tree.rollbackDesc')}</span>
          <div className="ml-auto flex items-center gap-2">
            <button
              onClick={handleRollback}
              disabled={rollingBack}
              className="px-3 py-1 rounded-md bg-amber-700 hover:bg-amber-600 text-white font-medium disabled:opacity-50 transition-colors"
            >
              {rollingBack ? t('tree.rollingBack') : t('tree.rollback')}
            </button>
            <button
              onClick={() => setRollbackExpiry(null)}
              className="text-amber-600 hover:text-amber-400 transition-colors"
              title={t('common.close')}
            ><Icon name="close" className="w-3 h-3" /></button>
          </div>
        </div>
      )}

      <div className="shrink-0 flex flex-col gap-3 px-(--page-pad) pb-2 empty:hidden">
        <PageHeader title={title ?? t('tab.genealogy')} className="mb-0!"
          meta={t('tree.statsLine', { persons: displayPersons.length, relations: displayRelations.length })}
          actions={can.transfer && <>
            {can.shareDialog && persons.length > 0 && <Button icon="share" onClick={() => setShowShareModal(true)} title={t('share.title')}>{t('share.button')}</Button>}
            <Menu label={t('ui.more')} busy={exporting || exportingGedcom} items={[
              // Only a chosen family can be exported as a picture.
              ...(activeGroup ? [{ icon: 'photo' as const, label: exporting ? t('tree.exportingPng') : t('tree.exportPng'), hint: t('tree.exportTreeTooltip'), disabled: exporting, onSelect: () => setShowExportModal(true) }] : []),
              ...(persons.length > 0 ? [{ icon: 'download' as const, label: exportingGedcom ? t('tree.exportGedcomBusy') : t('tree.exportGedcom'), hint: t('tree.exportGedcomTooltip'), disabled: exportingGedcom, onSelect: () => setShowGedcomModal(true) }] : []),
              { icon: 'upload' as const, label: t('tree.importGedcom'), hint: t('tree.importGedcomTooltip'), onSelect: () => setShowGedcomImport(true) },
            ]} />
          </>}
          primary={can.edit && <Button variant="primary" icon="plus" onClick={() => setShowNew(true)}>{t('tree.newPerson')}</Button>} />
        <Toolbar label={t('ui.tools')} end={lines && activeView === 'tree' && persons.length > 0 && <LineKeyRow />}>
          <IconButton icon="sidebar" active={sidebarOpen} label={t('tree.personList')} onClick={() => setSidebarOpen(o => !o)} />
          {persons.length > 0 && (
            <Segmented<'tree' | 'stats'> label={t('ui.view')} value={activeView} onChange={setActiveView}
              options={[{ value: 'tree', label: t('tree.viewTree'), icon: 'tree', withText: true }, { value: 'stats', label: t('tree.viewStats'), icon: 'chart', withText: true }]} />
          )}
          {/* Only if there are groups of more than one person */}
          {groups.length > 0 && (
            <FamilyDropdown
              groups={groups}
              groupNames={groupNames}
              selectedKey={selectedGroupKey}
              allCount={persons.length}
              onSelect={key => { setSelectedGroupKey(key); setSelectedId(null); setPersonFilter(null) }}
              onRename={can.project ? renameGroup : undefined}
            />
          )}
        </Toolbar>
      </div>

      {/* ── Content ── */}
      <div className="flex flex-1 min-h-0">

        {/* Sidebar */}
        <div inert={!sidebarOpen || activeView !== 'tree'} className={`person-list flex flex-col overflow-hidden transition-all duration-300 shrink-0 ${sidebarOpen && activeView === 'tree' ? 'w-64' : 'w-0'} bg-rail`}>
          <div className="p-2 space-y-1.5 border-b border-veil/6">
            <SearchField size="md" label={t('tree.search')} value={search} onChange={setSearch} />
            {/* Unlinked filter — always show if unlinked persons exist */}
            {!selectedGroupKey && unlinkedCount > 0 && (
              <button
                onClick={() => setShowOnlyUnlinked(o => !o)}
                className={`w-full flex items-center justify-between px-2.5 py-1 rounded-lg text-xs transition-colors ${showOnlyUnlinked ? 'bg-brand-500/20 text-brand-300 border border-brand-500/30' : 'bg-zinc-800 text-zinc-500 hover:text-zinc-300 border border-zinc-700'}`}
              >
                <span>{t('person.noRelations')}</span>
                <span className="tabular-nums">{unlinkedCount}</span>
              </button>
            )}
            {/* Filter applied from the Statistics view */}
            {personFilter && (
              <div className="w-full flex items-center justify-between gap-1.5 px-2.5 py-1 rounded-lg text-xs bg-brand-500/20 text-brand-300 border border-brand-500/30">
                <span className="truncate" title={personFilter.label}>{personFilter.label}</span>
                <span className="flex items-center gap-1.5 shrink-0">
                  <span className="tabular-nums">{personFilter.ids.size}</span>
                  <button onClick={() => setPersonFilter(null)} title={t('common.close')} className="text-brand-400 hover:text-brand-100 transition-colors"><Icon name="close" className="w-3 h-3" /></button>
                </span>
              </div>
            )}
          </div>
          <div className="flex-1 overflow-y-auto">
            {isLoading && <p className="px-4 py-6 text-center text-zinc-500 text-sm">{t('tree.loading')}</p>}
            {!isLoading && sidebarPersons.length === 0 && (
              <p className="px-4 py-6 text-center text-zinc-500 text-sm">
                {search || showOnlyUnlinked || personFilter ? t('tree.noResults') : t('tree.noPersons')}
              </p>
            )}
            {sidebarPersons.map(p => (
              <button
                key={p.id}
                data-person={p.id}
                onClick={() => setSelectedId(p.id)}
                disabled={p.is_placeholder}
                title={p.is_placeholder ? t('person.privatePerson') : undefined}
                aria-current={selectedId === p.id || undefined}
                className={`tree-person w-full flex items-start gap-2.5 py-2 text-left transition-all ${selectedId === p.id ? 'bg-brand-500/10 border-l-2 border-brand-400 pl-[10px] pr-3' : 'border-l-2 border-transparent pl-[10px] pr-3 hover:bg-zinc-800/70'}`}
              >
                {lines ? <RingAvatar person={p} size={36} /> : <PersonAvatar person={p} size={32} />}
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-1.5">
                    <span className="flex-1 min-w-0 text-sm text-ink truncate font-medium" title={displayPersonName(p, nameOrder)}>{displayPersonName(p, nameOrder)}</span>
                    <LineLetters lines={lines?.of.get(p.id) ?? []} className="shrink-0 text-xs" />
                  </div>
                  <div className="text-xs text-soft truncate">{personLifeSummary(p) || (p.face_count > 0 ? t('tree.photos', { n: p.face_count }) : p.is_placeholder ? t('person.privatePerson') : t('tree.noPhotos'))}</div>
                  <FamilyContextLines fam={familyMap.get(p.id)} />
                  {can.changed.has(p.id) && <Tag tone="accent" icon="edit" className="mt-1">{t('hub.person.changed')}</Tag>}
                </div>
                {p.is_private && (
                  <span className="text-amber-400 shrink-0" title={t('person.privateMark')}><LockIcon className="w-3 h-3" /></span>
                )}
              </button>
            ))}
          </div>
        </div>

        {/* Tree + panel  /  Statistics */}
        <div className="flex-1 relative min-w-0 overflow-hidden">
          {activeView === 'stats' ? (
            <StatisticsView
              persons={displayPersons}
              relations={displayRelations}
              onSelectPersons={applyStatsFilter}
              onSelectPerson={selectPersonFromStats}
            />
          ) : displayPersons.length === 0 && !isLoading ? (
            <EmptyState icon="tree" className="h-full" title={t('tree.empty')}
              action={can.edit && <Button size="md" onClick={() => setShowNew(true)}>{t('tree.newPerson')}</Button>} />
          ) : (
            <TreeView
              key={selectedGroupKey ?? '__all__'}
              persons={displayPersons}
              relations={displayRelations}
              selectedId={selectedId}
              onSelect={id => setSelectedId(id)}
              onClear={() => setSelectedId(null)}
            />
          )}
        </div>
      </div>

      {showNew && (
        <NewPersonModal
          onClose={() => setShowNew(false)}
          onCreated={p => { setShowNew(false); setSelectedId(p.id) }}
        />
      )}

      {showExportModal && activeGroup && (
        <ExportModal
          defaultName={groupNames[activeGroup.key] ?? activeGroup.autoName}
          subtitle={`${activeGroup.persons.length} person${activeGroup.persons.length !== 1 ? 's' : ''}`}
          hideGenealogyOption
          persons={activeGroup.persons}
          onExport={handleTreeExport}
          onClose={() => setShowExportModal(false)}
        />
      )}

      {showShareModal && can.shareDialog && (
        <can.shareDialog
          persons={persons}
          relations={relations}
          onPreviewOnTree={applySharePreview}
          onClose={() => setShowShareModal(false)}
        />
      )}

      {showGedcomModal && (
        <GedcomExportModal
          onExport={handleGedcomExport}
          onClose={() => setShowGedcomModal(false)}
        />
      )}

      {showGedcomImport && (
        <GedcomImportModal
          existingPersons={persons}
          relations={relations}
          onDone={() => {
            queryClient.invalidateQueries({ queryKey: ['persons'] })
            queryClient.invalidateQueries({ queryKey: ['relations'] })
            setRollbackExpiry(Date.now() + 30 * 60 * 1000)
          }}
          onClose={() => setShowGedcomImport(false)}
        />
      )}

    </div>
    {personPanel}
    </div>
  )
}
