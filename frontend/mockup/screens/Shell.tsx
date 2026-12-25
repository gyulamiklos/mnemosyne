import type { ReactNode } from 'react'
import { Button, Icon, IconButton, type IconName } from '../../src/ui'
import { useHome, useSession } from '../model/store'
import { useWide } from '../../src/hub/frame'
import { Scroller } from '../../src/hub/Scroller'
import { Sheet } from '../../src/hub/Sheet'
import { href, useOverlay, useRoute, type Screen } from '../../src/hub/route'
import { ModeButton, ModeChoice } from './bits'
import { useText, type TextKey } from '../texts'

/** The places of the app, for the bar at the bottom, the bar on top and the menu. */
export function usePlaces() {
  const { role } = useSession(), { toReview, draftSize, openQuestions } = useHome()
  const { screen } = useRoute()
  const here: Partial<Record<Screen, Screen>> = { person: 'people', event: 'events' }
  const at = here[screen] ?? screen
  const place = (to: Screen, icon: IconName, count = 0) => ({ to, icon, count, label: `nav.${to === 'settle' ? 'upload' : to}` as TextKey, here: at === to })
  return {
    /** The four everybody uses, on a phone within reach of the thumb. */
    main: [place('tree', 'tree'), place('people', 'people'), place('photos', 'photo'), place('events', 'calendar')],
    work: [
      ...(role === 'admin' ? [place('review', 'check', toReview)] : []),
      ...(role === 'editor' ? [place('draft', 'edit', draftSize), ...(openQuestions == null ? [] : [place('settle', 'upload', openQuestions)])] : []),
      place('send', 'share'),
    ],
  }
}

export function Shell({ children }: { children: ReactNode }) {
  const t = useText()
  const wide = useWide()
  const { screen } = useRoute()
  const { signOut } = useSession()
  const { main, work } = usePlaces()
  const search = useOverlay('search'), menu = useOverlay('menu')
  const count = (n: number) => n > 0 && <span className="rounded-full bg-action px-1.5 text-xs font-semibold text-on-action tabular-nums">{n}</span>
  const content = screen === 'tree' ? <main className="relative min-h-0 flex-1 overflow-clip">{children}</main> : <Scroller className="min-h-0 flex-1">{children}</Scroller>

  if (wide) return (
    <div className="flex h-full flex-col">
      <header className="flex shrink-0 items-center gap-1 border-b border-line bg-sheet px-5 py-2">
        <a href={href('home')} className="mr-4 font-title text-lg font-semibold">{t('app.name')}</a>
        <nav aria-label={t('nav.main')} className="flex flex-1 gap-1">
          {[...main, ...work].map(p => (
            <a key={p.to} href={href(p.to)} aria-current={p.here ? 'page' : undefined} className={`flex h-control items-center gap-2 rounded-lg px-3 text-sm font-medium ${p.here ? 'bg-raised text-ink' : 'text-soft hover:text-ink'}`}>{t(p.label)}{count(p.count)}</a>
          ))}
        </nav>
        <Button variant="quiet" size="md" icon="search" onClick={() => search.open()}>{t('search')}</Button>
        <ModeButton />
        <Button variant="quiet" size="md" onClick={() => signOut()}>{t('nav.signout')}</Button>
      </header>
      {content}
    </div>
  )
  return (
    <div className="flex h-full flex-col">
      <header className="flex shrink-0 items-center gap-1 border-b border-line bg-sheet pl-4 pr-1 pt-(--safe-top)">
        <a href={href('home')} className="flex min-h-12 flex-1 items-center font-title text-lg font-semibold">{t('app.name')}</a>
        <IconButton icon="search" size="md" label={t('search')} onClick={() => search.open()} />
        <IconButton icon="list" size="md" label={t('nav.more')} onClick={() => menu.open()} />
      </header>
      {content}
      <nav aria-label={t('nav.main')} className="grid shrink-0 grid-cols-4 border-t border-line bg-sheet pb-(--safe-bottom)">
        {main.map(p => (
          <a key={p.to} href={href(p.to)} aria-current={p.here ? 'page' : undefined} className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-medium ${p.here ? 'text-link' : 'text-soft'}`}>
            <Icon name={p.icon} className="size-6" />{t(p.label)}
          </a>
        ))}
      </nav>
    </div>
  )
}

/** On a phone: everything that has no place in the bar at the bottom. */
export function MenuSheet({ onClose }: { onClose: () => void }) {
  const t = useText()
  const { work } = usePlaces()
  const { signOut } = useSession()
  return (
    <Sheet title={t('nav.more')} onClose={onClose}>
      <nav className="px-3">
        {work.map(p => (
          <a key={p.to} href={href(p.to)} className="flex min-h-14 items-center gap-3 rounded-lg px-2 hover:bg-veil/8">
            <Icon name={p.icon} className="size-5 text-soft" /><span className="flex-1">{t(p.label)}</span>
            {p.count > 0 && <span className="rounded-full bg-action px-2 text-sm font-semibold text-on-action">{p.count}</span>}
          </a>
        ))}
      </nav>
      <ModeChoice />
      <div className="px-3"><button type="button" className="flex min-h-14 w-full items-center gap-3 rounded-lg px-2 text-left hover:bg-veil/8" onClick={() => signOut()}><Icon name="power" className="size-5 text-soft" />{t('nav.signout')}</button></div>
    </Sheet>
  )
}
