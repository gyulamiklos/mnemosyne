import { useState } from 'react'
import { LineBand } from '../../../src/lineMarks'
import { useSettings } from '../../../src/SettingsContext'
import { Button, EmptyState, Icon, IconButton } from '../../../src/ui'
import { photoDate, type Face, type Photo } from '../../model/family'
import { photosByYear, photosOfList, useFamily, useNameOf } from '../../model/store'
import { FrameContext, useFrame, useWide } from '../../../src/hub/frame'
import { shortName, useDate, yearsOf } from '../../parts/people'
import { PhotoStage } from '../../parts/PhotoStage'
import { RingPortrait, usePhotoLabel } from '../../parts/pictures'
import { href, openOver, useOverlay, useRoute } from '../../../src/hub/route'
import { decadeName, useText } from '../../texts'
import { Foot, Head, NoneOnLine, Prints } from './bits'
import { Jump } from './Events'
import { LineKey, useOwnLines, useView } from './lines'

/** Most years have only one or two photographs, so they stand together by decade. */
function byDecade(photos: Photo[]): { decade: number | null; photos: Photo[] }[] {
  const found = new Map<number | null, Photo[]>()
  for (const y of photosByYear(photos)) {
    const decade = y.year == null ? null : Math.floor(y.year / 10) * 10
    found.set(decade, [...(found.get(decade) ?? []), ...y.photos])
  }
  return [...found].map(([decade, all]) => ({ decade, photos: all }))
}

/** What the page shows with the picked line and, on a computer, the chosen person. */
function usePicked() {
  const index = useFamily(), lines = useOwnLines(), { who } = useView(), wide = useWide()
  return (photos: Photo[]) => photos.filter(p => lines.picked(lines.photo(p)) && (!wide || who === null || index.photosOf.get(who)?.includes(p)))
}

export function Photos() {
  const t = useText(), { lang } = useSettings(), wide = useWide()
  const { family } = useFamily(), photos = usePicked()(family.images)
  const decades = byDecade(photos)
  const marks = decades.map(d => ({ id: `photos-${d.decade ?? 0}`, label: d.decade == null ? t('photos.unknown') : decadeName(t, lang, d.decade) }))
  return (
    <>
      <Head title={t('nav.photos')} about={t('photos.n', { n: photos.length })}>{marks.length > 1 && <Jump label={t('photos.years')} marks={marks} />}{wide && <LineKey />}</Head>
      {!family.images.length ? <EmptyState icon="photo" title={t('photos.none')} /> : !photos.length && <NoneOnLine />}
      <div className="px-(--edge) pb-8">
        {decades.map((d, i) => (
          <section key={marks[i].id} id={marks[i].id} className="scroll-mt-2 pb-5">
            <h2 className="mb-2.5 flex items-baseline gap-2.5 text-[1.2rem] font-semibold wide:text-[1.05rem]">{marks[i].label}<span className="text-sm font-normal text-soft tabular-nums">{t('photos.n', { n: d.photos.length })}</span></h2>
            <Prints photos={d.photos} list="all" row={wide ? 190 : 150} />
          </section>
        ))}
      </div>
      {!wide && <Foot className="py-0!"><LineKey /></Foot>}
    </>
  )
}

const BAR = 226      // the white sheet under the photo on a phone, without the safe area
const ASIDE = 324

