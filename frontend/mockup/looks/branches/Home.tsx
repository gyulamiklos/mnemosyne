import { LINE_LETTERS } from '../../../src/familyLines'
import { LineBand, lineColour, useLines } from '../../../src/lineMarks'
import { Icon, type IconName } from '../../../src/ui'
import { LEAD } from '../../model/seed'
import { useAgo, useFamily, useHome, useNameOf, useSession, type Day } from '../../model/store'
import { useWide } from '../../../src/hub/frame'
import { shortName, shortPlace, useDate } from '../../parts/people'
import { photoUrl, RingPortrait, thumbUrl } from '../../parts/pictures'
import { href, useOverlay } from '../../../src/hub/route'
import { useText } from '../../texts'
import { Part, Prints } from './bits'
import { useOwnLines, useView } from './lines'

export function Home() {
  const t = useText(), date = useDate(), wide = useWide()
  const index = useFamily(), { me } = useSession(), lines = useOwnLines()
  const menu = useOverlay('menu'), search = useOverlay('search')
  const lead = index.photo.get(LEAD.photo), event = index.event.get(LEAD.event), mine = index.person.get(me ?? 0)
  const hello = <h1 className="text-[1.6rem] font-semibold leading-tight tracking-[-0.015em]">{t('home.hello', { name: shortName(mine) })}</h1>
  const opening = lead && event && (
    <a href={href('event', event.id)} className="group block">
      <img src={photoUrl(lead)} alt="" fetchPriority="high" className="w-full object-cover wide:rounded-lg" style={{ aspectRatio: lead.width / lead.height }} />
      <LineBand lines={lines.event(event)} className="h-1.5! wide:mt-1.5" />
      <span className="mt-3 block px-(--edge) text-[1.25rem] font-semibold leading-snug group-hover:underline wide:px-0">{event.title}</span><span className="mt-0.5 block px-(--edge) text-soft wide:px-0">{[date(event.date), shortPlace(event.place)].filter(Boolean).join(', ')}</span>
    </a>
  )
  if (wide) return (
    <div className="mx-auto w-full max-w-[90rem] px-8 pt-8 pb-16">
      <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(22rem,1fr)] gap-10">
        <div>{opening}</div>
        <div className="min-w-0">{hello}<div className="mt-4"><Waiting /></div><div className="mt-8"><Days /></div></div>
      </div>
      <div className="mt-12"><Heads /></div>
      <div className="mt-12"><News /></div>
    </div>
  )
  return (
    <div className="bg-sheet pb-10">
      <div className="px-(--edge) pt-[calc(0.6rem+var(--safe-top))] pb-3">
        <div className="flex items-center gap-2.5">
          <span aria-hidden="true" className="bust size-7" /><span className="flex-1 text-[1.1rem] font-semibold tracking-[-0.01em]">{t('app.name')}</span>
          {mine && <button type="button" aria-label={t('nav.more')} onClick={() => menu.open()} className="flex min-h-12 items-center gap-1 pl-2"><RingPortrait person={mine} size={44} /><Icon name="chevron-down" className="size-4 text-soft" /></button>}
        </div>
        <button type="button" onClick={() => search.open()} className="mt-2 flex h-12 w-full items-center gap-2.5 rounded-lg border border-edge bg-page px-3 text-left text-soft"><Icon name="search" className="size-5" /><span className="sr-only">{t('search')}: </span><span className="truncate">{t('search.placeholder')}</span></button>
      </div>
      {opening}
      <div className="px-(--edge) pt-8">
        {hello}<div className="mt-3"><Waiting /></div>
        <div className="mt-9"><Heads /></div>
        <div className="mt-9"><News /></div>
        <div className="mt-9"><Days /></div>
      </div>
    </div>
  )
}

