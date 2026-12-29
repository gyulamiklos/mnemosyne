import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createPortal } from 'react-dom'
import type { ImageItem, ImagePerson, PersonEvent } from '../types'
import { api } from '../api'
import { useAbilities, useArrangement } from '../abilities'
import { useBackdropClose } from '../modalBackdrop'
import { useSettings, useT } from '../SettingsContext'
import { PhotoDate } from './PhotoDate'
import { PersonPicker } from './PersonPanel'
import { useNameOf } from './PersonSelect'
import { plainMentions } from '../markdown'
import { Button, Icon, IconButton } from '../ui'
import { useReturnFocus } from '../ui/overlay'
import { BesideContext } from '../ui/PageHeader'
import { LineLetters, LineRing, useLines } from '../lineMarks'

/** Whether a key is meant for the viewer, and not for a field in it or for something that lies over it. */
export const forTheViewer = (e: KeyboardEvent) => !e.defaultPrevented && !document.querySelector('.over-photo') && !(e.target as Element | null)?.closest?.('.photo-viewer :is(input, textarea, select)')

interface ViewerProps {
  imageId: number
  label: string
  index: number
  count: number
  onStep: (step: 1 | -1) => void
  onClose: () => void
  children: ReactNode
}

function Arrows({ index, count, onStep, className, light }: Pick<ViewerProps, 'index' | 'count' | 'onStep'> & { className: string; light?: boolean }) {
  const t = useT()
  const arrow = `absolute top-1/2 -translate-y-1/2 [&>svg]:w-6 [&>svg]:h-6 text-ink disabled:opacity-0! ${light ? 'bg-sheet border border-edge enabled:hover:border-ink' : 'on-photo bg-black/55 enabled:hover:bg-black/85'} ${className}`
  return <>
    <IconButton icon="chevron-left" label={t('ui.previousPhoto')} disabled={index === 0} onClick={e => { e.stopPropagation(); onStep(-1) }} className={`left-3 ${arrow}`} />
    <IconButton icon="chevron-right" label={t('ui.nextPhoto')} disabled={index === count - 1} onClick={e => { e.stopPropagation(); onStep(1) }} className={`right-3 ${arrow}`} />
  </>
}

/** Under the photograph, where the look puts the people there. */
const FootContext = createContext<HTMLElement | null>(null)

/** Lies exactly on the photograph, whatever its size: for what `photo.Known` of the abilities marks on it. */
export const OnPhotoContext = createContext<HTMLElement | null>(null)

/**
 * A photograph as large as the window allows, with the facts about it in one column beside it. The
 * caller keeps the keys (arrows, Esc) and the data; this only draws. In Album it is mounted on the
 * dark leaf, and the facts stand on a white page. In Branches it lies on a light table, and the
 * people on it stand under it.
 */
export function PhotoViewer({ imageId, label, index, count, onStep, onClose, children }: ViewerProps) {
  const t = useT()
  const look = useArrangement()
  const album = look === 'album', table = look === 'branches'
  const [foot, setFoot] = useState<HTMLElement | null>(null)
  const marks = !!useAbilities().photo, picture = useRef<HTMLImageElement>(null), [over, setOver] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (!over) return
    const img = picture.current!
    const lay = () => Object.assign(over.style, { left: `${img.offsetLeft}px`, top: `${img.offsetTop}px`, width: `${img.offsetWidth}px`, height: `${img.offsetHeight}px` })
    lay()
    const watch = new ResizeObserver(lay)
    watch.observe(img); watch.observe(img.parentElement!)
    return () => watch.disconnect()
  }, [over, imageId])
  const root = useRef<HTMLDivElement>(null)
  const backdrop = useBackdropClose(onClose)
  useReturnFocus()
  useEffect(() => { root.current?.focus({ preventScroll: true }) }, [])

  return createPortal(
    <div ref={root} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}
      className={`photo-viewer fixed inset-0 z-[300] flex max-[900px]:flex-col outline-none! ${album ? 'bg-leaf' : table ? 'bg-raised' : 'on-photo bg-black'}`}>
      <div className="flex-1 min-w-0 min-h-0 flex flex-col">
      <div className="relative flex-1 min-h-0" {...backdrop}>
        {album ? <MountedPhoto imageId={imageId} label={label} width={2400} className="absolute inset-0 p-8" />
          : <img ref={picture} key={imageId} src={api.imageViewUrl(imageId, 2400)} alt={label} onClick={e => e.stopPropagation()}
              className={table ? 'absolute inset-0 m-auto max-w-[calc(100%-10rem)] max-h-[calc(100%-3rem)] object-contain rounded shadow-2xl' : 'absolute inset-0 m-auto max-w-full max-h-full object-contain'} />}
        {marks && !album && <div ref={setOver} className="absolute" onClick={e => e.stopPropagation()} />}
        <Arrows index={index} count={count} onStep={onStep} light={table} className="w-12! h-16!" />
      </div>
      {table && <div ref={setFoot} className="shrink-0 max-h-[32%] overflow-y-auto bg-sheet text-ink empty:hidden" />}
      </div>
      <aside className={`shrink-0 w-80 max-[900px]:w-full max-[900px]:max-h-[45%] flex flex-col text-ink ${album || table ? 'bg-sheet' : 'bg-page'}`}>
        <div className="shrink-0 flex items-center justify-between pl-5 pr-3 pt-3">
          <span className="text-sm text-soft tabular-nums">{index + 1} / {count}</span>
          <IconButton icon="close" size="md" label={t('common.close')} onClick={onClose} />
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto px-5 pt-3 pb-6 space-y-6"><FootContext value={foot}><OnPhotoContext value={over}>{children}</OnPhotoContext></FootContext></div>
      </aside>
    </div>,
    document.body,
  )
}

