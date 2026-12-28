/** Who may come in: only the administrator sees it, and the hub checks that on every request. */
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useDateLocale, useT } from '../SettingsContext'
import { Button, Field, Icon, Input, Segmented, SkeletonList } from '../ui'
import { api, ApiError } from './api'
import { Column, Foot, Head, Part, Track } from './bits'
import { refused, useCodes, useFamily, useMe, useMembers, usePerson } from './data'
import { CodeList } from './Codes'
import { useWide } from './frame'
import { GatheringList } from './Gatherings'
import { PersonRow, Portrait, useNameOf } from './people'
import { openOver } from './route'
import { PersonPicker } from './Search'
import { Sheet } from './Sheet'
import { alert, useTrouble } from './SignIn'
import { Problem, say } from './states'
import type { Account, Invited, Member, Members as Everybody, OnePerson, PersonLine, Sight } from './types'

const roleName = (role: Member['role']) => `hub.role.${role}`

export function Members() {
  const t = useT(), wide = useWide(), members = useMembers(undefined, true), all = members.data
  const add = <Button size="md" variant="primary" icon="plus" className="w-full wide:w-auto" onClick={() => openOver('invite')}>{t('hub.invite.title')}</Button>
  const group = (title: string, about: string, some: Member[]) => some.length > 0 && all && (
    <Part title={title}>
      <p className="-mt-1 mb-2 max-w-[60ch] text-sm text-soft">{about}</p>
      <ul>{some.map(m => <li key={m.id}><Row member={m} all={all} /></li>)}</ul>
    </Part>
  )
  return (
    <>
      <Head column="list" title={t('hub.members.title')}>{wide && add}</Head>
      <Column width="list" className="flex-1 pb-10">
        {all ? <>
          {all.newcomers.length > 0 && <Part title={t('hub.new.title')}>
            <ul className="grid gap-3 wide:grid-cols-2">{all.newcomers.map(m => <li key={m.id}><Newcomer member={m} all={all} /></li>)}</ul>
          </Part>}
          {all.tree && <CodeList />}
          {group(t('hub.members.accounts'), t('hub.members.accountsAbout'), all.accounts)}
          {group(t('hub.members.viewers'), t('hub.members.viewersAbout'), all.viewers)}
          {group(t('hub.members.invitations'), t('hub.members.invitationsAbout'), all.invitations)}
          {all.accounts.length + all.viewers.length + all.invitations.length + all.newcomers.length < 2 && <p className="mt-8 text-soft">{t('hub.members.alone')}</p>}
          {all.tree && <GatheringList />}
        </> : members.error ? <Problem error={members.error} retry={() => members.refetch()} /> : <SkeletonList label={t('hub.loading')} shape="rows" count={5} />}
      </Column>
      {!wide && <Foot>{add}</Foot>}
    </>
  )
}

const personOf = (all: Everybody, m: Member) => all.people.find(p => p.id === m.person_id) ?? null
/** Who they say they are, while nobody has agreed. */
const claimOf = (all: Everybody, m: Member) => m.person_id == null && m.claims_id != null ? all.people.find(p => p.id === m.claims_id) ?? null : null
/** Somebody else who is this person already: a reason to ask before agreeing. */
const alsoOf = (all: Everybody, m: Member, person: number) => [...all.accounts, ...all.viewers].find(o => o.id !== m.id && o.person_id === person)

/** Calls the hub about members, and says what went wrong. */
function useDoes() {
  const trouble = useTrouble(), client = useQueryClient(), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null)
  async function does(what: () => Promise<unknown>, done?: () => void) {
    setBusy(true); setError(null)
    try { await what(); done?.() } catch (e) {
      refused(client, e)
      setError(trouble(e, { 409: 'hub.member.last', 404: 'hub.member.gone' }))
    }
    await Promise.all([client.invalidateQueries({ queryKey: ['members'] }), client.invalidateQueries({ queryKey: ['codes'] })])
    setBusy(false)
  }
  return { does, busy, error }
}
/** Approved from another device meanwhile is approved too. */
const approve = (m: Member) => api.approve(m.id, m.person_id ?? m.claims_id ?? null).catch(e => { if (!(e instanceof ApiError && e.status === 409)) throw e })
/** Whether they see the tree already, or wait before the door. */
function useWaits() {
  const codes = useCodes().data
  return (m: Member) => { const code = codes?.find(c => c.id === m.code_id); return { code, outside: code?.entry === 'after approval' } }
}

