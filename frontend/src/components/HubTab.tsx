/**
 * The "Family hub" screen. Connected with the code of the hub's page it has two actions: send the
 * tree there, and bring home what changed (`HubBranches.tsx`). What few people need is under
 * Advanced: somebody else's branch, the links of a published branch, and what came in for it
 * (`HubInbox.tsx`). The backend talks to the hub, never this page.
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api'
import { displayPersonName, formatPartialDate, useDateLocale, useSettings, useT } from '../SettingsContext'
import { FamilyContextLines, personLifeSummary } from '../familyContext'
import { plainMentions } from '../markdown'
import { usePersonDirectory } from './PersonSelect'
import { RailButton } from '../rail'
import { Icon, type IconName } from '../ui'
import { defaultOptions } from '../shareRules'
import ShareProfileEditor from './ShareProfile'
import ShareProfiles from './ShareProfiles'
import ShareReview, { Warning } from './ShareReview'
import HubInbox from './HubInbox'
import HubBranches from './HubBranches'
import { errorText, failed, follow, leftBehind, partLeft, partOpened, refusal, stageText, told, PRIMARY, QUIET, FIELD } from './hubShared'
import { OpenNetworkQuestion } from './OpenNetworkQuestion'
import type {
  HubItemKind, HubJob, HubLink, HubPackageInfo, HubStatus, ShareContents, ShareOptions, ShareProfile, ShareRules,
} from '../types'

/** Contributions are looked for when the app opens and once in a while after that. */
const FETCH_EVERY = 10 * 60_000

export function HubButton({ active, onClick }: { active: boolean; onClick: () => void }) {
  const t = useT()
  const { data } = useQuery({ queryKey: ['hub-status'], queryFn: api.hub.status, refetchInterval: 30_000 })
  // With a key of one's own there is nothing to collect: the hub reviews what relatives send.
  const configured = !!data?.configured && !data.personal
  useEffect(() => {
    if (!configured) return
    // Being offline is no news here; the inbox itself says so.
    const look = () => { api.hub.fetchInbox().catch(() => {}) }
    look()
    const id = window.setInterval(look, FETCH_EVERY)
    return () => window.clearInterval(id)
  }, [configured])
  const waiting = data?.waiting ?? 0
  const label = waiting > 0 ? t('hubTab.waiting', { n: waiting }) : t('hubTab.title')
  return (
    <RailButton icon="people" label={label} active={active} badge={waiting > 99 ? '99+' : waiting} onClick={onClick} />
  )
}

// ── Connection ────────────────────────────────────────────────────────────────

