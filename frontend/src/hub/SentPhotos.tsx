/** Photos that wait: looked through fast, one by one or as a whole, those that are alike beside each other. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useT } from '../SettingsContext'
import { Button, Checkbox, Icon, IconButton, Tag } from '../ui'
import { useReturnFocus } from '../ui/overlay'
import { photoUrl, sentFileUrl } from './api'
import { useEvents, useKept, useVerdicts, useWaiting } from './data'
import { isDate } from './dates'
import { FrameContext, useFrame } from './frame'
import { EventSelect } from './Gatherings'
import { useDate } from './people'
import { PhotoStage } from './PhotoStage'
import { href, openOver } from './route'
import { counted, togetherOf } from './Review'
import type { Alike, DatedPhoto, Sent, SentVerdict } from './types'

const noteOf = (s: Sent) => typeof s.payload.note === 'string' ? s.payload.note.trim() : ''
/** One that is in the tree already keeps the day it has there. */
const needsDay = (s: Sent) => !s.taken && s.known_image_id == null

/** Which event the photos of one row belong to, and what becomes of those without a day. Until somebody
 *  chooses, it is as whoever made the link has said. */
export function useWhere(photos: Sent[]) {
  const [chosen, choose] = useKept<{ event?: number | null; day?: boolean }>(['where', photos.length ? togetherOf(photos[0]) : ''], {})
  const events = useEvents().data?.events, own = photos.find(s => s.event)?.event ?? null
  const id = chosen.event === undefined ? own?.id : chosen.event, event = events?.find(e => e.id === id) ?? (own && own.id === id ? own : null)
  const day = event?.date?.length === 10 && isDate(event.date) ? event.date : null, gives = chosen.day ?? true
  return {
    event, day, gives, choose: (more: typeof chosen) => choose({ ...chosen, ...more }),
    of: (s: Sent): Partial<SentVerdict> => s.kind !== 'photo' ? {} : { ...event ? { event_id: event.id } : {}, ...day && gives && needsDay(s) ? { date: day } : {} },
  }
}
type Where = ReturnType<typeof useWhere>

export function SentPhotos({ photos, all, open, where, alike, looking }: { photos: Sent[]; all: Sent[]; open: boolean; where: Where; alike?: Alike; looking: boolean }) {
  const t = useT(), date = useDate(), { choices, choose } = useVerdicts()
  const mine = new Map(photos.map(s => [s.id, s])), everybody = new Map(all.map(s => [s.id, s]))
  const groups = open ? alike?.groups.filter(g => g.sent.some(s => mine.has(s.id))) ?? [] : [], grouped = new Set(groups.flatMap(g => g.sent.map(s => s.id)))
  const rest = photos.filter(s => !grouped.has(s.id)), dayless = photos.filter(needsDay).length
  const refuse = (some: Sent[]) => choose(Object.fromEntries(some.map(s => [s.id, { decision: 'refuse' as const }])))
  return (
    <div className="mb-9">
      {open && <div className="mb-7 max-w-xl space-y-2">
        <label className="block"><span className="mb-1.5 block text-sm text-soft">{t(photos.length === 1 ? 'hub.sent.whichOne' : 'hub.sent.which')}</span><EventSelect value={where.event?.id ?? null} onChange={event => where.choose({ event })} none={t('hub.gathering.noEvent')} /></label>
        {where.day && dayless > 0 && <Checkbox className="min-h-control gap-3! text-sm! *:size-5" label={counted(t, 'hub.sent.givesDay', dayless).replace('{date}', date(where.day) ?? '')} checked={where.gives} onChange={e => where.choose({ day: e.target.checked })} />}
      </div>}
      {groups.length > 0 && <section aria-label={t('hub.sent.alike')} className="mb-9">
        <h2 className="text-heading font-semibold">{t('hub.sent.alike')}</h2>
        <p className="mb-3 max-w-[62ch] text-soft">{t('hub.sent.alikeAbout')}</p>
        <ul className="space-y-3 wide:grid wide:grid-cols-[repeat(auto-fit,minmax(27rem,1fr))] wide:gap-3 wide:space-y-0">{groups.map(g => {
          const here = g.sent.flatMap(s => mine.get(s.id) ?? []), openOnes = here.filter(s => !choices[s.id]), kept = here.some(s => choices[s.id]?.decision === 'accept')
          return (
            <li key={g.sent[0].id} data-alike={g.sent.length} className="rounded-xl bg-sheet p-3">
              <ul className="grid grid-cols-2 gap-x-3 gap-y-4 wide:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]">
                {g.sent.map(({ id, same }) => {
                  const s = mine.get(id), other = everybody.get(id)
                  return s ? <Tile key={id} s={s} whole open={open} mark={(same || s.known_image_id != null) && <Tag>{t('hub.sent.same')}</Tag>} />
                    : other && <Tile key={id} s={other} whole mark={<a href={href('review', `sent-${id}`)} className="flex min-h-control items-center text-link underline underline-offset-4">{t('hub.sent.elsewhere')}</a>} />
                })}
                {g.tree.map(p => <InTree key={p.id} project={alike!.tree} photo={p} />)}
              </ul>
              {openOnes.length > 0 && (kept || g.tree.length > 0) && <Button size="md" className="mt-3 w-full wide:w-auto" onClick={() => refuse(openOnes)}>{t(kept ? 'hub.sent.refuseOthers' : 'hub.sent.refuseThese')}</Button>}
            </li>
          )
        })}</ul>
      </section>}
      {groups.length > 0 && rest.length > 0 && <h2 className="mb-3 text-heading font-semibold">{t('hub.sent.others')}</h2>}
      {rest.length > 0 && <ul aria-busy={looking || undefined} className={`grid gap-x-2 gap-y-4 ${rest.length > 4 ? 'grid-cols-3' : rest.length > 1 ? 'grid-cols-2' : 'grid-cols-1'} wide:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] wide:gap-x-3`}>{rest.map(s => <Tile key={s.id} s={s} open={open} whole={rest.length === 1} />)}</ul>}
    </div>
  )
}