/** One tap lets them in, with who they say they are beside it. */
function Newcomer({ member: m, all }: { member: Member; all: Everybody }) {
  const t = useT(), day = useDay(), { does, busy, error } = useDoes(), { code, outside } = useWaits()(m), claim = claimOf(all, m) ?? personOf(all, m), also = claim && alsoOf(all, m, claim.id)
  return (
    <div data-newcomer={m.id} className="flex h-full flex-col rounded-xl bg-raised p-4">
      <p className="font-medium [overflow-wrap:anywhere]">{m.name}</p>
      <p className="text-sm text-soft">{t(outside ? 'hub.new.outside' : 'hub.new.inside')}</p>
      <p className="text-sm text-soft [overflow-wrap:anywhere]">{[code?.name, day(m.created_at)].filter(Boolean).join(', ')}</p>
      <div className="mt-3 flex-1">
        <p className="text-sm text-soft">{t(claim ? 'hub.new.says' : 'hub.new.silent')}</p>
        {claim && <PersonRow project={all.tree ?? ''} person={claim} />}
        {also && <p className="flex gap-2 text-sm"><Icon name="warning" className="mt-0.5 shrink-0 text-link" />{t('hub.new.also', { name: also.name })}</p>}
      </div>
      {error && <p role="alert" className="mt-2 text-red-300">{error}</p>}
      <div className="mt-3 buttons">
        <Button size="md" onClick={() => openOver('member', m.id)}>{t('hub.new.more')}</Button>
        <Button size="md" variant="primary" icon="check" className="grow" busy={busy} onClick={() => does(() => approve(m), () => say(t('hub.new.done', { name: m.name })))}>{t(outside ? 'hub.new.letIn' : 'hub.new.approve')}</Button>
      </div>
    </div>
  )
}

/** On the page of a person, for the administrator: an invitation for them, or that they are here already. `hub`: see `useMembers`. */
export function Access({ person, hub, className = '' }: { person: { id: number; is_placeholder?: boolean | null; death_year?: number | null; death_date?: string | null }; hub?: QueryClient; className?: string }) {
  const t = useT(), all = useMembers(hub).data
  if (!all?.tree) return null
  const is = (m: Member) => m.person_id === person.id, some: [Member | undefined, string][] = [
    [[...all.accounts, ...all.viewers].find(is), 'hub.access.has'], [all.newcomers.find(m => is(m) || claimOf(all, m)?.id === person.id), 'hub.access.waits'],
    [all.invitations.find(is), 'hub.access.invited'], [all.viewers.find(m => claimOf(all, m)?.id === person.id), 'hub.access.says']]
  const [m, said] = some.find(([m]) => m) ?? []
  // On a phone it stands under the name, so its words begin where the name does.
  if (m) return <div className={className}><Button size="md" variant="quiet" icon="check" className={hub ? '' : '-ml-3.5'} data-access={m.id} onClick={() => openOver('member', m.id)}>{t(said!, { name: m.name, role: t(`hub.role.${m.role}`) })}</Button></div>
  if (person.is_placeholder || person.death_year || person.death_date) return null
  return <div className={className}><Button size="md" icon="plus" data-access="invite" onClick={() => openOver('invite', `person:${person.id}`)}>{t('hub.access.invite')}</Button></div>
}

/** How much of the tree somebody sees who comes with a link. */
export function SightChoice({ label, value, disabled, onChange }: { label: string; value: Exclude<Sight, 'nothing'>; disabled?: boolean; onChange: (to: Exclude<Sight, 'nothing'>) => void }) {
  const t = useT()
  return (
    <div data-sight>
      <p aria-hidden="true" className="mb-1.5 text-sm text-soft">{label}</p>
      <Segmented label={label} value={value} disabled={disabled} onChange={onChange} className="w-full *:h-control! *:flex-1" options={(['tree', 'photos', 'everything'] as const).map(s => ({ value: s, label: t(`hub.sight.${s}`) }))} />
      <p className="mt-1.5 text-sm text-soft">{t(`hub.sight.${value}Hint`)}</p>
    </div>
  )
}