/** A print with its white edge, as large as the box around it allows. */
function MountedPhoto({ imageId, label, width, className, onOpen }: {
  imageId: number
  label: string
  width: number
  className: string
  /** A click on the print; the keyboard has a button for the same. */
  onOpen?: () => void
}) {
  return (
    <div className={`flex items-center justify-center pointer-events-none ${className}`}>
      <img key={imageId} src={api.imageViewUrl(imageId, width)} alt={label} onClick={e => { e.stopPropagation(); onOpen?.() }}
        className={`leaf-print pointer-events-auto block max-w-full max-h-full object-contain ${onOpen ? 'cursor-zoom-in' : ''}`} />
    </div>
  )
}

/**
 * The same photograph as a page of the album beside the gallery, which stays usable: the print on
 * the dark leaf, the facts under it. `onFull` lays it over the whole window.
 */
export function PhotoPage({ imageId, label, index, count, onStep, onClose, onFull, children }: ViewerProps & { onFull: () => void }) {
  const t = useT()
  const slot = useContext(BesideContext)
  const root = useRef<HTMLElement>(null)
  useReturnFocus()
  // Also when another photo is chosen in the gallery: the arrows then go on from there.
  useEffect(() => { if (!root.current?.contains(document.activeElement)) root.current?.focus({ preventScroll: true }) }, [slot, imageId])
  if (!slot) return null

  return createPortal(
    <aside ref={root} aria-label={label} tabIndex={-1} className="photo-page shrink-0 h-full flex flex-col bg-sheet text-ink outline-none!">
      <div className="relative shrink-0 basis-[56%] min-h-0 bg-leaf">
        <MountedPhoto imageId={imageId} label={label} width={1400} className="absolute inset-0 px-8 py-8" onOpen={onFull} />
        <Arrows index={index} count={count} onStep={onStep} className="w-9! h-12!" />
        <div className="on-photo absolute top-2 right-2 flex gap-1">
          <IconButton icon="expand" size="md" label={t('ui.fullSize')} onClick={onFull} className="bg-black/40!" />
          <IconButton icon="close" size="md" label={t('common.close')} onClick={onClose} className="bg-black/40!" />
        </div>
        <span className="on-photo absolute left-3 bottom-2 text-xs text-soft tabular-nums">{index + 1} / {count}</span>
      </div>
      <div className="photo-page-facts flex-1 min-h-0 overflow-y-auto px-8 pt-6 pb-8">{children}</div>
    </aside>,
    slot,
  )
}

/** The face as it is on this photograph, inside its ring. */
function PhotoFace({ face, person }: { face: number; person: number | null }) {
  const lines = useLines()
  return (
    <span className="relative shrink-0 w-11 h-11 flex items-center justify-center">
      <LineRing lines={person != null && lines?.of.get(person) || []} size={44} width={3} />
      <img src={api.faceThumbnailUrl(face, 96)} alt="" className="w-[35px] h-[35px] rounded-full! object-cover bg-raised" />
    </span>
  )
}

/** A dialog over the viewer of a photo. Esc is its own: without `onEscape` it closes itself. */
export function OverPhoto({ onEscape, children }: { onEscape?: () => void; children: ReactNode }) {
  const close = useRef(onEscape)
  useEffect(() => { close.current = onEscape })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); close.current?.() } }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  return createPortal(<div className="over-photo relative z-[400]" onClick={e => e.stopPropagation()}>{children}</div>, document.body)
}

