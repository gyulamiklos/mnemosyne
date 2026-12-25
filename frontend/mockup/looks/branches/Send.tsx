import { useRef, useState } from 'react'
import { Button, Field, Icon } from '../../../src/ui'
import { useFamily, useSending } from '../../model/store'
import { useWide } from '../../../src/hub/frame'
import { photoUrl } from '../../parts/pictures'
import { href } from '../../../src/hub/route'
import { useText } from '../../texts'
import { FIELD, Foot, Head, SECONDARY } from './bits'

/** Four empty places, then the photographs in them, then what became of each. */
export function Send() {
  const t = useText(), wide = useWide()
  const { family } = useFamily()
  const { items, phase, sent, failed, add, remove, send, clear } = useSending()
  const [note, setNote] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const pick = <input ref={input} type="file" accept="image/*" multiple className="hidden" onChange={e => { add([...(e.target.files ?? [])].map(f => ({ name: f.name, url: URL.createObjectURL(f) }))); e.target.value = '' }} />
  const samples = () => add([58, 46, 82, 61].flatMap(id => family.images.filter(i => i.id === id)).map(p => ({ name: `${p.id}.jpg`, url: photoUrl(p) })))
  const again = () => { clear(); setNote('') }
  const main = 'w-full wide:w-auto', leaf = 'px-(--edge) py-2', grid = 'grid max-w-5xl grid-cols-2 gap-2.5 wide:grid-cols-4 wide:gap-4'

  const page = (
    <div className={`${leaf} ${wide ? '' : 'pt-[calc(1rem+var(--safe-top))]'}`}>
      <ul className={grid}>
        {items.map(i => (
          <li key={i.id} data-sending={i.state} className="relative aspect-square overflow-hidden rounded-lg bg-raised">
            <img src={i.url} alt={i.name} className={`size-full object-cover transition-opacity duration-200 ${i.state === 'sending' || i.state === 'failed' ? 'opacity-45' : ''}`} />
            {i.state === 'chosen' && <button type="button" aria-label={`${t('send.remove')}: ${i.name}`} title={t('send.remove')} onClick={() => remove(i.id)} className="absolute right-0 top-0 grid size-11 place-items-center"><span className="grid size-8 place-items-center rounded-full bg-sheet text-ink shadow-md"><Icon name="close" className="size-4" /></span></button>}
            {i.state === 'sent' && <span className="absolute right-1.5 top-1.5 grid size-8 place-items-center rounded-full bg-action text-on-action"><Icon name="check" className="size-5" /></span>}
            {i.state === 'sending' && <span role="progressbar" aria-valuenow={Math.round(i.progress * 100)} aria-label={i.name} className="absolute inset-x-0 bottom-0 h-2.5 bg-sheet"><span className="block h-full bg-action" style={{ width: `${i.progress * 100}%` }} /></span>}
            {i.state === 'failed' && <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-2 bg-action py-2 font-medium text-on-action"><Icon name="warning" />{t('send.failedOne')}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
  if (phase === 'done') return (
    <>
      {wide && <div className="h-4" />}{page}
      <div className="px-(--edge) py-8"><h1 className="text-[1.8rem] font-semibold leading-tight tracking-[-0.02em]">{t('send.done')}</h1><p className="mt-2 max-w-[50ch] text-soft">{t('send.doneText', { n: sent })}</p></div>
      <Foot className="flex flex-wrap gap-2"><a href={href('photos')} className={`${SECONDARY} grow wide:grow-0`}>{t('send.toPhotos')}</a><Button size="md" variant="primary" className="grow wide:grow-0" onClick={again}>{t('send.again')}</Button></Foot>
    </>
  )
  if (phase === 'choose') return (
    <>
      <Head title={t('send.title')} about={<span className="block max-w-[50ch]">{t('send.text')}</span>} />
      {pick}
      <div className={`${leaf} content-start`} aria-hidden="true"><ul className={grid}>{[0, 1, 2, 3].map(i => <li key={i} className="grid aspect-square place-items-center rounded-lg border border-dashed border-edge text-soft"><Icon name="photo" className="size-7" /></li>)}</ul></div>
      <Foot className="flex flex-col gap-1 pt-3! wide:flex-row-reverse wide:justify-end"><Button size="md" variant="quiet" className={main} onClick={samples}>{t('send.sample')}</Button><Button size="md" variant="primary" icon="photo" className={main} onClick={() => input.current!.click()}>{t('send.choose')}</Button></Foot>
    </>
  )
  return (
    <>
      {wide && <Head title={t('send.title')} />}
      {pick}
      {page}
      {phase === 'chosen' && <div className="max-w-3xl px-(--edge) pt-3 pb-6">
        <Button size="md" variant="quiet" icon="plus" className="-ml-3.5" onClick={() => input.current!.click()}>{t('send.more')}</Button>
        <Field label={t('send.note')} optional={t('optional')} hint={t('send.noteHint')} className="mt-3">{ids => <textarea {...ids} rows={3} value={note} onChange={e => setNote(e.target.value)} className={`${FIELD} px-3 py-2`} />}</Field>
      </div>}
      <Foot>
        <p aria-live="polite" className="tabular-nums empty:hidden">{phase === 'sending' ? <><span className="text-[1.1rem] font-semibold">{t('send.sending', { done: sent, n: items.length })}</span><span className="block text-sm text-soft">{t('send.dontClose')}</span></> : phase === 'failed' ? <span className="mb-2 block">{t('send.failed', { n: failed })}</span> : null}</p>
        {phase === 'chosen' && <Button size="md" variant="primary" className={main} onClick={() => send(note)}>{t('send.go', { n: items.length })}</Button>}
        {phase === 'failed' && <Button size="md" variant="primary" icon="refresh" className={main} onClick={() => send()}>{t('send.retry')}</Button>}
      </Foot>
    </>
  )
}