function Row({ member: m, all }: { member: Member; all: Everybody }) {
  const t = useT(), day = useDay(), who = personOf(all, m)
  return (
    <button type="button" data-member={m.id} onClick={() => openOver('member', m.id)} className="flex min-h-16 w-full items-center gap-3 rounded-lg py-2 text-left hover:bg-veil/8">
      <Portrait project={all.tree ?? ''} face={who?.face ?? null} name={{ name: m.name }} />
      <span className="min-w-0 flex-1"><span className="block font-medium">{m.name}</span><span className="block text-sm text-soft">{[t(roleName(m.role)), m.expires_at && t('hub.members.until', { date: day(m.expires_at) })].filter(Boolean).join(', ')}</span></span>
      <Icon name="chevron-right" className="size-4 text-soft" />
    </button>
  )
}

export function useDay() {
  const locale = useDateLocale()
  return (at: string) => new Date(at).toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric' })
}

/** What goes with an administrator who is removed or made an editor, and who stays. */
function Goes({ account: a, unknown }: { account: Account; unknown: number }) {
  const t = useT(), NAMED = 5, kinds = (['invitations', 'codes', 'links'] as const).filter(k => a.handed_out[k])
  const more = a.let_in.length - NAMED, names = a.let_in.slice(0, NAMED).join(', ') + (more > 0 ? ` ${t('hub.member.andMore', { n: more })}` : '')
  const about = [
    kinds.length > 0 && t('hub.member.goes', { what: kinds.map(k => t(`hub.member.goes.${k}`, { n: a.handed_out[k] })).join(', ') }),
    a.let_in.length > 0 && t('hub.member.letIn', { names }),
    a.role === 'administrator' && unknown > 0 && t('hub.member.noMaker', { n: unknown })].filter(Boolean)
  return <div data-goes>{about.map(line => <p key={String(line)} className="mt-2 text-sm [overflow-wrap:anywhere]">{line}</p>)}</div>
}

