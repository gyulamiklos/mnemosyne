import { useState } from 'react'
import { Button, EmptyState, Icon, IconButton } from '../../../src/ui'
import { useSettings } from '../../../src/SettingsContext'
import { photoDate, type Face, type Photo } from '../../model/family'
import { photosByYear, photosOfList, useFamily, useNameOf } from '../../model/store'
import { FrameContext, useFrame, useWide } from '../../../src/hub/frame'
import { shortName, useDate, yearsOf } from '../../parts/people'
import { PhotoStage } from '../../parts/PhotoStage'
import { Portrait, usePhotoLabel } from '../../parts/pictures'
import { href, openOver, useOverlay, useRoute } from '../../../src/hub/route'
import { decadeName, useText } from '../../texts'
import { Foot, Head, Prints, Register } from './bits'

/** A few pages for each decade; most years have only one or two photographs. */
function byDecade(photos: Photo[]): { decade: number | null; photos: Photo[] }[] {
  const found = new Map<number | null, Photo[]>()
  for (const y of photosByYear(photos)) {
    const decade = y.year == null ? null : Math.floor(y.year / 10) * 10
    found.set(decade, [...(found.get(decade) ?? []), ...y.photos])
  }
  return [...found].map(([decade, all]) => ({ decade, photos: all }))
}

export function Photos() {
  const t = useText(), { lang } = useSettings(), wide = useWide()
  const { family } = useFamily()
  const decades = byDecade(family.images)
  const name = (d: number | null) => d == null ? t('photos.unknown') : decadeName(t, lang, d)
  const marks = decades.map(d => ({ id: `photos-${d.decade ?? 0}`, text: d.decade == null ? t('photos.unknown') : String(d.decade), label: name(d.decade) }))
  const register = marks.length > 1 && <Register label={t('photos.years')} marks={marks} />
  return (
    <>
      <Head title={t('nav.photos')} about={t('photos.n', { n: family.images.length })} />
      {wide && register && <div className="sticky top-0 z-20 -mt-3 bg-page px-[calc(var(--edge)-0.7rem)] pb-1">{register}</div>}
      {!decades.length && <EmptyState icon="photo" title={t('photos.none')} />}
      <div className="px-(--edge) pb-10">
        {decades.map((d, i) => (
          <section key={marks[i].id} id={marks[i].id} className="scroll-mt-4 pt-3 pb-9 wide:scroll-mt-14">
            <h2 className="mb-4 flex items-baseline gap-3 text-[1.5rem] font-medium tabular-nums">{marks[i].label}<span className="font-sans text-sm font-normal text-soft">{t('photos.n', { n: d.photos.length })}</span></h2>
            <Prints photos={d.photos} list="all" row={wide ? 210 : 150} dated />
          </section>
        ))}
      </div>
      {!wide && register && <Foot className="px-2! py-1!">{register}</Foot>}
    </>
  )
}

const BAR = 148      // the white page under the photo on a phone, without the safe area
const ASIDE = 324

