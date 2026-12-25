import { useState } from 'react'
import { EmptyState, IconButton, SearchField } from '../../src/ui'
import { photoDate } from '../model/family'
import { photosByYear, photosOfList, sortPeople, useEditing, useFamily, useNameOf } from '../model/store'
import { useWide } from '../../src/hub/frame'
import { shortName, useDate } from '../parts/people'
import { PhotoRows, usePhotoLabel } from '../parts/pictures'
import { PhotoStage } from '../parts/PhotoStage'
import { Sheet } from '../../src/hub/Sheet'
import { href, openOver, useOverlay, useRoute } from '../../src/hub/route'
import { useText } from '../texts'
import { Page, PersonRow } from './bits'

export function Photos() {
  const t = useText()
  const wide = useWide()
  const { family } = useFamily()
  const years = photosByYear(family.images)
  return (
    <Page title={t('nav.photos')} about={t('photos.n', { n: family.images.length })} actions={
      <select aria-label={t('photos.years')} className="h-control rounded-lg border border-edge bg-raised px-2" value="" onChange={e => document.getElementById(`year-${e.target.value}`)?.scrollIntoView()}>
        <option value="">{t('photos.years')}</option>
        {years.map(y => <option key={y.year ?? 0} value={y.year ?? 0}>{y.year ?? t('photos.unknown')}</option>)}
      </select>}>
      {!years.length && <EmptyState icon="photo" title={t('photos.none')} />}
      {years.map(y => (
        <section key={y.year ?? 0} id={`year-${y.year ?? 0}`} className="mb-5 scroll-mt-3">
          <h2 className="mb-1.5 text-lg font-semibold tabular-nums">{y.year ?? t('photos.unknown')}</h2>
          <PhotoRows photos={y.photos} list="all" row={wide ? 190 : 130} gap={4} />
        </section>
      ))}
    </Page>
  )
}

/** One photo, full screen. The names are switched on and off, and an unknown face can be named. */
export function Viewer({ onClose }: { onClose: () => void }) {
  const t = useText(), date = useDate(), nameOf = useNameOf(), labelOf = usePhotoLabel()
  const wide = useWide()
  const index = useFamily(), { list } = useRoute(), { value } = useOverlay('photo'), who = useOverlay('who')
  const id = Number(value)
  const found = photosOfList(index, list), photos = found.some(p => p.id === id) ? found : photosOfList(index, 'all')
  const at = photos.findIndex(p => p.id === id)
  const [names, setNames] = useState(false), [chrome, setChrome] = useState(true)
  const photo = photos[at]
  if (!photo) return null
  const turn = (to: number) => openOver('photo', photos[to].id, list)
  const events = index.eventsOn.get(photo.id) ?? [], faces = index.facesOn.get(photo.id) ?? []
  return (
    <PhotoStage photos={photos} at={at} onTurn={turn} onClose={onClose} names={names} onTap={() => setChrome(!chrome)} label={labelOf(photo)}
      renderName={f => (
        <>
          <span className="absolute inset-0 rounded border-2 border-white/80" />
          <button type="button" onClick={() => f.person_id == null ? who.open(f.id) : (location.hash = href('person', f.person_id))}
            className="absolute left-1/2 top-full -translate-x-1/2 whitespace-nowrap rounded bg-black/80 px-1 text-xs font-medium text-white wide:mt-1 wide:min-h-8 wide:px-2 wide:text-sm">
            {f.person_id == null ? t('photo.who') : wide ? nameOf(index.person.get(f.person_id)) : shortName(index.person.get(f.person_id))}
          </button>
        </>
      )}>
      <div className={chrome ? '' : 'invisible'}>
        <div className="absolute inset-x-0 top-0 flex items-center justify-between bg-black/60 pl-4 pr-1 pt-(--safe-top) text-white">
          <span aria-live="polite" className="tabular-nums">{t('photo.at', { i: at + 1, n: photos.length })}</span>
          <span className="flex">
            {faces.length > 0 && <IconButton icon="faces" size="md" label={t('photo.names')} active={names} onClick={() => setNames(!names)} />}
            <IconButton data-autofocus autoFocus icon="close" size="md" label={t('close')} onClick={onClose} />
          </span>
        </div>
        <div className="absolute inset-x-0 bottom-0 bg-black/60 px-2 pt-1 pb-[calc(0.25rem+var(--safe-bottom))] text-white">
          {/* On a group photo the names at the faces are too small for a finger; here is each of them again. */}
          {names && !wide && <div data-no-pan className="flex touch-pan-x gap-1 overflow-x-auto">{faces.map(f => f.person_id != null && <a key={f.id} href={href('person', f.person_id)} className="flex min-h-11 shrink-0 items-center rounded-lg px-2 underline underline-offset-4">{nameOf(index.person.get(f.person_id))}</a>)}</div>}
          <div className="flex items-center gap-2">
          <IconButton icon="chevron-left" size="md" label={t('photo.prev')} disabled={at === 0} onClick={() => turn(at - 1)} />
          <p className="min-w-0 flex-1 text-center text-base">{date(photoDate(photo)) ?? t('photos.unknown')}{events.map(e => <a key={e.id} href={href('event', e.id)} className="flex min-h-11 items-center justify-center truncate underline underline-offset-4">{e.title}</a>)}</p>
          <IconButton icon="chevron-right" size="md" label={t('photo.next')} disabled={at === photos.length - 1} onClick={() => turn(at + 1)} />
          </div>
        </div>
      </div>
    </PhotoStage>
  )
}

/** Who is this? For a face without a name; `face` is its id. */
export function WhoSheet({ face, onClose }: { face: number; onClose: () => void }) {
  const t = useText()
  const index = useFamily(), { keep } = useEditing()
  const [query, setQuery] = useState('')
  const people = sortPeople(index, index.family.persons.filter(p => p.name.toLowerCase().includes(query.trim().toLowerCase())))
  return (
    <Sheet title={t('photo.who')} onClose={onClose}>
      <div className="px-5 pb-6">
        <SearchField data-autofocus size="md" label={t('person.filter')} value={query} onChange={setQuery} className="mb-2" />
        {!people.length && <p className="py-4 text-soft">{t('person.noMatch')}</p>}
        {people.map(p => <PersonRow key={p.id} person={p} onClick={() => { keep([{ op: 'change', kind: 'face', on: face, field: 'person_id', after: String(p.id) }]); onClose() }} />)}
      </div>
    </Sheet>
  )
}
