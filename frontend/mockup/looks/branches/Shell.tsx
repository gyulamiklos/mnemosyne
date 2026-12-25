import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon, IconButton, SearchField } from '../../../src/ui'
import { sortPeople, useFamily, useNameOf, useSession } from '../../model/store'
import { useFrame, useWide } from '../../../src/hub/frame'
import { shortName } from '../../parts/people'
import { RingPortrait } from '../../parts/pictures'
import { Scroller } from '../../../src/hub/Scroller'
import { href, navigate, openOver, useOverlay, useRoute } from '../../../src/hub/route'
import { ModeButton, PersonRow } from '../../screens/bits'
import { usePlaces } from '../../screens/Shell'
import { useText } from '../../texts'
import { useOwnLines, useView } from './lines'
import { matches, PersonColumn } from './Person'

/** From here on there is room for the people beside the work. */
const LIST_FROM = 1200

/**
 * On a computer, as in the desktop app: a command field, the tabs, and under them three columns that
 * stay (people, the work, the chosen person). On a phone the work alone, with the places at the bottom.
 */
export function Shell({ children }: { children: ReactNode }) {
  const t = useText(), nameOf = useNameOf()
  const wide = useWide(), roomy = useFrame().width >= LIST_FROM
  const { screen } = useRoute()
  const { person } = useFamily(), { me, signOut } = useSession()
  const { main, work } = usePlaces(), { who, setWho } = useView()
  const search = useOverlay('search')
  // The tree fills the page; everything else scrolls.
  const content = screen === 'tree' ? <main className="relative min-h-0 min-w-0 flex-1 overflow-clip">{children}</main> : <Scroller className="min-h-0 min-w-0 flex-1"><div className="flex min-h-full flex-col">{children}</div></Scroller>

  if (!wide) {
    const waiting = work.reduce((n, w) => n + w.count, 0)
    return (
      <div className="flex h-full flex-col">
        {content}
        <nav aria-label={t('nav.main')} className="flex shrink-0 justify-between border-t border-line bg-sheet px-1.5 pb-(--safe-bottom)">
          {[{ to: 'home', icon: 'home', label: 'nav.home', here: screen === 'home' } as const, ...main].map(p => (
            <a key={p.to} href={href(p.to)} aria-current={p.here ? 'page' : undefined} className={`relative flex min-h-15 min-w-15 flex-col items-center justify-center gap-1 px-1 text-[0.82rem] ${p.here ? 'font-bold text-ink' : 'font-medium text-soft'}`}>
              {p.here && <span aria-hidden="true" className="absolute inset-x-1 -top-px h-[3px] bg-action" />}
              <span className="relative"><Icon name={p.icon} className="size-6" />{p.to === 'home' && waiting > 0 && <span aria-hidden="true" className="absolute -right-3 -top-1.5 rounded-full bg-action px-1.5 text-[0.72rem] font-bold leading-[1.1rem] text-on-action tabular-nums ring-2 ring-sheet">{waiting}</span>}</span>
              {t(p.label)}
            </a>
          ))}
        </nav>
      </div>
    )
  }
  const mine = person.get(me ?? 0), chosen = screen === 'photos' || screen === 'events' ? person.get(who ?? 0) : undefined
  const beside = roomy && ['tree', 'person', 'photos', 'events', 'event'].includes(screen)
  return (
    <div className="flex h-full flex-col">
      <header className="shrink-0 border-b border-line bg-sheet">
        <div className="grid h-15 grid-cols-[1fr_minmax(18rem,34rem)_1fr] items-center gap-6 px-5">
          <a href={href('home')} aria-current={screen === 'home' ? 'page' : undefined} className="flex w-fit items-center gap-2.5 text-ink"><span aria-hidden="true" className="bust size-7" /><span className="text-[1.15rem] font-semibold tracking-[-0.01em] whitespace-nowrap">{t('app.name')}</span></a>
          <button type="button" onClick={() => search.open()} className="flex h-control min-w-0 items-center gap-2.5 rounded-lg border border-edge bg-raised px-3 text-left text-sm text-soft hover:border-ink"><Icon name="search" /><span className="sr-only">{t('search')}: </span><span className="truncate">{t('search.placeholder')}</span></button>
          <span className="flex items-center justify-end gap-2">
            {mine && <a href={href('person', mine.id)} aria-label={nameOf(mine)} className="flex items-center gap-2 rounded-lg px-2 py-1 text-sm font-medium hover:bg-veil/6"><RingPortrait person={mine} size={36} />{shortName(mine)}</a>}
            <ModeButton />
            <IconButton icon="power" size="md" label={t('nav.signout')} onClick={() => signOut()} />
          </span>
        </div>
        <nav aria-label={t('nav.main')} className="flex px-2">
          {[...main, ...work].map(p => (
            <a key={p.to} href={href(p.to)} aria-current={p.here ? 'page' : undefined} className={`relative flex h-10 items-center gap-1.5 px-3 text-[0.95rem] whitespace-nowrap ${p.here ? 'font-semibold text-ink' : 'text-soft hover:text-ink'}`}>
              {t(p.label)}{p.count > 0 && <span className="rounded-full bg-action px-1.5 text-xs font-semibold leading-5 text-on-action tabular-nums">{p.count}</span>}
              {p.here && <span aria-hidden="true" className="absolute inset-x-1 bottom-0 h-0.5 bg-action" />}
            </a>
          ))}
        </nav>
      </header>
      <div className="flex min-h-0 flex-1">
        {beside && <PeopleColumn />}
        {content}
        {chosen && <aside aria-label={nameOf(chosen)} className="relative w-93 shrink-0 overflow-y-auto border-l border-line bg-sheet">
          <IconButton icon="close" size="md" label={t('close')} onClick={() => setWho(null)} className="absolute! right-2 top-2 z-10" />
          <PersonColumn key={chosen.id} person={chosen} />
        </aside>}
      </div>
    </div>
  )
}

/** Everybody, beside whatever one is doing. Choosing somebody changes what the middle is about. */
function PeopleColumn() {
  const t = useText(), index = useFamily()
  const { screen, id } = useRoute(), sheet = useOverlay('sheet')
  const { who, setWho, inTree } = useView(), lines = useOwnLines()
  const [query, setQuery] = useState('')
  const list = useRef<HTMLUListElement>(null)
  const here = screen === 'tree' ? Number(sheet.value) : screen === 'person' ? Number(id) : screen === 'event' ? 0 : who
  const people = sortPeople(index, index.family.persons.filter(p => matches(p, query) && lines.picked(lines.person(p))))
  const choose = (p: number) => {
    if (screen === 'tree') { if (inTree.current.has(p)) openOver('sheet', p); else navigate(`${href('tree', p)}?sheet=${p}`) }
    else if (screen === 'photos' || screen === 'events') setWho(who === p ? null : p)
    else navigate(href('person', p))
  }
  useEffect(() => { list.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }) }, [here])
  return (
    <aside aria-label={t('nav.people')} className="flex w-68 shrink-0 flex-col border-r border-line bg-rail">
      <div className="p-3"><SearchField size="md" label={t('person.filter')} value={query} onChange={setQuery} /></div>
      {!people.length && <p className="px-4 text-sm text-soft">{t(query ? 'person.noMatch' : 'lines.none')}</p>}
      <ul ref={list} className="min-h-0 flex-1 overflow-y-auto pb-3">{people.map(p => <li key={p.id} aria-current={p.id === here || undefined} className="people-row px-3"><PersonRow person={p} onClick={() => choose(p.id)} /></li>)}</ul>
    </aside>
  )
}
