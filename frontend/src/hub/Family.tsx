/** What the code for the whole family opens: `/family#token`. The token stays behind the #, so no log has it. */
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useT } from '../SettingsContext'
import { Button, Field, Icon, Input } from '../ui'
import { api, ApiError, PERSON_SET } from './api'
import { SECONDARY } from './bits'
import { Door, DOOR_TITLE } from './Door'
import { mayOf, useHome, useMay, useMe, useSayWho, useSignOut } from './data'
import { goToWrong, useNewPassword, type PasswordError } from './NewPassword'
import { PersonRow } from './people'
import { href, navigate } from './route'
import { PersonPicker } from './Search'
import { Sheet } from './Sheet'
import { alert, useTrouble } from './SignIn'
import { say } from './states'
import type { Me, PersonLine, Scanned } from './types'

const goIn = () => location.replace('/')      // and the code is not in the history
/** Whether to ask somebody who has just come in who they are: not whom their invitation has linked, and not without a tree to look in. */
export const isAsked = (me: Me) => me.person_id == null && me.claims_id == null && me.tree !== false && (me.role === 'newcomer' ? me.sight !== 'nothing' : mayOf(me).edit)
const TEXT = 'mb-5 text-soft'

/** A name and a password to come back with, who one is in the tree; then in. */
export function Family() {
  const t = useT(), trouble = useTrouble()
  const [token] = useState(() => location.hash.slice(1))
  const [code, setCode] = useState<Scanned | null>(null), [problem, setProblem] = useState<unknown>(null)
  const [joined, setJoined] = useState<Me | null>(null)
  const look = () => {
    setProblem(null)
    if (token) api.scanned(token).then(found => found.me ? goIn() : setCode(found), setProblem)
    else setProblem(new ApiError(404))
  }
  useEffect(look, [token])
  if (joined) return <WhoAmI me={joined} />
  const status = problem instanceof ApiError ? problem.status : null
  if (status === 404 || status === 403) return (
    <Door>
      <h1 className={DOOR_TITLE}>{t(status === 404 ? 'hub.family.dead' : 'hub.family.away')}</h1>
      <p className={TEXT}>{t(status === 404 ? 'hub.family.deadText' : 'hub.family.awayText')}</p>
    </Door>
  )
  if (problem) return (
    <Door>
      <h1 className={DOOR_TITLE}>{t('hub.errorTitle')}</h1>
      <p role="alert" className={TEXT}>{trouble(problem)}</p>
      <Button size="md" variant="primary" className="w-full" onClick={look}>{t('hub.retry')}</Button>
    </Door>
  )
  if (!code) return <Door><p role="status" className="text-soft">{t('hub.loading')}</p></Door>
  return <Name token={token} code={code} onDead={setProblem} onJoined={setJoined} />
}

/** `onJoined` only for whoever sees the tree already, and can look for themselves in it. */
function Name({ token, code, onDead, onJoined }: { token: string; code: Scanned; onDead: (error: unknown) => void; onJoined: (me: Me) => void }) {
  const t = useT(), trouble = useTrouble(), atOnce = code.entry === 'at once'
  const [name, setName] = useState(''), chosen = useNewPassword(), [busy, setBusy] = useState(false), [error, setError] = useState<PasswordError & { name?: string; all?: string }>({})
  async function submit(e: FormEvent) {
    e.preventDefault()
    const found = { name: name.trim() ? undefined : t('hub.signin.noName'), ...chosen.wrong() }
    setError(found)
    if (goToWrong(found)) return
    setBusy(true)
    try {
      const me = await api.joinFamily(token, name.trim(), chosen.password)
      if (isAsked(me)) onJoined(me)
      else goIn()
    } catch (problem) {
      setBusy(false)
      if (problem instanceof ApiError && (problem.status === 404 || problem.status === 403)) onDead(problem)
      else if (problem instanceof ApiError && problem.status === 409) { setError({ name: t('hub.family.taken') }); goToWrong({ name: 'taken' }) }
      else if (problem instanceof ApiError && problem.status === 422) setError({ password: t('hub.join.common') })
      // Without a time to wait it is not the hub that is busy: too many wait for an approval.
      else setError({ all: trouble(problem, problem instanceof ApiError && !problem.wait ? { 503: 'hub.family.full' } : {}) })
    }
  }
  return (
    <Door onSubmit={submit}>
      <h1 className={DOOR_TITLE}>{code.title ?? t('hub.family.title')}</h1>
      <p className={TEXT}>{t(atOnce ? 'hub.family.atOnce' : 'hub.family.afterApproval')}</p>
      <div className="space-y-4">
        <Field label={t('hub.family.name')} hint={t('hub.family.nameHint')} error={alert(error.name)}>{ids => <Input {...ids} name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={200} value={name} onChange={e => setName(e.target.value)} />}</Field>
        {chosen.fields(error)}
        {error.all && <p className="text-sm text-red-300">{alert(error.all)}</p>}
        <Button type="submit" variant="primary" size="md" busy={busy} className="w-full">{t(atOnce ? 'hub.family.go' : 'hub.family.ask')}</Button>
      </div>
      <a href="/" className="mt-2 flex min-h-control items-center justify-center text-center text-sm text-link">{t('hub.family.back')}</a>
    </Door>
  )
}

