/** Entries of occupations or schools while they are being edited, on a computer and on the hub's phone page.
 *  Without React, so that it can be run by itself. */
import type { Position } from './types'

export type PositionKind = 'occupation' | 'education'
export type PositionDraft = Required<Record<keyof Position, string>> & { key: number }

let last = 0
export const blankPosition = (): PositionDraft => ({ key: ++last, what: '', place: '', date_from: '', date_to: '' })
/** With nothing stored there is one empty entry to write in. */
export const draftPositions = (said: Position[]): PositionDraft[] => said.length ? said.map(p => ({ ...blankPosition(), ...p })) : [blankPosition()]
/** As they are sent: no empty entry and no empty part. */
export const saidPositions = (draft: PositionDraft[]): Position[] => draft.map(({ key: _, ...p }) =>
  Object.fromEntries(Object.entries(p).map(([part, text]) => [part, text.trim()]).filter(([, text]) => text)) as Position).filter(p => Object.keys(p).length)
export const namelessPosition = (p: PositionDraft) => !p.what.trim() && !p.place.trim() && !!(p.date_from || p.date_to)

/** `base` is what the tree said when `draft` was begun, with the same keys. */
export interface PositionWork { base: PositionDraft[]; draft: PositionDraft[] }
export const beginPositions = (said: Position[]): PositionWork => { const base = draftPositions(said); return { base, draft: base } }
/** The list is sent as a whole, so what somebody else has changed in it meanwhile must be in it:
 *  their entries come in, those they took off go, and what was touched here stays as it was typed.
 *  The order is theirs, because the first entry is the one the lists of people show. */
export function rebasePositions({ base, draft }: PositionWork, said: Position[]): PositionWork {
  const id = (p: PositionDraft) => JSON.stringify(saidPositions([p]))
  const gone = [...base], now = draftPositions(said).map(n => {
    const at = gone.findIndex(b => id(b) === id(n))
    return at < 0 ? n : gone.splice(at, 1)[0]
  })
  const old = new Set(base.map(b => b.key)), mine = new Map(draft.map(p => [p.key, p])), all: PositionDraft[] = []
  for (const n of now) {
    // One of the old entries that is not in the draft was taken off here.
    const entry = mine.get(n.key) ?? (old.has(n.key) ? null : [...mine.values()].find(p => id(p) === id(n)) ?? n)
    if (entry) { all.push(entry); mine.delete(entry.key) }
  }
  // Written here over an entry that has changed or gone there: back to its place. What is new here comes last.
  base.forEach((b, at) => {
    const p = mine.get(b.key)
    if (p && id(p) !== id(b)) all.splice(at, 0, p)
    mine.delete(b.key)
  })
  all.push(...mine.values())
  return { base: now, draft: all.length ? all : [blankPosition()] }
}
