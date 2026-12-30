/** What the link of an invitation opens: `/join#token`. The token stays behind the #, so no log has it. */
import { useEffect, useState, type FormEvent } from 'react'
import { useT } from '../SettingsContext'
import { Button, Field, Input } from '../ui'
import { api, ApiError } from './api'
import { Door, DOOR_TITLE } from './Door'
import { SECONDARY } from './bits'
import { isAsked, WhoAmI } from './Family'
import { goToWrong, useNewPassword, type PasswordError } from './NewPassword'
import { alert, useTrouble } from './SignIn'
import type { Me } from './types'

type Invitation = { name: string; invited_by: string }

export function Join() {
  const t = useT(), trouble = useTrouble()
  const [token] = useState(() => location.hash.slice(1))
  const [joined, setJoined] = useState<Me | null>(null)
  const [invitation, setInvitation] = useState<Invitation | null>(null), [problem, setProblem] = useState<unknown>(null)
  const look = () => {
    setProblem(null)
    if (token) api.invitation(token).then(setInvitation, setProblem)
    else setProblem(new ApiError(404))
  }
  useEffect(look, [token])
  if (joined) return <WhoAmI me={joined} />
  if (invitation) return <Accept token={token} invitation={invitation} onJoined={setJoined} onDead={setProblem} dead={problem != null} />
  if (!problem) return <Door><p role="status" className="text-soft">{t('hub.loading')}</p></Door>
  if (problem instanceof ApiError && problem.status === 404) return <DeadLink />
  return (
    <Door>
      <h1 className={DOOR_TITLE}>{t('hub.errorTitle')}</h1>
      <p role="alert" className="mb-5 text-soft">{trouble(problem)}</p>
      <Button size="md" variant="primary" className="w-full" onClick={look}>{t('hub.retry')}</Button>
    </Door>
  )
}

function DeadLink() {
  const t = useT()
  return (
    <Door>
      <h1 className={DOOR_TITLE}>{t('hub.join.dead')}</h1>
      <p className="mb-5 text-soft">{t('hub.join.deadText')}</p>
      <a href="/" className={`${SECONDARY} w-full`}>{t('hub.join.toSignIn')}</a>
    </Door>
  )
}

function Accept({ token, invitation, dead, onJoined, onDead }: { token: string; invitation: Invitation; dead: boolean; onJoined: (me: Me) => void; onDead: (error: unknown) => void }) {
  const t = useT(), trouble = useTrouble()
  const [name, setName] = useState(invitation.name), chosen = useNewPassword()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<PasswordError & { name?: string; all?: string }>({})
  async function submit(e: FormEvent) {
    e.preventDefault()
    const found = { name: name.trim() ? undefined : t('hub.signin.noName'), ...chosen.wrong() }
    setError(found)
    if (goToWrong(found)) return
    setBusy(true)
    try {
      const me = await api.accept(token, name, chosen.password)
      if (isAsked(me)) { history.replaceState(null, '', '/'); onJoined(me) }      // reloading the question leads in, not to a used invitation
      else location.replace('/')       // and the used invitation is not in the history
    } catch (problem) {
      setBusy(false)
      const status = problem instanceof ApiError ? problem.status : -1
      if (status === 404) onDead(problem)
      else if (status === 409) setError({ name: t('hub.join.taken') })
      else if (status === 422) setError({ password: t('hub.join.common') })
      else setError({ all: trouble(problem) })
    }
  }
  if (dead) return <DeadLink />
  return (
    <Door onSubmit={submit}>
      <h1 className={DOOR_TITLE}>{t('hub.join.title', { name: invitation.name })}</h1>
      <p className="mb-5 text-soft">{t('hub.join.text', { by: invitation.invited_by })}</p>
      <div className="space-y-4">
        <Field label={t('hub.signin.name')} hint={t('hub.join.nameHint')} error={alert(error.name)}>{ids => <Input {...ids} name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={200} value={name} onChange={e => setName(e.target.value)} />}</Field>
        {chosen.fields(error)}
        {error.all && <p className="text-sm text-red-300">{alert(error.all)}</p>}
        <Button type="submit" variant="primary" size="md" busy={busy} className="w-full">{t('hub.join.go')}</Button>
      </div>
    </Door>
  )
}
