/**
 * The four lines in the hub. As in the desktop app they start from the chosen person, here whoever
 * stands open on the screen, and with nobody open from whoever is signed in. Everything that is shown
 * knows its lines. What is picked stays picked from page to page: a line, and on a computer a person.
 * The marks themselves (ring, letters, band) are those of the desktop app, see src/lineMarks.tsx.
 */
import { createContext, useContext, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { familyLines, LINE_LETTERS, unitedLines, type Line } from '../../../src/familyLines'
import { birthName, lineColour, LinesContext, useLines, type Lines } from '../../../src/lineMarks'
import type { PersonFull } from '../../../src/types'
import { kinOf, type FamilyEvent, type Person, type Photo } from '../../model/family'
import { useFamily, useSession } from '../../model/store'
import { useWide } from '../../../src/hub/frame'
import { shortName } from '../../parts/people'
import { useOverlay, useRoute } from '../../../src/hub/route'
import { useText } from '../../texts'

interface View {
  line: Line | null
  setLine: (line: Line | null) => void
  /** The person in the third column. */
  who: number | null
  setWho: (id: number | null) => void
  /** Whoever stands in the tree now, for the list beside it. */
  inTree: RefObject<ReadonlySet<number>>
}
const ViewContext = createContext<View | null>(null)
export const useView = () => useContext(ViewContext)!

export function Around({ children }: { children: ReactNode }) {
  const index = useFamily(), { me } = useSession()
  const { persons, relations } = index.family
  const { screen, id } = useRoute(), sheet = useOverlay('sheet'), wide = useWide()
  const home = me ?? index.family.start
  const [chosen, setChosen] = useState<{ home: number; who: number | null }>({ home, who: null })
  // Somebody else signed in: nobody is chosen yet.
  const who = chosen.home === home ? chosen.who : null
  const open = screen === 'tree' ? Number(sheet.value) : screen === 'person' ? Number(id) : wide && (screen === 'photos' || screen === 'events') ? who : null
  const start = open !== null && index.person.has(open) ? open : home
  const lines = useMemo<Lines>(() => {
    const found = familyLines(start, persons, relations)
    const father = (id: number) => kinOf(index, id).parents.map(p => index.person.get(p)).find(p => p?.sex === 'M')
    const names = new Map(found.heads.map(h => [h.line, birthName(index.person.get(h.id)!, father(h.id))]))
    const personOf = (id: number) => index.person.get(id) as unknown as PersonFull | undefined
    return { ...found, start: personOf(start) ?? null, home: start === home ? null : personOf(home) ?? null, goHome: () => {}, startFrom: () => {}, personOf, nameOf: line => names.get(line) ?? '' }
  }, [index, persons, relations, start, home])
  const inTree = useRef<ReadonlySet<number>>(new Set())
  const [picked, setPicked] = useState<{ start: number; line: Line | null }>({ start, line: null })
  // Somebody else has other lines; back at the same person the same line is picked.
  const view = { line: picked.start === start ? picked.line : null, who, inTree, setLine: (line: Line | null) => setPicked({ start, line }), setWho: (who: number | null) => setChosen({ home, who }) }
  return <LinesContext value={lines}><ViewContext value={view}>{children}</ViewContext></LinesContext>
}

/** Which lines a person, a photo or an event belongs to, and whether the picked line is among them. */
export function useOwnLines() {
  const index = useFamily(), of = useLines()!.of, { line } = useView()
  const person = (p: Person) => of.get(p.id) ?? []
  const photo = (p: Photo) => unitedLines(of, (index.facesOn.get(p.id) ?? []).flatMap(f => f.person_id ?? []))
  const event = (e: FamilyEvent) => unitedLines(of, index.peopleAt.get(e.id) ?? [])
  return { person, photo, event, picked: (lines: Line[]) => line === null || lines.includes(line) }
}

/** A line that steps back while another one is followed. */
export const fadedColour = (line: Line | null) => `color-mix(in oklab, ${lineColour(line)} 24%, var(--color-page))`

/** The key of the map, which is the filter too: a touch follows one line, a second one shows all again. */
export function LineKey({ className = '' }: { className?: string }) {
  const t = useText(), wide = useWide()
  const { heads, nameOf, start, home } = useLines()!, { line, setLine } = useView()
  const whose = wide && home && start && <span className="key-whose">{t('lines.whose', { name: shortName(start as unknown as Person) })}</span>
  if (!heads.length) return <p className={`flex items-center text-sm text-soft ${wide ? '' : 'min-h-15'} ${className}`}>{t('lines.noParents')}</p>
  return (
    <div role="group" aria-label={t('lines.filter')} className={`${wide ? 'key-row' : 'key-foot'} ${className}`}>
      {whose}
      {heads.map(h => (
        <button key={h.line} type="button" data-line={LINE_LETTERS[h.line]} aria-pressed={line === h.line} title={nameOf(h.line)} onClick={() => setLine(line === h.line ? null : h.line)}
          className="key-line" style={{ '--line': lineColour(h.line), '--track': line === null || line === h.line ? lineColour(h.line) : fadedColour(h.line) } as React.CSSProperties}>
          <span className="key-stop">{LINE_LETTERS[h.line]}</span> <span className="key-name">{nameOf(h.line)}</span>
        </button>
      ))}
    </div>
  )
}
