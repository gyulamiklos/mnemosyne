/** One photo over the page: who is on it, when and where it was, and what is known about it. */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { useT } from '../SettingsContext'
import { Button, Icon, IconButton } from '../ui'
import { ApiError, faceUrl, photoUrl } from './api'
import { useMay, usePhoto, usePhotosOf, useSentFaces } from './data'
import { FrameContext, useFrame } from './frame'
import { Portrait, shortPlace, useDate, useNameOf, yearsOf } from './people'
import { PhotoStage } from './PhotoStage'
import { href, navigate, openOver, useOverlay, useRoute } from './route'
import { Problem } from './states'
import type { DatedPhoto, PhotoFace } from './types'
import { useGive } from './Give'

export function PhotoViewer({ id, onClose }: { id: number; onClose: () => void }) {
  const t = useT(), date = useDate(), { list } = useRoute(), frame = useFrame()
  const { photos, tree, error, retry } = usePhotosOf(list, id)
  const [chrome, setChrome] = useState(true), [names, setNames] = useState(false), [bar, setBar] = useState(0)
  const foot = useRef<HTMLDivElement>(null)
  const about = usePhoto(id).data, sent = useSentFaces()[0], who = useOverlay('who'), text = useOverlay('text'), give = useGive(`photo:${id}`)
  const at = photos?.findIndex(p => p.id === id) ?? -1, photo = photos?.[at]
  useLayoutEffect(() => {
    if (!foot.current) return
    const read = () => setBar(foot.current?.offsetHeight ?? 0), watch = new ResizeObserver(read)
    read(); watch.observe(foot.current)
    return () => watch.disconnect()
  }, [!photo])
  // Without face recognition on the hub, a photo that has come here has no faces until somebody marks them.
  const nameOf = useNameOf(), may = useMay(), mayMark = may.edit, [mark, setMark] = useState<Mark | null>(null), marking = mark?.photo === id ? mark : null, known = about?.faces.length
  useEffect(() => { setMark(null) }, [id, known])
  const close = <IconButton data-autofocus autoFocus icon="close" size="md" label={t('hub.close')} onClick={onClose} />
  if (!photo || !photos || !tree) return (
    <div role="dialog" aria-modal="true" aria-label={t('hub.viewer')} className="photo-stage on-photo grid place-items-center text-ink">
      {photos ? <Problem error={new ApiError(404)} retry={retry} /> : error ? <Problem error={error} retry={retry} /> : <p role="status" className="text-soft">{t('hub.loading')}</p>}
      <div className="absolute bottom-[calc(0.5rem+var(--safe-bottom))] right-2">{close}</div>
    </div>
  )
  // As sharp as the screen, and one step more for whoever enlarges it.
  const size = Math.max(frame.width, frame.height) * Math.min(devicePixelRatio, 3) * 1.2 > 1280 ? 2560 : 1280
  const turn = (to: number) => openOver('photo', photos[to].id), faces = about?.faces ?? [], events = about?.events ?? []
  const open = (f: PhotoFace) => { if (f.person) navigate(href('person', f.person.id)); else if (may.send && !sent.includes(f.id)) who.open(f.id) }
  const said = (f: PhotoFace) => f.person ? nameOf(f.person) : t(sent.includes(f.id) ? 'hub.photo.sent' : may.send ? 'hub.who.title' : 'images.unnamed')
  const room = { width: frame.width, height: frame.height - (chrome ? bar : 0) }
  const label = faces.some(f => f.person) ? t('hub.photoOf', { names: faces.flatMap(f => f.person ? [nameOf(f.person)] : []).join(', ') }) : t('hub.photo')

  return (
    <div role="dialog" aria-modal="true" aria-label={t('hub.viewer')} className="on-photo absolute inset-0 text-ink">
      {/* Held by its edges and a pixel under the bar: measured sizes are whole numbers, a phone's screen often is not, and the page would show through the gap. */}
      <div className="absolute inset-x-0 top-0 overflow-clip" style={{ bottom: chrome ? Math.max(0, bar - 1) : 0 }}>
        <FrameContext value={room}>
          <PhotoStage photos={photos} src={p => photoUrl(tree, p.id, size)} at={at} onTurn={turn} onClose={onClose} onTap={marking ? undefined : () => setChrome(!chrome)} label={label}
            over={p => marking ? <Marker photo={p} mark={marking} onMark={setMark} /> : names && p.id === about?.photo.id && faces.map((f, i) => (
              // The faces of a group stand too close for their names: they have numbers, and the names are below.
              <div key={f.id} className="photo-face pointer-events-none" style={placeOf(f, p)}>
                <span aria-hidden="true" className="absolute inset-0 rounded-md border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.5)]" />
                <button type="button" data-face={f.id} aria-label={said(f)} onClick={() => open(f)} className="pointer-events-auto absolute left-1/2 top-1/2 size-full min-h-11 min-w-11 -translate-1/2 rounded-md" />
                <span aria-hidden="true" className="absolute left-1/2 top-full -mt-2 -translate-x-1/2 rounded bg-black/85 px-1.5 text-sm font-semibold leading-5 text-white tabular-nums">{i + 1}</span>
              </div>
            ))} />
        </FrameContext>
      </div>
      <div ref={foot} data-no-pan className={`absolute inset-x-0 bottom-0 bg-black pb-(--safe-bottom) ${chrome ? '' : 'invisible'}`}>
        <div className="h-[8.75rem]">
          {marking ? (
            <div className="flex h-full flex-col justify-center gap-2 px-4">
              <p role="status">{t(marking.at ? 'hub.mark.fit' : 'hub.mark.tap')}</p>
              <div className="buttons">
                <IconButton size="md" variant="secondary" icon="minus" label={t('hub.mark.smaller')} disabled={!marking.at} onClick={() => setMark({ ...marking, size: marking.size / 1.25 })} />
                <IconButton size="md" variant="secondary" icon="plus" label={t('hub.mark.larger')} disabled={!marking.at} onClick={() => setMark({ ...marking, size: marking.size * 1.25 })} />
                <Button size="md" variant="primary" className="flex-1" disabled={!marking.at} onClick={() => who.open(boxOf(marking, photo).join())}>{t('hub.who.title')}</Button>
              </div>
            </div>
          ) : names && faces.length > 0 ? (
            <div className="strip flex h-full touch-pan-x items-center gap-1 overflow-x-auto px-3">
              {faces.map((f, i) => (
                <button key={f.id} type="button" onClick={() => open(f)} className="flex w-24 shrink-0 flex-col items-center gap-0.5 self-start pt-2 text-sm leading-tight">
                  <Portrait plain project={tree} face={f.id} name={f.person ?? { is_placeholder: true }} className="size-11 rounded-md" src={face => faceUrl(tree, face)} />
                  <span className="line-clamp-3 max-w-full [overflow-wrap:anywhere]"><span className="text-soft tabular-nums">{i + 1} </span>{said(f)}</span>
                  {f.person && <span className="text-sm text-soft tabular-nums">{yearsOf(f.person)}</span>}
                </button>
              ))}
            </div>
          ) : (
            <div className="flex h-full items-start gap-3 overflow-y-auto touch-pan-y px-4 pt-2">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{date(photo.date) ?? t('hub.person.noDate')}</p>
                {events.map(e => <a key={e.id} href={href('event', e.id)} className="flex min-h-11 items-center text-soft"><span className="min-w-0 truncate"><span className="underline underline-offset-4">{e.title ?? t('hub.event')}</span>{e.place && `, ${shortPlace(e.place)}`}</span></a>)}
                {about?.texts.map(d => <button key={d.id} type="button" onClick={() => text.open(`${d.id}:${d.title}`)} className="flex min-h-11 w-full items-center gap-2 text-left text-soft"><Icon name="text" /><span className="truncate underline underline-offset-4">{d.title}</span></button>)}
              </div>
              <span aria-live="polite" className="shrink-0 text-soft tabular-nums">{t('hub.of', { i: at + 1, n: photos.length })}</span>
            </div>
          )}
        </div>
        <Film project={tree} photos={photos} at={at} turn={turn} />
        <div className="flex h-13 items-center gap-1 px-1.5">
          <IconButton icon="chevron-left" size="md" label={t('hub.prev')} disabled={at === 0} onClick={() => turn(at - 1)} />
          <IconButton icon="chevron-right" size="md" label={t('hub.next')} disabled={at === photos.length - 1} onClick={() => turn(at + 1)} />
          <span className="flex-1" />
          {faces.length > 0 && <Button size="md" icon="faces" active={names} onClick={() => { setMark(null); setNames(!names) }}>{t('hub.photo.names')}</Button>}
          {mayMark && about && <IconButton icon="faces" size="md" label={t('hub.mark.start')} active={!!marking} onClick={() => setMark(marking ? null : { photo: id, at: null, size: Math.min(photo.width, photo.height) * 0.16 })} />}
          {give && <IconButton icon="edit" size="md" label={t('hub.give.open')} onClick={give} />}
          {close}
        </div>
      </div>
    </div>
  )
}

