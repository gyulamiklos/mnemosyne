import { useEffect, useRef, useState } from 'react'
import { Button, EmptyState, Icon, IconButton } from '../../../src/ui'
import { photoDate, type Face, type Photo } from '../../model/family'
import { photosByYear, photosOfList, useFamily, useNameOf } from '../../model/store'
import { FrameContext, useFrame, useWide } from '../../../src/hub/frame'
import { shortName, useDate, yearsOf } from '../../parts/people'
import { PhotoStage } from '../../parts/PhotoStage'
import { PhotoRows, Portrait, thumbUrl, usePhotoLabel } from '../../parts/pictures'
import { href, openOver, useOverlay, useRoute } from '../../../src/hub/route'
import { useText } from '../../texts'
import { Foot, Head, TimeScale } from '../../../src/hub/bits'

/** One sheet without a break. Where a year begins, it is written on the photograph. */
export function Photos() {
  const t = useText(), wide = useWide()
  const { family } = useFamily()
  const years = photosByYear(family.images)
  const marks = years.map(y => ({ id: `year-${y.year ?? 0}`, text: y.year == null ? t('photos.unknown') : String(y.year), count: y.photos.length }))
  const first = new Map(years.map((y, i) => [y.photos[0].id, marks[i]]))
  const scale = <TimeScale label={t('photos.years')} marks={marks} />
  return (
    <>
      <Head title={t('nav.photos')} about={t('photos.n', { n: family.images.length })}>{wide && <div className="w-[clamp(15rem,30vw,26rem)] shrink-0">{scale}</div>}</Head>
      {!years.length && <EmptyState icon="photo" title={t('photos.none')} />}
      <PhotoRows photos={years.flatMap(y => y.photos)} list="all" row={wide ? 250 : 170} gap={2} renderPhoto={(p, picture) => {
        const year = first.get(p.id)
        return <>{picture}{year && <span id={year.id} className="absolute left-0 top-0 scroll-mt-2 bg-page/85 px-2 text-[0.95rem] font-semibold leading-7 text-ink tabular-nums wide:scroll-mt-20">{year.text}</span>}</>
      }} />
      {!wide && <Foot className="px-2!">{scale}</Foot>}
    </>
  )
}

const BAR = 176      // under the photo on a phone, without the safe area
const ASIDE = 320, FILM = 76

