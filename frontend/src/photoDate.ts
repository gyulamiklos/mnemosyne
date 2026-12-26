/**
 * The date of a photo as somebody writes it: `1950`, `1950-03`, `1950-03-04` or a decade, `1950s`.
 * `date` of a photo is the one that counts, by hand or from the file: see backend/photo_date.py.
 */
import { isDate, readDate } from './hub/dates'

const FIRST_YEAR = 1800, LAST_YEAR = 2100

/** As it is stored; empty for nothing, null for what is no date. `1950-es évek` and `1950. 3. 4.` are read too. */
export function readPhotoDate(typed: string): string | null {
  const text = typed.trim()
  if (!text) return ''
  const decade = text.match(/^(\d{3}0)(?:s|-?[ea]s(?:\s+évek)?)$/i)
  const date = decade ? `${decade[1]}s` : readDate(text), year = Number(date.slice(0, 4))
  return (decade || isDate(date)) && year >= FIRST_YEAR && year <= LAST_YEAR ? date : null
}

/** The time of day, which only a file knows; a scan or a sent day has midnight, which says nothing. */
export function photoTime(date: string | null | undefined, locale: string): string | null {
  return date && date.includes('T') && !date.includes('T00:00:00') ? new Date(date).toLocaleTimeString(locale) : null
}
