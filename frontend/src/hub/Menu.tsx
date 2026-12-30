/** What is not a page: the menu of a phone, style and language, and signing out. */
import { useState, type FormEvent } from 'react'
import { LOOKS, MODES, type Look, type Mode } from '../look'
import { useSettings, useT, type Lang } from '../SettingsContext'
import { Button, Field, Icon, Input, Segmented } from '../ui'
import { ApiError, PASSWORD_WRONG } from './api'
import { Track } from './bits'
import { useAppKey, useHasTree, useHidePages, useHome, useMay, useMe, useNewOwnPassword, useRename, useSignOut } from './data'
import { goToWrong, useNewPassword, type PasswordError } from './NewPassword'
import { useNameOf } from './people'
import { usePlaces } from './places'
import { href, navigate, openOver } from './route'
import { Sheet } from './Sheet'
import { alert, useTrouble } from './SignIn'
import { say } from './states'
import { HIDING_PAGES, type HidingPage } from './types'

/** Style, dark or light, and the language. Each has effect at once. */
function Choices() {
  const t = useT(), { look, setLook, mode, setMode, lang, setLang, setNameOrder } = useSettings()
  const whole = 'w-full *:h-control! *:flex-1'
  const said = (text: string) => <p aria-hidden="true" className="mb-1.5 text-sm text-soft">{text}</p>
  return (
    <div className="space-y-4 px-5 pt-2 pb-4">
      <div>{said(t('hub.set.mode'))}<Segmented<Mode> label={t('hub.set.mode')} value={mode} onChange={setMode} className={whole} options={[...MODES].reverse().map(m => ({ value: m, label: t(`hub.set.${m}`), icon: m === 'light' ? 'sun' as const : 'moon' as const, withText: true }))} /></div>
      <div>{said(t('hub.set.look'))}<Segmented<Look> label={t('hub.set.look')} value={look} onChange={setLook} className={whole} options={LOOKS.map(l => ({ value: l, label: t(`hub.set.${l}`) }))} /></div>
      <div>{said(t('hub.set.language'))}<Segmented<Lang> label={t('hub.set.language')} value={lang} onChange={l => { setLang(l); setNameOrder(l) }} className={whole} options={[{ value: 'hu', label: 'Magyar' }, { value: 'en', label: 'English' }]} /></div>
    </div>
  )
}

/** The same as one press: what it changes to is its name. */
export function useOtherMode() {
  const t = useT(), { mode, setMode } = useSettings(), to: Mode = mode === 'dark' ? 'light' : 'dark'
  return { icon: to === 'light' ? 'sun' as const : 'moon' as const, label: t(to === 'light' ? 'hub.set.toLight' : 'hub.set.toDark'), onClick: () => setMode(to) }
}

export function SettingsSheet({ onClose }: { onClose: () => void }) {
  return <Sheet title={useT()('hub.set.title')} onClose={onClose}><div className="px-2"><MyselfRow /><NameRow /><PasswordRow /></div><Choices /><PagesShown /><div className="px-2 pb-3 empty:hidden"><ConnectRow /></div></Sheet>
}

const PAGE_NAME: Record<HidingPage, string> = { photos: 'hub.nav.photos', events: 'hub.events', documents: 'hub.documents', connections: 'tab.connections' }
/** What is in the menu of the hub, for everybody. Only an administrator chooses. */
function PagesShown() {
  const t = useT(), { role, hidden = [] } = useMe(), hasTree = useHasTree(), hide = useHidePages(), trouble = useTrouble()
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null)
  if (role !== 'administrator' || !hasTree) return null
  async function change(page: HidingPage, shown: boolean) {
    setBusy(true); setError(null)
    try { await hide(HIDING_PAGES.filter(p => p === page ? !shown : hidden.includes(p))) } catch (e) { setError(trouble(e)) }
    setBusy(false)
  }
  return (
    <div data-pages className="px-5 pb-4">
      <h3 className="font-semibold">{t('hub.pages.title')}</h3>
      <p className="text-sm text-soft">{t('hub.pages.about')}</p>
      {HIDING_PAGES.map(p => { const shown = !hidden.includes(p); return (
        <button key={p} type="button" role="switch" aria-checked={shown} disabled={busy} onClick={() => void change(p, !shown)} className="flex min-h-control w-full items-center justify-between gap-3 text-left">
          <span>{t(PAGE_NAME[p])}</span>
          <Track on={shown} />
        </button>) })}
      {error && <p role="alert" className="mt-2 text-red-300">{error}</p>}
    </div>
  )
}