/** On a light table, as in the desktop app. Who is on the photo stands under it as a row of stations. */
export function Viewer({ onClose }: { onClose: () => void }) {
  const t = useText(), date = useDate(), nameOf = useNameOf(), labelOf = usePhotoLabel()
  const wide = useWide(), frame = useFrame(), lines = useOwnLines(), picked = usePicked()
  const index = useFamily(), { list } = useRoute(), { value } = useOverlay('photo'), who = useOverlay('who')
  const id = Number(value), all = photosOfList(index, 'all')
  const photos = [list === 'all' ? picked(all) : photosOfList(index, list), all].find(l => l.some(p => p.id === id)) ?? []
  const at = photos.findIndex(p => p.id === id)
  const [names, setNames] = useState(false), [chrome, setChrome] = useState(true)
  const photo = photos[at]
  if (!photo) return null
  const turn = (to: number) => openOver('photo', photos[to].id, list)
  const events = index.eventsOn.get(photo.id) ?? [], faces = index.facesOn.get(photo.id) ?? []
  const open = (f: Face) => { if (f.person_id == null) who.open(f.id); else location.hash = href('person', f.person_id) }
  const size = { width: frame.width - (wide ? ASIDE : 0), height: frame.height - (wide || !chrome ? 0 : BAR) }

  const count = <span aria-live="polite" className="text-sm text-soft tabular-nums whitespace-nowrap">{t('photo.at', { i: at + 1, n: photos.length })}</span>
  const close = <IconButton data-autofocus autoFocus icon="close" size="md" label={t('close')} onClick={onClose} />
  const toggle = faces.length > 0 && <Button size="md" icon="faces" active={names} onClick={() => setNames(!names)}>{t('photo.names')}</Button>
  const band = <LineBand lines={lines.photo(photo)} className="h-1.5!" />
  const about = <><p className="text-[1.1rem] font-semibold leading-tight">{date(photoDate(photo)) ?? t('photos.unknown')}</p>{events.slice(0, wide ? undefined : 1).map(e => <a key={e.id} href={href('event', e.id)} className="flex min-h-11 items-center underline underline-offset-4 wide:min-h-8 wide:text-sm"><span className="truncate">{e.title}</span></a>)}</>
  const arrows = <><IconButton icon="chevron-left" size="md" label={t('photo.prev')} disabled={at === 0} onClick={() => turn(at - 1)} /><IconButton icon="chevron-right" size="md" label={t('photo.next')} disabled={at === photos.length - 1} onClick={() => turn(at + 1)} /></>

  return (
    <div className="absolute inset-0 bg-raised text-ink">
      <div className="absolute left-0 top-0 overflow-clip" style={size}>
        <FrameContext.Provider value={size}>
          <PhotoStage photos={photos} at={at} onTurn={turn} onClose={onClose} names={names} onTap={wide ? undefined : () => setChrome(!chrome)} label={labelOf(photo)} margin={wide ? 32 : 0}
            renderName={f => {
              const label = f.person_id == null ? t('photo.who') : nameOf(index.person.get(f.person_id)), number = faces.indexOf(f) + 1
              // On a phone the faces of a group stand too close for names: they have the numbers of the row below.
              return (
                <button type="button" aria-label={label} onClick={() => open(f)} className="absolute inset-0 rounded-full border-[3px] border-white shadow-[0_0_0_1.5px_rgb(0_0_0/0.55)]">
                  <span className="absolute left-1/2 top-full -mt-1 -translate-x-1/2 whitespace-nowrap rounded-sm bg-white px-1.5 text-[0.8rem] font-semibold leading-5 text-[oklch(.24_.025_215)] tabular-nums wide:mt-1">{wide ? f.person_id == null ? label : shortName(index.person.get(f.person_id)) : f.person_id == null ? label : number}</span>
                </button>
              )
            }} />
        </FrameContext.Provider>
      </div>
      {wide ? (
        <aside className="absolute inset-y-0 right-0 flex flex-col overflow-y-auto border-l border-line bg-sheet px-5 pt-3 pb-8" style={{ width: ASIDE }}>
          <div className="-mx-2 mb-5 flex items-center">{arrows}<span className="ml-2 flex-1">{count}</span>{close}</div>
          {about}<div className="mt-4">{band}</div>
          {faces.length > 0 && <div className="mt-6">{toggle}<ul className="mt-3 -mx-2">{faces.map(f => <li key={f.id}><Station face={f} onClick={() => open(f)} /></li>)}</ul></div>}
        </aside>
      ) : (
        <div data-no-pan className={`absolute inset-x-0 bottom-0 flex flex-col bg-sheet pb-(--safe-bottom) ${chrome ? '' : 'invisible'}`} style={{ height: `calc(${BAR}px + var(--safe-bottom))` }}>
          {band}
          <div className="flex min-h-0 flex-1 items-center justify-between gap-4 px-4"><div className="min-w-0 flex-1">{about}</div>{count}</div>
          {faces.length > 0 && <div className="face-row">{faces.map((f, i) => <Station key={f.id} face={f} number={names ? i + 1 : undefined} below onClick={() => open(f)} />)}</div>}
          <div className="flex h-13 shrink-0 items-center justify-between border-t border-line px-2">{arrows}<span className="flex-1" /><span className="flex gap-1.5">{toggle}{close}</span></div>
        </div>
      )}
    </div>
  )
}

/** Somebody on the photo, with the years, because given names repeat in a family. */
function Station({ face, number, below, onClick }: { face: Face; number?: number; below?: boolean; onClick: () => void }) {
  const t = useText(), nameOf = useNameOf()
  const person = useFamily().person.get(face.person_id ?? 0), size = below ? 42 : 48
  const picture = person ? <RingPortrait person={person} size={size} /> : <span className="grid shrink-0 place-items-center rounded-full bg-raised text-soft" style={{ width: size, height: size }}><Icon name="faces" className="size-5" /></span>
  if (below) return (
    <button type="button" onClick={onClick} className="flex w-19 shrink-0 flex-col items-center gap-0.5 text-center text-[0.8rem] leading-[1.15]" aria-label={person ? `${nameOf(person)}, ${yearsOf(person)}` : t('photo.who')}>
      {picture}<span className="w-full truncate font-semibold">{number && person ? `${number}. ` : ''}{person ? shortName(person) : t('photo.who')}</span>{person && <span className="text-soft tabular-nums">{person.birth_year ?? yearsOf(person)}</span>}
    </button>
  )
  return (
    <button type="button" onClick={onClick} className="flex min-h-15 w-full items-center gap-3 rounded-lg px-2 py-1 text-left hover:bg-veil/6">
      {picture}<span className="min-w-0"><span className="block font-medium leading-snug">{person ? nameOf(person) : t('photo.who')}</span>{person && <span className="block text-sm text-soft tabular-nums">{yearsOf(person)}</span>}</span>
    </button>
  )
}
