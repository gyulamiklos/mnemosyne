/** Small pieces of the plain screens. */
import type { ReactNode } from 'react'
import { LineLetters, useLines } from '../../src/lineMarks'
import type { Mode } from '../../src/look'
import { useSettings } from '../../src/SettingsContext'
import { Icon, IconButton, Segmented, type IconName } from '../../src/ui'
import type { Person } from '../model/family'
import { useNameOf } from '../model/store'
import { lifeLine, useRelatives } from '../parts/people'
import { Portrait, RingPortrait } from '../parts/pictures'
import { href } from '../../src/hub/route'
import { useText } from '../texts'

export function Page({ title, about, actions, children }: { title: string; about?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-5xl px-4 pt-4 pb-10 wide:px-8 wide:pt-8">
      <header className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-60"><h1 className="font-title text-2xl font-semibold leading-tight text-balance">{title}</h1>{about && <p className="mt-1 text-soft">{about}</p>}</div>
        {actions}
      </header>
      {children}
    </div>
  )
}

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-8 first:mt-0">
      <div className="mb-2 flex min-h-control items-center justify-between gap-3"><h2 className="font-title text-lg font-semibold">{title}</h2>{action}</div>
      {children}
    </section>
  )
}

/** Dark or light, for the reader: both in sight in the menu of a phone. */
export function ModeChoice() {
  const t = useText(), { mode, setMode } = useSettings()
  return (
    <div className="px-5 pt-2 pb-3">
      <p aria-hidden="true" className="mb-1.5 text-sm text-soft">{t('mode')}</p>
      <Segmented<Mode> label={t('mode')} value={mode} onChange={setMode} className="w-full *:h-11! *:flex-1"
        options={[{ value: 'light', label: t('mode.light'), icon: 'sun', withText: true }, { value: 'dark', label: t('mode.dark'), icon: 'moon', withText: true }]} />
    </div>
  )
}

/** The same as one press: what it changes to is its name. */
export function useOtherMode() {
  const t = useText(), { mode, setMode } = useSettings(), to: Mode = mode === 'dark' ? 'light' : 'dark'
  return { icon: (to === 'light' ? 'sun' : 'moon') as IconName, label: t(to === 'light' ? 'mode.toLight' : 'mode.toDark'), onClick: () => setMode(to) }
}
export const ModeButton = () => <IconButton size="md" {...useOtherMode()} />

/** The face in a list. Where the look follows the family lines, it has their ring. */
export function ListFace({ person, className = 'size-12', size = 48 }: { person: Person; className?: string; size?: number }) {
  return useLines() ? <RingPortrait person={person} size={size} /> : <Portrait person={person} className={`person-face shrink-0 rounded-full ${className}`} />
}

/** A person in a list: face, name, years and place, the closest relatives. */
export function PersonRow({ person, onClick, end }: { person: Person; onClick?: () => void; end?: ReactNode }) {
  const nameOf = useNameOf(), relatives = useRelatives(), own = useLines()?.of.get(person.id) ?? []
  const inner = (
    <>
      <ListFace person={person} />
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{nameOf(person)}<LineLetters lines={own} className="ml-1.5 text-sm" /></span>
        {lifeLine(person) && <span className="block text-sm text-soft">{lifeLine(person)}</span>}
        {relatives(person.id).slice(0, 2).map(l => <span key={l} className="block truncate text-sm text-soft">{l}</span>)}
      </span>
      {end}
    </>
  )
  const cls = 'flex w-full items-center gap-3 py-2 text-left hover:bg-veil/8'
  return onClick ? <button type="button" onClick={onClick} className={cls}>{inner}</button> : <a href={href('person', person.id)} className={cls}>{inner}</a>
}

/** A line that leads somewhere, for instance to the draft. */
export function Notice({ icon, title, hint, to }: { icon: IconName; title: string; hint?: string; to: string }) {
  return (
    <a href={to} className="flex min-h-14 items-center gap-3 rounded-lg border border-line bg-sheet px-4 py-3 hover:border-edge">
      <Icon name={icon} className="size-5 text-link" />
      <span className="min-w-0 flex-1"><span className="block font-medium">{title}</span>{hint && <span className="block text-sm text-soft">{hint}</span>}</span>
      <Icon name="chevron-right" className="size-5 text-soft" />
    </a>
  )
}

export const Years = ({ children }: { children: ReactNode }) => <span className="tabular-nums">{children}</span>
