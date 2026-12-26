/** The occupations and schools of a person, as the server's `positions.py` has them; the first is the main one. */
import { formatPartialDate, useDateLocale } from './SettingsContext'
import type { Position } from './types'

/** Where the server gives one value for all of them, a single plain one is only its text. */
export type PositionValue = string | Position[] | null | undefined
export const positionsOf = (v: PositionValue): Position[] => typeof v === 'string' ? v ? [{ what: v }] : [] : v ?? []
export const isPositions = (field: string, v: unknown): v is Position[] => (field === 'occupation' || field === 'education') && Array.isArray(v)

/** An entry in words: what it was, or else where; then where and when. */
export function usePositionText() {
  const locale = useDateLocale()
  const day = (date: string) => formatPartialDate(date, locale, 'short')
  function parts(p: Position): { main: string; more: string } {
    const { what, place, date_from: from, date_to: to } = p
    const when = from && from === to ? day(from) : from || to ? `${from ? day(from) : ''} – ${to ? day(to) : ''}`.trim() : null
    return { main: what || place || '', more: [what ? place : null, when].filter(Boolean).join(', ') }
  }
  const line = (p: Position) => Object.values(parts(p)).filter(Boolean).join(', ')
  return { parts, line, lines: (v: PositionValue, between = '\n') => positionsOf(v).map(line).join(between) }
}
