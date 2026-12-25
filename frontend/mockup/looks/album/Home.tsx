import { Icon, type IconName } from '../../../src/ui'
import { LEAD } from '../../model/seed'
import { useAgo, useFamily, useHome, useNameOf, useSession, type Day } from '../../model/store'
import { useWide } from '../../../src/hub/frame'
import { shortName, shortPlace, useDate } from '../../parts/people'
import { photoUrl, Portrait, thumbUrl } from '../../parts/pictures'
import { href, useOverlay } from '../../../src/hub/route'
import { useText } from '../../texts'
import { Part, Prints } from './bits'

/** The album opens on the dark leaf with one photograph; what waits for the reader is on the page after it. */
export function Home() {
  const t = useText(), date = useDate(), wide = useWide()
  const index = useFamily(), { me } = useSession()
  const menu = useOverlay('menu'), search = useOverlay('search')
  const lead = index.photo.get(LEAD.photo), event = index.event.get(LEAD.event), mine = index.person.get(me ?? 0)
  const hello = <h1 className="text-[2.1rem] font-medium leading-[1.15] tracking-[-0.01em]">{t('home.hello', { name: shortName(mine) })}</h1>
  const opening = lead && event && (
    <a href={href('event', event.id)} className="group block">
      <img src={photoUrl(lead)} alt="" fetchPriority="high" className="on-leaf w-full object-cover" style={{ aspectRatio: lead.width / lead.height }} />
      <span className="mt-6 block font-title text-[1.5rem] font-medium leading-snug group-hover:underline wide:text-[1.9rem]">{event.title}</span><span className="mt-1 block text-soft">{[date(event.date), shortPlace(event.place)].filter(Boolean).join(', ')}</span>
    </a>
  )
  if (wide) return (
    <>
      <div className="grid grid-cols-[minmax(0,1.55fr)_minmax(23rem,1fr)]">
        <div className="on-photo bg-leaf px-[clamp(2rem,4.5vw,5rem)] pt-10 pb-9">{opening}</div>
        <div className="min-w-0 bg-sheet px-10 pt-10 pb-10">{hello}<div className="mt-6"><Waiting /></div><div className="mt-10"><Days /></div></div>
      </div>
      <div className="px-(--edge) pt-12 pb-16"><News /></div>
    </>
  )
  return (
    <div className="pb-10">
      <div className="on-photo bg-leaf px-5 pt-[calc(0.75rem+var(--safe-top))] pb-8">
        <div className="mb-4 flex items-center gap-2.5">
          <span aria-hidden="true" className="bust size-7" /><span className="flex-1 font-title text-[1.1rem] font-medium">{t('app.name')}</span>
          {mine && <button type="button" aria-label={t('nav.more')} onClick={() => menu.open()} className="-mr-1 flex min-h-11 shrink-0 items-center gap-1.5 pl-2"><Portrait person={mine} className="h-10 w-8.5 rounded-[50%] border-2 border-white" /><Icon name="chevron-down" className="size-4 text-soft" /></button>}
        </div>
        {opening}
      </div>
      <div className="px-(--edge) pt-9">
        {hello}
        <button type="button" onClick={() => search.open()} className="mt-5 mb-7 flex h-12 w-full items-center gap-2.5 rounded-lg border border-edge bg-sheet px-3 text-left text-soft"><Icon name="search" className="size-5" /><span className="sr-only">{t('search')}: </span><span className="truncate">{t('search.placeholder')}</span></button>
        <Waiting />
        <div className="mt-11"><News /></div>
        <div className="mt-11"><Days /></div>
      </div>
    </div>
  )
}

/** What waits for the person who is signed in. */
function Waiting() {
  const t = useText(), { draftSize, toReview, openQuestions, returned } = useHome()
  const line = (icon: IconName, title: string, hint: string | undefined, to: string) => (
    <a key={title} href={to} className="group flex min-h-16 items-start gap-3.5 py-3">
      <Icon name={icon} className="mt-0.5 size-5 text-link" />
      <span className="min-w-0 flex-1"><span className="block font-semibold text-link group-hover:underline">{title}</span>{hint && <span className="block text-soft wide:text-sm">{hint}</span>}</span>
      <Icon name="chevron-right" className="mt-1 size-4 text-soft" />
    </a>
  )
  return (
    <div className="divide-y divide-line border-y border-line empty:hidden">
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
    <Part title={t('home.new')}>
      <ul className="grid gap-x-10 gap-y-7 wide:grid-cols-3">
        {news.map(n => {
          const by = index.person.get(n.by), event = n.kind === 'event' || n.kind === 'photos'
          return (
            <li key={n.id} className={n.photos ? 'wide:col-span-3' : ''}>
              <a href={href(event ? 'event' : 'person', n.on)} className="group flex min-h-12 items-center gap-4 px-1">
                {by && <Portrait person={by} className="medallion h-14 w-11.5 shrink-0" />}
                <span className="min-w-0"><span className="block font-title text-[1.05rem] font-medium leading-snug group-hover:underline">{t(`news.${n.kind}`, { by: shortName(by), n: n.photos?.length ?? 0 })}</span><span className="block text-soft wide:text-sm">{event ? index.event.get(n.on)?.title : nameOf(index.person.get(n.on))}, {ago(n.hoursAgo)}</span></span>
              </a>
              {n.photos && <div className="mt-4"><Prints photos={n.photos.flatMap(id => index.photo.get(id) ?? [])} list={`event:${n.on}`} row={wide ? 230 : 130} /></div>}
            </li>
          )
        })}
      </ul>
    </Part>
  )
}

function Days() {
  const t = useText(), nameOf = useNameOf()
  const index = useFamily(), { days } = useHome()
  const when = (d: Day) => d.inDays === 0 ? t('day.today') : d.inDays === 1 ? t('day.tomorrow') : t('day.in', { n: d.inDays })
  return (
    <Part title={t('home.days')}>
      {!days.length && <p className="text-soft">{t('home.noDays')}</p>}
      <ul>
        {days.map(d => {
          const person = d.person ? index.person.get(d.person) : undefined, photo = d.event ? index.photosAt.get(d.event)?.[0] : undefined
          return (
            <li key={d.key}><a href={href(person ? 'person' : 'event', d.person ?? d.event)} className="group flex min-h-14 items-center gap-4 px-1 py-2">
              <span className="grid w-12 shrink-0 place-items-center">{person ? <Portrait person={person} className="medallion h-14 w-11.5" /> : photo && <span className="mounted h-11! w-14! p-[3px]!"><img src={thumbUrl(photo)} alt="" className="size-full object-cover" /></span>}</span>
              <span className="min-w-0 flex-1"><span className="block font-title text-[1.05rem] font-medium leading-snug group-hover:underline">{person ? nameOf(person) : index.event.get(d.event!)?.title}</span><span className="block text-soft wide:text-sm">{t(`day.${d.kind}`, { n: d.years })}, {when(d)}</span></span>
            </a></li>
          )
        })}
      </ul>
    </Part>
  )
}