/** One field for the code of the hub's page. The address and the key by hand are folded away. */
function Connect({ status, onConnected, onClose }: { status: HubStatus; onConnected: () => void; onClose: () => void }) {
  const t = useT()
  const qc = useQueryClient()
  const [code, setCode] = useState('')
  const [url, setUrl] = useState(status.has_key ? '' : status.url)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [wrong, setWrong] = useState<string | null>(null)
  const [gone, setGone] = useState(false)
  const [asked, setAsked] = useState<{ address: string; yes: () => void } | null>(null)

  async function run(work: () => Promise<void>) {
    setBusy(true)
    setWrong(null)
    setAsked(null)
    try { await work() } catch (e) { setWrong(errorText(e, t)) } finally {
      setBusy(false)
      for (const key of ['hub-status', 'hub-tree', 'hub-links', 'hub-home']) qc.invalidateQueries({ queryKey: [key] })
    }
  }
  const connect = (way: { code: string } | { url: string; key: string }, agreed = false) => run(async () => {
    try {
      await api.hub.connect({ ...way, open_network: agreed })
    } catch (e) {
      const { code: why, address } = refusal(e)
      if (why !== 'open_network' || !address) throw e
      setAsked({ address, yes: () => connect(way, true) })
      return
    }
    setGone(false)
    await qc.refetchQueries({ queryKey: ['hub-status'] })
    onConnected()
  })
  const disconnect = () => run(async () => {
    await api.hub.saveSettings({ url: '', key: '' })
    setUrl('')
    setGone(true)
  })
  const submit = (e: FormEvent, way: Parameters<typeof connect>[0]) => { e.preventDefault(); connect(way) }

  return (
    <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6 flex flex-col gap-4">
      <h3 className="text-base font-semibold text-zinc-100">{t(status.configured ? 'hubTab.connect.new' : 'hubTab.connect.title')}</h3>
      {gone && <p role="status" className="text-sm text-emerald-400">{t('hubTab.disconnected')}</p>}
      <ol className="flex flex-col gap-2 text-sm text-zinc-300">
        {[1, 2, 3].map(n => (
          <li key={n} className="flex items-baseline gap-3">
            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-zinc-800 text-xs font-medium text-zinc-200">{n}</span>
            {t(`hubTab.connect.step${n}`)}
          </li>
        ))}
      </ol>
      <form onSubmit={e => submit(e, { code })} className="flex flex-wrap gap-2">
        <input type="password" name="hub-code" autoComplete="off" value={code} aria-label={t('hubTab.connect.code')} placeholder={t('hubTab.connect.code')}
          onChange={e => { setCode(e.target.value); setWrong(null); setAsked(null) }} className={`${FIELD} flex-1 min-w-56 py-2.5 text-sm`} />
        <button type="submit" disabled={busy || !!asked || !code.trim()} className={`${PRIMARY} text-sm px-5`}>{t(busy ? 'hubTab.connecting' : 'hubTab.connect.go')}</button>
      </form>
      {asked && <OpenNetworkQuestion address={asked.address} onYes={asked.yes} onNo={() => setAsked(null)} />}
      {wrong && <p role="alert" className="text-sm text-rose-400">{wrong}</p>}
      <p className="text-xs text-zinc-400 leading-relaxed">{t('hubTab.connect.secret')}</p>
      <details>
        <summary className="text-xs text-zinc-400 cursor-pointer hover:text-zinc-200">{t('hubTab.connect.byHand')}</summary>
        <form onSubmit={e => submit(e, { url, key })} className="flex flex-col gap-3 pt-3 max-w-md">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-zinc-400">{t('hubTab.address')}</span>
            <input name="hub-address" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://" className={FIELD} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-zinc-400">{t('hubTab.key')}</span>
            <input type="password" name="hub-key" autoComplete="off" value={key} onChange={e => setKey(e.target.value)} className={FIELD} />
          </label>
          <button type="submit" disabled={busy || !url.trim() || !key.trim()} className={`${QUIET} self-start`}>{t('hubTab.connect.go')}</button>
        </form>
      </details>
      {status.configured && (
        <div className="flex gap-2 border-t border-zinc-800 pt-4">
          <button onClick={onClose} className={QUIET}>{t('common.close')}</button>
          <button onClick={disconnect} disabled={busy} className={`${QUIET} ml-auto`}>{t('hubTab.disconnect')}</button>
        </div>
      )}
    </section>
  )
}

/** A whole card to press: what it does, and one sentence about it. */
function Choice({ icon, title, about, more, disabled, onClick }: { icon: IconName; title: string; about: string; more?: ReactNode; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-label={title} onClick={onClick} disabled={disabled}
      className="flex items-start gap-4 rounded-2xl border border-zinc-700 bg-zinc-900/60 p-5 text-left transition-colors hover:border-brand-400 hover:bg-zinc-800/60 disabled:opacity-40 disabled:cursor-not-allowed">
      <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-500/15 text-brand-300"><Icon name={icon} className="size-5" /></span>
      <span className="min-w-0">
        <span className="block text-base font-semibold text-zinc-100">{title}</span>
        <span className="mt-1 block text-sm leading-relaxed text-zinc-300">{about}</span>
        {more && <span className="mt-2 block text-xs text-zinc-400">{more}</span>}
      </span>
    </button>
  )
}

// ── Send ──────────────────────────────────────────────────────────────────────

const CHANGE_KINDS: HubItemKind[] = ['people', 'photos', 'documents', 'events', 'notes']
const KIND_LABEL: Record<HubItemKind, string> = {
  people: 'share.countPersons', photos: 'share.countImages', documents: 'share.countDocuments',
  events: 'share.countEvents', notes: 'share.countNotes',
}

