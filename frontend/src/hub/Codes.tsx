/** One code for the whole family: made here, with a sheet of paper to print, and withdrawn here. */
import { useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useT } from '../SettingsContext'
import { Button, Checkbox, Field, Icon, Input, Segmented } from '../ui'
import { api } from './api'
import { Part } from './bits'
import { refused, useCodes, useMembers } from './data'
import { inDays, Paper } from './Gatherings'
import { LinkReady, SightChoice, useDay } from './Members'
import { openOver } from './route'
import { counted } from './Review'
import { Sheet } from './Sheet'
import { alert, useTrouble } from './SignIn'
import { Problem, say } from './states'
import type { CodeEntry, FamilyCode, Invited, Sight } from './types'

const over = (c: FamilyCode) => Date.parse(c.expires_at) < Date.now()
const ENTRY: Record<CodeEntry, string> = { 'at once': 'atOnce', 'after approval': 'afterApproval' }

function useAbout() {
  const t = useT(), day = useDay()
  return (c: FamilyCode) => c.withdrawn_at ? t('hub.code.withdrawnOn', { date: day(c.withdrawn_at) }) : t(over(c) ? 'hub.gathering.over' : 'hub.members.until', { date: day(c.expires_at) })
}

export function CodeList() {
  const t = useT(), about = useAbout(), all = useCodes(true)
  // One that is withdrawn stays as long as somebody is in with it: they can be sent away together.
  const some = all.data?.filter(c => !c.withdrawn_at || c.members > 0)
  return (
    <Part title={t('hub.code.title')}>
      <p className="-mt-1 mb-2 max-w-[60ch] text-sm text-pretty text-soft">{t('hub.code.about')}</p>
      {all.error && !some && <Problem error={all.error} retry={() => all.refetch()} />}
      <ul>{some?.map(c => (
        <li key={c.id}><button type="button" data-code={c.id} onClick={() => openOver('code', c.id)} className="flex min-h-16 w-full items-center gap-3 rounded-lg py-2 text-left hover:bg-veil/8">
          <span aria-hidden="true" className="person-face grid size-12 shrink-0 place-items-center rounded-md bg-raised text-soft"><Icon name="share" className="size-5" /></span>
          <span className="min-w-0 flex-1"><span className="block font-medium [overflow-wrap:anywhere]">{c.name}</span><span className="block text-sm text-soft">{[c.withdrawn_at ? null : t(c.role === 'editor' ? 'hub.code.editors' : `hub.code.${ENTRY[c.entry]}`), about(c)].filter(Boolean).join(', ')}</span><span className="block text-sm text-soft">{c.members ? counted(t, 'hub.code.came', c.members) : t('hub.code.nobody')}</span></span>
          <Icon name="chevron-right" className="size-4 text-soft" />
        </button></li>))}</ul>
      <Button size="md" icon="plus" className="mt-2" onClick={() => openOver('code', 'new')}>{t('hub.code.new')}</Button>
    </Part>
  )
}

export const CodeSheet = ({ value, onClose }: { value: string; onClose: () => void }) => value === 'new' ? <NewCode onClose={onClose} /> : <OneCode id={value} onClose={onClose} />

/** The hub gives a code at most a year, and one lasts until the end of its last day. */
const LONGEST = 364

