/** The links for the guests of a gathering, who only send photos: made here, with a sheet of paper to put on the table. */
import { useState, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useT } from '../SettingsContext'
import { Button, Field, Icon, Input } from '../ui'
import { api } from './api'
import { Part } from './bits'
import { dayOf, refused, useEvents, useGatherings } from './data'
import { LinkReady, useDay } from './Members'
import { useDate, useWhen } from './people'
import { href, openOver } from './route'
import { counted } from './Review'
import { Sheet } from './Sheet'
import { alert, useTrouble } from './SignIn'
import { Problem, say } from './states'
import type { EventLine, Gathering, Invited } from './types'

const over = (g: Gathering) => Date.parse(g.expires_at) < Date.now()

export function GatheringList() {
  const t = useT(), day = useDay(), all = useGatherings(), some = all.data?.gatherings
  const about = (g: Gathering) => [t(over(g) ? 'hub.gathering.over' : 'hub.members.until', { date: day(g.expires_at) }), g.photos ? counted(t, 'hub.sent.photo', g.photos) : t('hub.gathering.noPhotos')].join(', ')
  return (
    <Part title={t('hub.gathering.title')}>
      <p className="-mt-1 mb-2 max-w-[60ch] text-sm text-soft">{t('hub.gathering.about')}</p>
      {all.error && !some && <Problem error={all.error} retry={() => all.refetch()} />}
      <ul>{some?.map(g => (
        <li key={g.id}><button type="button" data-gathering={g.id} onClick={() => openOver('gathering', g.id)} className="flex min-h-16 w-full items-center gap-3 rounded-lg py-2 text-left hover:bg-veil/8">
          <span aria-hidden="true" className="person-face grid size-12 shrink-0 place-items-center rounded-md bg-raised text-soft"><Icon name="calendar" className="size-5" /></span>
          <span className="min-w-0 flex-1"><span className="block font-medium [overflow-wrap:anywhere]">{g.name}</span><span className="block text-sm text-soft">{about(g)}</span></span>
          <Icon name="chevron-right" className="size-4 text-soft" />
        </button></li>))}</ul>
      <Button size="md" icon="plus" className="mt-2" onClick={() => openOver('gathering', 'new')}>{t('hub.gathering.new')}</Button>
    </Part>
  )
}

/** `new`, `new:6` for the event 6, or the id of one that is there. */
export function GatheringSheet({ value, onClose }: { value: string; onClose: () => void }) {
  const [, event] = value.match(/^new(?::(\d+))?$/) ?? []
  return value.startsWith('new') ? <NewGathering event={event ? Number(event) : null} onClose={onClose} /> : <OneGathering id={value} onClose={onClose} />
}

/** The events of the tree to choose from, the newest first. A list of the browser cuts off a long
 *  name when it is closed, so the chosen one is written out, and the list lies over it unseen. */
export function EventSelect({ ids, value, onChange, none }: { ids?: object; value: number | null; onChange: (id: number | null) => void; none: string }) {
  const t = useT(), when = useWhen(), events = useEvents().data?.events ?? [], told = (e: EventLine) => [e.title ?? t('hub.event'), when(e)].filter(Boolean).join(', ')
  const chosen = events.find(e => e.id === value)
  return (
    <span className="select relative flex min-h-control w-full items-center gap-2 rounded-lg border border-edge bg-raised py-1.5 pl-2.5 pr-2 text-ink transition-colors hover:border-soft has-[select:focus]:outline-2 has-[select:focus]:-outline-offset-1 has-[select:focus]:outline-focus">
      <span aria-hidden="true" className="min-w-0 flex-1 text-base leading-snug [overflow-wrap:anywhere] wide:text-sm">{chosen ? told(chosen) : none}</span>
      <Icon name="chevron-down" className="size-3.5 shrink-0 text-soft" />
      <select {...ids} name="event" className="absolute inset-0 size-full cursor-pointer opacity-0" value={value ?? ''} onChange={e => onChange(e.target.value ? Number(e.target.value) : null)}>
        <option value="">{none}</option>
        {events.map(e => <option key={e.id} value={e.id}>{told(e)}</option>)}
      </select>
    </span>
  )
}

export const inDays = (n: number, from = new Date()) => dayOf(new Date(from.getFullYear(), from.getMonth(), from.getDate() + n))
/** The hub gives a link at most 90 days, and one lasts until the end of its last day. */
const LONGEST = 89

