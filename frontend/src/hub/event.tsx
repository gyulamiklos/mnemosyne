/** The page behind an event's QR code: a name, photos, thanks. It knows nothing of the tree. */
import { StrictMode, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { SettingsProvider, useSettings, useT } from '../SettingsContext'
import { Button, EmptyState, Field, Input } from '../ui'
import { api, ApiError } from './api'
import { Column } from './bits'
import { HubFrame } from './HubFrame'
import './language'
import { Mark } from './Mark'
import { Scroller } from './Scroller'
import { SendPhotos } from './SendPhotos'
import { useSending } from './sending'
import { Problem } from './states'
import './hub.css'

const NAME_KEY = 'hub_guest_name'

function EventPage() {
  const t = useT(), { lang, setLang } = useSettings(), { phase } = useSending()
  const [event, setEvent] = useState<string | null>(null), [error, setError] = useState<unknown>(null)
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) ?? ''), [missing, setMissing] = useState(false)
  const field = useRef<HTMLInputElement>(null), who = name.trim()

  const load = () => { setError(null); api.guestEvent().then(e => setEvent(e.name), setError) }
  useEffect(load, [])
  useEffect(() => { if (event) document.title = event }, [event])

  const ready = () => {
    setMissing(!who)
    if (!who) field.current?.focus()
    return !!who
  }
  if (error) return error instanceof ApiError && error.status === 401 ? <EmptyState icon="lock" title={t('hub.expiredTitle')} hint={t('hub.expired')} /> : <Problem error={error} retry={load} />
  if (event === null) return <p role="status" className="p-8 text-center text-soft">{t('hub.loading')}</p>
  return (
    <SendPhotos note ready={ready} make={note => api.sendPhoto.guest(who, note)} about={t('hub.send.intro')}
      thanks={t('hub.send.thanksName', { name: who })} arrived={n => `${t(n === 1 ? 'hub.send.arrivedOne' : 'hub.send.arrived', { n })} ${t('hub.send.afterViewer')}`}
      head={
        <Column><header className="flex items-start gap-3 pt-[calc(0.875rem+var(--safe-top))] pb-3 wide:pt-10">
          <div className="min-w-0 flex-1 pt-1.5"><Mark /><h1 className="mt-4 text-title font-semibold leading-tight tracking-[-0.01em] text-balance [overflow-wrap:anywhere]">{event}</h1></div>
          {phase === 'choose' && <Button size="md" variant="quiet" className="-mr-2 wide:-mr-3.5" lang={lang === 'hu' ? 'en' : 'hu'} onClick={() => setLang(lang === 'hu' ? 'en' : 'hu')}>{t('hub.otherLang')}</Button>}
        </header></Column>
      }>
      <Field label={t('hub.send.name')} error={missing ? t('hub.send.nameMissing') : null}>
        {ids => <Input {...ids} ref={field} name="guest" autoComplete="name" maxLength={100} value={name}
          onChange={e => { setName(e.target.value); setMissing(false); localStorage.setItem(NAME_KEY, e.target.value) }} />}
      </Field>
    </SendPhotos>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><SettingsProvider><HubFrame><Scroller className="h-full"><div className="flex min-h-full flex-col"><EventPage /></div></Scroller></HubFrame></SettingsProvider></StrictMode>)
