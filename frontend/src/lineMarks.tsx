/**
 * The four grandparent lines on the screen (look `branches`): who the lines start from, and the
 * marks that carry their colours. The other looks have no lines: there `useLines()` is null and
 * every mark draws nothing. Who belongs where is worked out in familyLines.ts.
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from './api'
import { familyLines, LINE_LETTERS, type FamilyLines, type Line } from './familyLines'
import { personLifeSummary } from './familyContext'
import { ringParts } from './lineStrands'
import { displayInitials, displayPersonName, useSettings, useT } from './SettingsContext'
import type { PersonFull, Relation } from './types'
import { Avatar, Button } from './ui'

export const lineColour = (line: Line | null) => line === null ? 'var(--color-line-0)' : `var(--color-line-${line + 1})`

export interface Lines extends FamilyLines {
  start: PersonFull | null
  /** The pinned person of the tree, while the lines start from somebody else. */
  home: PersonFull | null
  /** Back to the pinned person: nobody is chosen any more. */
  goHome: () => void
  /** Start from somebody without opening them (Shift+click in the tree). Lasts until the next choice. */
  startFrom: (id: number) => void
  personOf: (id: number) => PersonFull | undefined
  nameOf: (line: Line) => string
}

export const LinesContext = createContext<Lines | null>(null)
export const useLines = () => useContext(LinesContext)

/** The family name somebody was born with: a married name says nothing about the line. */
export function birthName(person: Pick<PersonFull, 'name' | 'last_name' | 'first_name'>, father: Pick<PersonFull, 'last_name'> | undefined): string {
  return father?.last_name?.trim() || person.last_name?.trim().replace(/^\S+né\s+/, '') || displayPersonName(person, 'hu').split(' ')[0]
}

/** The lines start from the chosen person, and with nobody chosen from the pinned one. The tree stands around the same start. */
export function LinesProvider({ personId, onPerson, children }: { personId: number | null; onPerson: (id: number | null) => void; children: ReactNode }) {
  const enabled = useSettings().look === 'branches'
  const { data: persons } = useQuery<PersonFull[]>({ queryKey: ['persons'], queryFn: api.persons.list, enabled })
  const { data: relations } = useQuery<Relation[]>({ queryKey: ['relations'], queryFn: api.relations.list, enabled })
  const { data: projects } = useQuery({ queryKey: ['projects'], queryFn: api.project.list, staleTime: 10_000, enabled })
  const project = projects?.find(p => p.is_active)
  const pin = project?.default_proband_id ?? null
  // Another choice, or another project, ends what Shift+click began.
  const choice = `${project?.id}:${personId}`
  const [focus, setFocus] = useState<{ id: number | null; choice: string }>({ id: null, choice })
  if (focus.choice !== choice) setFocus({ id: null, choice })
  const focusId = focus.choice === choice ? focus.id : null
  const choose = useRef(onPerson)          // the latest one: it depends on the open tab
  useEffect(() => { choose.current = onPerson })

  const value = useMemo<Lines | null>(() => {
    if (!enabled) return null
    const byId = new Map((persons ?? []).map(p => [p.id, p]))
    const startId = [focusId, personId, pin].find((id): id is number => id !== null && byId.has(id)) ?? null
    const found = familyLines(startId, persons ?? [], relations ?? [])
    const fatherOf = (id: number) => (relations ?? []).filter(r => r.type === 'parent' && r.person_b_id === id)
      .map(r => byId.get(r.person_a_id)).find(p => p?.sex === 'M' && !p.is_placeholder)
    const names = new Map(found.heads.map(h => [h.line, birthName(byId.get(h.id)!, fatherOf(h.id))]))
    return {
      ...found, start: startId === null ? null : byId.get(startId)!,
      home: pin !== null && pin !== startId ? byId.get(pin) ?? null : null,
      goHome: () => { setFocus({ id: null, choice }); choose.current(null) },
      startFrom: id => setFocus({ id, choice }),
      personOf: id => byId.get(id), nameOf: line => names.get(line) ?? '',
    }
  }, [enabled, persons, relations, pin, personId, focusId, choice]) // eslint-disable-line react-hooks/exhaustive-deps

  return <LinesContext value={value}>{children}</LinesContext>
}

/** A face with its ring: one part for each line, thin and grey for somebody outside all four. */
export function RingAvatar({ person, size, className = '' }: { person: PersonFull; size: number; className?: string }) {
  const own = useLines()?.of.get(person.id) ?? []
  const ring = Math.max(3, Math.round(size * 0.07)), gap = size < 60 ? 1.5 : 2
  return (
    <span className={`relative inline-flex items-center justify-center shrink-0 ${className}`} style={{ width: size, height: size }}>
      <LineRing lines={own} size={size} width={ring} />
      <Avatar faceId={person.thumbnail_face_id} initials={displayInitials(person)} size={size - 2 * (ring + gap)} />
    </span>
  )
}

export function LineRing({ lines, size, width }: { lines: Line[]; size: number; width: number }) {
  const mid = size / 2
  return (
    <svg aria-hidden="true" className="absolute inset-0 pointer-events-none" width={size} height={size} fill="none">
      {lines.length === 0
        ? <circle cx={mid} cy={mid} r={mid - 1} stroke={lineColour(null)} strokeWidth="1.5" />
        : ringParts(lines, mid, mid, mid - width / 2).map(p => <path key={p.line} className="line-mark" d={p.d} stroke={lineColour(p.line)} strokeWidth={width} />)}
    </svg>
  )
}

