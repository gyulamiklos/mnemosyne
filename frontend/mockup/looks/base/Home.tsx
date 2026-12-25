import { Icon, type IconName } from '../../../src/ui'
import { LEAD } from '../../model/seed'
import { useAgo, useFamily, useHome, useNameOf, useSession, type Day } from '../../model/store'
import { useWide } from '../../../src/hub/frame'
import { shortName, shortPlace, useDate } from '../../parts/people'
import { PhotoRows, photoUrl, Portrait, thumbUrl } from '../../parts/pictures'
import { Sheet } from '../../../src/hub/Sheet'
import { href, useOverlay } from '../../../src/hub/route'
import { ModeChoice } from '../../screens/bits'
import { usePlaces } from '../../screens/Shell'
import { useText } from '../../texts'
import { Head, Part } from '../../../src/hub/bits'

export function Home() {
  const t = useText(), date = useDate(), wide = useWide()
  const index = useFamily(), { me } = useSession()
  const menu = useOverlay('menu'), search = useOverlay('search')
  const lead = index.photo.get(LEAD.photo), event = index.event.get(LEAD.event), mine = index.person.get(me ?? 0)
  const hello = t('home.hello', { name: shortName(mine) })
  const opening = lead && event && (
    <a href={href('event', event.id)} className="group block">
      <img src={photoUrl(lead)} alt="" fetchPriority="high" className="w-full bg-raised object-cover" style={{ aspectRatio: lead.width / lead.height }} />
      <span className="block px-(--edge) pt-3"><span className="block text-[1.35rem] font-semibold leading-snug tracking-[-0.01em] group-hover:underline">{event.title}</span><span className="block text-soft">{[date(event.date), shortPlace(event.place)].filter(Boolean).join(', ')}</span></span>
    </a>
  )
  if (wide) return (
    <>
      <Head title={hello} />
      <div className="grid flex-1 grid-cols-[minmax(0,1fr)_25rem] pb-12 [--edge:1.5rem]">
        <div className="min-w-0">{opening}<News /></div>
        <div className="min-w-0 px-6"><Waiting /><Days /></div>
      </div>
    </>
  )
  return (
    <div className="relative pb-8 [--edge:1rem]">
      {opening}
      <div className="px-4 pt-8">
        <div className="mb-3 flex items-center gap-3">
          <h1 className="min-w-0 flex-1 text-[1.6rem] font-semibold leading-tight tracking-[-0.01em]">{hello}</h1>
          {mine && <button type="button" aria-label={t('nav.more')} onClick={() => menu.open()} className="relative shrink-0"><Portrait person={mine} className="size-12 rounded-md" /><span className="absolute -bottom-1.5 -right-1.5 grid size-6 place-items-center rounded-full bg-raised ring-2 ring-page"><Icon name="chevron-down" className="size-3.5" /></span></button>}
        </div>
        <button type="button" onClick={() => search.open()} className="ui-search mb-3 flex h-12 w-full items-center gap-2.5 rounded-lg border border-edge bg-raised px-3 text-left text-soft"><Icon name="search" className="size-5" /><span className="sr-only">{t('search')}: </span>{t('search.placeholder')}</button>
        <Waiting />
      </div>
      <News />
      <div className="px-4"><Days /></div>
    </div>
  )
}

/** What waits for the person who is signed in. */
function Waiting() {
  const t = useText(), { draftSize, toReview, openQuestions, returned } = useHome()
  const line = (icon: IconName, title: string, hint: string | undefined, to: string) => (
    <a key={title} href={to} className="flex min-h-16 items-center gap-3.5 bg-sheet px-4 py-3 transition-colors hover:bg-raised">
      <Icon name={icon} className="size-5 text-link" />
      <span className="min-w-0 flex-1"><span className="block font-medium">{title}</span>{hint && <span className="block text-sm text-soft">{hint}</span>}</span>
      <Icon name="chevron-right" className="size-4 text-soft" />
    </a>
  )
  return (
    <div className="flex flex-col gap-0.5 overflow-hidden rounded-xl empty:hidden">
      {toReview > 0 && line('check', t('home.review', { n: toReview }), t('home.reviewHint'), href('review'))}
      {returned && line('refresh', t('home.returned'), returned.reply, href(draftSize ? 'draft' : 'home'))}
      {draftSize > 0 && line('edit', t('home.draft', { n: draftSize }), t('home.draftHint'), href('draft'))}
      {!!openQuestions && line('upload', t('home.upload'), t('home.uploadHint', { n: openQuestions }), href('settle'))}
    </div>
  )
}

