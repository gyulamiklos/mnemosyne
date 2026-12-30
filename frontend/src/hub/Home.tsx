import type { ReactNode } from 'react'
import { displayInitials, useSettings, useT } from '../SettingsContext'
import { EmptyState, Icon, Skeleton, type IconName } from '../ui'
import { ApiError, photoUrl } from './api'
import { Column, Head, Part, PRIMARY, SECONDARY } from './bits'
import { useHasTree, useHome, useMay, useMe, useOwnT, useWork } from './data'
import { useWide } from './frame'
import { Mark } from './Mark'
import { PersonRow, Portrait, shortName, useAgo, useNameOf, useWhen } from './people'
import { PhotoRows } from './PhotoRows'
import { href, navigate, openOver, useOverlay } from './route'
import { counted } from './Review'
import { useSending } from './sending'
import { FirstTree } from './Settle'
import { Problem } from './states'
import type { Day, Home as Shown, News as Item } from './types'

export function Home() {
  const t = useT(), wide = useWide(), me = useMe()
  const home = useHome(), menu = useOverlay('menu'), search = useOverlay('search')
  const mine = home.data?.me ?? null, hello = t('hub.start.hello', { name: mine ? shortName(mine) : me.name })
  const { seesPhotos, send: sends } = useMay(), empty = !useHasTree()
  // There is a tree, but not for this link: it is of another branch.
  const missing = home.error instanceof ApiError && home.error.status === 404
  const trouble: ReactNode = home.data ? null
    : empty && me.role === 'administrator' ? <Column className="pb-10"><FirstTree /></Column>
    : empty || missing ? <EmptyState icon="tree" title={t('hub.emptyTitle')} hint={t('hub.empty')} />
      : home.error ? <Problem error={home.error} retry={() => home.refetch()} /> : null
  const loading = !empty && home.isPending && !home.error

  const opening = home.data ? <Lead home={home.data} /> : loading && <Opening />
  const send = (look: string) => sends && !trouble && <a href={href('send')} className={look}><Icon name="photo" className="size-5" />{t('hub.nav.send')}</a>
  if (wide) return (
    <>
      <Head column={trouble ? 'reading' : undefined} title={home.data?.title ?? (loading ? '\u00a0' : hello)} about={home.data && hello}>{send(PRIMARY)}</Head>
      {trouble ? <>{trouble}<Column className="pb-10"><Waiting home={home.data} /></Column></> : (
        <div className="grid flex-1 grid-cols-[minmax(0,1fr)_minmax(20rem,25rem)] pb-12 [--edge:1.5rem]" aria-busy={loading || undefined}>
          <div className="min-w-0">{opening}{home.data && <News home={home.data} />}</div>
          <div className="min-w-0 px-6"><Waiting home={home.data} />{home.data ? <Days home={home.data} /> : <Lines />}</div>
        </div>
      )}
    </>
  )
  return (
    <div className="relative pb-8 [--edge:1rem]" aria-busy={loading || undefined}>
      <header className="px-4 pt-[calc(0.75rem+var(--safe-top))] pb-4">
        <div className="mb-3 flex items-center justify-between gap-3">
          <Mark />
          <button type="button" aria-label={t('hub.more.title')} onClick={() => menu.open()} className="relative shrink-0">
            <Portrait project={home.data?.tree ?? ''} face={mine?.face ?? null} name={mine ?? { name: me.name }} className="size-11!" />
            <span className="absolute -right-1.5 -bottom-1.5 grid size-5 place-items-center rounded-full bg-raised ring-2 ring-page"><Icon name="chevron-down" className="size-3" /></span>
          </button>
        </div>
        <h1 className="text-title leading-tight font-semibold tracking-[-0.01em] text-balance [overflow-wrap:anywhere]">{trouble ? hello : home.data?.title ?? <Skeleton className="inline-block h-6 w-3/4 align-middle" />}</h1>
        {!trouble && <p className="mt-0.5 text-soft">{hello}</p>}
      </header>
      {opening}
      <div className={`px-4 ${opening ? 'pt-5' : ''}`}>
        {!trouble && <a href={href('tree')} className={`${PRIMARY} mb-3 w-full`}><Icon name="tree" className="size-5" />{t('hub.start.tree')}</a>}
        {send(`${SECONDARY} mb-3 w-full`)}
        {!trouble && <button type="button" onClick={() => search.open()} className="ui-search mb-3 flex h-12 w-full items-center gap-2.5 rounded-lg border border-edge bg-raised px-3 text-left text-soft"><Icon name="search" className="size-5" /><span className="sr-only">{t('hub.find')}: </span>{t(seesPhotos ? 'hub.find.hint' : 'hub.member.find')}</button>}
        <Waiting home={home.data} />
        {loading && <Lines />}
      </div>
      {trouble}
      {home.data && <><News home={home.data} /><div className="px-4"><Days home={home.data} /></div></>}
    </div>
  )
}