function PackageNotes({ hub, nameOf, personLines }: {
  hub: HubPackageInfo
  nameOf: (id: number) => string
  personLines: (id: number) => React.ReactNode
}) {
  const t = useT()
  const locale = useDateLocale()
  const { changes, left_out } = hub
  const groups = changes ? (['added', 'removed', 'changed'] as const).flatMap(how =>
    CHANGE_KINDS.filter(kind => changes[how][kind].length > 0).map(kind => ({ how, kind, items: changes[how][kind] }))) : []
  return (
    <>
      <p className="rounded-xl border border-zinc-800 p-3 text-xs text-zinc-300">{t(hub.first ? 'hubTab.first' : hub.personal ? 'hubTab.toDraft' : 'hubTab.notFirst')}</p>
      {left_out.length > 0 && (
        <Warning title={t('hubTab.leftOut', { n: left_out.length })} desc={t('hubTab.leftOutDesc')}
          rows={left_out.map(x => (
            <p key={`${x.kind}-${x.id}-${x.reason}`} className="py-1.5 text-xs text-zinc-200 truncate">
              {x.label} <span className="text-zinc-500">{t(x.reason === 'several pages in one image file' ? 'hubTab.reason.pages' : 'hubTab.reason.missing')}</span>
            </p>
          ))} />
      )}
      {changes && (
        <section className="rounded-xl border border-zinc-800 p-3 flex flex-col gap-1.5">
          <h4 className="text-xs font-semibold text-zinc-300">
            {t('hubTab.since', { date: formatPartialDate(changes.published_at.slice(0, 10), locale) })}
          </h4>
          {groups.length === 0 && <p className="text-[11px] text-zinc-500">{t(changes.same ? 'hubTab.same' : 'hubTab.onlyDetails')}</p>}
          {groups.map(({ how, kind, items }) => (
            <details key={how + kind}>
              <summary className="text-xs text-zinc-300 cursor-pointer">
                {t(`hubTab.${how}`)}: <span className="tabular-nums font-medium">{items.length}</span> {t(KIND_LABEL[kind])}
              </summary>
              <div className="max-h-48 overflow-y-auto pl-4 py-1 flex flex-col gap-1.5">
                {items.map((item, i) => (
                  <div key={i} className="text-[11px] text-zinc-400 flex items-center gap-2">
                    {kind === 'photos' && item.id != null && (
                      <img src={api.imageViewUrl(item.id, 300)} alt="" loading="lazy" className="w-10 h-10 rounded object-cover bg-zinc-800" />
                    )}
                    <div className="min-w-0">
                      {kind === 'people' && item.id != null
                        ? <><span className="text-zinc-200">{nameOf(item.id)}</span>{personLines(item.id)}</>
                        : plainMentions(item.label) || t('share.untitledRecord')}
                    </div>
                  </div>
                ))}
              </div>
            </details>
          ))}
        </section>
      )}
    </>
  )
}

/** "Everybody" was chosen before: what was kept at home then stays there now. */
const isEverybody = (p: ShareProfile) => p.rules.include?.length === 1 && p.rules.include[0].rule === 'everyone'

