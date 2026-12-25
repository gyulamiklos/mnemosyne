/**
 * What the hub adds to the viewer of a photo in the desktop app: its day, everybody on it by their
 * face, also those whose name nobody knows, and what is written about it. An editor changes all of
 * it here; a viewer sends what they know. See `photo` in abilities.tsx.
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useAbilities } from '../../abilities'
import { api as desktop } from '../../api'
import DocumentViewer from '../../components/DocumentViewer'
import { PersonPicker } from '../../components/PersonPanel'
import { OnPhotoContext } from '../../components/PhotoViewer'
import TextDocumentEditor from '../../components/TextDocumentEditor'
import { useT } from '../../SettingsContext'
import type { ImageItem } from '../../types'
import { Button, Icon, IconButton, Input } from '../../ui'
import { faceUrl, photoCalls } from '../api'
import { useMe, useSentFaces } from '../data'
import { useGive } from '../Give'
import { PersonRow, Portrait, useDate, useWhen } from '../people'
import { boxOf, Marker, placeOf, type Mark } from '../Photo'
import { href, navigate, openOver } from '../route'
import { Problem } from '../states'
import type { OnePhoto as Photo, PhotoFace } from '../types'
import { send, treeNow } from './calls'

/** What the page keeps for itself; the desk has answers of its own for every tree. */
export const HubClient = createContext<QueryClient | undefined>(undefined)

const useOne = (id: number) => useQuery({ queryKey: ['one-photo', id], queryFn: async (): Promise<Photo> => (await send(...photoCalls.one(id))).json() })

/** One change at a time. Whether it arrived; if not, the reader has been told already. */
function useDoing() {
  const client = useQueryClient(), [busy, setBusy] = useState(false)
  return {
    busy,
    run: async (call: Parameters<typeof send>) => {
      setBusy(true)
      // Read to its end: an answer that is left lying keeps its connection, and a browser has six of them.
      try { await (await send(...call)).text(); await client.invalidateQueries(); return true } catch { return false } finally { setBusy(false) }
    },
  }
}

export function Day({ img }: { img: ImageItem }) {
  const t = useT(), date = useDate(), can = useAbilities(), one = useOne(img.id).data, { busy, run } = useDoing()
  const day = (one ? one.photo.date : img.exif_date)?.slice(0, 10) ?? null, [written, write] = useState<string | null>(null)
  useEffect(() => write(null), [img.id])
  async function save(e: FormEvent) {
    e.preventDefault()
    if ((written || null) === day || await run(photoCalls.date(img.id, written || null))) write(null)
  }
  if (written != null) return (
    <form onSubmit={save} className="space-y-2">
      <label className="block text-sm font-semibold">{t('hub.desk.day')}
        <Input type="date" autoFocus min="1800-01-01" max="2100-12-31" value={written} onChange={e => write(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); write(null) } }} className="mt-1 font-normal" /></label>
      <p className="text-sm text-soft">{t('hub.desk.dayHint')}</p>
      <div className="flex gap-2"><Button variant="primary" type="submit" busy={busy}>{t('docs.save')}</Button><Button onClick={() => write(null)}>{t('docs.cancel')}</Button></div>
    </form>
  )
  return (
    <div className="flex items-start gap-2">
      <h2 className="min-w-0 flex-1 text-xl font-semibold leading-tight">{date(day) ?? t('images.noDate')}</h2>
      {can.edit && <IconButton icon="edit" label={t('hub.desk.day')} onClick={() => write(day ?? '')} />}
    </div>
  )
}