/** One member: who they are in the tree, what they may do, and the way out. */
export function MemberSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useT(), day = useDay(), trouble = useTrouble(), me = useMe(), { does, busy, error } = useDoes(), waits = useWaits()
  const members = useMembers(), all = members.data
  const m = all && [...all.accounts, ...all.viewers, ...all.newcomers, ...all.invitations].find(o => o.id === id)
  const [choosing, setChoosing] = useState(false), [sure, setSure] = useState<'away' | 'password' | 'editor' | null>(null), [made, setMade] = useState<Invited | null>(null)
  const leave = (done: string) => () => { onClose(); say(done) }
  if (!all || !m) return <Sheet title={t('hub.members.title')} onClose={onClose}><p className="px-5 pb-6 text-soft">{members.error ? trouble(members.error) : all ? t('hub.member.gone') : t('hub.loading')}</p></Sheet>
  if (made) return <Sheet key="made" title={t('hub.member.newPassword')} onClose={onClose}><LinkReady made={made} text={t('hub.member.passwordReady', { name: m.name })} /></Sheet>
  const open = !!m.expires_at, newcomer = m.role === 'newcomer', account = !open && !newcomer && m.role !== 'viewer', mine = account && m.name === me.name, signsIn = all.accounts.find(a => a.id === id)
  const claim = claimOf(all, m), who = personOf(all, m) ?? claim, { outside } = waits(m), also = claim && alsoOf(all, m, claim.id)
  return (
    <Sheet title={m.name} onClose={onClose}>
      <div className="space-y-6 px-5 pb-6">
        <p className="text-soft">{mine ? t('hub.member.you') : t(open ? 'hub.member.invited' : newcomer ? 'hub.new.since' : 'hub.member.since', { date: day(m.created_at) })}</p>
        {error && <p role="alert" className="flex gap-2 text-red-300"><Icon name="warning" className="mt-1" />{error}</p>}
        {newcomer && <div>
          <p>{t(outside ? 'hub.new.outside' : 'hub.new.inside')}</p>
          <Button size="md" variant="primary" icon="check" busy={busy} className="mt-3 w-full" onClick={() => does(() => approve(m), leave(t('hub.new.done', { name: m.name })))}>{t(outside ? 'hub.new.letIn' : 'hub.new.approve')}</Button>
        </div>}
        {account && !mine && (
          <div>
            <p aria-hidden="true" className="mb-1.5 text-sm text-soft">{t('hub.member.role')}</p>
            <Segmented label={t('hub.member.role')} value={sure === 'editor' ? sure : m.role} disabled={busy} className="w-full *:h-control! *:flex-1"
              onChange={r => { if (r === m.role) setSure(null); else if (r === 'editor') setSure(r); else if (r === 'administrator') does(() => api.setRole(m.id, r), () => say(t('hub.member.roleSet'))) }}
              options={[{ value: 'editor', label: t('hub.role.editor') }, { value: 'administrator', label: t('hub.role.administrator') }]} />
            <p className="mt-1.5 text-sm text-soft">{t(`hub.role.${sure === 'editor' ? sure : m.role}About`)}</p>
            {m.role === 'editor' && <div className="mt-4">
              <button type="button" role="switch" aria-checked={!!m.publishes} data-publishes disabled={busy} onClick={() => does(() => api.setPublishes(m.id, !m.publishes), () => say(t('hub.member.publishesSet')))} className="flex min-h-control w-full items-center justify-between gap-3 text-left">
                <span className="min-w-0">{t('hub.member.publishes')}</span><Track on={!!m.publishes} /></button>
              <p className="text-sm text-soft">{t(m.publishes ? 'hub.member.publishesOn' : 'hub.member.publishesOff')}</p>
            </div>}
            {sure === 'editor' && signsIn && <div className="mt-4">
              <p className="font-medium">{t('hub.member.editorSure', { name: m.name })}</p>
              <Goes account={signsIn} unknown={all.links_without_maker} />
              <div className="mt-3 buttons"><Button size="md" onClick={() => setSure(null)}>{t('hub.cancel')}</Button><Button size="md" variant="danger" busy={busy} onClick={() => does(async () => { await api.setRole(m.id, 'editor'); setSure(null) }, () => say(t('hub.member.roleSet')))}>{t('hub.member.editorGo')}</Button></div>
            </div>}
          </div>
        )}
        {!open && all.tree && <div>
          <p className="mb-1 text-sm text-soft">{t(claim ? 'hub.new.says' : 'hub.member.who')}</p>
          {who ? <PersonRow project={all.tree} person={who} /> : <p>{t('hub.member.nobody')}</p>}
          {also && <p className="flex gap-2 text-sm"><Icon name="warning" className="mt-0.5 shrink-0 text-link" />{t('hub.new.also', { name: also.name })}</p>}
          {choosing ? <PersonPicker label={t('hub.member.find')} onPick={p => { setChoosing(false); does(() => api.setPerson(m.id, p.id)) }} />
            : <div className="mt-2 buttons">{claim && !newcomer && <Button size="md" icon="check" disabled={busy} onClick={() => does(() => api.setPerson(m.id, claim.id))}>{t('hub.member.right')}</Button>}<Button size="md" disabled={busy} onClick={() => setChoosing(true)}>{t(who ? 'hub.member.other' : 'hub.member.choose')}</Button>{who && <Button size="md" variant="quiet" disabled={busy} onClick={() => does(() => api.setPerson(m.id, null))}>{t('hub.member.nobodyGo')}</Button>}</div>}
        </div>}
        {!open && !account && m.sight && m.sight !== 'nothing' && <SightChoice label={t('hub.sight.title')} value={m.sight} disabled={busy} onChange={to => { if (to !== m.sight) does(() => api.setSight(m.id, to), () => say(t('hub.sight.set'))) }} />}
        {!mine && <div className="border-t border-line pt-5">
          {sure === 'password' ? <>
            <p className="font-medium">{t('hub.member.passwordSure', { name: m.name })}</p>
            <p className="mt-1 text-sm text-soft">{t('hub.member.passwordAbout')}</p>
            <div className="mt-3 buttons"><Button size="md" onClick={() => setSure(null)}>{t('hub.cancel')}</Button><Button size="md" variant="primary" busy={busy} onClick={() => does(async () => setMade(await api.forgetPassword(m.id)))}>{t('hub.member.passwordGo')}</Button></div>
          </> : sure === 'away' ? <>
            <p className="font-medium">{t(open ? 'hub.member.withdrawSure' : newcomer ? 'hub.new.refuseSure' : 'hub.member.removeSure', { name: m.name })}</p>
            <p className="mt-1 text-sm text-soft">{t(open ? 'hub.member.withdrawAbout' : newcomer ? 'hub.new.refuseAbout' : m.role === 'viewer' ? 'hub.member.removeViewer' : 'hub.member.removeAccount')}</p>
            {signsIn && <Goes account={signsIn} unknown={all.links_without_maker} />}
            <div className="mt-3 buttons"><Button size="md" onClick={() => setSure(null)}>{t('hub.cancel')}</Button><Button size="md" variant="danger" busy={busy} onClick={() => does(() => api.remove(m.id), leave(t(open ? 'hub.member.withdrawn' : 'hub.member.removed', { name: m.name })))}>{t(open ? 'hub.member.withdraw' : newcomer ? 'hub.new.refuse' : 'hub.member.remove')}</Button></div>
          </> : <div className="buttons">
            {!open && !newcomer && <Button size="md" disabled={busy} onClick={() => does(() => api.endSessions(m.id), () => say(t('hub.member.ended', { name: m.name })))}>{t('hub.member.end')}</Button>}
            {m.password && <Button size="md" disabled={busy} onClick={() => setSure('password')}>{t('hub.member.newPassword')}</Button>}
            <Button size="md" icon="trash" disabled={busy} onClick={() => setSure('away')}>{t(open ? 'hub.member.withdraw' : newcomer ? 'hub.new.refuse' : 'hub.member.remove')}</Button>
          </div>}
        </div>}
      </div>
    </Sheet>
  )
}