/** `onWide` says when a profile is open, which needs the width of the screen. */
function Send({ status, onWide }: { status: HubStatus; onWide: (wide: boolean) => void }) {
  const t = useT()
  const qc = useQueryClient()
  const { persons, familyMap, nameOrder } = usePersonDirectory()
  const { data: profiles } = useQuery({ queryKey: ['share-profiles'], queryFn: api.share.list, staleTime: 0 })
  const [editing, setEditing] = useState<ShareProfile | 'new' | null>(null)
  /** The profile opens on what waits in it. */
  const [sorting, setSorting] = useState(false)
  const [reviewing, setReviewing] = useState<ShareProfile | null>(null)
  /** The review was reached from this profile, so it leads back there. */
  const [backTo, setBackTo] = useState<ShareProfile | null>(null)
  useEffect(() => { onWide(editing !== null) }, [editing !== null])
  const [attempt, setAttempt] = useState(0)
  const [job, setJob] = useState<HubJob<unknown> | null>(null)
  const [sending, setSending] = useState(false)
  const [making, setMaking] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [firstSent, setFirstSent] = useState(false)
  const last = status.last_publication
  const here = useRef(true)
  // Sending goes on while another part of the screen is open.
  useEffect(() => {
    here.current = true
    leftBehind(api.hub.publishStatus, ['publish']).then(id => { if (id && here.current) end(Promise.resolve({ job: id }), false, status.personal) }).catch(() => {})
    return () => { here.current = false }
  }, [])

  const nameOf = (id: number) => {
    const p = persons.find(x => x.id === id)
    return p ? displayPersonName(p, nameOrder) : `#${id}`
  }
  const personLines = (id: number) => {
    const p = persons.find(x => x.id === id)
    const life = p && personLifeSummary(p)
    return <>{life && <span className="block text-zinc-500">{life}</span>}<FamilyContextLines fam={familyMap.get(id)} dim /></>
  }

  async function load(rules: ShareRules, options: ShareOptions, profileId: number): Promise<ShareContents> {
    setJob(null)
    try {
      const done = await follow<ShareContents>(api.hub.publishStatus, (await api.hub.review(rules, options, profileId)).job, setJob)
      told(done.id!)
      if (done.error || !done.result) throw failed(done.error)
      return done.result
    } catch (e) {
      throw new Error(errorText(e, t))
    }
  }

  const publish = (profile: ShareProfile, { digest, first, personal }: HubPackageInfo) =>
    end(api.hub.publish(profile.id, digest, first), first, personal)

  async function end(started: Promise<{ job: string }>, first: boolean, personal: boolean) {
    setMessage(null)
    setJob(null)
    setSending(true)
    try {
      const { job: id } = await started
      const done = await follow<{ open: number | null }>(api.hub.publishStatus, id, setJob)
      if (here.current) told(id)
      const open = done.result?.open ?? 0
      if (done.error?.code === 'changed') {
        setMessage({ ok: false, text: t('hubTab.changedMeanwhile') })
        setAttempt(n => n + 1)
      } else if (done.error) {
        setMessage({ ok: false, text: errorText(failed(done.error), t) })
      } else {
        setMessage({ ok: true, text: first ? t('hubTab.publishedFirst') : !personal ? t('hubTab.published')
          : t(!open ? 'hubTab.sentReady' : open === 1 ? 'hubTab.sentOne' : 'hubTab.sent', { n: open }) })
        setFirstSent(first)
        setReviewing(null)
      }
    } catch (e) {
      setMessage({ ok: false, text: errorText(e, t) })
    } finally {
      setSending(false)
      for (const key of ['hub-status', 'hub-tree']) qc.invalidateQueries({ queryKey: [key] })
    }
  }

  const note = message && (
    <p role="status" className={`text-sm ${message.ok ? 'text-emerald-400' : 'text-amber-300'}`}>{message.text}{message.ok && status.personal && <> <a href={`${status.url}/#/${firstSent ? 'home' : 'settle'}`} target="_blank" rel="noreferrer" className="underline">{t('hubTab.openHub')}</a></>}</p>
  )
  const panel = 'max-w-3xl rounded-2xl border border-line bg-sheet px-5 pt-4 pb-5'

  if (editing) {
    return (
      <div className="h-[calc(100dvh-11rem)] min-h-[34rem] overflow-hidden rounded-xl border border-line bg-sheet">
        <ShareProfileEditor sorting={sorting} profile={editing === 'new' ? null : editing} persons={persons} familyMap={familyMap}
          newOptions={{ living_policy: 'include' }} newName={t('hubTab.partName')}
          onBack={() => { setSorting(false); setEditing(null) }}
          onReview={p => { setSorting(false); setEditing(null); setBackTo(p); setReviewing(p) }} />
      </div>
    )
  }
  if (reviewing) {
    return (
      <div className={`${panel} relative flex flex-col gap-3`}>
        <h3 className="text-sm font-semibold text-zinc-100">{t('hubTab.reviewTitle', { name: reviewing.name })}</h3>
        {note}
        {/* Kept on screen under the progress, so that a failure leads back to the same list. */}
        <div className={sending ? 'opacity-30 pointer-events-none' : ''} inert={sending}>
          <ShareReview key={`${reviewing.id}-${attempt}`} profile={reviewing} persons={persons} familyMap={familyMap}
            load={load} intro={t('hubTab.reviewIntro')} listing={stageText(t, job)}
            actionLabel={t('hubTab.send')}
            extra={c => c.hub && <PackageNotes hub={c.hub} nameOf={nameOf} personLines={personLines} />}
            onAction={(p, c) => { setReviewing(p); if (c.hub) publish(p, c.hub) }}
            onBack={p => { setReviewing(null); setMessage(null); if (backTo) setEditing(p) }}
            onSort={p => { setReviewing(null); setMessage(null); setSorting(true); setEditing(p) }} />
        </div>
        {sending && (
          <div role="status" className="absolute inset-x-5 top-24 rounded-xl border border-zinc-700 bg-zinc-800 p-4 shadow-2xl">
            <p className="text-sm text-zinc-200 mb-2">{stageText(t, job)}</p>
            <div className="h-1.5 rounded-full bg-zinc-700 overflow-hidden">
              <div className="h-full bg-brand-400 transition-[width]"
                style={{ width: `${job?.total ? 100 * (job.done ?? 0) / job.total : 0}%` }} />
            </div>
          </div>
        )}
      </div>
    )
  }
  const begin = (p: ShareProfile) => { setMessage(null); setBackTo(null); setReviewing(p) }
  /** The choice made for this before, with what was kept at home then; otherwise it is made now. */
  async function everybody() {
    const known = profiles!.filter(isEverybody)
    const again = known.find(p => p.id === last?.profile_id) ?? known.find(p => p.options.hub_everybody)
    if (again) return begin(again)
    setMaking(true)
    try {
      const made = await api.share.create({ name: t('hubTab.everybodyName'), rules: { include: [{ rule: 'everyone' }] },
        options: { ...defaultOptions(), living_policy: 'include', hub_everybody: true } })
      qc.invalidateQueries({ queryKey: ['share-profiles'] })
      begin(made)
    } catch (e) {
      setMessage({ ok: false, text: errorText(e, t) })
    } finally {
      setMaking(false)
    }
  }
  const earlier = [...profiles ?? []].sort((a, b) => Number(b.id === last?.profile_id) - Number(a.id === last?.profile_id) || b.id - a.id)
  return (
    <div className="flex flex-col gap-5 max-w-3xl">
      {note}
      {sending && <p role="status" className="text-sm text-zinc-400">{stageText(t, job)}</p>}
      <h3 className="text-base font-semibold text-zinc-100">{t('hubTab.what')}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <Choice icon="people" title={t('hubTab.everybody')} about={t('hubTab.everybodyAbout')} disabled={sending || making || !profiles} onClick={everybody} />
        <Choice icon="tree" title={t('hubTab.part')} about={t('hubTab.partAbout')} disabled={sending || making} onClick={() => { setMessage(null); setEditing('new') }} />
      </div>
      {earlier.length > 0 && (
        <section className="flex flex-col gap-2">
          <h4 className="text-sm font-semibold text-zinc-300">{t('hubTab.earlier')}</h4>
          <ShareProfiles profiles={earlier} disabled={sending} onOpen={p => { setMessage(null); setEditing(p) }}
            sent={p => last?.profile_id === p.id ? t('hubTab.lastUsed') : null} />
        </section>
      )}
    </div>
  )
}