/** The photo on the dark leaf with its white edge. What is known about it stands on the white page: under it, or beside it. */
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
  const size = { width: frame.width - (wide ? ASIDE : 0), height: frame.height - (wide || !chrome ? 0 : BAR) }

  const count = <span aria-live="polite" className="text-soft tabular-nums">{t('photo.at', { i: at + 1, n: photos.length })}</span>
  const close = <IconButton data-autofocus autoFocus icon="close" size="md" label={t('close')} onClick={onClose} />
  const toggle = faces.length > 0 && <Button size="md" icon="faces" active={names} onClick={() => setNames(!names)}>{t('photo.names')}</Button>
  const about = <><p className="font-title text-[1.2rem] font-medium wide:text-[1.5rem]">{date(photoDate(photo)) ?? t('photos.unknown')}</p>{events.map(e => <a key={e.id} href={href('event', e.id)} className="flex min-h-11 items-center text-link underline underline-offset-4 wide:min-h-8"><span className="truncate">{e.title}</span></a>)}</>
  const arrows = <><IconButton icon="chevron-left" size="md" label={t('photo.prev')} disabled={at === 0} onClick={() => turn(at - 1)} /><IconButton icon="chevron-right" size="md" label={t('photo.next')} disabled={at === photos.length - 1} onClick={() => turn(at + 1)} /></>

  return (
    <div className="absolute inset-0 text-ink">
      <div className="absolute left-0 top-0 overflow-clip" style={size}>
        <FrameContext.Provider value={size}>
          <PhotoStage photos={photos} at={at} onTurn={turn} onClose={onClose} names={names} onTap={wide ? undefined : () => setChrome(!chrome)} label={labelOf(photo)} margin={wide ? 44 : 14}
            renderName={f => {
              const label = f.person_id == null ? t('photo.who') : nameOf(index.person.get(f.person_id)), number = faces.indexOf(f) + 1
              // On a phone the faces of a group stand too close for names: they have numbers, and the names are below.
              return (
                <button type="button" aria-label={label} onClick={() => open(f)} className="absolute inset-0 rounded-[50%] border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.5)]">
                  <span className="absolute left-1/2 top-full -mt-1 -translate-x-1/2 whitespace-nowrap rounded-sm bg-white px-1 text-[0.8rem] font-semibold leading-4 text-[oklch(.25_.04_315)] tabular-nums wide:mt-1">{wide ? f.person_id == null ? label : shortName(index.person.get(f.person_id)) : f.person_id == null ? label : number}</span>
                </button>
              )
            }} />
        </FrameContext.Provider>
      </div>
      {wide ? (
        <aside className="absolute inset-y-0 right-0 flex flex-col overflow-y-auto bg-sheet px-7 pt-4 pb-8" style={{ width: ASIDE }}>
          <div className="-mx-2.5 mb-6 flex items-center">{arrows}<span className="ml-2 flex-1">{count}</span>{close}</div>
          {about}
          {faces.length > 0 && <div className="mt-7">
            {toggle}
            <ul className="mt-4">{faces.map(f => <li key={f.id}><FaceLine face={f} onClick={() => open(f)} /></li>)}</ul>
          </div>}
        </aside>
      ) : (
        <div data-no-pan className={`absolute inset-x-0 bottom-0 flex flex-col bg-sheet pb-(--safe-bottom) ${chrome ? '' : 'invisible'}`} style={{ height: `calc(${BAR}px + var(--safe-bottom))` }}>
          {names
            ? <div className="register min-h-0 flex-1 touch-pan-x items-center gap-1 px-3">{faces.map((f, i) => <FaceLine key={f.id} face={f} number={i + 1} onClick={() => open(f)} />)}</div>
            : <div className="flex min-h-0 flex-1 items-center justify-between gap-4 px-5"><div className="min-w-0 flex-1">{about}</div>{count}</div>}
          <div className="flex h-14 items-center justify-between px-2">{arrows}<span className="flex-1" /><span className="flex gap-1.5">{toggle}{close}</span></div>
        </div>
      )}
    </div>
  )
}

/** Somebody on the photo, with the years, because given names repeat in a family. */
function FaceLine({ face, number, onClick }: { face: Face; number?: number; onClick: () => void }) {
  const t = useText(), nameOf = useNameOf()
  const person = useFamily().person.get(face.person_id ?? 0)
  return (
    <button type="button" onClick={onClick} className="face-line flex min-h-16 w-full items-center gap-3.5 rounded-lg px-1 py-1.5 text-left hover:bg-veil/6">
      {person ? <Portrait person={person} className="medallion h-12 w-10 shrink-0" /> : <span className="grid h-12 w-10 shrink-0 place-items-center rounded-[50%] bg-raised text-soft"><Icon name="faces" className="size-5" /></span>}
      <span className="min-w-0"><span className="block font-title font-medium leading-snug text-ink">{number && person ? `${number}. ` : ''}{person ? nameOf(person) : t('photo.who')}</span>{person && <span className="block font-sans text-sm text-soft tabular-nums">{yearsOf(person)}</span>}</span>
    </button>
  )
}