const lineOf = ({ person: p, family }: OnePerson, face?: number): PersonLine => ({
  ...p, family, face: face ?? null, birth_year: p.birth_year ?? null, birth_date: p.birth_date ?? null, birth_place: p.birth_place ?? null, death_year: p.death_year ?? null, death_date: p.death_date ?? null,
})

/** `person:40` is the invitation of somebody of the tree, from their own page. */
export function InviteSheet({ about, onClose }: { about: string; onClose: () => void }) {
  const id = about.match(/^person:(\d+)$/)?.[1]
  return id ? <InviteThem id={Number(id)} onClose={onClose} /> : <Invite onClose={onClose} />
}
function InviteThem({ id, onClose }: { id: number; onClose: () => void }) {
  const t = useT(), trouble = useTrouble(), nameOf = useNameOf(), one = usePerson(id), family = useFamily()
  if (one.data && !family.isPending) return <Invite first={{ who: lineOf(one.data, family.data?.person.get(id)?.face), tree: one.data.tree }} called={nameOf(one.data.person)} onClose={onClose} />
  return <Sheet title={t('hub.invite.title')} onClose={onClose}><p className="px-5 pb-6 text-soft">{one.error ? trouble(one.error, { 404: 'hub.gone' }) : t('hub.loading')}</p></Sheet>
}

