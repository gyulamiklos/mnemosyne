/** Choosing a password: with an invitation, with a family code, and after one was forgotten. */
import { useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useT } from '../SettingsContext'
import { Button, Checkbox, Field, Input } from '../ui'
import { api, ApiError } from './api'
import { SESSION } from './data'
import { Door, DOOR_TITLE } from './Door'
import { alert, useTrouble } from './SignIn'

const SHORTEST = 8, LONGEST = 200     // hub/accounts.py
export interface PasswordError { password?: string; again?: string }

/** The two fields and the box that shows them. `wrong` says what is wrong before anything is sent. */
export function useNewPassword() {
  const t = useT()
  const [password, setPassword] = useState(''), [again, setAgain] = useState(''), [show, setShow] = useState(false)
  const length = [...password].length, short = SHORTEST - length, type = show ? 'text' : 'password'
  const wrong = (): PasswordError => ({
    password: short > 0 ? t(password ? 'hub.join.short' : 'hub.join.none', { n: short }) : length > LONGEST ? t('hub.join.long', { n: LONGEST }) : undefined,
    again: password !== again ? t('hub.join.differs') : undefined,
  })
  const fields = (error: PasswordError) => (
    <>
      <Field label={t('hub.join.password')} hint={t('hub.join.hint', { n: SHORTEST })} error={alert(error.password)}>{ids => <Input {...ids} name="new-password" type={type} autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} />}</Field>
      <Field label={t('hub.join.again')} error={alert(error.again)}>{ids => <Input {...ids} name="again" type={type} autoComplete="new-password" value={again} onChange={e => setAgain(e.target.value)} />}</Field>
      <Checkbox label={t('hub.signin.show')} checked={show} onChange={e => setShow(e.target.checked)} className="min-h-control" />
    </>
  )
  return { password, type, wrong, fields }
}

/** To the first field with something wrong in it. */
export function goToWrong(error: PasswordError & { name?: string; current?: string }): boolean {
  const first = error.name ? 'username' : error.current ? 'password' : error.password ? 'new-password' : error.again ? 'again' : null
  if (first) document.querySelector<HTMLElement>(`[name="${first}"]`)?.focus()
  return !!first
}

/** In with the link for a forgotten password: before anything else, a new one. Then the link is used up. */
export function ChooseAnother({ name }: { name: string }) {
  const t = useT(), trouble = useTrouble(), client = useQueryClient(), chosen = useNewPassword()
  const [busy, setBusy] = useState(false), [error, setError] = useState<PasswordError & { all?: string }>({})
  async function submit(e: FormEvent) {
    e.preventDefault()
    const wrong = chosen.wrong()
    setError(wrong)
    if (goToWrong(wrong)) return
    setBusy(true)
    try {
      await api.choosePassword(chosen.password)
      await client.invalidateQueries({ queryKey: SESSION })
    } catch (problem) {
      setBusy(false)
      setError(problem instanceof ApiError && problem.status === 422 ? { password: t('hub.join.common') } : { all: trouble(problem) })
    }
  }
  return (
    <Door onSubmit={submit}>
      <h1 className={DOOR_TITLE}>{t('hub.join.title', { name })}</h1>
      <p className="mb-5 text-soft">{t('hub.another.text', { name })}</p>
      <div className="space-y-4">
        <input type="text" name="username" autoComplete="username" value={name} readOnly hidden />
        {chosen.fields(error)}
        {error.all && <p className="text-sm text-red-300">{alert(error.all)}</p>}
        <Button type="submit" variant="primary" size="md" busy={busy} className="w-full">{t('hub.another.go')}</Button>
      </div>
    </Door>
  )
}
