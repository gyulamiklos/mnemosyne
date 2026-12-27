/**
 * What stands around every page: on a computer a rail that folds to its icons, on a phone icons with
 * their words at the foot. The hub and the look Alap of the mock-up say what is in it.
 */
import { useContext, type CSSProperties, type ReactNode } from 'react'
import { RAIL_LABEL, RAIL_SLIDES, RailButton, RailContext, RailEdge, RailTip, useRailFolded } from '../rail'
import { useT } from '../SettingsContext'
import { Icon, type IconName } from '../ui'
import { useWide } from './frame'
import { BRAND } from './Mark'
import { href, type Screen } from './route'
import { Scroller } from './Scroller'

export interface Place { to: Screen; icon: IconName; label: string; here: boolean; count?: number }

export function Shell({ foot, waiting, groups, me, actions, fills, above, children }: {
  /** On a phone, within reach of the thumb. */
  foot: Place[]
  /** Something waits behind the first of them. */
  waiting: boolean
  /** On a computer, everything. */
  groups: { title: string; places: Place[] }[]
  me?: { href: string; name: string; face: ReactNode } | null
  /** At the foot of the rail. */
  actions: { icon: IconName; label: string; onClick: () => void }[]
  /** The page fills the room and does not scroll: the tree. */
  fills?: boolean
  /** Stays at the top of the page while it scrolls. */
  above?: ReactNode
  children: ReactNode
}) {
  const t = useT(), wide = useWide()
  const [folded, setFolded] = useRailFolded()
  const page = fills ? <main className="relative min-h-0 min-w-0 flex-1 overflow-clip">{children}</main> : <Scroller className="min-h-0 min-w-0 flex-1"><div className="flex min-h-full flex-col">{children}</div></Scroller>
  // What stands above has kept clear of the edge of the screen already.
  const content = <div className="flex min-h-0 min-w-0 flex-1 flex-col">{above}<div className="flex min-h-0 flex-1 flex-col" style={above ? { '--safe-top': '0px' } as CSSProperties : undefined}>{page}</div></div>

  if (!wide) return (
    <div className="flex h-full flex-col">
      {content}
      <nav aria-label={t('hub.nav')} className={`flex shrink-0 bg-rail px-1.5 pb-(--safe-bottom) ${foot.length < 5 ? 'justify-around' : 'justify-between'}`}>
        {foot.map((p, i) => (
          <a key={p.to} href={href(p.to)} aria-current={p.here ? 'page' : undefined} className={`flex min-h-[3.75rem] min-w-14 flex-col items-center justify-center gap-1 text-sm leading-none tracking-[-0.01em] ${p.here ? 'font-semibold text-link' : 'text-soft'}`}>
            <span className="relative"><Icon name={p.icon} className="size-6" />{i === 0 && waiting && <span aria-hidden="true" className="absolute -right-1.5 -top-1 size-2.5 rounded-full bg-link ring-2 ring-rail" />}</span>
            {p.label}
          </a>
        ))}
      </nav>
    </div>
  )
  // The page takes its new width at once and is laid out once; only the rail itself slides.
  return (
    <div className="flex h-full" style={{ '--rail': folded ? '3.625rem' : '13.5rem' } as CSSProperties}>
      <div className="relative z-30 h-full w-(--rail) shrink-0">
        <RailContext value={folded}>
          <div id="rail" data-folded={folded || undefined} className={`rail absolute inset-y-0 left-0 flex w-(--rail) flex-col bg-rail ${RAIL_SLIDES}`}>
            <a href={href('home')} aria-label={folded ? BRAND : undefined} className="flex h-16 shrink-0 items-center gap-2.5 overflow-hidden px-[0.8125rem] text-link focus-visible:-outline-offset-2!"><span aria-hidden="true" className="bust size-8 shrink-0" />{!folded && <span className="word-mark tracking-tight whitespace-nowrap">{BRAND}</span>}</a>
            <div className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto px-2.5 pb-2.5">
              <nav aria-label={t('hub.nav')} className="shrink-0 grow pb-3">
                {groups.map(g => (
                  <div key={g.title} role="group" aria-label={g.title} className="mt-4">
                    <p aria-hidden="true" className="relative mb-1 h-5 px-2.5 text-xs leading-5 whitespace-nowrap text-soft">{folded ? <span className="absolute inset-x-2 top-1/2 h-px bg-line" /> : g.title}</p>
                    {g.places.map(p => <RailLink key={p.to} {...p} />)}
                  </div>
                ))}
              </nav>
              {me && <a href={me.href} aria-label={folded ? me.name : undefined} className="mb-1 flex h-11 shrink-0 items-center gap-2.5 rounded-lg px-0.5 text-sm font-medium hover:bg-veil/6 focus-visible:-outline-offset-2!">{me.face}{!folded && <span className="min-w-0 truncate">{me.name}</span>}</a>}
              {actions.map(a => <RailButton key={a.icon} {...a} />)}
            </div>
            <RailEdge folded={folded} onFold={setFolded} />
            {folded && <RailTip />}
          </div>
        </RailContext>
      </div>
      {content}
    </div>
  )
}

/** As RailButton, and a link: it can be opened in a new tab. */
function RailLink({ to, icon, label, here, count = 0 }: Place) {
  const folded = useContext(RailContext)
  const badge = count > 0 && <span className="h-4 min-w-4 rounded-full bg-action px-1 text-center text-[0.6875rem] leading-4 font-semibold text-on-action tabular-nums">{count}</span>
  return (
    <a href={href(to)} aria-current={here ? 'page' : undefined} aria-label={folded ? label : undefined}
      className={`rail-button relative flex h-control w-full items-center gap-2.5 rounded-lg px-2.5 text-sm transition-colors focus-visible:-outline-offset-2! ${here ? 'font-semibold text-ink-strong' : 'text-soft hover:bg-veil/6 hover:text-ink'}`}>
      <Icon name={icon} className={`h-[1.125rem] w-[1.125rem] ${here ? 'text-link' : ''}`} />
      {folded ? <span className="pointer-events-none absolute top-0.5 right-0.5 flex">{badge}</span> : <><span className={RAIL_LABEL}><span className="rail-word">{label}</span></span>{badge}</>}
    </a>
  )
}