/** Everybody on the photograph by their face, also those without a name, so that a wrong one can be put right here. */
function FacesOnPhoto({ imageId, onPerson }: { imageId: number; onPerson: (person: ImagePerson) => (() => void) | undefined }) {
  const t = useT(), lines = useLines(), nameOf = useNameOf(), foot = useContext(FootContext), client = useQueryClient(), { edit, report } = useAbilities()
  const [who, setWho] = useState<number | null>(null), [busy, setBusy] = useState(false)
  const { data: faces = [] } = useQuery({ queryKey: ['image-persons', imageId, 'faces'], queryFn: () => api.images.faces(imageId), staleTime: 120_000 })
  const { data: persons = [] } = useQuery({ queryKey: ['persons'], queryFn: api.persons.list })
  const { data: relations = [] } = useQuery({ queryKey: ['relations'], queryFn: api.relations.list })
  const people = useMemo(() => persons.filter(p => !p.is_placeholder), [persons])
  async function name(face: number, person: number | null) {
    setBusy(true)
    try { await api.face.name(face, person); await client.invalidateQueries() } catch (e) { report(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  if (!faces.length || lines && !foot) return null

  const rows = faces.map(f => {
    const on = f.person_id != null && f.cluster_id != null ? { ...f, person_id: f.person_id, cluster_id: f.cluster_id } : null
    const open = on ? onPerson(on) : undefined
    const row = lines ? <>
      <PhotoFace face={f.face_id} person={f.person_id} />
      {on && <span className="min-w-0 text-left">
        <span className="block leading-tight">{nameOf(on) ?? t('images.unnamed')}</span>
        <LineLetters lines={lines.of.get(on.person_id) ?? []} className="text-xs" />
      </span>}
    </> : <>
      <img src={api.faceThumbnailUrl(f.face_id, 96)} alt="" className="w-10 h-10 rounded object-cover shrink-0 bg-raised" />
      {on && <span className="min-w-0 break-words">{nameOf(on) ?? t('images.unnamed')}</span>}
    </>
    const cls = lines ? 'flex items-center gap-2 pl-1 pr-3 py-1 rounded-full text-sm max-w-72' : `${on ? 'flex-1' : ''} min-w-0 flex items-center gap-3 px-2 py-1 rounded-lg text-sm text-left`
    return (
      <li key={f.face_id} data-face={f.face_id} className="flex items-center">
        {open ? <button type="button" onClick={open} className={`${cls} hover:bg-veil/8 transition-colors`}>{row}</button> : <span className={cls}>{row}</span>}
        {!on && (edit ? <Button disabled={busy} onClick={() => setWho(f.face_id)}>{t('hub.who.title')}</Button> : <span className="text-sm text-soft">{t('images.unnamed')}</span>)}
        {on && edit && <>
          <IconButton icon="edit" label={t('hub.desk.other')} disabled={busy} onClick={() => setWho(f.face_id)} />
          <IconButton icon="close" label={t('hub.desk.unname')} disabled={busy} onClick={() => void name(f.face_id, null)} />
        </>}
      </li>
    )
  })
  return <>
    {lines ? createPortal(
      <section aria-label={t('images.onPhoto')} className="px-5 py-3"><ul className="flex flex-wrap justify-center gap-x-2 gap-y-1">{rows}</ul></section>, foot!,
    ) : <section>
      <h3 className="mb-1.5 text-sm font-semibold">{t('images.onPhoto')}</h3>
      <ul className="-mx-2">{rows}</ul>
    </section>}
    {who != null && <OverPhoto onEscape={() => setWho(null)}>
      <PersonPicker persons={people} excludeIds={new Set()} relations={relations} label={t('hub.who.title')} onClose={() => setWho(null)} onSelect={p => { setWho(null); void name(who, p.id) }} />
    </OverPhoto>}
  </>
}

/** When it was taken, who is on it, what it belongs to, and where the file is. */
export function PhotoFacts({ img, camera, size, onPerson, events = [], onEvent, children }: {
  img: ImageItem
  camera?: string
  size?: string
  /** Nothing: this person cannot be opened from here. */
  onPerson: (person: ImagePerson) => (() => void) | undefined
  events?: PersonEvent[]
  onEvent?: (event: PersonEvent) => void
  /** Marks and actions of the photograph. */
  children?: ReactNode
}) {
  const t = useT()
  const { files, photo, share: Share } = useAbilities()
  return (
    <>
      {photo ? <photo.Day img={img} /> : <div>
        <PhotoDate img={img} />
        {(children || Share) && <div className="mt-3 flex flex-wrap items-center gap-2">{children}{Share && <Share key={img.id} kind="images" ids={[img.id]} />}</div>}
      </div>}
      {photo ? <photo.Known key={img.id} img={img} /> : <FacesOnPhoto key={img.id} imageId={img.id} onPerson={onPerson} />}
      {!photo && events.length > 0 && (
        <section>
          <h3 className="mb-1.5 text-sm font-semibold">{t('tab.events')}</h3>
          <ul className="-mx-2">
            {events.map(ev => (
              <li key={ev.id}>
                <button type="button" onClick={() => onEvent?.(ev)} className="w-full flex items-start gap-2.5 px-2 py-1.5 rounded-lg text-sm text-left hover:bg-veil/8 transition-colors">
                  <Icon name="calendar" className="w-4 h-4 mt-0.5 text-soft" />
                  <span className="min-w-0 break-words">{plainMentions(ev.title ?? '') || ev.event_type}{ev.year ? ` (${ev.year})` : ''}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {files && <section>
        <h3 className="mb-1.5 text-sm font-semibold">{t('images.headerFile')}</h3>
        <p className="text-sm break-all">{img.filename}</p>
        <p className="mt-1 text-xs text-soft break-all">{img.path}</p>
        {(size || camera) && <p className="mt-1 text-xs text-soft tabular-nums">{[size, camera].filter(Boolean).join(', ')}</p>}
        {img.error_msg && <p className="mt-2 text-xs text-red-300 break-words">{img.error_msg}</p>}
      </section>}
    </>
  )
}