export const placeOf = ({ box: [x1, y1, x2, y2] }: Pick<PhotoFace, 'box'>, { width, height }: DatedPhoto) =>
  ({ left: `${x1 / width * 100}%`, top: `${y1 / height * 100}%`, width: `${(x2 - x1) / width * 100}%`, height: `${(y2 - y1) / height * 100}%` })

/** Where somebody's face is: the middle and the side of a square, in pixels of the photo. */
export interface Mark { photo: number; at: { x: number; y: number } | null; size: number }
export function boxOf({ at, size }: Mark, { width, height }: DatedPhoto) {
  const side = Math.round(Math.min(Math.max(size, 24), width, height)), x = Math.round(Math.min(Math.max(at!.x - side / 2, 0), width - side)), y = Math.round(Math.min(Math.max(at!.y - side / 2, 0), height - side))
  return [x, y, x + side, y + side]
}
/** The whole photo takes the tap. With the keyboard Enter puts the square in the middle and the arrows move it. */
export function Marker({ photo, mark, onMark }: { photo: DatedPhoto; mark: Mark; onMark: (m: Mark) => void }) {
  const t = useT(), box = mark.at && boxOf(mark, photo)
  const put = (x: number, y: number) => onMark({ ...mark, at: { x: Math.min(Math.max(x, 0), photo.width), y: Math.min(Math.max(y, 0), photo.height) } })
  function click(e: MouseEvent) {
    const r = e.currentTarget.getBoundingClientRect()
    if (e.detail) put((e.clientX - r.left) / r.width * photo.width, (e.clientY - r.top) / r.height * photo.height)
    else if (!mark.at) put(photo.width / 2, photo.height / 2)
  }
  function key(e: KeyboardEvent) {
    const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (!way || !mark.at) return
    e.preventDefault()
    put(mark.at.x + way[0] * mark.size / 5, mark.at.y + way[1] * mark.size / 5)
  }
  return (
    <button type="button" data-mark aria-label={t('hub.mark.tap')} onClick={click} onKeyDown={key} className="absolute inset-0 cursor-crosshair">
      {box && <span className="photo-face pointer-events-none rounded-md border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.5),0_0_0_100vmax_rgb(0_0_0/0.35)]" style={placeOf({ box: box as PhotoFace['box'] }, photo)} />}
    </button>
  )
}

