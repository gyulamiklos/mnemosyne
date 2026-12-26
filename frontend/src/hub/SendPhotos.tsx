/** Choosing photos, seeing them go, and thanks at the end. For the guests of an event and for members. */
import { useEffect, useRef, type ReactNode } from 'react'
import { useT } from '../SettingsContext'
import { Button, Field, Icon, IconButton } from '../ui'
import { CARD, Column, Foot } from './bits'
import { useWide } from './frame'
import { HOPELESS, sending, useSending, type Item, type Send } from './sending'

export function SendPhotos({ head, about, make, note, ready = () => true, thanks, arrived, after, children }: {
  /** The title of the page while photos are chosen and sent. */
  head: ReactNode
  /** What happens to them. */
  about: string
  make: (note: string) => Send
  /** Whether something can be said about them. */
  note?: boolean
  /** Asked before the phone's own window opens; says itself what is missing. */
  ready?: () => boolean
  thanks: string
  arrived: (sent: number) => string
  /** Where one can go on to. */
  after?: ReactNode
  /** What else has to be filled in first. */
  children?: ReactNode
}) {
  const t = useT(), wide = useWide(), { items, phase, sent, failed, note: said } = useSending(), input = useRef<HTMLInputElement>(null), fromFiles = useRef<HTMLInputElement>(null), place = useRef<number>(undefined), top = useRef<HTMLDivElement>(null)
  const chosen = items.filter(i => i.state === 'chosen').length, now = items.find(i => i.state === 'sending' || i.state === 'retrying')
  const lost = now?.state === 'retrying', done = phase === 'done'
  // The thanks stand above the photos, which may be many.
  useEffect(() => { if (done) top.current?.closest('main')?.scrollTo({ top: 0 }) }, [done])
  /** `again`: the photo whose place the new one takes. */
  const choose = (way = input, again?: number) => { if (ready()) { place.current = again; way.current!.click() } }
  const unread = items.filter(i => i.trouble === 'unreadable'), onlyUnread = phase === 'failed' && unread.length === failed
  const why = failed ? items.find(i => i.trouble && ['expired', 'full', 'frozen'].includes(i.trouble))?.trouble : undefined
  const canRetry = items.some(i => i.state === 'failed' && !HOPELESS.includes(i.trouble!))
  const main = 'w-full wide:w-auto'
  const first = <Button size="md" variant="primary" icon="photo" className={main} onClick={() => choose()}>{t('hub.send.choose')}</Button>

  return (
    <>
      {/* Only `image/*`: with endings beside it a phone handed over photos that could not be read. Without
          `accept` it opens another way of choosing, for where the first one fails. */}
      {[{ ref: input, accept: 'image/*' }, { ref: fromFiles, accept: undefined }].map((way, n) => (
        <input key={n} {...way} type="file" multiple className="hidden" aria-hidden="true" tabIndex={-1}
          onChange={e => { sending.add(e.target.files ?? [], place.current); e.target.value = '' }} />
      ))}
      <div ref={top} role="status">{done && (
        <Column className="pt-[calc(1.5rem+var(--safe-top))] pb-6">
          <h1 className="text-title font-semibold leading-tight tracking-[-0.01em]">{thanks}</h1>
          <p className="mt-2 max-w-[50ch] text-soft">{arrived(sent)}</p>
        </Column>
      )}</div>
      {!done && head}
      {phase === 'choose' && (
        <>
          <Column><div className={CARD}>
            <p className="max-w-[50ch] text-soft">{about}</p>
            {children && <div className="pt-6">{children}</div>}
            {wide && <div className="pt-6">{first}</div>}
          </div></Column>
          {!wide && <div aria-hidden="true" className="grid flex-1 place-items-center py-8 text-edge"><Icon name="photo" className="size-40 [stroke-width:0.5]" /></div>}
        </>
      )}
      <div role="alert">{unread.length > 0 && (
        <Column className="pb-4">
          <p>{t(unread.length === 1 ? 'hub.send.oneUnread' : 'hub.send.someUnread', { n: unread.length })}<span className="block text-sm text-soft">{t('hub.send.unreadHint')}</span></p>
          <div className="buttons mt-3">
            {!onlyUnread && <Button size="md" icon="photo" onClick={() => choose(input, unread[0].id)}>{t('hub.send.chooseAgain')}</Button>}
            <Button size="md" onClick={() => choose(fromFiles, unread[0].id)}>{t('hub.send.fromFiles')}</Button>
          </div>
        </Column>
      )}</div>
      {items.length > 0 && (
        <Column bleed><ul aria-label={t('hub.nav.photos')} className={`grid gap-0.5 wide:grid-cols-4 ${items.length > 6 ? 'grid-cols-3' : 'grid-cols-2'}`}>
          {items.map(i => <Tile key={i.id} item={i} again={() => choose(input, i.id)} />)}
        </ul></Column>
      )}
      {(phase === 'chosen' || phase === 'sending' || phase === 'failed') && (
        <Column className="pt-2 pb-6">
          <Button size="md" variant="quiet" icon="plus" className="-ml-3.5" onClick={() => choose()}>{t('hub.send.more')}</Button>
          {phase === 'chosen' && note && (
            <Field label={t('hub.send.note')} hint={t('hub.send.noteHint')} className="mt-3">
              {ids => <textarea {...ids} name="note" rows={3} maxLength={500} value={said} onChange={e => sending.say(e.target.value)} className="w-full rounded-lg border border-edge bg-raised px-3 py-2 focus:outline-2 focus:-outline-offset-1 focus:outline-focus" />}
            </Field>
          )}
        </Column>
      )}
      {!(wide && phase === 'choose') && <Foot column="reading" className={done ? 'buttons wide:justify-end' : phase === 'sending' ? '' : 'wide:flex wide:items-center wide:justify-end wide:gap-3'}>
        {phase === 'choose' && first}
        {phase === 'chosen' && <Button size="md" variant="primary" className={main} onClick={() => sending.start(make(said))}>{t(chosen === 1 ? 'hub.send.goOne' : 'hub.send.go', { n: chosen })}</Button>}
        {phase === 'sending' && (
          <>
            <div role="progressbar" aria-label={t('hub.send.progress')} aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={sent + failed} className="mb-2 h-1.5 overflow-hidden rounded-full bg-raised">
              <span className="block h-full bg-link transition-[width]" style={{ width: `${(sent + failed + (now?.part ?? 0)) / items.length * 100}%` }} />
            </div>
            <div className="flex min-h-control items-center gap-3">
              <p aria-live="polite" className="min-w-0 flex-1 tabular-nums">{t('hub.send.count', { i: sent, n: items.length })}<span className="block text-sm text-soft">{t(lost ? 'hub.send.lost' : 'hub.send.stay')}</span></p>
              {lost && <Button size="md" icon="refresh" onClick={sending.hurry}>{t('hub.retry')}</Button>}
            </div>
          </>
        )}
        {onlyUnread ? <Button size="md" variant="primary" icon="photo" className={main} onClick={() => choose(input, unread[0].id)}>{t('hub.send.chooseAgain')}</Button> : phase === 'failed' && (
          <>
            <p role="alert" className={`min-w-0 flex-1 ${canRetry ? 'mb-2 wide:mb-0' : 'py-2'}`}>{t(failed === 1 ? 'hub.send.oneFailed' : 'hub.send.someFailed', { n: failed })}<span className="block text-sm text-soft empty:hidden">{why === 'expired' ? t('hub.expired') : why === 'full' ? t('hub.send.full') : why === 'frozen' ? t('hub.edit.frozen') : ''}</span></p>
            {canRetry && <Button size="md" variant="primary" icon="refresh" className={main} onClick={() => sending.retry(make(said))}>{t('hub.send.again')}</Button>}
          </>
        )}
        {done && <>{after}<Button size="md" variant="primary" className="grow wide:grow-0" onClick={sending.clear}>{t('hub.send.others')}</Button></>}
      </Foot>}
    </>
  )
}