// ── Invitations ───────────────────────────────────────────────────────────────

type LinkKind = 'members' | 'events'

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)

/** One sheet of paper: the code, and what to do with it, in the language of the app. */
function invitationPage(line: string, lang: string, name: string, link: string, svg: string): string {
  return `<!doctype html><html lang="${lang}"><meta charset="utf-8"><title>${escapeHtml(name)}</title><style>
    body { font: 20px/1.5 system-ui, sans-serif; text-align: center; margin: 12mm auto; max-width: 170mm; color: #000; background: #fff }
    svg { width: 105mm; height: 105mm } small { font-size: 12px; overflow-wrap: anywhere }
    </style><h1>${escapeHtml(name)}</h1>${svg}<p>${line}</p><small>${escapeHtml(link)}</small></html>`
}

function NewLink({ kind, made }: { kind: LinkKind; made: HubLink & { link: string } }) {
  const t = useT(), { lang } = useSettings()
  const [copied, setCopied] = useState(false)
  const { data: svg, error } = useQuery({ queryKey: ['hub-qr', made.id], queryFn: () => api.hub.qr(made.link), staleTime: Infinity })
  function print() {
    const url = URL.createObjectURL(new Blob([invitationPage(t(`hubTab.print.${kind}`), lang, made.name, made.link, svg!)], { type: 'text/html' }))
    const page = window.open(url)
    page?.addEventListener('load', () => page.print())
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }
  return (
    <div className="flex flex-wrap gap-4 rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-4">
      {svg && <img alt={t('hubTab.qr', { name: made.name })} className="w-40 h-40 rounded-lg" src={`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`} />}
      <div className="flex-1 min-w-56 flex flex-col gap-2">
        <p className="text-sm font-medium text-zinc-100">{made.name}</p>
        <p className="text-xs text-amber-300">{t('hubTab.linkOnce')}</p>
        <input readOnly value={made.link} onFocus={e => e.target.select()} aria-label={t('hubTab.link')} className={FIELD} />
        {error && <p className="text-xs text-rose-400">{errorText(error)}</p>}
        <div className="flex gap-2">
          <button className={PRIMARY} onClick={() => navigator.clipboard.writeText(made.link).then(() => setCopied(true)).catch(() => {})}>
            {t(copied ? 'hubTab.copied' : 'hubTab.copy')}
          </button>
          <button className={QUIET} disabled={!svg} onClick={print}>{t('hubTab.printPage')}</button>
        </div>
      </div>
    </div>
  )
}

