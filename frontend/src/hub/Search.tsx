import { useEffect, useState, type ReactNode } from 'react'
import { useT } from '../SettingsContext'
import { EmptyState, SearchField } from '../ui'
import { useMay, useSearch } from './data'
import { PersonRow, useNameOf, useWhen } from './people'
import { href, openOver, useOverlay } from './route'
import { Sheet } from './Sheet'
import { Problem } from './states'
import type { PersonLine } from './types'

/** What was typed, once the typing pauses. */
function useSettled(text: string): string {
  const [settled, setSettled] = useState(text)
  useEffect(() => { const timer = setTimeout(() => setSettled(text), 200); return () => clearTimeout(timer) }, [text])
  return settled
}

/** With `onPick` somebody who was found is chosen on the page behind, instead of opening their own. */
export function SearchSheet({ onClose, onPick }: { onClose: () => void; onPick?: (id: number) => void }) {
  const t = useT(), when = useWhen(), nameOf = useNameOf(), { seesPhotos } = useMay()
  // In the address, so that going back from a person finds the list as it was.
  const { value } = useOverlay('search'), typed = value === '1' || value == null ? '' : value
  const q = useSettled(typed).trim(), found = useSearch(q)
  const all = found.data
  const part = (title: string, some: { total: number; items: unknown[] }, rows: ReactNode) => some.total > 0 && (
    <section className="mt-6 first:mt-0">
      <h3 className="mb-1 font-semibold">{title} <span className="font-normal text-soft tabular-nums">{some.total}</span></h3>
      {rows}
      {some.total > some.items.length && <p className="py-2 text-sm text-soft">{t('hub.find.cut', { n: some.total - some.items.length })}</p>}
    </section>
  )
  const line = (to: string, title: string, about: string) => <a href={to} className="block min-h-11 py-2 hover:bg-veil/8"><span className="block font-medium">{title}</span>{about && <span className="block text-sm text-soft">{about}</span>}</a>
  return (
    <Sheet title={t('hub.find')} onClose={onClose}>
      <div className="px-5 pb-6">
        <SearchField data-autofocus size="md" maxLength={200} label={t(seesPhotos ? 'hub.find.hint' : 'hub.member.find')} value={typed} onChange={to => openOver('search', to || '1')} className="mb-4" />
        <p role="status" className="sr-only">{q && all && !found.isPlaceholderData ? t('hub.find.found', { n: all.people.total + all.events.total + all.documents.total }) : ''}</p>
        {!q ? <p className="text-soft">{t(seesPhotos ? 'hub.find.start' : 'hub.find.startPeople')}</p>
          : found.error ? <Problem error={found.error} retry={() => found.refetch()} />
            : !all ? <p className="text-soft">{t('hub.loading')}</p>
              : !all.people.total && !all.events.total && !all.documents.total ? <EmptyState icon="search" title={t('hub.find.none', { q })} hint={t('hub.find.noneHint')} />
                : <>
                    {part(t('hub.openPeople'), all.people, all.people.items.map(p => <PersonRow key={p.id} project={all.tree} person={p} {...onPick ? { onPick: () => onPick(p.id) } : { href: href('person', p.id) }} />))}
                    {part(t('hub.events'), all.events, all.events.items.map(e => <div key={e.id}>{line(href('event', e.id), e.title ?? t('hub.event'), when(e))}</div>))}
                    {part(t('hub.documents'), all.documents, all.documents.items.map(d => <div key={d.id}>{line(href('documents', d.id), d.title, [when(d), d.people.map(nameOf).join(', ')].filter(Boolean).join(' · '))}</div>))}
                  </>}
      </div>
    </Sheet>
  )
}

/** Choosing somebody of the tree: search, then a tap on the right one of them. */
export function PersonPicker({ label, onPick }: { label: string; onPick: (person: PersonLine, tree: string) => void }) {
  const t = useT()
  const [typed, setTyped] = useState(''), q = useSettled(typed).trim(), found = useSearch(q), all = found.data
  return (
    // In a form Enter would send it, unfinished.
    <div onKeyDown={e => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault() }}>
      <SearchField size="md" maxLength={200} label={label} value={typed} onChange={setTyped} />
      {q && (found.error ? <Problem error={found.error} retry={() => found.refetch()} />
        : all && (all.people.total
          ? <div className="mt-1 max-h-72 overflow-y-auto">{all.people.items.map(p => <PersonRow key={p.id} project={all.tree} person={p} onPick={() => onPick(p, all.tree)} />)}{all.people.total > all.people.items.length && <p className="py-2 text-sm text-soft">{t('hub.find.cut', { n: all.people.total - all.people.items.length })}</p>}</div>
          : <p className="py-3 text-sm text-soft">{t('hub.find.none', { q })}</p>))}
    </div>
  )
}