const ROW = 'flex min-h-14 w-full items-center gap-3.5 rounded-lg px-3 text-left hover:bg-veil/8'
function NameRow() {
  const t = useT(), me = useMe(), { password } = useMay()
  return <button type="button" data-name className={ROW} onClick={() => openOver('name')}><Icon name="faces" className="size-5 text-soft" /><span className="min-w-0 flex-1"><span className="block">{t(password ? 'hub.name.username' : 'hub.name.title')}</span><span className="block text-sm text-soft [overflow-wrap:anywhere]">{me.name}</span></span><Icon name="chevron-right" className="size-4 text-soft" /></button>
}

/** Who one is in the tree: here it can be looked up, and said as long as it is open. */
function MyselfRow() {
  const me = useMe(), may = useMay(), hasTree = useHasTree()
  return hasTree && (me.person_id != null || me.sight || may.edit) ? <Myself /> : null
}
function Myself() {
  const t = useT(), me = useMe(), nameOf = useNameOf(), who = useHome().data?.me
  const said = me.person_id != null ? who && nameOf(who) : t(me.claims_id == null ? 'hub.myself.nobody' : 'hub.myself.said')
  return <button type="button" data-myself className={ROW} onClick={() => openOver('myself')}><Icon name="tree" className="size-5 text-soft" /><span className="min-w-0 flex-1"><span className="block">{t('hub.myself.row')}</span><span className="block text-sm text-soft [overflow-wrap:anywhere]">{said}</span></span><Icon name="chevron-right" className="size-4 text-soft" /></button>
}

/** Whoever came with a personal link has none. */
function PasswordRow() {
  const t = useT(), { password } = useMay()
  return password && <button type="button" data-password className={ROW} onClick={() => openOver('password')}><Icon name="lock" className="size-5 text-soft" /><span className="min-w-0 flex-1">{t('hub.password.title')}</span><Icon name="chevron-right" className="size-4 text-soft" /></button>
}

/** The way to the page that connects one's own desktop app. */
function ConnectRow() {
  const { connect } = usePlaces()
  return connect && <a data-connect href={href(connect.to)} className={ROW}><Icon name={connect.icon} className="size-5 text-soft" /><span className="min-w-0 flex-1">{connect.label}</span><Icon name="chevron-right" className="size-4 text-soft" /></a>
}