export function Known({ img }: { img: ImageItem }) {
  const t = useT(), when = useWhen(), can = useAbilities(), viewer = useMe().role === 'viewer', one = useOne(img.id), over = useContext(OnPhotoContext), { busy, run } = useDoing()
  const [sent] = useSentFaces(useContext(HubClient)), give = useGive(`photo:${img.id}`)
  const persons = useQuery({ queryKey: ['persons'], queryFn: desktop.persons.list }).data ?? [], relations = useQuery({ queryKey: ['relations'], queryFn: desktop.relations.list }).data ?? []
  const types = useQuery({ queryKey: ['doc-types'], queryFn: desktop.documentTypes.list }).data ?? [], docs = useQuery({ queryKey: ['docs-all'], queryFn: desktop.documents.listAll }).data
  const [near, setNear] = useState<number | null>(null), [mark, setMark] = useState<Mark | null>(null), [who, setWho] = useState<PhotoFace | number[] | null>(null)
  const [writes, setWrites] = useState(false), [reads, setReads] = useState<number | null>(null)
  const people = useMemo(() => persons.filter(p => !p.is_placeholder), [persons]), marks = !!mark
  useEffect(() => {
    if (!marks) return
    const stop = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.over-photo')) { e.preventDefault(); setMark(null) } }
    addEventListener('keydown', stop, { capture: true })
    over?.querySelector<HTMLElement>('[data-mark]')?.focus({ preventScroll: true })
    return () => removeEventListener('keydown', stop, { capture: true })
  }, [marks, over])

  if (!one.data) return one.error ? <Problem error={one.error} retry={() => one.refetch()} /> : <p role="status" className="text-soft">{t('hub.loading')}</p>
  const { photo, faces, events, texts } = one.data, tree = treeNow(), read = docs?.find(d => d.id === reads)
  // Those with a name first; nobody has to look for them among the strangers of a group.
  const rows = [...faces.filter(f => f.person), ...faces.filter(f => !f.person)]
  const ask = (f: PhotoFace) => viewer ? openOver('who', `${f.id}@${img.id}`) : setWho(f)
  async function named(person: number) {
    const what = who!
    if (await run(Array.isArray(what) ? photoCalls.mark(img.id, what, person) : photoCalls.name(what.id, person))) setMark(null)
  }
  return (
    <>
      {over && createPortal(mark ? <Marker photo={photo} mark={mark} onMark={setMark} /> : faces.map(f => (
        <span key={f.id} data-face={f.id} onPointerEnter={() => setNear(f.id)} onPointerLeave={() => setNear(null)} className="photo-face" style={placeOf(f, photo)}>
          {near === f.id && <span className="pointer-events-none absolute inset-0 rounded-md border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.5)]" />}
        </span>
      )), over)}
      {give && <Button icon="edit" onClick={give}>{t('hub.give.open')}</Button>}

      <section>
        <h3 className="mb-1.5 text-sm font-semibold">{t('images.onPhoto')}</h3>
        {!faces.length && !mark && <p className="text-sm text-soft">{t('hub.desk.nobody')}</p>}
        <ul className="-mx-2">
          {rows.map(f => (
            <li key={f.id} data-row={f.id} onPointerEnter={() => setNear(f.id)} onPointerLeave={() => setNear(null)} onFocus={() => setNear(f.id)} onBlur={() => setNear(null)}
              className={`flex items-center gap-1 rounded-lg px-2 ${near === f.id ? 'bg-veil/8' : ''}`}>
              <div className="min-w-0 flex-1">
                {f.person ? <PersonRow project={tree} person={{ ...f.person, face: f.id }} href={href('person', f.person.id)} />
                  : <div className="flex items-center gap-3 py-2">
                    <Portrait project={tree} face={f.id} name={{ is_placeholder: true }} src={face => faceUrl(tree, face)} />
                    {viewer && sent.includes(f.id) ? <span className="text-sm text-soft">{t('hub.photo.sent')}</span> : can.edit || viewer ? <Button onClick={() => ask(f)}>{t('hub.who.title')}</Button> : <span className="text-sm text-soft">{t('images.unnamed')}</span>}
                  </div>}
              </div>
              {can.edit && <span className="flex shrink-0 flex-col">
                {f.person && <IconButton icon="edit" label={t('hub.desk.other')} disabled={busy} onClick={() => setWho(f)} />}
                {f.person && <IconButton icon="close" label={t('hub.desk.unname')} disabled={busy} onClick={() => run(photoCalls.name(f.id, null))} />}
                {!f.person && <IconButton icon="trash" label={t('hub.desk.unmark')} disabled={busy} onClick={() => run(photoCalls.unmark(f.id))} />}
              </span>}
            </li>
          ))}
        </ul>
        {can.edit && (mark ? (
          <div className="mt-2 space-y-2">
            <p role="status" className="text-sm">{t(mark.at ? 'hub.mark.fit' : 'hub.desk.click')}</p>
            <div className="flex flex-wrap gap-2">
              <IconButton variant="secondary" icon="minus" label={t('hub.mark.smaller')} disabled={!mark.at} onClick={() => setMark({ ...mark, size: mark.size / 1.25 })} />
              <IconButton variant="secondary" icon="plus" label={t('hub.mark.larger')} disabled={!mark.at} onClick={() => setMark({ ...mark, size: mark.size * 1.25 })} />
              <Button variant="primary" disabled={!mark.at} busy={busy} onClick={() => setWho(boxOf(mark, photo))}>{t('hub.who.title')}</Button>
              <Button onClick={() => setMark(null)}>{t('docs.cancel')}</Button>
            </div>
          </div>
        ) : <Button icon="faces" className="mt-2" onClick={() => setMark({ photo: img.id, at: null, size: Math.min(photo.width, photo.height) * 0.16 })}>{t('hub.mark.start')}</Button>)}
      </section>

      {events.length > 0 && <section>
        <h3 className="mb-1 text-sm font-semibold">{t('hub.events')}</h3>
        <ul>{events.map(e => <li key={e.id}><a href={href('event', e.id)} className="block py-1 text-sm"><span className="text-link underline underline-offset-4">{e.title ?? t('hub.event')}</span><span className="block text-soft">{when(e)}</span></a></li>)}</ul>
      </section>}

      {(texts.length > 0 || can.edit) && <section>
        <h3 className="mb-1 text-sm font-semibold">{t('hub.desk.texts')}</h3>
        <ul>{texts.map(d => <li key={d.id}><button type="button" onClick={() => setReads(d.id)} className="flex w-full items-center gap-2 py-1 text-left text-sm"><Icon name="text" /><span className="min-w-0 text-link underline underline-offset-4">{d.title}</span></button></li>)}</ul>
        {can.edit && <Button icon="edit" className="mt-1" onClick={() => setWrites(true)}>{t('hub.desk.write')}</Button>}
      </section>}

      {who && <Over onEscape={() => setWho(null)}>
        <PersonPicker persons={people} excludeIds={new Set()} relations={relations} label={t('hub.who.title')} onClose={() => setWho(null)} onSelect={p => { setWho(null); void named(p.id) }} />
      </Over>}
      {writes && <Over><TextDocumentEditor types={types} initialImageIds={[img.id]} initialPersonIds={faces.flatMap(f => f.person?.id ?? [])} onClose={() => setWrites(false)} onSaved={() => { void one.refetch() }} /></Over>}
      {read && <Over onEscape={() => setReads(null)}>
        <DocumentViewer doc={read} onClose={() => setReads(null)} onNavToPerson={id => navigate(href('person', id))} onNavToDocument={id => navigate(href('documents', id))} />
      </Over>}
    </>
  )
}

/** Something of the desktop app over the viewer. Esc is its own: without `onEscape` it closes itself. */
function Over({ onEscape, children }: { onEscape?: () => void; children: ReactNode }) {
  const close = useRef(onEscape)
  useEffect(() => { close.current = onEscape })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); close.current?.() } }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  return createPortal(<div className="over-photo relative z-[400]" onClick={e => e.stopPropagation()}>{children}</div>, document.body)
}