function InTree({ project, photo }: { project: string; photo: DatedPhoto }) {
  const t = useT(), date = useDate()
  return (
    <li className="min-w-0">
      <button type="button" onClick={() => openOver('look', `${project}:${photo.id}`)} aria-label={`${t('hub.photo')}: ${t('hub.sent.inTree')}`} className="block w-full overflow-hidden rounded-md bg-raised"><img src={photoUrl(project, photo.id, 640)} alt="" loading="lazy" className="aspect-square w-full object-contain wide:max-h-96" /></button>
      <p className="mt-1.5 font-medium leading-snug">{t('hub.sent.inTree')}</p>
      <p className="text-sm text-soft">{date(photo.date) ?? t('hub.person.noDate')}</p>
    </li>
  )
}

/** `whole`: nothing of the picture is cut off, for comparing. */
function Tile({ s, whole, open, mark }: { s: Sent; whole?: boolean; open?: boolean; mark?: ReactNode }) {
  const t = useT(), date = useDate(), { choices, why, choose } = useVerdicts(), now = choices[s.id]?.decision, note = noteOf(s), name = s.file?.name ?? t('hub.photo')
  const set = (decision: 'accept' | 'refuse') => choose({ [s.id]: now === decision ? null : { decision } })
  return (
    <li data-sent={s.id} data-chosen={now} className="flex min-w-0 flex-col" role="group" aria-label={`${s.author}: ${name}`}>
      {s.file?.saved
        ? <button type="button" onClick={() => openOver('look', s.id)} aria-label={`${t('hub.photo')}: ${name}`} className={`relative block overflow-hidden rounded-md bg-raised ${now === 'accept' ? 'outline-3 outline-brand-500' : ''}`}>
          <img src={sentFileUrl(s.id)} alt="" loading="lazy" decoding="async" className={`w-full ${whole ? 'aspect-square object-contain wide:max-h-96' : 'aspect-square object-cover'} ${now === 'refuse' ? 'opacity-35 grayscale' : ''}`} /></button>
        : s.image_id == null && <span className="grid aspect-square place-items-center rounded-md bg-raised text-soft"><Icon name="photo" className="size-8" /></span>}
      <div className="mt-1.5 text-sm leading-snug">
        {s.gathering && <p className="font-medium [overflow-wrap:anywhere] wide:truncate">{s.author}</p>}
        <p className="text-soft">{date(s.taken) ?? t('hub.person.noDate')}</p>
        {note && <p data-excerpt className="mt-0.5 line-clamp-3 [overflow-wrap:anywhere]">{note}</p>}
        {mark && <div className="mt-1">{mark}</div>}
        {s.known_image_id != null && <p className="mt-1">{t('hub.sent.known')}</p>}
        {why[s.id] && <p role="alert" className="mt-1 text-red-300">{why[s.id]}</p>}
      </div>
      {open && <div className="mt-auto flex gap-1 pt-1.5">
        {s.file?.saved && <IconButton size="md" variant="secondary" icon="check" data-yes label={t('hub.review.accept')} active={now === 'accept'} onClick={() => set('accept')} className="w-auto! flex-1 scroll-my-28" />}
        <IconButton size="md" variant="secondary" icon="close" data-no label={t('hub.review.refuse')} active={now === 'refuse'} onClick={() => set('refuse')} className="w-auto! flex-1 scroll-my-28" />
      </div>}
    </li>
  )
}

/** One picture, large, on black: `project:number`, or the id of what somebody has sent. */
export function LookSheet({ value, onClose }: { value: string; onClose: () => void }) {
  const t = useT(), waiting = useWaiting(), [, project, number] = value.match(/^(\w+):(\d+)$/) ?? []
  const all = waiting.data?.items.filter((i): i is Sent => i.what === 'contribution' && i.kind === 'photo' && !!i.file?.saved) ?? [], one = all.find(s => s.id === value)
  if (one) return <Through photos={all.filter(s => togetherOf(s) === togetherOf(one))} one={one} onClose={onClose} />
  const src = project ? photoUrl(project, Number(number), 2560) : sentFileUrl(value, 2560)
  return <Look key={src} src={src} label={t('hub.photo')} onClose={onClose} />
}
function Look({ src, label, onClose }: { src: string; label: string; onClose: () => void }) {
  const t = useT(), [failed, setFailed] = useState(false)
  useReturnFocus()
  return (
    <div role="dialog" aria-modal="true" aria-label={label} className="photo-stage on-photo grid place-items-center text-ink" onClick={onClose}>
      {failed ? <p>{t('hub.photoFailed')}</p> : <img src={src} alt={label} onError={() => setFailed(true)} className="max-h-full max-w-full object-contain" />}
      <IconButton autoFocus icon="close" size="md" label={t('hub.close')} onClick={e => { e.stopPropagation(); onClose() }} className="absolute right-3 top-[calc(0.75rem+var(--safe-top))] bg-black/60!" />
    </div>
  )
}

