import { useRef, useState } from 'react'
import { Button, Field, Icon, IconButton } from '../../../src/ui'
import { useFamily, useSending } from '../../model/store'
import { useWide } from '../../../src/hub/frame'
import { photoUrl } from '../../parts/pictures'
import { href } from '../../../src/hub/route'
import { useText } from '../../texts'
import { Foot, Head, SECONDARY } from '../../../src/hub/bits'

export function Send() {
  const t = useText(), wide = useWide()
  const { family } = useFamily()
  const { items, phase, sent, failed, add, remove, send, clear } = useSending()
  const [note, setNote] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const pick = <input ref={input} type="file" accept="image/*" multiple className="hidden" onChange={e => { add([...(e.target.files ?? [])].map(f => ({ name: f.name, url: URL.createObjectURL(f) }))); e.target.value = '' }} />
  const samples = () => add([58, 46, 82, 61].flatMap(id => family.images.filter(i => i.id === id)).map(p => ({ name: `${p.id}.jpg`, url: photoUrl(p) })))
  const again = () => { clear(); setNote('') }
  const body = 'px-4 wide:px-6', main = 'w-full wide:w-auto'

  // The photographs stay before one's eyes from the first choice to the thanks.
  const sheet = items.length > 0 && (
    <ul className="grid grid-cols-2 gap-0.5 wide:grid-cols-4">
      {items.map(i => (
        <li key={i.id} data-sending={i.state} className="relative aspect-square overflow-hidden bg-raised">
          <img src={i.url} alt={i.name} className={`size-full object-cover transition-opacity duration-200 ${i.state === 'sending' || i.state === 'failed' ? 'opacity-45' : ''}`} />
          {i.state === 'chosen' && <IconButton icon="close" size="md" variant="secondary" label={`${t('send.remove')}: ${i.name}`} className="absolute right-2 top-2" onClick={() => remove(i.id)} />}
          {i.state === 'sent' && <span className="absolute right-2 top-2 grid size-8 place-items-center rounded-full bg-ink text-page"><Icon name="check" className="size-5" /></span>}
          {i.state === 'sending' && <span role="progressbar" aria-valuenow={Math.round(i.progress * 100)} aria-label={i.name} className="absolute inset-x-0 bottom-0 h-1.5 bg-black/70"><span className="block h-full bg-link" style={{ width: `${i.progress * 100}%` }} /></span>}
          {i.state === 'failed' && <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-2 bg-page/90 py-2 font-medium"><Icon name="warning" />{t('send.failedOne')}</span>}
        </li>
      ))}
    </ul>
  )
  if (phase === 'done') return (
    <>
      {sheet}
      <div className={`${body} py-7`}><h1 className="text-[1.75rem] font-semibold leading-tight tracking-[-0.015em]">{t('send.done')}</h1><p className="mt-2 max-w-[50ch] text-soft">{t('send.doneText', { n: sent })}</p></div>
      <Foot className="flex flex-wrap gap-2"><a href={href('photos')} className={`${SECONDARY} grow wide:grow-0`}>{t('send.toPhotos')}</a><Button size="md" variant="primary" className="grow wide:grow-0" onClick={again}>{t('send.again')}</Button></Foot>
    </>
  )
  if (phase === 'choose') return (
    <>
      <Head title={t('send.title')} />
      {pick}
      <p className={`${body} max-w-[50ch] text-soft`}>{t('send.text')}</p>
      <div className="grid flex-1 place-items-center py-8 text-edge"><Icon name="photo" className="size-40 [stroke-width:0.5]" /></div>
      <Foot className="flex flex-col gap-1 wide:flex-row-reverse wide:justify-end"><Button size="md" variant="quiet" className={main} onClick={samples}>{t('send.sample')}</Button><Button size="md" variant="primary" icon="photo" className={main} onClick={() => input.current!.click()}>{t('send.choose')}</Button></Foot>
    </>
  )
  return (
    <>
      {wide && <Head title={t('send.title')} />}
      {pick}
      {sheet}
      {phase === 'chosen' && <div className={`${body} max-w-3xl pt-2 pb-6`}>
        <Button size="md" variant="quiet" icon="plus" className="-ml-3.5" onClick={() => input.current!.click()}>{t('send.more')}</Button>
        <Field label={t('send.note')} optional={t('optional')} hint={t('send.noteHint')} className="mt-3">{ids => <textarea {...ids} rows={3} value={note} onChange={e => setNote(e.target.value)} className="w-full rounded-lg border border-edge bg-raised px-3 py-2" />}</Field>
      </div>}
      <Foot>
        <p aria-live="polite" className="tabular-nums empty:hidden">{phase === 'sending' ? <>{t('send.sending', { done: sent, n: items.length })}<span className="block text-sm text-soft">{t('send.dontClose')}</span></> : phase === 'failed' ? <span className="mb-2 block">{t('send.failed', { n: failed })}</span> : null}</p>
        {phase === 'chosen' && <Button size="md" variant="primary" className={main} onClick={() => send(note)}>{t('send.go', { n: items.length })}</Button>}
        {phase === 'failed' && <Button size="md" variant="primary" icon="refresh" className={main} onClick={() => send()}>{t('send.retry')}</Button>}
      </Foot>
    </>
  )
}