const localDay = (daysAhead: number) => {
  const d = new Date()
  d.setDate(d.getDate() + daysAhead)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function Links({ kind }: { kind: LinkKind }) {
  const t = useT()
  const qc = useQueryClient()
  const locale = useDateLocale()
  const { data: links, error } = useQuery({ queryKey: ['hub-links', kind], queryFn: api.hub[kind], retry: false })
  const [name, setName] = useState('')
  const [day, setDay] = useState(() => localDay(7))
  const [mayDownload, setMayDownload] = useState(false)
  const [made, setMade] = useState<(HubLink & { link: string }) | null>(null)
  const [asking, setAsking] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  async function run(work: () => Promise<void>) {
    setBusy(true)
    setFailure(null)
    try { await work() } catch (e) { setFailure(errorText(e, t)) } finally {
      setBusy(false)
      qc.invalidateQueries({ queryKey: ['hub-links', kind] })
    }
  }
  const create = () => run(async () => {
    // Until the end of the chosen day, where the user is.
    setMade(kind === 'members' ? await api.hub.createMember(name.trim(), mayDownload)
      : await api.hub.createEvent(name.trim(), new Date(`${day}T23:59:59`).toISOString()))
    setName('')
    setMayDownload(false)
  })
  const revoke = (id: string) => run(async () => {
    await api.hub.revoke(kind, id)
    setAsking(null)
    if (made?.id === id) setMade(null)
  })
  const open = (l: HubLink) => !l.revoked_at && !(l.expires_at && new Date(l.expires_at) < new Date())

  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
      <div>
        <h3 className="text-sm font-semibold text-zinc-100">{t(`hubTab.${kind}`)}</h3>
        <p className="text-xs text-zinc-400 mt-1">{t(`hubTab.${kind}Desc`)}</p>
      </div>
      <form className="flex flex-wrap gap-2 items-end" onSubmit={e => { e.preventDefault(); create() }}>
        <label className="flex-1 min-w-48 flex flex-col gap-1">
          <span className="text-[11px] text-zinc-500">{t(`hubTab.${kind}Name`)}</span>
          <input value={name} maxLength={200} onChange={e => setName(e.target.value)} className={FIELD} />
        </label>
        {kind === 'events' && (
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-zinc-500">{t('hubTab.validUntil')}</span>
            <input type="date" value={day} min={localDay(0)} max={localDay(89)} onChange={e => setDay(e.target.value)} className={FIELD} />
          </label>
        )}
        <button type="submit" disabled={busy || !name.trim() || (kind === 'events' && !day)} className={PRIMARY}>{t('hubTab.createLink')}</button>
        {kind === 'members' && (
          <label className="basis-full flex items-start gap-2 text-xs text-zinc-300 cursor-pointer">
            <input type="checkbox" checked={mayDownload} onChange={e => setMayDownload(e.target.checked)} className="mt-0.5 accent-brand-500" />
            <span>{t('hubTab.mayDownload')}<span className="block text-[11px] text-zinc-500">{t('hubTab.mayDownloadDesc')}</span></span>
          </label>
        )}
      </form>
      {(failure || error) && <p className="text-xs text-rose-400">{failure ?? errorText(error, t)}</p>}
      {made && <NewLink key={made.id} kind={kind} made={made} />}
      <div className="flex flex-col divide-y divide-zinc-800">
        {(links ?? []).map(l => (
          <div key={l.id} className="flex items-center gap-3 py-2">
            <div className="min-w-0 flex-1">
              <p className={`text-xs truncate ${open(l) ? 'text-zinc-200' : 'text-zinc-500 line-through'}`}>{l.name}</p>
              <p className="text-[11px] text-zinc-500">
                {l.revoked_at ? t('hubTab.revoked')
                  : l.expires_at ? t('hubTab.until', { date: new Date(l.expires_at).toLocaleDateString(locale, { dateStyle: 'long' }) })
                    : t('hubTab.since2', { date: new Date(l.created_at).toLocaleDateString(locale, { dateStyle: 'long' }) })}
                {l.can_download && !l.revoked_at && ` · ${t('hubTab.isCode')}`}
              </p>
            </div>
            {open(l) && (asking === l.id ? (
              <>
                <span className="text-[11px] text-zinc-400">{t('hubTab.revokeSure')}</span>
                <button onClick={() => revoke(l.id)} disabled={busy} className="px-2.5 py-1.5 text-xs rounded-lg bg-rose-500/90 hover:bg-rose-500 text-white">{t('hubTab.revoke')}</button>
                <button onClick={() => setAsking(null)} className={QUIET}>{t('common.cancel')}</button>
              </>
            ) : <button onClick={() => setAsking(l.id)} className={QUIET}>{t('hubTab.revoke')}</button>)}
          </div>
        ))}
        {links?.length === 0 && <p className="text-[11px] text-zinc-600 italic py-1">{t('hubTab.noLinks')}</p>}
      </div>
    </section>
  )
}

