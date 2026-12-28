import { useState, type FormEvent, type ReactNode } from 'react'
import { useT } from '../SettingsContext'
import { Button, Checkbox, Field, Icon, Input } from '../ui'
import { api, ApiError } from './api'
import { lastRole, useSignIn } from './data'
import { Door, DOOR_TITLE } from './Door'

/** What went wrong at the door, in words. `key` is for what only this form knows. */
export function useTrouble() {
  const t = useT()
  return (error: unknown, known: Partial<Record<number, string>> = {}): string => {
    const status = error instanceof ApiError ? error.status : -1
    if (known[status]) return t(known[status])
    if (status === 0) return t('hub.offline')
    if (status === 429) return t('hub.signin.slow', { n: Math.max(1, Math.ceil((error as ApiError).wait / 60)) })
    if (status === 503) return t('hub.signin.busy')
    return t('hub.error')
  }
}
/** Said aloud when it appears. */
export const alert = (text: string | null | undefined): ReactNode => text ? <span role="alert">{text}</span> : null

export function SignIn() {
  const t = useT(), trouble = useTrouble(), signedIn = useSignIn()
  const [last] = useState(lastRole)
  const [name, setName] = useState(''), [password, setPassword] = useState(''), [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ name?: string; password?: string }>({})
  async function submit(e: FormEvent) {
    e.preventDefault()
    const missing = { name: name.trim() ? undefined : t('hub.signin.noName'), password: password ? undefined : t('hub.signin.noPassword') }
    setError(missing)
    if (missing.name || missing.password) { document.querySelector<HTMLElement>(`[name="${missing.name ? 'username' : 'password'}"]`)?.focus(); return }
    setBusy(true)
    try { signedIn(await api.signIn(name, password)) }
    catch (problem) {
      setError({ password: trouble(problem, { 401: 'hub.signin.wrong', 422: 'hub.signin.wrong' }) })
      setBusy(false)
    }
  }
  return (
    <Door onSubmit={submit}>
      <h1 className={DOOR_TITLE}>{t('hub.signin.title')}</h1>
      {last && (
        <div role="status" className="mb-4 flex gap-3 rounded-lg bg-raised p-3.5">
          <Icon name="info" className="mt-0.5 size-5 text-link" />
          <div className="min-w-0"><p className="font-medium">{t('hub.signin.ended')}</p>{(last === 'viewer' || last === 'newcomer') && <p className="text-sm text-soft">{t('hub.signin.endedLink')}</p>}</div>
        </div>
      )}
      <div className="space-y-4">
        <Field label={t('hub.signin.name')} error={alert(error.name)}>{ids => <Input {...ids} name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} value={name} onChange={e => setName(e.target.value)} />}</Field>
        <Field label={t('hub.signin.password')} error={alert(error.password)}>{ids => <Input {...ids} name="password" type={show ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} />}</Field>
        <Checkbox label={t('hub.signin.show')} checked={show} onChange={e => setShow(e.target.checked)} className="min-h-control" />
        <Button type="submit" variant="primary" size="md" busy={busy} className="w-full">{t('hub.signin.go')}</Button>
      </div>
      <p className="mt-4 text-center text-sm text-soft text-balance">{t('hub.signin.help')}</p>
    </Door>
  )
}