function News() {
  const t = useText(), ago = useAgo(), nameOf = useNameOf(), wide = useWide()
  const index = useFamily(), { news } = useHome()
  return (
    <div className="mt-10">
      <Part title={t('home.new')} bleed>
        <ul className="space-y-5">
          {news.map(n => {
            const by = index.person.get(n.by), event = n.kind === 'event' || n.kind === 'photos'
            return (
              <li key={n.id}>
                <a href={href(event ? 'event' : 'person', n.on)} className="group flex min-h-12 items-center gap-3 px-(--edge)">
                  {by && <Portrait person={by} className="size-12 shrink-0 rounded-md" />}
                  <span className="min-w-0"><span className="block font-medium group-hover:underline">{t(`news.${n.kind}`, { by: shortName(by), n: n.photos?.length ?? 0 })}</span><span className="block text-sm text-soft">{event ? index.event.get(n.on)?.title : nameOf(index.person.get(n.on))}, {ago(n.hoursAgo)}</span></span>
                </a>
                {n.photos && <div className="mt-3"><PhotoRows photos={n.photos.flatMap(id => index.photo.get(id) ?? [])} list={`event:${n.on}`} row={wide ? 220 : 130} gap={2} /></div>}
              </li>
            )
          })}
        </ul>
      </Part>
    </div>
  )
}

function Days() {
  const t = useText(), nameOf = useNameOf()
  const index = useFamily(), { days } = useHome()
  const when = (d: Day) => d.inDays === 0 ? t('day.today') : d.inDays === 1 ? t('day.tomorrow') : t('day.in', { n: d.inDays })
  const face = 'size-12 shrink-0 rounded-md'
  return (
    <div className="mt-10">
      <Part title={t('home.days')}>
        {!days.length && <p className="text-soft">{t('home.noDays')}</p>}
        <ul>
          {days.map(d => {
            const person = d.person ? index.person.get(d.person) : undefined, photo = d.event ? index.photosAt.get(d.event)?.[0] : undefined
            return (
              <li key={d.key}><a href={href(person ? 'person' : 'event', d.person ?? d.event)} className="group flex min-h-14 items-center gap-3 py-1.5">
                {person ? <Portrait person={person} className={face} /> : photo ? <img src={thumbUrl(photo)} alt="" className={`${face} object-cover`} /> : <span className={`${face} bg-raised`} />}
                <span className="min-w-0 flex-1"><span className="block font-medium group-hover:underline">{person ? nameOf(person) : index.event.get(d.event!)?.title}</span><span className="block text-sm text-soft">{t(`day.${d.kind}`, { n: d.years })}</span></span>
                <span className="shrink-0 text-sm text-soft tabular-nums">{when(d)}</span>
              </a></li>
            )
          })}
        </ul>
      </Part>
    </div>
  )
}

/** On a phone, behind one's own portrait: the work, dark or light, and signing out. */
export function MenuSheet({ onClose }: { onClose: () => void }) {
  const t = useText(), { work } = usePlaces(), { signOut } = useSession()
  const cls = 'flex min-h-14 w-full items-center gap-3.5 rounded-lg px-3 text-left hover:bg-veil/8'
  return (
    <Sheet title={t('nav.more')} onClose={onClose}>
      <nav aria-label={t('nav.work')} className="px-2">
        {work.map(p => <a key={p.to} href={href(p.to)} className={cls}><Icon name={p.icon} className="size-5 text-soft" /><span className="flex-1">{t(p.label)}</span>{p.count > 0 && <span className="rounded-md bg-raised px-2 text-sm font-semibold tabular-nums">{p.count}</span>}</a>)}
      </nav>
      <ModeChoice />
      <div className="px-2"><button type="button" className={cls} onClick={() => signOut()}><Icon name="power" className="size-5 text-soft" />{t('nav.signout')}</button></div>
    </Sheet>
  )
}
