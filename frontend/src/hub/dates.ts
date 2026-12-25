/** Days as somebody types them on a phone. */

const DATE = /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/
/** `1911`, `1911-07` or `1911-07-26`, and a day that exists. */
export function isDate(text: string): boolean {
  if (!DATE.test(text) || text.length < 10) return DATE.test(text)
  // For the 31st of February some browsers take the next month, and Safari has no answer at all.
  const day = new Date(`${text}T12:00Z`)
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(text)
}
/** `1911. 7. 26.` and `1911/07/26` are `1911-07-26`. What is no date stays as it was typed. */
export function readDate(typed: string): string {
  const parts = typed.trim().match(/^(\d{4})(?:[-./,\s]+(\d{1,2})(?:[-./,\s]+(\d{1,2}))?)?[.\s]*$/)
  return parts ? parts.slice(1).filter(p => p != null).map(p => p.padStart(2, '0')).join('-') : typed.trim()
}
/** True if the second one is certainly before the first: a year says nothing about the days in it. */
export const isBefore = (first: string, second: string) => {
  const n = Math.min(first.length, second.length)
  return second.slice(0, n) < first.slice(0, n)
}
/** `1930-as évek`: the ending follows the last word of the number. */
export function decadeName(decade: number, lang: string): string {
  if (lang !== 'hu') return `${decade}s`
  const tens = decade % 100
  return `${decade}-${decade !== 2000 && [0, 20, 30, 60, 80].includes(tens) ? 'as' : 'es'} évek`
}