/** What the others call one here. Whoever has a password signs in with it, so it takes the password. */
export function NameSheet({ onClose }: { onClose: () => void }) {
  const t = useT(), me = useMe(), { password: account } = useMay(), trouble = useTrouble(), rename = useRename()
  const [name, setName] = useState(me.name), [password, setPassword] = useState(''), [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ name?: string; password?: string; all?: string }>({})
  async function submit(e: FormEvent) {
    e.preventDefault()
    const to = name.trim(), wrong = { name: to ? undefined : t(account ? 'hub.signin.noName' : 'hub.name.missing'), password: account && !password ? t('hub.signin.noPassword') : undefined }
    if (to === me.name) { onClose(); return }
    setError(wrong)
    if (wrong.name || wrong.password) { document.querySelector<HTMLElement>(`[name="${wrong.name ? 'called' : 'password'}"]`)?.focus(); return }
    setBusy(true)
    try {
      await rename(to, password)
      onClose()
      say(t(account ? 'hub.name.savedAccount' : 'hub.name.saved', { name: to }))
    } catch (problem) {
      const status = problem instanceof ApiError ? problem.status : -1
      setError(status === 409 ? { name: t('hub.join.taken') } : status === 422 && account ? { password: t('hub.name.wrong') } : { all: trouble(problem) })
      setBusy(false)
    }
  }
  return (
    <Sheet title={t(account ? 'hub.name.username' : 'hub.name.title')} onClose={onClose}>
      <form onSubmit={submit} noValidate className="space-y-5 px-5 pb-6">
        <p className="text-soft">{t('hub.name.about')}</p>
        <Field label={t(account ? 'hub.signin.name' : 'hub.invite.name')} error={alert(error.name)}>{ids => <Input {...ids} data-autofocus name="called" autoComplete={account ? 'username' : 'name'} autoCapitalize={account ? 'none' : 'words'} spellCheck={false} maxLength={200} value={name} onChange={e => setName(e.target.value)} />}</Field>
        {account && <>
          <p className="flex gap-3 rounded-lg bg-raised p-3.5"><Icon name="info" className="mt-0.5 size-5 shrink-0 text-link" /><span className="min-w-0">{t('hub.name.account')}</span></p>
          <Field label={t('hub.name.password')} error={alert(error.password)}>{ids => <Input {...ids} type="password" name="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} />}</Field>
        </>}
        {error.all && <p role="alert" className="text-red-300">{error.all}</p>}
        <Button type="submit" size="md" variant="primary" busy={busy} className="w-full">{t('hub.name.go')}</Button>
      </form>
    </Sheet>
  )
}

/** Another password, with the present one. What the hub ends with it is said before and after. */
export function PasswordSheet({ onClose }: { onClose: () => void }) {
  const t = useT(), me = useMe(), { edit } = useMay(), trouble = useTrouble(), change = useNewOwnPassword(), chosen = useNewPassword()
  const app = !!useAppKey(edit).data?.created_at
  const [current, setCurrent] = useState(''), [busy, setBusy] = useState(false)
  const [error, setError] = useState<PasswordError & { current?: string; all?: string }>({})
  async function submit(e: FormEvent) {
    e.preventDefault()
    const wrong = { current: current ? undefined : t('hub.signin.noPassword'), ...chosen.wrong() }
    setError(wrong)
    if (goToWrong(wrong)) return
    setBusy(true)
    try {
      await change(chosen.password, current)
      onClose()
      say(t(app ? 'hub.password.savedApp' : 'hub.password.saved'))
    } catch (problem) {
      const refused = problem instanceof ApiError && problem.status === 422, known = !refused ? null : problem.detail === PASSWORD_WRONG ? { current: t('hub.password.wrong') } : { password: t('hub.join.common') }
      setError(known ?? { all: trouble(problem) })
      setBusy(false)
      if (known) goToWrong(known)
    }
  }
  return (
    <Sheet title={t('hub.password.title')} onClose={onClose}>
      <form onSubmit={submit} noValidate className="space-y-5 px-5 pb-6">
        <p className="flex gap-3 rounded-lg bg-raised p-3.5"><Icon name="info" className="mt-0.5 size-5 shrink-0 text-link" /><span className="min-w-0">{t(app ? 'hub.password.aboutApp' : 'hub.password.about')}</span></p>
        <input type="text" name="username" autoComplete="username" value={me.name} readOnly hidden />
        <Field label={t('hub.name.password')} error={alert(error.current)}>{ids => <Input {...ids} data-autofocus type={chosen.type} name="password" autoComplete="current-password" value={current} onChange={e => setCurrent(e.target.value)} />}</Field>
        {chosen.fields(error)}
        {error.all && <p role="alert" className="text-red-300">{error.all}</p>}
        <Button type="submit" size="md" variant="primary" busy={busy} className="w-full">{t('hub.password.go')}</Button>
      </form>
    </Sheet>
  )
}

/** On a phone, behind one's own portrait. */
export function MenuSheet({ onClose }: { onClose: () => void }) {
  const t = useT(), { work } = usePlaces(), hasTree = useHasTree()
  return (
    <Sheet title={t('hub.more.title')} onClose={onClose}>
      <nav aria-label={t('hub.nav.work')} className="px-2">
        {work.map(p => <a key={p.to} href={href(p.to)} className={ROW}><Icon name={p.icon} className="size-5 text-soft" /><span className="flex-1">{p.label}</span>{!!p.count && <span className="rounded-md bg-raised px-2 text-sm font-semibold tabular-nums">{p.count}</span>}</a>)}
      </nav>
      <Choices />
      <PagesShown />
      {/* Without a tree it is the first row already. */}
      <div className="px-2"><MyselfRow /><NameRow /><PasswordRow />{hasTree && <ConnectRow />}<button type="button" className={ROW} onClick={() => openOver('leave')}><Icon name="power" className="size-5 text-soft" /><span className="flex-1">{t('hub.leave.title')}</span></button></div>
    </Sheet>
  )
}

/** Asked first, because whoever has only a link needs it to come back. */
export function LeaveSheet({ onClose }: { onClose: () => void }) {
  const t = useT(), { password: account } = useMay(), signOut = useSignOut(), trouble = useTrouble()
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null)
  async function leave() {
    setBusy(true); setError(null)
    try { await signOut(); navigate(href('home'), { replace: true }) } catch (e) { setError(trouble(e)); setBusy(false) }
  }
  return (
    <Sheet title={t('hub.leave.title')} onClose={onClose}
      footer={<><Button size="md" onClick={onClose}>{t('hub.cancel')}</Button><Button data-autofocus size="md" variant="primary" busy={busy} onClick={leave}>{t('hub.leave.go')}</Button></>}>
      <div className="px-5 pb-6"><p>{t(account ? 'hub.leave.account' : 'hub.leave.viewer')}</p>{error && <p role="alert" className="mt-3 text-red-300">{error}</p>}</div>
    </Sheet>
  )
}