/** A name, a role, and then the link: shown once, because the hub keeps only its fingerprint. */
function Invite({ first, called = '', onClose }: { first?: { who: PersonLine; tree: string }; called?: string; onClose: () => void }) {
  const t = useT(), day = useDay(), trouble = useTrouble(), client = useQueryClient()
  const [name, setName] = useState(called), [role, setRole] = useState<'editor' | 'viewer'>('viewer'), [person, setPerson] = useState<{ who: PersonLine; tree: string } | null>(first ?? null)
  const [busy, setBusy] = useState(false), [error, setError] = useState<{ name?: string; all?: string }>({}), [made, setMade] = useState<Invited | null>(null)
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) { setError({ name: t('hub.invite.noName') }); document.querySelector<HTMLElement>('[name="invited"]')?.focus(); return }
    setBusy(true); setError({})
    try {
      setMade(await api.invite(name.trim(), role, person?.who.id ?? null))
      client.invalidateQueries({ queryKey: ['members'] })
    } catch (problem) {
      refused(client, problem)
      setError({ all: trouble(problem, { 409: 'hub.invite.noTree' }) })
    }
    setBusy(false)
  }
  if (made) return <Sheet title={t('hub.invite.ready', { name: name.trim() })} onClose={onClose} footer={<Button size="md" variant="primary" onClick={onClose}>{t('hub.invite.done')}</Button>}><LinkReady made={made} text={t(role === 'viewer' ? 'hub.invite.viewerText' : 'hub.invite.editorText', { name: name.trim(), date: made.expires_at ? day(made.expires_at) : '' })} /></Sheet>
  return (
    <Sheet title={t('hub.invite.title')} onClose={onClose}>
      <form onSubmit={submit} noValidate className="space-y-5 px-5 pb-6">
        <Field label={t('hub.invite.name')} hint={t('hub.invite.nameHint')} error={alert(error.name)}>{ids => <Input {...ids} data-autofocus name="invited" autoComplete="off" maxLength={200} value={name} onChange={e => setName(e.target.value)} />}</Field>
        <div>
          <p aria-hidden="true" className="mb-1.5 text-sm text-soft">{t('hub.invite.role')}</p>
          <Segmented label={t('hub.invite.role')} value={role} onChange={setRole} className="w-full *:h-control! *:flex-1" options={[{ value: 'viewer', label: t('hub.role.viewer') }, { value: 'editor', label: t('hub.role.editor') }]} />
          <p className="mt-1.5 text-sm text-soft">{t(`hub.role.${role}About`)}</p>
        </div>
        <div>
          <p className="mb-1.5 text-sm text-soft">{t('hub.member.who')} ({t('hub.optional')})</p>
          {person ? <PersonRow project={person.tree} person={person.who} end={<Button type="button" size="md" variant="quiet" onClick={() => setPerson(null)}>{t('hub.invite.notThem')}</Button>} /> : <PersonPicker label={t('hub.member.find')} onPick={(who, tree) => setPerson({ who, tree })} />}
        </div>
        {error.all && <p role="alert" className="text-red-300">{error.all}</p>}
        <Button type="submit" size="md" variant="primary" busy={busy} className="w-full">{t('hub.invite.go')}</Button>
      </form>
    </Sheet>
  )
}

/** What to do with a link that is told only now. `print` makes a sheet of paper of it. */
export function LinkReady({ made, text, hint, print, className = 'px-5 pb-6' }: { made: Invited; text: string; hint?: string; print?: (qr: string) => ReactNode; className?: string }) {
  const t = useT()
  const [copied, setCopied] = useState(false), [qr, setQr] = useState<string>()
  // The policy of the page lets pictures through as files of its own, not as text in the page.
  useEffect(() => {
    const url = URL.createObjectURL(new Blob([made.qr], { type: 'image/svg+xml' }))
    setQr(url)
    return () => URL.revokeObjectURL(url)
  }, [made.qr])
  async function copy() {
    // Without HTTPS, as at home, there is no clipboard but the old command.
    try { await navigator.clipboard.writeText(made.link); setCopied(true) }
    catch { document.querySelector<HTMLInputElement>('[name="link"]')?.select(); setCopied(document.execCommand('copy')) }
  }
  const share = 'share' in navigator ? () => navigator.share({ title: 'Mnemosyne Hub', url: made.link }).catch(e => { if (!(e instanceof DOMException && e.name === 'AbortError')) copy() }) : null
  return (
    <div className={`space-y-5 ${className}`}>
      <p>{text}</p>
      <Field label={t('hub.invite.link')} hint={hint ?? t('hub.invite.once')}>{ids => <Input {...ids} name="link" readOnly value={made.link} onFocus={e => e.target.select()} />}</Field>
      <div className="buttons">
        <Button size="md" variant="primary" icon={copied ? 'check' : 'copy'} className="grow" onClick={copy}>{t(copied ? 'hub.invite.copied' : 'hub.invite.copy')}</Button>
        {share && <Button size="md" icon="share" className="grow" onClick={share}>{t('hub.invite.share')}</Button>}
        {print && <Button size="md" icon="document" className="grow" disabled={!qr} onClick={() => window.print()}>{t('hub.gathering.print')}</Button>}
      </div>
      {qr && <img src={qr} alt={t('hub.invite.qr')} className="mx-auto block w-full max-w-64 rounded-lg" />}
      {qr && print?.(qr)}
    </div>
  )
}
