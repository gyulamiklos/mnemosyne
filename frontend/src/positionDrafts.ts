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
 *  their entries come in, those they took off go, and what was touched here stays as it was typed. */
export function rebasePositions({ base, draft }: PositionWork, said: Position[]): PositionWork {
  const id = (p: PositionDraft) => JSON.stringify(saidPositions([p]))
  const now = draftPositions(said).map(n => base.find(b => id(b) === id(n)) ?? n), there = new Set(now.map(id))
  const mine = draft.filter(p => { const was = base.find(b => b.key === p.key); return !was || id(was) !== id(p) || there.has(id(p)) })
  const known = new Set([...base, ...mine].map(id)), all = [...mine, ...now.filter(n => !known.has(id(n)))]
  return { base: now, draft: all.length ? all : [blankPosition()] }
}