const FRAME = 38
/** The film the photo is on. Only for the eye and the finger: the arrows do the same for everybody else. Only the part in sight is there. */
function Film({ project, photos, at, turn }: { project: string; photos: DatedPhoto[]; at: number; turn: (to: number) => void }) {
  const box = useRef<HTMLDivElement>(null), { width } = useFrame(), many = Math.ceil(width / FRAME)
  const [first, setFirst] = useState(() => Math.max(0, at - (many >> 1)))
  useEffect(() => { box.current!.scrollLeft = at * FRAME - (width - FRAME) / 2 }, [at, width])
  return (
    <div ref={box} aria-hidden="true" onScroll={e => setFirst(Math.floor(e.currentTarget.scrollLeft / FRAME))} className="strip h-11 touch-pan-x overflow-x-auto">
      <div className="relative h-full" style={{ width: photos.length * FRAME - 2 }}>
        {photos.slice(Math.max(0, first - 4), first + many + 5).map((p, n) => {
          const i = Math.max(0, first - 4) + n
          return <button key={p.id} type="button" tabIndex={-1} onClick={() => turn(i)} style={{ left: i * FRAME }} className={`absolute top-0 h-11 w-9 bg-raised ${i === at ? 'outline-2 -outline-offset-2 outline-link' : 'opacity-55'}`}><img src={photoUrl(project, p.id, 320)} alt="" decoding="async" draggable={false} className="size-full object-cover" /></button>
        })}
      </div>
    </div>
  )
}