/** The photo on black. On a phone everything is under it, on a computer the facts stand at the right. */
export function Viewer({ onClose }: { onClose: () => void }) {
  const t = useText(), date = useDate(), nameOf = useNameOf(), labelOf = usePhotoLabel()
  const wide = useWide(), frame = useFrame()
  const index = useFamily(), { list } = useRoute(), { value } = useOverlay('photo'), who = useOverlay('who')
  const id = Number(value)
  const found = photosOfList(index, list), photos = found.some(p => p.id === id) ? found : photosOfList(index, 'all')
  const at = photos.findIndex(p => p.id === id)
  const [names, setNames] = useState(false), [chrome, setChrome] = useState(true)
  const photo = photos[at]
  if (!photo) return null
  const turn = (to: number) => openOver('photo', photos[to].id, list)
  const events = index.eventsOn.get(photo.id) ?? [], faces = index.facesOn.get(photo.id) ?? []
  const open = (f: Face) => { if (f.person_id == null) who.open(f.id); else location.hash = href('person', f.person_id) }
  const size = { width: frame.width - (wide ? ASIDE : 0), height: frame.height - (wide ? FILM : chrome ? BAR : 0) }

  const count = <span aria-live="polite" className="text-soft tabular-nums">{t('photo.at', { i: at + 1, n: photos.length })}</span>
  const close = <IconButton data-autofocus autoFocus icon="close" size="md" label={t('close')} onClick={onClose} />
  const toggle = faces.length > 0 && <Button size="md" icon="faces" active={names} onClick={() => setNames(!names)}>{t('photo.names')}</Button>
  const about = <><p className="font-semibold">{date(photoDate(photo)) ?? t('photos.unknown')}</p>{events.map(e => <a key={e.id} href={href('event', e.id)} className="flex min-h-11 items-center truncate text-soft underline underline-offset-4 hover:text-ink">{e.title}</a>)}</>
  const before = <IconButton icon="chevron-left" size="md" label={t('photo.prev')} disabled={at === 0} onClick={() => turn(at - 1)} />
  const after = <IconButton icon="chevron-right" size="md" label={t('photo.next')} disabled={at === photos.length - 1} onClick={() => turn(at + 1)} />

  return (
    <div className="on-photo absolute inset-0 text-ink">
      <div className="absolute left-0 top-0 overflow-clip" style={size}>
        <FrameContext.Provider value={size}>
          <PhotoStage photos={photos} at={at} onTurn={turn} onClose={onClose} names={names} onTap={wide ? undefined : () => setChrome(!chrome)} label={labelOf(photo)}
            renderName={f => {
              const label = f.person_id == null ? t('photo.who') : nameOf(index.person.get(f.person_id)), number = faces.indexOf(f) + 1
              // On a phone the faces of a group stand too close for names: they have numbers, and the names are below.
              return (
                <button type="button" aria-label={label} onClick={() => open(f)} className="absolute inset-0 rounded-md border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.5)]">
                  <span className="absolute left-1/2 top-full -mt-2 -translate-x-1/2 whitespace-nowrap rounded bg-black/85 px-1.5 text-[0.8rem] font-semibold leading-5 text-white tabular-nums wide:mt-1">{wide ? f.person_id == null ? label : shortName(index.person.get(f.person_id)) : f.person_id == null ? label : number}</span>
                </button>
              )
            }} />
        </FrameContext.Provider>
      </div>
      {wide ? (
        <>
          <div className="absolute bottom-0 left-0 flex items-center gap-2 bg-black px-3" style={{ height: FILM, right: ASIDE }}>{before}<Film photos={photos} at={at} turn={turn} />{after}</div>
          <aside className="absolute inset-y-0 right-0 flex flex-col overflow-y-auto bg-sheet px-5 pt-3 pb-6" style={{ width: ASIDE }}>
            <div className="mb-5 flex items-center justify-between">{count}{close}</div>
            {about}
            {faces.length > 0 && <div className="mt-6">
              <div className="mb-3">{toggle}</div>
              <ul>{faces.map(f => <li key={f.id}><button type="button" onClick={() => open(f)} className="flex w-full items-center gap-3 rounded-lg py-1.5 text-left hover:bg-veil/8"><FaceOf face={f} className="size-11" />{f.person_id == null ? t('photo.who') : <span className="min-w-0"><span className="block font-medium">{nameOf(index.person.get(f.person_id))}</span><span className="block text-sm text-soft tabular-nums">{yearsOf(index.person.get(f.person_id)!)}</span></span>}</button></li>)}</ul>
            </div>}
          </aside>
        </>
      ) : (
        <div data-no-pan className={`absolute inset-x-0 bottom-0 flex flex-col justify-end bg-black pb-(--safe-bottom) ${chrome ? '' : 'invisible'}`} style={{ height: `calc(${BAR}px + var(--safe-bottom))` }}>
          {names ? (
            <div className="strip flex min-h-0 flex-1 touch-pan-x items-center gap-1 overflow-x-auto px-3">
              {faces.map((f, i) => <button key={f.id} type="button" onClick={() => open(f)} className="flex w-16 shrink-0 flex-col items-center gap-0.5 text-[0.85rem] leading-tight"><FaceOf face={f} className="size-11" /><span className="max-w-full truncate"><span className="text-soft tabular-nums">{f.person_id == null ? '' : `${i + 1} `}</span>{f.person_id == null ? t('photo.who') : shortName(index.person.get(f.person_id))}</span></button>)}
            </div>
          ) : <div className="flex min-h-0 flex-1 items-center justify-between gap-4 px-4"><div className="min-w-0 flex-1">{about}</div>{count}</div>}
          <div className="px-1"><Film photos={photos} at={at} turn={turn} /></div>
          <div className="flex h-13 items-center justify-between px-1.5">{before}{after}<span className="flex-1" /><span className="flex gap-1.5">{toggle}{close}</span></div>
        </div>
      )}
    </div>
  )
}

function FaceOf({ face, className }: { face: Face; className: string }) {
  const person = useFamily().person.get(face.person_id ?? 0)
  return person ? <Portrait person={person} className={`shrink-0 rounded-md ${className}`} /> : <span className={`grid shrink-0 place-items-center rounded-md bg-raised text-soft ${className}`}><Icon name="faces" className="size-5" /></span>
}

/** The film the photo is on. Only for the eye and the finger: the arrows do the same for everybody else. */
function Film({ photos, at, turn }: { photos: Photo[]; at: number; turn: (to: number) => void }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = box.current!, now = el.children[at] as HTMLElement | undefined
    if (now) el.scrollLeft = now.offsetLeft - (el.clientWidth - now.offsetWidth) / 2
  }, [at, photos])
  return (
    <div ref={box} aria-hidden="true" className="strip relative flex min-w-0 flex-1 touch-pan-x gap-0.5 overflow-x-auto">
      {photos.map((p, i) => <button key={p.id} type="button" tabIndex={-1} onClick={() => turn(i)} className={`h-11 w-9 shrink-0 wide:h-14 wide:w-11 ${i === at ? 'outline-2 -outline-offset-2 outline-link' : 'opacity-55 hover:opacity-100'}`}><img src={thumbUrl(p)} alt="" loading="lazy" draggable={false} className="size-full object-cover" /></button>)}
    </div>
  )
}