/** The shape of each picture, from its small one: the hub does not tell it before a photo is in the tree. */
function useShapes(some: (Sent | undefined)[]) {
  const [shapes, setShapes] = useState<Record<string, { width: number; height: number }>>({}), ids = some.flatMap(s => s ? [s.id] : []).join()
  useEffect(() => {
    let here = true
    for (const id of ids.split(',')) {
      const picture = new Image()
      picture.onload = () => { if (here) setShapes(all => all[id] ? all : { ...all, [id]: { width: picture.naturalWidth, height: picture.naturalHeight } }) }
      picture.src = sentFileUrl(id)
    }
    return () => { here = false }
  }, [ids])
  return shapes
}

/** One after the other: a decision goes on to the next one that has none. */
function Through({ photos, one, onClose }: { photos: Sent[]; one: Sent; onClose: () => void }) {
  const t = useT(), date = useDate(), frame = useFrame(), { choices, choose } = useVerdicts(), at = photos.indexOf(one), now = choices[one.id]?.decision, note = noteOf(one)
  const [bar, setBar] = useState(0), foot = useRef<HTMLDivElement>(null), shapes = useShapes([photos[at - 1], one, photos[at + 1]])
  useReturnFocus()
  useLayoutEffect(() => {
    const read = () => setBar(foot.current?.offsetHeight ?? 0), watch = new ResizeObserver(read)
    read(); watch.observe(foot.current!)
    return () => watch.disconnect()
  }, [])
  const turn = (to: number) => openOver('look', photos[to].id)
  function decide(decision: 'accept' | 'refuse') {
    if (now === decision) { choose({ [one.id]: null }); return }
    choose({ [one.id]: { decision } })
    const next = [...photos.slice(at + 1), ...photos.slice(0, at)].find(s => !choices[s.id])
    if (next) openOver('look', next.id)
  }
  const left = photos.filter(s => !choices[s.id]).length, room = { width: frame.width, height: frame.height - bar }
  return (
    <div role="dialog" aria-modal="true" aria-label={t('hub.viewer')} className="on-photo absolute inset-0 bg-black text-ink">
      <div className="absolute left-0 top-0 overflow-clip" style={room}>
        <FrameContext value={room}>
          <PhotoStage photos={photos.map((s, i) => ({ id: i, ...shapes[s.id] ?? { width: 3, height: 2 } }))} src={p => sentFileUrl(photos[p.id].id, 2560)} at={at} onTurn={turn} onClose={onClose} label={`${t('hub.photo')}: ${one.author}`} />
        </FrameContext>
      </div>
      <div ref={foot} data-no-pan className="absolute inset-x-0 bottom-0 bg-black pb-(--safe-bottom)">
        <div className="mx-auto max-w-3xl px-4 pt-2">
          <div className="flex min-h-[4.5rem] items-start gap-3">
            <div className="min-w-0 flex-1"><p className="font-semibold [overflow-wrap:anywhere]">{one.author}</p><p className="text-soft">{date(one.taken) ?? t('hub.person.noDate')}</p>{note && <p className="max-h-24 touch-pan-y overflow-y-auto [overflow-wrap:anywhere]">{note}</p>}</div>
            <span aria-live="polite" className="shrink-0 text-right text-soft tabular-nums">{t('hub.of', { i: at + 1, n: photos.length })}<br />{left ? counted(t, 'hub.sent.left', left) : t('hub.review.ready')}</span>
          </div>
          <div className="buttons py-2">
            <Button size="md" icon="check" data-yes data-autofocus autoFocus className="flex-1" active={now === 'accept'} onClick={() => decide('accept')}>{t('hub.review.accept')}</Button>
            <Button size="md" icon="close" data-no className="flex-1" active={now === 'refuse'} onClick={() => decide('refuse')}>{t('hub.review.refuse')}</Button>
          </div>
          <div className="-mx-2.5 flex items-center gap-1 pb-1.5">
            <IconButton icon="chevron-left" size="md" label={t('hub.prev')} disabled={at === 0} onClick={() => turn(at - 1)} />
            <IconButton icon="chevron-right" size="md" label={t('hub.next')} disabled={at === photos.length - 1} onClick={() => turn(at + 1)} />
            <span className="flex-1" />
            <IconButton icon="close" size="md" label={t('hub.close')} onClick={onClose} />
          </div>
        </div>
      </div>
    </div>
  )
}