const Lines = () => <div className="mt-10 space-y-5">{[0, 1, 2].map(i => <div key={i} className="flex items-center gap-3"><Skeleton className="size-14" /><div className="flex-1 space-y-2"><Skeleton className="h-4 w-3/5" /><Skeleton className="h-3.5 w-2/5" /></div></div>)}</div>

/** The room of the opening photo and the two lines below it, so that what follows does not jump under a finger. */
const Opening = () => <div><Skeleton className="aspect-3/2 max-h-[70dvh] w-full rounded-none" /><div className="px-(--edge) pt-3"><div className="flex h-6 items-center"><Skeleton className="h-4 w-3/5" /></div><div className="flex h-[1.286rem] items-center"><Skeleton className="h-3.5 w-2/5" /></div></div></div>

/** The photo that opens the page, whole. A photo of a photo in portrait would fill a computer's screen, so there it has a limit. */
function Lead({ home: { lead, tree } }: { home: Shown }) {
  const t = useT(), when = useWhen()
  if (!lead) return null
  const { photo, event } = lead
  const picture = <img src={photoUrl(tree, photo.id, 1280)} alt={event ? '' : t('hub.photo')} fetchPriority="high" className="max-h-[70dvh] w-full bg-raised object-cover" style={{ aspectRatio: photo.width / photo.height }} />
  if (!event) return picture
  return (
    <a href={href('event', event.id)} className="group block">
      {picture}
      <span className="block px-(--edge) pt-3"><span className="block font-medium group-hover:underline">{event.title ?? t('hub.event')}</span><span className="block text-sm text-soft">{when(event)}</span></span>
    </a>
  )
}

/** What waits for whoever is signed in. It must not ask for the first page itself: on a hub without a tree that has no answer,
 *  and asking anew each time this is drawn draws it again, without end. */
function Waiting({ home }: { home?: Shown }) {
  const t = useOwnT(), me = useMe(), may = useMay(), hasTree = useHasTree(), { draft, toReview, newcomers, upload } = useWork(), { items, phase, sent } = useSending()
  const line = (icon: IconName, title: string, hint: string | null, to: string) => (
    <a key={title} href={to} className="flex min-h-16 items-center gap-3.5 bg-sheet px-4 py-3 transition-colors hover:bg-raised">
      <Icon name={icon} className="size-5 text-link" />
      <span className="min-w-0 flex-1"><span className="block font-medium">{title}</span>{hint && <span className="block text-sm text-soft">{hint}</span>}</span>
      <Icon name="chevron-right" className="size-4 text-soft" />
    </a>
  )
  return (
    <div className="flex flex-col gap-0.5 overflow-hidden rounded-xl empty:hidden">
      {me.role === 'newcomer' && <div data-newcomer className="flex min-h-16 items-center gap-3.5 bg-sheet px-4 py-3"><Icon name="info" className="size-5 text-link" /><p className="min-w-0 flex-1"><span className="block font-medium">{t('hub.start.newcomer')}</span><span className="block text-sm text-soft">{t('hub.start.newcomerHint')}</span></p></div>}
      {(me.sight || may.edit) && hasTree && me.person_id == null && <button type="button" onClick={() => openOver('myself')} className="flex min-h-16 items-center gap-3.5 bg-sheet px-4 py-3 text-left transition-colors hover:bg-raised"><Icon name="faces" className="size-5 text-link" /><span className="min-w-0 flex-1"><span className="block font-medium">{t(me.claims_id == null ? 'hub.myself.title' : 'hub.myself.said')}</span><span className="block text-sm text-soft">{t(me.claims_id == null ? 'hub.myself.hint' : 'hub.myself.saidHint')}</span></span><Icon name="chevron-right" className="size-4 text-soft" /></button>}
      {home?.restart_due && <div className="flex min-h-16 items-center gap-3.5 bg-sheet px-4 py-3"><Icon name="refresh" className="size-5 text-link" /><p className="min-w-0 flex-1"><span className="block font-medium">{t('hub.start.restart')}</span><span className="block text-sm text-soft">{t('hub.start.restartHint')}</span></p></div>}
      {home?.packages_old && <div className="flex min-h-16 items-center gap-3.5 bg-sheet px-4 py-3"><Icon name="warning" className="size-5 text-link" /><p className="min-w-0 flex-1"><span className="block font-medium">{t('hub.start.packages')}</span><span className="block text-sm text-soft">{t('hub.start.packagesHint')}</span></p></div>}
      {newcomers > 0 && line('faces', t(newcomers === 1 ? 'hub.start.newcomersOne' : 'hub.start.newcomers', { n: newcomers }), t('hub.start.newcomersHint'), href('members'))}
      {phase === 'sending' && line('photo', t('hub.send.behind', { i: sent, n: items.length }), t('hub.send.stay'), href('send'))}
      {phase === 'failed' && line('warning', t('hub.send.notAll'), t('hub.send.notAllHint'), href('send'))}
      {toReview > 0 && line('check', t(toReview === 1 ? 'hub.start.reviewOne' : 'hub.start.review', { n: toReview }), t('hub.start.reviewHint'), href('review'))}
      {upload && line('upload', t('hub.settle.title'), upload.open ? counted(t, 'hub.settle.left', upload.open) : t('hub.settle.ready'), href('settle'))}
      {draft?.state === 'returned' && line('refresh', t('hub.start.returned'), draft.answer || t('hub.start.returnedHint'), href('draft'))}
      {draft?.state === 'submitted' && line('check', t('hub.start.submitted'), t('hub.start.submittedHint'), href('draft'))}
    </div>
  )
}