function NewGathering({ event: asked, onClose }: { event: number | null; onClose: () => void }) {
  const t = useT(), day = useDay(), when = useWhen(), trouble = useTrouble(), client = useQueryClient(), events = useEvents().data?.events
  const [eventId, setEvent] = useState(asked), [typed, setName] = useState<string | null>(null), [until, setUntil] = useState(() => inDays(7))
  const [busy, setBusy] = useState(false), [error, setError] = useState<{ name?: string; until?: string; all?: string }>({}), [made, setMade] = useState<Invited | null>(null)
  const event = events?.find(e => e.id === eventId) ?? null, name = typed ?? event?.title ?? ''
  async function submit(e: FormEvent) {
    e.preventDefault()
    const wrong = { name: name.trim() ? undefined : t('hub.gathering.noName'), until: until >= inDays(0) && until <= inDays(LONGEST) ? undefined : t('hub.gathering.wrongUntil', { date: day(`${inDays(LONGEST)}T12:00`) }) }
    setError(wrong)
    if (wrong.name || wrong.until) { document.querySelector<HTMLElement>(`[name="${wrong.name ? 'gathering' : 'until'}"]`)?.focus(); return }
    setBusy(true)
    try {
      setMade(await api.makeGathering(name.trim(), new Date(`${until}T23:59:59`).toISOString(), event?.id ?? null))
      client.invalidateQueries({ queryKey: ['gatherings'] })
    } catch (problem) {
      refused(client, problem)
      setError({ all: trouble(problem) })
    }
    setBusy(false)
  }
  if (made) return (
    <Sheet title={name.trim()} onClose={onClose} footer={<Button size="md" variant="primary" onClick={onClose}>{t('hub.invite.done')}</Button>}>
      <LinkReady made={made} text={t('hub.gathering.ready', { date: day(made.expires_at!) })} print={qr => <Paper title={name.trim()} about={event && when(event)} say="hubTab.print.events" made={made} qr={qr} />} />
    </Sheet>
  )
  return (
    <Sheet title={t('hub.gathering.new')} onClose={onClose}>
      <form onSubmit={submit} noValidate className="space-y-5 px-5 pb-6">
        <Field label={t('hub.gathering.event')} optional={t('hub.optional')} hint={t('hub.gathering.eventHint')}>{ids => <EventSelect ids={ids} value={eventId} onChange={setEvent} none={t('hub.gathering.noEvent')} />}</Field>
        <Field label={t('hub.gathering.name')} hint={t('hub.gathering.nameHint')} error={alert(error.name)}>{ids => <Input {...ids} data-autofocus name="gathering" autoComplete="off" maxLength={200} value={name} onChange={e => setName(e.target.value)} />}</Field>
        <Field label={t('hub.gathering.until')} hint={t('hub.gathering.untilHint')} error={alert(error.until)}>{ids => <Input {...ids} type="date" name="until" min={inDays(0)} max={inDays(LONGEST)} value={until} onChange={e => setUntil(e.target.value)} />}</Field>
        {error.all && <p role="alert" className="text-red-300">{error.all}</p>}
        <Button type="submit" size="md" variant="primary" busy={busy} className="w-full">{t('hub.invite.go')}</Button>
      </form>
    </Sheet>
  )
}

/** For the table, for everybody: in both languages, whatever the administrator reads. Only a printer sees it (hub.css). */
export function Paper({ title, about, say, made, qr }: { title: ReactNode; about?: string | null; /** The key of what to do with the code. */ say: string; made: Invited; qr: string }) {
  const t = useT(), day = useDay()
  return createPortal(
    <div className="paper">
      <h1>{title}</h1>
      {about && <p>{about}</p>}
      <img src={qr} alt="" />
      <p><strong>{t(say)}</strong></p>
      <small>{made.link}<br />{t('hub.members.until', { date: day(made.expires_at!) })}</small>
    </div>, document.body)
}

function OneGathering({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useT(), day = useDay(), date = useDate(), trouble = useTrouble(), client = useQueryClient(), all = useGatherings(), g = all.data?.gatherings.find(o => o.id === id)
  const [sure, setSure] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null)
  if (!g) return <Sheet title={t('hub.gathering.title')} onClose={onClose}><p className="px-5 pb-6 text-soft">{all.error ? trouble(all.error) : t(all.data ? 'hub.gathering.gone' : 'hub.loading')}</p></Sheet>
  async function withdraw() {
    setBusy(true); setError(null)
    try {
      await api.withdrawGathering(id)
      onClose(); say(t('hub.gathering.withdrawn'))
      await client.invalidateQueries({ queryKey: ['gatherings'] })
    } catch (e) { refused(client, e); setError(trouble(e, { 404: 'hub.gathering.gone' })); setBusy(false) }
  }
  return (
    <Sheet title={g.name} onClose={onClose}>
      <div className="space-y-6 px-5 pb-6">
        <div>
          <p>{t(over(g) ? 'hub.gathering.over' : 'hub.gathering.lasts', { date: day(g.expires_at) })}</p>
          <p className="text-soft">{g.photos ? counted(t, 'hub.gathering.came', g.photos) : t('hub.gathering.noPhotos')}</p>
        </div>
        {error && <p role="alert" className="flex gap-2 text-red-300"><Icon name="warning" className="mt-1" />{error}</p>}
        {g.event && <div><p className="text-sm text-soft">{t('hub.gathering.event')}</p><p className="font-medium">{[g.event.title ?? t('hub.event'), date(g.event.date)].filter(Boolean).join(', ')}</p></div>}
        {g.waiting > 0 && <a href={href('review')} className="flex min-h-control items-center gap-2 text-link underline underline-offset-4">{counted(t, 'hub.gathering.waiting', g.waiting)}</a>}
        <div className="border-t border-line pt-5">
          <p className="mb-3 max-w-[60ch] text-sm text-soft">{t(sure ? 'hub.gathering.withdrawAbout' : 'hub.gathering.lost')}</p>
          {sure ? <div className="buttons"><Button size="md" onClick={() => setSure(false)}>{t('hub.cancel')}</Button><Button size="md" variant="danger" busy={busy} onClick={withdraw}>{t('hub.gathering.withdraw')}</Button></div>
            : <Button size="md" icon="trash" onClick={() => setSure(true)}>{t('hub.gathering.withdraw')}</Button>}
        </div>
      </div>
    </Sheet>
  )
}
