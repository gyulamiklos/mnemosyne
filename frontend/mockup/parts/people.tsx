/** Names, dates and stories, the same in every look. Never a bare name: years and relatives go with it. */
import { formatPartialDate, useDateLocale, useSettings } from '../../src/SettingsContext'
import { joinCapped, personLifeSummary } from '../../src/familyContext'
import { renderMarkdown } from '../../src/markdown'
import { kinOf, type Person } from '../model/family'
import { useFamily, useNameOf } from '../model/store'
import { href, navigate } from '../../src/hub/route'

export function useDate() {
  const locale = useDateLocale()
  return (date: string | null | undefined, month: 'long' | 'short' = 'long') => date ? formatPartialDate(date, locale, month) : null
}

/** The first part of a place is the settlement; the rest is the same for most of the family. */
export const shortPlace = (place: string | null | undefined) => place?.split(',')[0] ?? null

/** `1905–1983`, `* 1975`, `† 1943` */
export const yearsOf = (p: Person) => personLifeSummary({ birth_year: p.birth_year, birth_date: p.birth_date, death_year: p.death_year, death_date: p.death_date })
export const lifeLine = (p: Person) => personLifeSummary({ ...p, birth_place: shortPlace(p.birth_place) ?? undefined } as Parameters<typeof personLifeSummary>[0])

/** Only the first name, for a tight place where the family name is told elsewhere. */
export const shortName = (p: Person | undefined) => p ? p.nickname ?? p.first_name ?? p.name : '?'

/** The closest relatives in one line: ♥ spouse, ↑ parents, ↓ children, as in the desktop app. */
export function useRelatives() {
  const index = useFamily(), nameOf = useNameOf()
  return (id: number): string[] => {
    const kin = kinOf(index, id), names = (ids: number[]) => ids.map(i => nameOf(index.person.get(i)))
    const lines = [kin.spouses.length && `♥ ${joinCapped(names(kin.spouses), 2)}`, kin.parents.length && `↑ ${joinCapped(names(kin.parents), 2)}`, kin.children.length && `↓ ${joinCapped(kin.children.map(i => shortName(index.person.get(i))), 3)}`]
    const found = lines.filter(l => !!l) as string[]
    return found.length ? found : kin.siblings.length ? [`~ ${joinCapped(names(kin.siblings), 2)}`] : []
  }
}

/** A story or a description. A name in it opens the person. */
export function StoryText({ text, className = '' }: { text: string; className?: string }) {
  const { lang } = useSettings()
  // The mock-up has no list of sources, so their numbers would lead nowhere.
  const html = renderMarkdown(text.replace(/\s*\[\d+\]/g, ''), [])
  return <div lang={lang === 'hu' ? undefined : 'hu'} className={`story-text ${className}`} dangerouslySetInnerHTML={{ __html: html }} onClick={e => {
    const id = (e.target as Element).closest('a')?.getAttribute('href')?.match(/^#person-ref-(\d+)$/)?.[1]
    e.preventDefault()
    if (id) navigate(href('person', id))
  }} />
}
