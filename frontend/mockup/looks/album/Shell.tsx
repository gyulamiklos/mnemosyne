import type { ReactNode } from 'react'
import { IconButton } from '../../../src/ui'
import { useFamily, useNameOf, useSession } from '../../model/store'
import { useFrame, useWide } from '../../../src/hub/frame'
import { shortName } from '../../parts/people'
import { Portrait } from '../../parts/pictures'
import { Scroller } from '../../../src/hub/Scroller'
import { href, useOverlay, useRoute } from '../../../src/hub/route'
import { ModeButton } from '../../screens/bits'
import { usePlaces } from '../../screens/Shell'
import { useText } from '../../texts'

/** The places as words: on top on a computer, as in the desktop app, and at the bottom on a phone. */
export function Shell({ children }: { children: ReactNode }) {
  const t = useText(), nameOf = useNameOf()
  const wide = useWide(), roomy = useFrame().width >= 1200
  const { screen } = useRoute()
  const { person } = useFamily(), { me, signOut } = useSession()
  const { main, work } = usePlaces()
  const search = useOverlay('search')
  // The tree fills the page; everything else scrolls.
  const content = screen === 'tree' ? <main className="relative min-h-0 flex-1 overflow-clip">{children}</main> : <Scroller className="min-h-0 flex-1"><div className="flex min-h-full flex-col">{children}</div></Scroller>

  if (!wide) {
    const waiting = work.some(w => w.count > 0)
    return (
      <div className="flex h-full flex-col">
        {content}
        <nav aria-label={t('nav.main')} className="flex shrink-0 justify-between bg-sheet px-2 pb-(--safe-bottom) shadow-[0_-1px_0_var(--color-line)]">
          {[{ to: 'home', label: 'nav.home', here: screen === 'home' } as const, ...main].map(p => (
            <a key={p.to} href={href(p.to)} aria-current={p.here ? 'page' : undefined} className={`relative flex min-h-14 min-w-11 items-center justify-center px-1 text-[0.94rem] ${p.here ? 'font-semibold text-link' : 'text-soft'}`}>
              {t(p.label)}
              {p.here && <span aria-hidden="true" className="absolute inset-x-1 bottom-3 h-0.5 bg-action" />}
              {p.to === 'home' && waiting && !p.here && <span aria-hidden="true" className="absolute right-[-0.3rem] top-3.5 size-2 rounded-full bg-action" />}
            </a>
          ))}
        </nav>
      </div>
    )
  }
  const mine = person.get(me ?? 0)
  return (
    <div className="flex h-full flex-col">
      <header className="flex h-16 shrink-0 items-center gap-4 pl-(--edge) pr-6">
        <a href={href('home')} aria-label={t('app.name')} aria-current={screen === 'home' ? 'page' : undefined} className="flex shrink-0 items-center gap-2.5 text-link"><span aria-hidden="true" className="bust size-7" />{roomy && <span className="font-title text-[1.15rem] font-semibold tracking-[-0.01em] whitespace-nowrap">{t('app.name')}</span>}</a>
        <nav aria-label={t('nav.main')} className="ml-2 flex min-w-0 flex-1">
          {[...main, ...work].map(p => (
            <a key={p.to} href={href(p.to)} aria-current={p.here ? 'page' : undefined} className={`relative flex h-10 items-center gap-1.5 px-[clamp(0.4rem,0.9vw,0.8rem)] text-[0.95rem] whitespace-nowrap ${p.here ? 'font-semibold text-ink' : 'text-soft hover:text-ink'}`}>
              {t(p.label)}{p.count > 0 && <span className="rounded-sm bg-action px-1.5 text-[0.8rem] font-semibold leading-5 text-on-action tabular-nums">{p.count}</span>}
              {p.here && <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-0.5 bg-action" />}
            </a>
          ))}
        </nav>
        <IconButton icon="search" size="md" label={t('search')} onClick={() => search.open()} />
        {mine && <a href={href('person', mine.id)} aria-label={nameOf(mine)} className="flex shrink-0 items-center gap-2.5 text-sm font-medium hover:underline"><Portrait person={mine} className="medallion h-9 w-7.5" />{roomy && shortName(mine)}</a>}
        <ModeButton />
        <IconButton icon="power" size="md" label={t('nav.signout')} onClick={() => signOut()} />
      </header>
      {content}
    </div>
  )
}
