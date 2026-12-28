/** People and dates as the hub writes them. Never a bare name: years, place and relatives go with it. */
import { useState, type ReactNode } from 'react'
import { joinCapped, personLifeSummary } from '../familyContext'
import { displayInitials, displayPersonName, formatPartialDate, useDateLocale, useSettings, useT } from '../SettingsContext'
import { faceUrl } from './api'
import { dayOf } from './data'
import type { NameParts, PersonLine } from './types'

export function useNameOf() {
  const { nameOrder } = useSettings(), t = useT()
  return (p: NameParts) => displayPersonName(p, nameOrder, t('hub.unnamed'))
}
/** Only to greet somebody by. Everybody else is written with the whole name: a nickname alone does not say who it is. */
export const shortName = (p: NameParts) => p.nickname?.trim() || p.first_name?.trim() || p.name || '?'
/** The first part of a place is the settlement; the rest is the same for most of the family. */
export const shortPlace = (place: string | null) => place?.split(',')[0] ?? null

/** `1905–1983`, `* 1975`, `† 1943` */
export const yearsOf = (p: { birth_year?: number | null; birth_date?: string | null; death_year?: number | null; death_date?: string | null }) =>
  personLifeSummary({ birth_year: p.birth_year ?? undefined, birth_date: p.birth_date ?? undefined, death_year: p.death_year ?? undefined, death_date: p.death_date ?? undefined })

export function useDate() {
  const locale = useDateLocale()
  return (date: string | null | undefined) => date ? formatPartialDate(date, locale) : null
}
/** `1932. december 18., Mesefalva` */
export function useWhen() {
  const date = useDate()
  return (e: { date: string | null; place?: string | null }) => [date(e.date), shortPlace(e.place ?? null)].filter(Boolean).join(', ')
}

/** Seconds since 1970: `3 órája`, `tegnap`, and after a month the day. */
export function useAgo() {
  const t = useT(), locale = useDateLocale()
  return (at: number) => {
    const hours = (Date.now() / 1000 - at) / 3600, days = Math.floor(hours / 24)
    if (hours < 1) return t('hub.ago.now')
    if (hours < 24) return t(Math.floor(hours) === 1 ? 'hub.ago.hour' : 'hub.ago.hours', { n: Math.floor(hours) })
    return days === 1 ? t('hub.ago.day') : days <= 30 ? t('hub.ago.days', { n: days }) : formatPartialDate(dayOf(new Date(at * 1000)), locale)
  }
}

/** A face, or the initials without one. The name stands beside it, so it is silent. */
export function Portrait({ project, face, name, className = 'size-12', plain, shape, src }: {
  project: string; face: number | null; name: NameParts; className?: string
  /** Without the size and the corners a face has in a list. */
  plain?: boolean
  /** Width by height of the face, where the tree tells it: the square picture is drawn in that shape again. */
  shape?: number
  src?: (face: number) => string
}) {
  const [failed, setFailed] = useState(false)
  const box = `${plain ? '' : 'person-face shrink-0 rounded-md'} block overflow-hidden bg-raised ${className}`
  if (face == null || failed) return <span aria-hidden="true" className={`${box} grid! place-items-center ${plain ? '' : 'text-sm'} font-semibold text-soft`}>{name.is_placeholder ? '?' : displayInitials(name)}</span>
  if (shape) return <span aria-hidden="true" className={`${box} relative`}><img src={src?.(face) ?? faceUrl(project, face)} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(true)} className="absolute left-0 top-1/2 h-auto w-full max-w-none -translate-y-1/2" style={{ aspectRatio: shape }} /></span>
  return <img src={src?.(face) ?? faceUrl(project, face)} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(true)} className={`${box} object-cover`} />
}

/** ♥ spouse, ↑ parents, ↓ children, as in the desktop app; siblings only when nobody is closer. */
function useRelatives() {
  const nameOf = useNameOf()
  return ({ family: f }: PersonLine): string[] => {
    const names = (some: NameParts[]) => joinCapped(some.map(nameOf), 2)
    const lines = [f.spouses.length && `♥ ${names(f.spouses)}`, f.parents.length && `↑ ${names(f.parents)}`,
      f.children.length && `↓ ${joinCapped(f.children.map(nameOf), 3)}`].filter(l => !!l) as string[]
    return lines.length ? lines : f.siblings.length ? [`~ ${names(f.siblings)}`] : []
  }
}

/** A person in a list. With `onPick` the row is a button that chooses them, with `href` a link; else it only tells. */
export function PersonRow({ project, person, href, onPick, note, end }: { project: string; person: PersonLine; /** Before everything else that is said about them. */ note?: ReactNode; href?: string; onPick?: () => void; end?: ReactNode }) {
  const nameOf = useNameOf(), relatives = useRelatives()
  const life = personLifeSummary({ birth_date: person.birth_date ?? undefined, birth_year: person.birth_year ?? undefined, death_date: person.death_date ?? undefined, death_year: person.death_year ?? undefined, birth_place: shortPlace(person.birth_place) ?? undefined })
  const near = relatives(person), lines = near.length + (note ? 1 : 0) + (life ? 1 : 0)
  const inner = (
    <>
      {/* Beside the name on a phone, where the lines below it can go on for long. */}
      <Portrait project={project} face={person.face} name={person} className={`size-12 ${lines > 2 ? 'self-start mt-1 wide:self-center wide:mt-0' : ''}`} />
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{nameOf(person)}</span>
        {note && <span className="block text-sm">{note}</span>}
        {life && <span className="block text-sm text-soft">{life}</span>}
        {near.map(l => <span key={l} className="block pl-[0.9em] -indent-[0.9em] text-sm text-soft wide:truncate wide:pl-0 wide:indent-0">{l}</span>)}
      </span>
      {end}
    </>
  )
  const cls = 'flex w-full items-center gap-3 py-2 text-left'
  if (onPick) return <button type="button" onClick={onPick} data-person={person.id} className={`${cls} hover:bg-veil/8`}>{inner}</button>
  if (href) return <a href={href} data-person={person.id} className={`${cls} hover:bg-veil/8`}>{inner}</a>
  return <div className={cls}>{inner}</div>
}