/** Searching for oneself and agreeing to it. With `counts` it holds at once and for good, else an administrator checks it later. */
function Myself({ counts, onSaid, children }: { counts: boolean; onSaid: () => void; children?: ReactNode }) {
  const t = useT(), trouble = useTrouble(), sayWho = useSayWho()
  const [chosen, setChosen] = useState<{ who: PersonLine; tree: string } | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null)
  async function agree() {
    setBusy(true); setError(null)
    try { await sayWho(chosen!.tree, chosen!.who.id); onSaid() } catch (e) {
      const isSet = e instanceof ApiError && e.detail === PERSON_SET
      setError(trouble(e, { 404: 'hub.gone', 409: isSet ? 'hub.myself.set' : 'hub.myself.taken', 422: counts ? 'hub.myself.notThere' : 'hub.gone' })); setBusy(false)
    }
  }
  return (
    <>
      {chosen ? <div className="rounded-lg bg-raised px-3.5"><PersonRow project={chosen.tree} person={chosen.who} /></div> : <PersonPicker label={t('hub.myself.find')} onPick={(who, tree) => setChosen({ who, tree })} />}
      {chosen && counts && !error && <p className="mt-3 text-soft">{t('hub.myself.forGood')}</p>}
      {error && <p role="alert" className="mt-3 text-red-300">{error}</p>}
      <div className="mt-5 buttons">
        {chosen ? <><Button size="md" disabled={busy} onClick={() => setChosen(null)}>{t('hub.myself.not')}</Button><Button size="md" variant="primary" className="grow" busy={busy} onClick={agree}>{t('hub.myself.go')}</Button></> : children}
      </div>
    </>
  )
}

/** Right after coming in. Whose choice counts at once finds the tree open on themselves. */
export function WhoAmI({ me }: { me: Me }) {
  const t = useT(), counts = mayOf(me).edit
  return (
    <Door>
      <h1 className={DOOR_TITLE}>{t('hub.myself.title')}</h1>
      <p className={TEXT}>{t(counts ? 'hub.myself.textCounts' : 'hub.myself.text')}</p>
      <Myself counts={counts} onSaid={counts ? () => location.replace(`/${href('tree')}`) : goIn}><Button size="md" className="grow" onClick={goIn}>{t('hub.myself.later')}</Button></Myself>
    </Door>
  )
}

/** Who one is, for whoever has chosen or was linked: it is changed by an administrator only. */
function IAm() {
  const t = useT(), { role } = useMe(), home = useHome().data
  return (
    <div className="px-5 pb-6">
      {home?.me && <div className="rounded-lg bg-raised px-3.5"><PersonRow project={home.tree} person={home.me} /></div>}
      <p className="mt-4 text-soft">{t(role === 'administrator' ? 'hub.myself.changeOwn' : 'hub.myself.change')}</p>
      {role === 'administrator' && <a href={href('members')} className={`${SECONDARY} mt-5 w-full`}>{t('hub.members.title')}</a>}
    </div>
  )
}

export function MyselfSheet({ onClose }: { onClose: () => void }) {
  const t = useT(), { edit: counts } = useMay(), [isSet] = useState(useMe().person_id != null)
  if (isSet) return <Sheet title={t('hub.myself.row')} onClose={onClose}><IAm /></Sheet>
  // The tree comes in the place of the sheet: going back leads to the first page.
  const said = () => { if (counts) navigate(href('tree'), { replace: true }); else { onClose(); say(t('hub.myself.thanks')) } }
  return <Sheet title={t('hub.myself.title')} onClose={onClose}><div className="px-5 pb-6"><p className="mb-4 text-soft">{t(counts ? 'hub.myself.textCounts' : 'hub.myself.text')}</p><Myself counts={counts} onSaid={said} /></div></Sheet>
}

/** In, but an administrator has not said yes yet. The session is asked again every few seconds (data.ts), so it goes on by itself. */
export function WaitingRoom({ name }: { name: string }) {
  const t = useT(), signOut = useSignOut(), trouble = useTrouble(), [error, setError] = useState<string | null>(null)
  return (
    <Door>
      <h1 className={DOOR_TITLE}>{t('hub.wait.title', { name })}</h1>
      <p role="status" className="mb-3">{t('hub.wait.text')}</p>
      <p className="mb-5 flex gap-3 rounded-lg bg-raised p-3.5 text-sm text-soft"><Icon name="info" className="mt-0.5 size-5 shrink-0 text-link" /><span className="min-w-0">{t('hub.wait.back')}</span></p>
      {error && <p role="alert" className="mb-3 text-red-300">{error}</p>}
      <Button size="md" variant="quiet" className="w-full" onClick={() => signOut().catch(e => setError(trouble(e)))}>{t('hub.leave.title')}</Button>
    </Door>
  )
}