/** The way into each line: the grandparent it is named after. It opens the tree with that line picked. */
function Heads() {
  const t = useText(), nameOf = useNameOf(), wide = useWide()
  const index = useFamily(), { heads, of, nameOf: lineName, start } = useLines()!, { setLine, setWho } = useView()
  if (!heads.length) return null
  return (
    <Part title={t(heads.length === 4 ? 'lines.title' : 'lines.some')}>
      <ul className="heads" style={{ gridTemplateColumns: `repeat(${heads.length}, minmax(0, 1fr))` }}>
        {heads.map(h => {
          const person = index.person.get(h.id)!
          return (
            <li key={h.line} className="min-w-0"><a href={href('tree')} onClick={() => { setWho(null); setLine(h.line) }} title={nameOf(person)} className="head-line group" style={{ '--line': lineColour(h.line) } as React.CSSProperties}>
              <span className="head-face"><RingPortrait person={person} size={wide ? 96 : 66} /></span>
              <span className="mt-1.5 block w-full truncate font-semibold group-hover:underline">{lineName(h.line)}</span>
              <span className="block text-sm text-soft tabular-nums"><b className="mr-1" style={{ color: 'var(--line)' }}>{LINE_LETTERS[h.line]}</b>{t('people.n', { n: [...of.values()].filter(l => l.includes(h.line)).length })}</span>
            </a></li>
          )
        })}
      </ul>
      {start && <p className="mt-3 text-sm text-soft">{t('lines.from', { name: nameOf(index.person.get(start.id)) })}</p>}
    </Part>
  )
}

/** What waits for the person who is signed in. */
function Waiting() {
  const t = useText(), { draftSize, toReview, openQuestions, returned } = useHome()
  const line = (icon: IconName, title: string, hint: string | undefined, to: string) => (
    <a key={title} href={to} className="group flex min-h-16 items-center gap-3.5 rounded-xl bg-action px-4 py-3 text-on-action hover:bg-action-hover">
      <Icon name={icon} className="size-5" />
      <span className="min-w-0 flex-1"><span className="block font-semibold">{title}</span>{hint && <span className="block text-sm opacity-85">{hint}</span>}</span>
      <Icon name="chevron-right" className="size-4" />
    </a>
  )
  return (
    <div className="space-y-2 empty:hidden">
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
      <ul className="grid gap-x-10 gap-y-5 wide:grid-cols-3">
        {news.map(n => {
          const by = index.person.get(n.by), event = n.kind === 'event' || n.kind === 'photos'
          return (
            <li key={n.id} className={n.photos ? 'wide:col-span-3' : ''}>
              <a href={href(event ? 'event' : 'person', n.on)} className="group flex min-h-12 items-center gap-3.5">
                {by && <RingPortrait person={by} size={48} />}
                <span className="min-w-0"><span className="block font-semibold leading-snug group-hover:underline">{t(`news.${n.kind}`, { by: shortName(by), n: n.photos?.length ?? 0 })}</span><span className="block text-soft wide:text-sm">{event ? index.event.get(n.on)?.title : nameOf(index.person.get(n.on))}, {ago(n.hoursAgo)}</span></span>
              </a>
              {n.photos && <div className="mt-3"><Prints photos={n.photos.flatMap(id => index.photo.get(id) ?? [])} list={`event:${n.on}`} row={wide ? 220 : 130} plain /></div>}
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
            <li key={d.key}><a href={href(person ? 'person' : 'event', d.person ?? d.event)} className="group flex min-h-14 items-center gap-3.5 py-1.5">
              <span className="grid w-12 shrink-0 place-items-center">{person ? <RingPortrait person={person} size={48} /> : photo ? <img src={thumbUrl(photo)} alt="" className="h-10 w-12 rounded object-cover" /> : <Icon name="calendar" className="size-6 text-soft" />}</span>
              <span className="min-w-0 flex-1"><span className="block font-semibold leading-snug group-hover:underline">{person ? nameOf(person) : index.event.get(d.event!)?.title}</span><span className="block text-soft wide:text-sm">{t(`day.${d.kind}`, { n: d.years })}, {when(d)}</span></span>
            </a></li>
          )
        })}
      </ul>
    </Part>
  )
}
