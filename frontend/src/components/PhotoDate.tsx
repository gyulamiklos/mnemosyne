/** The date of a photo: shown, and written by hand for one or for many at once. */
import { useEffect, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAbilities } from '../abilities'
import { api } from '../api'
import { photoTime, readPhotoDate } from '../photoDate'
import { formatPartialDate, useDateLocale, useT } from '../SettingsContext'
import type { ImageItem } from '../types'
import { Button, Dialog, Field, IconButton, Input } from '../ui'

/** Writes it, and has everything that shows or sorts by it read again. */
function useSave() {
  const qc = useQueryClient(), report = useAbilities().report, [busy, setBusy] = useState(false)
  async function save(ids: number[], date: string | null): Promise<boolean> {
    setBusy(true)
    try { await api.images.setDate(ids, date); await qc.invalidateQueries(); return true }
    catch (e) { report(e instanceof Error ? e.message : String(e)); return false }
    finally { setBusy(false) }
  }
  return { busy, save }
}

/** The field with what was understood under it. */
function DateField({ value, onChange, wrong, onEscape }: { value: string; onChange: (v: string) => void; wrong: boolean; onEscape?: () => void }) {
  const t = useT(), locale = useDateLocale(), read = readPhotoDate(value)
  return (
    <Field label={t('photoDate.label')} error={wrong && !read ? t('photoDate.wrong') : undefined}
      hint={read ? <span className="text-sm font-semibold text-ink">{formatPartialDate(read, locale)}</span> : t('photoDate.hint')}>
      {ids => <Input {...ids} autoFocus maxLength={30} autoComplete="off" spellCheck={false} value={value} onChange={e => onChange(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape' && onEscape) { e.preventDefault(); e.stopPropagation(); onEscape() } }} />}
    </Field>
  )
}

/** In the viewer: the date as its title, and the pencil that changes it. */
export function PhotoDate({ img }: { img: ImageItem }) {
  const t = useT(), locale = useDateLocale(), can = useAbilities(), { busy, save } = useSave()
  const [written, write] = useState<string | null>(null), [tried, setTried] = useState(false)
  const time = photoTime(img.date, locale)
  const close = () => { write(null); setTried(false) }
  useEffect(close, [img.id])
  async function submit(e: FormEvent) {
    e.preventDefault()
    const date = readPhotoDate(written ?? '')
    if (!date) { setTried(true); return }
    if (date === img.given_date || await save([img.id], date)) close()
  }
  if (written != null) return (
    <form onSubmit={submit} className="space-y-3">
      <DateField value={written} onChange={write} wrong={tried} onEscape={close} />
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" type="submit" busy={busy}>{t('docs.save')}</Button>
        <Button onClick={close}>{t('docs.cancel')}</Button>
        {img.given_date && <Button variant="quiet" disabled={busy} onClick={async () => { if (await save([img.id], null)) close() }}>
          {img.exif_date ? t('photoDate.fromFile', { date: formatPartialDate(img.exif_date, locale) }) : t('photoDate.remove')}</Button>}
      </div>
    </form>
  )
  return (
    <div>
      <div className="flex items-start gap-2">
        <h2 className="min-w-0 flex-1 text-xl font-semibold leading-tight">{img.date ? formatPartialDate(img.date, locale) : t('images.noDate')}</h2>
        {can.edit && <IconButton icon="edit" label={t('photoDate.change')} onClick={() => write(img.given_date ?? '')} />}
      </div>
      {time && <p className="mt-0.5 text-sm text-soft tabular-nums">{time}</p>}
      {img.given_date && <p className="mt-0.5 text-sm text-soft">{t('photoDate.byHand')}</p>}
    </div>
  )
}

/** The same date on many photos. */
export function PhotoDatesDialog({ ids, onClose, onDone }: { ids: number[]; onClose: () => void; onDone: () => void }) {
  const t = useT(), { busy, save } = useSave(), [written, write] = useState(''), [tried, setTried] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    const date = readPhotoDate(written)
    if (!date) setTried(true)
    else if (await save(ids, date)) onDone()
  }
  return (
    <Dialog size="sm" title={t('photoDate.many', { n: ids.length })} onClose={onClose}>
      <form onSubmit={submit} className="space-y-5">
        <DateField value={written} onChange={write} wrong={tried} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button variant="quiet" disabled={busy} onClick={async () => { if (await save(ids, null)) onDone() }}>{t('photoDate.allFromFile')}</Button>
          <Button variant="primary" type="submit" busy={busy}>{t('docs.save')}</Button>
        </div>
      </form>
    </Dialog>
  )
}