function NewCode({ onClose }: { onClose: () => void }) {
  const t = useT(), day = useDay(), trouble = useTrouble(), client = useQueryClient()
  const [name, setName] = useState(() => t('hub.code.nameFirst')), [role, setRole] = useState<FamilyCode['role']>('viewer'), [entry, setEntry] = useState<CodeEntry>('at once'), [sight, setSight] = useState<Exclude<Sight, 'nothing'>>('photos'), [until, setUntil] = useState(() => inDays(30))
  const [busy, setBusy] = useState(false), [error, setError] = useState<{ name?: string; until?: string; all?: string }>({}), [made, setMade] = useState<Invited | null>(null)
  async function submit(e: FormEvent) {
    e.preventDefault()
    const wrong = { name: name.trim() ? undefined : t('hub.code.noName'), until: until >= inDays(0) && until <= inDays(LONGEST) ? undefined : t('hub.gathering.wrongUntil', { date: day(`${inDays(LONGEST)}T12:00`) }) }
    setError(wrong)
    if (wrong.name || wrong.until) { document.querySelector<HTMLElement>(`[name="${wrong.name ? 'code' : 'until'}"]`)?.focus(); return }
    setBusy(true)
    try {
      setMade(await api.makeCode({ name: name.trim(), role, entry, sight, expires_at: new Date(`${until}T23:59:59`).toISOString() }))
      client.invalidateQueries({ queryKey: ['codes'] })
    } catch (problem) {
      refused(client, problem)
      setError({ all: trouble(problem, { 404: 'hub.invite.noTree' }) })
    }
    setBusy(false)
  }
  if (made) return (
    <Sheet title={t('hub.code.ready')} onClose={onClose} footer={<Button size="md" variant="primary" onClick={onClose}>{t('hub.invite.done')}</Button>}>
      <LinkReady made={made} text={t(role === 'editor' ? 'hub.code.readyEditors' : entry === 'at once' ? 'hub.code.readyAtOnce' : 'hub.code.readyAfterApproval', { date: day(made.expires_at!) })}
        print={qr => <Paper title={t('hub.code.paper')} say="hubTab.print.members" made={made} qr={qr} />} />
    </Sheet>
  )
  return (
    <Sheet title={t('hub.code.title')} onClose={onClose}>
      <form onSubmit={submit} noValidate className="space-y-5 px-5 pb-6">
        <div>
          <p aria-hidden="true" className="mb-1.5 text-sm text-soft">{t('hub.code.role')}</p>
          <Segmented<FamilyCode['role']> label={t('hub.code.role')} value={role} onChange={setRole} className="w-full *:h-control! *:flex-1" options={[{ value: 'viewer', label: t('hub.code.viewers') }, { value: 'editor', label: t('hub.code.editors') }]} />
          {role === 'editor' && <p data-warning className="mt-2 flex gap-3 rounded-lg bg-raised p-3.5"><Icon name="warning" className="mt-0.5 size-5 shrink-0 text-link" /><span className="min-w-0">{t('hub.code.editorsAbout')}</span></p>}
        </div>
        {role === 'viewer' && <><div>
          <p aria-hidden="true" className="mb-1.5 text-sm text-soft">{t('hub.code.entry')}</p>
          <Segmented<CodeEntry> label={t('hub.code.entry')} value={entry} onChange={setEntry} className="w-full *:h-control! *:flex-1" options={[{ value: 'at once', label: t('hub.code.atOnce') }, { value: 'after approval', label: t('hub.code.afterApproval') }]} />
          {entry === 'at once' ? <p data-warning className="mt-2 flex gap-3 rounded-lg bg-raised p-3.5"><Icon name="warning" className="mt-0.5 size-5 shrink-0 text-link" /><span className="min-w-0">{t('hub.code.atOnceAbout')}</span></p>
            : <p className="mt-1.5 text-sm text-soft">{t('hub.code.afterApprovalAbout')}</p>}
        </div>
        <SightChoice label={t('hub.sight.title')} value={sight} onChange={setSight} /></>}
        <Field label={t('hub.gathering.until')} hint={t('hub.code.untilHint')} error={alert(error.until)}>{ids => <Input {...ids} type="date" name="until" min={inDays(0)} max={inDays(LONGEST)} value={until} onChange={e => setUntil(e.target.value)} />}</Field>
        <Field label={t('hub.code.name')} hint={t('hub.code.nameHint')} error={alert(error.name)}>{ids => <Input {...ids} name="code" autoComplete="off" maxLength={200} value={name} onChange={e => setName(e.target.value)} />}</Field>
        {error.all && <p role="alert" className="text-red-300">{error.all}</p>}
        <Button type="submit" size="md" variant="primary" busy={busy} className="w-full">{t('hub.code.go')}</Button>
      </form>
    </Sheet>
  )
}