/** The letters of somebody's lines, for whoever cannot tell the colours apart. */
export function LineLetters({ lines, className = '' }: { lines: Line[]; className?: string }) {
  const t = useT(), all = useLines()
  if (!all || !lines.length) return null
  const names = lines.map(l => `${LINE_LETTERS[l]} ${all.nameOf(l)}`).join(', ')
  return (
    <span role="img" aria-label={`${t('lines.lines')}: ${names}`} title={names} className={`line-letters inline-flex gap-[0.15em] font-bold ${className}`}>
      {lines.map(l => <span key={l} aria-hidden="true" className="line-mark" style={{ color: lineColour(l) }}>{LINE_LETTERS[l]}</span>)}
    </span>
  )
}

/** A line by letter and name. */
export function LineName({ line }: { line: Line }) {
  const all = useLines()
  if (!all) return null
  return (
    <span className="inline-flex items-center gap-1.5 min-w-0 text-sm">
      <span className="shrink-0 w-5 h-5 inline-flex items-center justify-center rounded-full text-xs font-bold text-on-line" style={{ background: lineColour(line) }}>{LINE_LETTERS[line]}</span>
      <span className="truncate">{all.nameOf(line)}</span>
    </span>
  )
}

/** Under a photograph: a slim band, one part for each line that is on it. */
export function LineBand({ lines, className = '' }: { lines: Line[]; className?: string }) {
  return (
    <span aria-hidden="true" className={`flex gap-0.5 h-1 ${className}`}>
      {lines.map(l => <span key={l} className="line-mark flex-1 rounded-full" style={{ background: lineColour(l) }} />)}
      {!lines.length && <span className="flex-1 h-px bg-line" />}
    </span>
  )
}

/** The way back to the pinned person. */
function LineBack({ className = '' }: { className?: string }) {
  const t = useT(), all = useLines()
  const { nameOrder } = useSettings()
  if (!all?.home) return null
  const name = displayPersonName(all.home, nameOrder)
  return (
    <Button icon="chevron-left" title={t('lines.backHint', { name })} onClick={all.goHome} className={`min-w-0 ${className}`}>
      <span className="truncate">{t('lines.back', { name })}</span>
    </Button>
  )
}

/** Whose lines these are, and the way back to the pinned person. */
function LineStart() {
  const t = useT(), all = useLines()
  const { nameOrder } = useSettings()
  if (!all?.start) return null
  const name = displayPersonName(all.start, nameOrder)
  return (
    <div className="line-start flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 text-sm">
      <p className="min-w-0 truncate" title={t('lines.from', { name })}><span className="text-soft">{t('lines.lines')}:</span> <span className="font-semibold">{name}</span></p>
      <LineBack />
    </div>
  )
}

/** The key of the map over the tree. */
export function LineKeyRow() {
  const t = useT(), all = useLines()
  const { nameOrder } = useSettings()
  if (!all) return null
  if (!all.start) return <p className="text-sm text-soft">{t('lines.nobody')}</p>
  return (
    <div className="line-key flex flex-wrap items-center gap-x-5 gap-y-1.5 min-w-0">
      <LineStart />
      {all.heads.length ? (
        <ul aria-label={t('lines.from', { name: displayPersonName(all.start, nameOrder) })} className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {all.heads.map(h => <li key={h.line} className="flex min-w-0"><LineName line={h.line} /></li>)}
        </ul>
      ) : <p className="text-sm text-soft">{t('lines.noParents')}</p>}
    </div>
  )
}

/** The key of the map as a column: who the lines start from, and the grandparent each is named after. */
export function LineKey({ onPerson }: { onPerson: (id: number) => void }) {
  const t = useT(), all = useLines()
  const { nameOrder } = useSettings()
  if (!all) return null
  const { start, heads, of } = all
  if (!start) return <p className="text-sm text-soft">{t('lines.nobody')}</p>
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <RingAvatar person={start} size={64} />
        <div className="min-w-0">
          <h2 className="text-base font-semibold leading-tight break-words">{displayPersonName(start, nameOrder)}</h2>
          <p className="mt-0.5 text-xs text-soft">{t('lines.startsHere')}</p>
        </div>
      </div>
      <LineBack className="max-w-full" />
      {heads.length ? (
        <ul className="-mx-2 space-y-1">
          {heads.map(({ line, id }) => {
            const head = all.personOf(id)!
            const count = [...of.values()].filter(l => l.includes(line)).length
            return (
              <li key={line}>
                <button type="button" disabled={head.is_placeholder} onClick={() => onPerson(id)} className="w-full flex items-center gap-3 px-2 py-2 rounded-lg text-left enabled:hover:bg-veil/6 transition-colors">
                  <RingAvatar person={head} size={48} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2 font-semibold"><LineName line={line} /><span className="text-xs font-normal text-soft tabular-nums whitespace-nowrap">{t('lines.people', { n: count })}</span></span>
                    <span className="block mt-0.5 text-xs text-soft truncate">{displayPersonName(head, nameOrder)}</span>
                    <span className="block text-xs text-soft truncate">{personLifeSummary(head)}</span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      ) : <p className="text-sm text-soft">{t('lines.noParents')}</p>}
      <p className="text-sm text-soft">{t('shell.nobodyChosen')}</p>
    </div>
  )
}