function News({ home }: { home: Shown }) {
  const t = useT(), ago = useAgo(), nameOf = useNameOf(), wide = useWide()
  const line = (n: Item) => {
    const { about } = n, open = about?.id == null ? null : about.kind === 'document' ? href('documents', about.id) : href(about.kind, about.id)
    const first = n.by[0], by = n.by.map(b => b.name).join(', ') || t('hub.news.somebody')
    const where = about && (about.kind === 'person' ? nameOf(about) : about.title), more = n.kind !== 'photos' && n.count > 1 ? t('hub.news.more', { n: n.count - 1 }) : null
    const inner = (
      <>
        <Portrait project={home.live} face={first?.face ?? null} name={{ name: by }} />
        <span className="min-w-0"><span className={`block font-medium ${open ? 'group-hover:underline' : ''}`}>{t(`hub.news.${n.kind}${n.kind === 'photos' && n.count === 1 ? 'One' : ''}`, { by, n: n.count })}</span><span className="block text-sm text-soft">{[[where, more].filter(Boolean).join(' '), ago(n.at)].filter(Boolean).join(', ')}</span></span>
      </>
    )
    const cls = 'group flex min-h-12 items-center gap-3 px-(--edge)'
    return (
      <li key={n.id}>
        {open ? <a href={open} className={cls}>{inner}</a> : <div className={cls}>{inner}</div>}
        {n.photos.length > 0 && <div className="mt-3"><PhotoRows photos={n.photos} src={p => photoUrl(home.live, p.id, 640)} label={() => where ? `${t('hub.photo')}: ${where}` : t('hub.photo')} onOpen={() => navigate(open ?? href('photos'))} row={wide ? 220 : 130} gap={2} /></div>}
      </li>
    )
  }
  return <div className="mt-10"><Part title={t('hub.start.new')} bleed>{home.news.length ? <ul className="space-y-5">{home.news.map(line)}</ul> : <p className="px-(--edge) text-soft">{t('hub.start.noNews')}</p>}</Part></div>
}

function Days({ home }: { home: Shown }) {
  const t = useT(), when = useWhen(), { lang } = useSettings()
  const soon = (d: Day) => <span className="shrink-0 self-start pt-1 text-sm text-soft tabular-nums">{d.in_days === 0 ? t('hub.day.today') : d.in_days === 1 ? t('hub.day.tomorrow') : t('hub.day.in', { n: d.in_days })}</span>
  return (
    <div className="mt-10">
      <Part title={t('hub.start.days')}>
        {!home.days.length && <p className="text-soft">{t('hub.start.noDays')}</p>}
        <ul lang={lang}>
          {home.days.map(d => (
            <li key={`${d.kind}-${d.person?.id ?? d.event?.id}`}>
              {d.person ? <PersonRow project={home.tree} person={d.person} href={href('person', d.person.id)} note={t('hub.day.birthday', { n: d.years })} end={soon(d)} />
                : d.event && (
                  <a href={href('event', d.event.id)} className="flex min-h-14 items-center gap-3 py-2 hover:bg-veil/8">
                    {d.photo ? <img src={photoUrl(home.tree, d.photo, 320)} alt="" loading="lazy" className="person-face shrink-0 rounded-md object-cover" /> : <span className="person-face grid shrink-0 place-items-center rounded-md bg-raised text-soft"><Icon name="calendar" /></span>}
                    <span className="min-w-0 flex-1"><span className="block font-medium">{d.event.title ?? t('hub.event')}</span><span className="block text-sm text-soft">{d.kind === 'event' ? when(d.event) : t(d.years === 1 ? 'hub.day.anniversaryOne' : 'hub.day.anniversary', { n: d.years })}</span></span>
                    {soon(d)}
                  </a>
                )}
            </li>
          ))}
        </ul>
      </Part>
    </div>
  )
}