function OneCode({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useT(), day = useDay(), about = useAbout(), trouble = useTrouble(), client = useQueryClient(), codes = useCodes(), members = useMembers().data, c = codes.data?.find(o => o.id === id)
  const [sure, setSure] = useState(false), [everybody, setEverybody] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null)
  if (!c) return <Sheet title={t('hub.code.title')} onClose={onClose}><p className="px-5 pb-6 text-soft">{codes.error ? trouble(codes.error) : t(codes.data ? 'hub.gathering.gone' : 'hub.loading')}</p></Sheet>
  const live = !c.withdrawn_at, away = everybody || !live, came = [...members?.newcomers ?? [], ...members?.viewers ?? [], ...members?.accounts.filter(a => a.role === 'editor') ?? []].filter(m => m.code_id === id)
  async function end() {
    setBusy(true); setError(null)
    try {
      // The code first, or somebody could come in again in between.
      if (live) await api.withdrawCode(id)
      if (away) await api.sendAway(id)
      onClose(); say(t(away ? 'hub.code.awayDone' : 'hub.gathering.withdrawn'))
    } catch (e) { refused(client, e); setError(trouble(e, { 404: 'hub.gathering.gone' })); setBusy(false) }
    await Promise.all([client.invalidateQueries({ queryKey: ['codes'] }), client.invalidateQueries({ queryKey: ['members'] })])
  }
  return (
    <Sheet title={c.name} onClose={onClose}>
      <div className="space-y-6 px-5 pb-6">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">{[[t('hub.code.role'), t(c.role === 'editor' ? 'hub.code.editors' : 'hub.code.viewers')], [t('hub.code.entry'), t(`hub.code.${ENTRY[c.entry]}`)], [t('hub.sight.title'), t(`hub.sight.${c.sight}`)], live && !over(c) ? [t('hub.gathering.until'), day(c.expires_at)] : [t('hub.code.state'), about(c)]].map(([what, is]) => <div key={what} className="contents"><dt className="text-soft">{what}</dt><dd className="min-w-0">{is}</dd></div>)}</dl>
        {error && <p role="alert" className="flex gap-2 text-red-300"><Icon name="warning" className="mt-1" />{error}</p>}
        <div>
          <p className="text-sm text-soft">{t('hub.code.with')}</p>
          {c.members === 0 && <p>{t('hub.code.nobody')}</p>}
          <ul>{came.map(m => <li key={m.id}><button type="button" onClick={() => openOver('member', m.id)} className="flex min-h-control w-full items-center gap-3 rounded-lg py-2 text-left hover:bg-veil/8"><span className="min-w-0 flex-1"><span className="font-medium [overflow-wrap:anywhere]">{m.name}</span><span className="block text-sm text-soft">{t(`hub.role.${m.role}`)}</span></span><Icon name="chevron-right" className="size-4 text-soft" /></button></li>)}</ul>
        </div>
        {(live || c.members > 0) && <div className="border-t border-line pt-5">
          <p className="mb-3 max-w-[60ch] text-sm text-soft">{t(!live ? 'hub.code.awayAbout' : sure ? 'hub.code.withdrawAbout' : 'hub.gathering.lost')}</p>
          {sure ? <>
            {live && c.members > 0 && <Checkbox label={counted(t, 'hub.code.everybody', c.members)} checked={everybody} onChange={e => setEverybody(e.target.checked)} className="mb-3 min-h-control" />}
            <div className="buttons"><Button size="md" onClick={() => setSure(false)}>{t('hub.cancel')}</Button><Button size="md" variant="danger" busy={busy} onClick={end}>{t(live ? 'hub.code.withdraw' : 'hub.code.away')}</Button></div>
          </> : <Button size="md" icon="trash" onClick={() => setSure(true)}>{t(live ? 'hub.code.withdraw' : 'hub.code.away')}</Button>}
        </div>}
      </div>
    </Sheet>
  )
}