// ── Screen ────────────────────────────────────────────────────────────────────

type Screen = 'send' | 'home' | 'branch' | 'links' | 'inbox'
const TITLE: Record<Screen, string> = {
  send: 'hubTab.sendTitle', home: 'hubTab.homeTitle', branch: 'pull.title', links: 'hubTab.advanced.links', inbox: 'hubTab.inboxPart',
}

export default function HubTab() {
  const t = useT()
  const locale = useDateLocale()
  const { data: status, error } = useQuery({ queryKey: ['hub-status'], queryFn: api.hub.status })
  const { data: home } = useQuery({ queryKey: ['hub-home'], queryFn: api.hub.home, enabled: !!status?.configured && status.personal })
  // Only the hub knows, so it is asked. If it does not answer, the usual page is there.
  const { data: there, isLoading: asking } = useQuery({ queryKey: ['hub-tree'], queryFn: api.hub.tree, enabled: !!status?.configured, retry: false, refetchOnMount: 'always' })
  // Where something was left running, its end is told.
  const [part, setPart] = useState(() => partLeft() as Screen | null)
  const [connecting, setConnecting] = useState(false)
  const [wide, setWide] = useState(false)
  const open = (to: Screen | null) => { setPart(to); setWide(false); partOpened(to) }

  if (!status) return <p className="p-8 text-xs text-zinc-500">{error ? errorText(error, t) : t('common.loading')}</p>
  if (part) return (
    <div className={`${wide ? 'max-w-[90rem]' : part === 'inbox' ? 'max-w-5xl' : 'max-w-[51rem]'} mx-auto px-6 py-8 flex flex-col gap-5`}>
      <header className="flex items-center gap-3">
        <button onClick={() => open(null)} aria-label={`${t('common.back')}: ${t('hubTab.title')}`} className={`${QUIET} flex items-center gap-1.5`}><Icon name="chevron-left" className="size-3.5" />{t('hubTab.title')}</button>
        <h2 className="text-lg font-semibold font-display text-zinc-100">{t(TITLE[part])}</h2>
      </header>
      {part === 'send' && <Send status={status} onWide={setWide} />}
      {part === 'home' && <HubBranches key="home" what="home" status={status} />}
      {part === 'branch' && <HubBranches key="branch" what="branch" status={status} />}
      {part === 'links' && <div className="flex flex-col gap-4 max-w-3xl"><Links kind="members" /><Links kind="events" /></div>}
      {part === 'inbox' && <HubInbox />}
    </div>
  )
  const last = status.last_publication, publisher = status.configured && !status.personal
  const moment = (iso: string) => new Date(iso).toLocaleString(locale, { dateStyle: 'long', timeStyle: 'short' })
  const inbox = <Choice icon="people" title={`${t('hubTab.inboxPart')}${status.waiting ? ` (${status.waiting})` : ''}`} about={t('hubTab.advanced.inbox')} onClick={() => open('inbox')} />
  const more = (to: Screen, title: string, about: string, needs?: string) => (
    <div className="flex items-center gap-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-zinc-200">{title}</p>
        <p className="mt-0.5 text-sm leading-relaxed text-zinc-400">{about}{needs && ` ${needs}`}</p>
      </div>
      <button onClick={() => open(to)} disabled={!!needs} aria-label={`${t('hubTab.openPart')}: ${title}`} className={QUIET}>{t('hubTab.openPart')}</button>
    </div>
  )
  return (
    <div className="max-w-[51rem] mx-auto px-6 py-8 flex flex-col gap-6">
      <header className="flex items-start gap-4">
        <div className="flex-1">
          <h2 className="text-lg font-semibold font-display text-zinc-100">{t('hubTab.title')}</h2>
          <p className="text-sm text-zinc-400 mt-1">{t('hubTab.desc')}</p>
        </div>
      </header>
      {status.configured && !connecting && (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-zinc-300">
            <p role="status" className="min-w-0 flex-1 flex items-start gap-2">
              <Icon name="check" className="mt-0.5 size-4 shrink-0 text-emerald-400" />
              <span className="min-w-0 break-words">{t('hubTab.connect.now', { title: status.title || status.url })}
                {status.open_network && <span className="block text-xs text-amber-300">{t('hubTab.connect.open')}</span>}</span>
            </p>
            <a href={status.url} target="_blank" rel="noreferrer" className={QUIET}>{t('hubTab.openHub')}</a>
            <button onClick={() => setConnecting(true)} className={QUIET}>{t('hubTab.settings')}</button>
          </div>
          {there?.has_tree === false ? <Choice icon="upload" title={t('hubTab.firstSend')} about={t('hubTab.firstSendAbout')} onClick={() => open('send')} />
          : asking && !last ? <p className="text-sm text-zinc-400">{t('common.loading')}</p>
          : <div className="grid gap-3 sm:grid-cols-2">
            <Choice icon="upload" title={t('hubTab.sendTitle')} about={t('hubTab.sendAbout')} onClick={() => open('send')}
              more={last ? t('hubTab.lastSent', { date: moment(last.published_at), people: last.counts.persons ?? 0, photos: last.counts.images ?? 0 }) : t('hubTab.neverSent')} />
            <Choice icon="download" title={t('hubTab.homeTitle')} about={t('hubTab.homeAbout')} onClick={() => open('home')}
              more={status.personal && (home?.pulled_at ? t('home.last', { date: moment(home.pulled_at) }) : t('home.never'))} />
          </div>}
        </>
      )}
      {(connecting || !status.configured) && <Connect status={status} onConnected={() => setConnecting(false)} onClose={() => setConnecting(false)} />}
      {status.waiting > 0 && inbox}
      <details className="rounded-2xl border border-zinc-800 px-5 py-3">
        <summary className="text-sm text-zinc-300 cursor-pointer hover:text-zinc-100">{t('hubTab.advanced')}</summary>
        <div className="mt-2 divide-y divide-zinc-800">
          {more('branch', t('pull.title'), t('hubTab.advanced.branch'))}
          {more('links', t('hubTab.advanced.links'), t('hubTab.advanced.linksAbout'), publisher ? undefined : t('hubTab.advanced.linksKey'))}
          {status.waiting === 0 && more('inbox', t('hubTab.inboxPart'), t('hubTab.advanced.inbox'), publisher ? undefined : t('hubTab.advanced.linksKey'))}
        </div>
      </details>
    </div>
  )
}
