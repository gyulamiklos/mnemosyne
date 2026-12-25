import { useRef, useState } from 'react'
import { Button, Field, IconButton } from '../../src/ui'
import { useFamily, useSending } from '../model/store'
import { photoUrl } from '../parts/pictures'
import { href } from '../../src/hub/route'
import { useText } from '../texts'
import { Page } from './bits'

export function Send() {
  const t = useText()
  const { family } = useFamily()
  const { items, phase, sent, failed, add, remove, send, clear } = useSending()
  const [note, setNote] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const pick = <input ref={input} type="file" accept="image/*" multiple className="hidden" onChange={e => { add([...(e.target.files ?? [])].map(f => ({ name: f.name, url: URL.createObjectURL(f) }))); e.target.value = '' }} />

  if (phase === 'done') return (
    <Page title={t('send.done')}>
      <p>{t('send.doneText', { n: sent })}</p>
      <div className="mt-6 flex flex-wrap gap-2"><Button size="md" variant="primary" onClick={() => { clear(); setNote('') }}>{t('send.again')}</Button><a href={href('photos')} className="inline-flex h-control items-center rounded-lg px-3 text-link underline underline-offset-4">{t('send.toPhotos')}</a></div>
    </Page>
  )
  return (
    <Page title={t('send.title')} about={t('send.text')}>
      {pick}
      {phase === 'choose' ? (
        <div className="flex flex-col gap-3 wide:flex-row">
          <Button size="md" variant="primary" icon="photo" onClick={() => input.current!.click()}>{t('send.choose')}</Button>
          <Button size="md" variant="quiet" onClick={() => add([58, 46, 82, 61].flatMap(id => family.images.filter(i => i.id === id)).map(p => ({ name: `${p.id}.jpg`, url: photoUrl(p) })))}>{t('send.sample')}</Button>
        </div>
      ) : (
        <>
          <ul className="grid grid-cols-3 gap-2 wide:grid-cols-5">
            {items.map(i => (
              <li key={i.id} data-sending={i.state} className="relative aspect-square overflow-hidden rounded-lg bg-raised">
                <img src={i.url} alt={i.name} className="size-full object-cover" />
                {i.state === 'chosen' && <IconButton icon="close" size="md" variant="secondary" label={`${t('send.remove')}: ${i.name}`} className="absolute right-1 top-1" onClick={() => remove(i.id)} />}
                {i.state === 'sending' && <span role="progressbar" aria-valuenow={Math.round(i.progress * 100)} aria-label={i.name} className="absolute inset-x-2 bottom-2 h-2 rounded-full bg-black/60"><span className="block h-full rounded-full bg-white" style={{ width: `${i.progress * 100}%` }} /></span>}
                {i.state === 'failed' && <span className="absolute inset-x-0 bottom-0 bg-black/80 p-1 text-center text-sm text-white">{t('send.failedOne')}</span>}
              </li>
            ))}
          </ul>
          <p className="mt-3" aria-live="polite">{phase === 'sending' ? <>{t('send.sending', { done: sent, n: items.length })} · {t('send.dontClose')}</> : phase === 'failed' ? t('send.failed', { n: failed }) : null}</p>
          {phase === 'chosen' && <>
            <Button size="md" variant="quiet" icon="plus" onClick={() => input.current!.click()}>{t('send.more')}</Button>
            <Field label={t('send.note')} optional={t('optional')} hint={t('send.noteHint')} className="mt-4">{ids => <textarea {...ids} rows={3} value={note} onChange={e => setNote(e.target.value)} className="w-full rounded-lg border border-edge bg-raised px-2.5 py-2" />}</Field>
            <Button size="md" variant="primary" className="mt-4 w-full wide:w-auto" onClick={() => send(note)}>{t('send.go', { n: items.length })}</Button>
          </>}
          {phase === 'failed' && <Button size="md" variant="primary" className="mt-4" onClick={() => send()}>{t('send.retry')}</Button>}
        </>
      )}
    </Page>
  )
}
