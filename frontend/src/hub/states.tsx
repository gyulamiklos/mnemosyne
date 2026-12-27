/** Loading, empty, wrong and offline, in plain words. */
import { useSyncExternalStore, type ReactNode } from 'react'
import { useT } from '../SettingsContext'
import { Button, EmptyState, Icon } from '../ui'
import { ApiError } from './api'

export function Problem({ error, retry }: { error: unknown; retry: () => void }) {
  const t = useT(), offline = error instanceof ApiError && error.status === 0
  return <div role="alert"><EmptyState icon="warning" title={t(offline ? 'hub.offlineTitle' : 'hub.errorTitle')} hint={t(offline ? 'hub.offline' : 'hub.error')} action={<Button size="md" icon="refresh" onClick={retry}>{t('hub.retry')}</Button>} /></div>
}

const watch = (changed: () => void) => {
  addEventListener('online', changed); addEventListener('offline', changed)
  return () => { removeEventListener('online', changed); removeEventListener('offline', changed) }
}
export const useOnline = () => useSyncExternalStore(watch, () => navigator.onLine)
/** Over a page that still shows what it had. */
export function OfflineBar() {
  const t = useT(), online = useOnline()
  return <div role="status">{!online && <p className="flex items-center justify-center gap-2 bg-raised px-4 pt-[calc(0.5rem+var(--safe-top))] pb-2 text-sm font-medium"><Icon name="warning" />{t('hub.offlineBar')}</p>}</div>
}

// ── Short messages, over everything ─────────────────────────────────────────────
let said: { id: number; text: string }[] = [], lastId = 0
const hearers = new Set<() => void>()
const tell = (next: typeof said) => { said = next; hearers.forEach(h => h()) }
/** The same words again take the place of the earlier ones. */
export function say(text: string) {
  const id = ++lastId
  tell([...said.filter(s => s.text !== text), { id, text }])
  setTimeout(() => tell(said.filter(s => s.id !== id)), 5000)
}
export function Messages(): ReactNode {
  const all = useSyncExternalStore(h => { hearers.add(h); return () => { hearers.delete(h) } }, () => said)
  return (
    <div role="status" className="toasts pointer-events-none absolute inset-x-3 z-[90] flex flex-col items-center gap-2">
      {all.map(m => <p key={m.id} className="flex min-h-12 max-w-md items-center rounded-lg border border-edge bg-popover px-4 py-2 text-ink shadow-xl">{m.text}</p>)}
    </div>
  )
}