function Tile({ item: i, again }: { item: Item; again: () => void }) {
  const t = useT(), pale = i.state === 'waiting' || i.state === 'sending' || i.state === 'retrying' || i.state === 'failed'
  return (
    <li data-sending={i.state} className="relative aspect-square overflow-hidden bg-raised">
      {i.thumb ? <img src={i.thumb} alt={i.file.name} className={`size-full object-cover transition-opacity duration-200 ${pale ? 'opacity-45' : ''}`} />
        // In three columns the name has room only beside the button to take it out.
        : i.trouble === 'unreadable' ? <span data-excerpt className="absolute left-2 right-16 top-2 line-clamp-2 text-sm text-soft [overflow-wrap:anywhere]">{i.file.name}</span>
        : <span className="grid size-full content-center justify-items-center gap-1 p-2 text-center text-sm text-soft"><Icon name="photo" className="size-8" /><span data-excerpt className="line-clamp-2 max-w-full [overflow-wrap:anywhere]">{i.file.name}</span></span>}
      {(i.state === 'chosen' || i.state === 'failed') && <IconButton icon="close" size="md" variant="secondary" label={t('hub.send.remove', { name: i.file.name })} className="absolute right-1.5 top-1.5" onClick={() => sending.remove(i.id)} />}
      {i.state === 'sent' && <span className="absolute right-2 top-2 grid size-8 place-items-center rounded-full bg-ink text-page"><Icon name="check" className="size-5" /><span className="sr-only">{t('hub.send.done')}</span></span>}
      {(i.state === 'sending' || i.state === 'retrying') && <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-1.5 bg-black/70"><span className="block h-full bg-link" style={{ width: `${i.part * 100}%` }} /></span>}
      {i.trouble === 'unreadable' ? (
        <button type="button" aria-label={t('hub.send.againName', { name: i.file.name })} onClick={again} className="absolute inset-x-0 bottom-0 min-h-control bg-page/90 px-1 text-center text-sm font-medium">{t('hub.send.unreadable')}</button>
      ) : i.state === 'failed' && <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1.5 bg-page/90 px-1 py-1.5 text-center text-sm font-medium"><Icon name="warning" />{t(HOPELESS.includes(i.trouble!) ? `hub.send.${i.trouble}` : 'hub.send.failed')}</span>}
    </li>
  )
}
