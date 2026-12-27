/**
 * Taking over somebody else's branch: connect with the link they gave, look at what is new
 * or different since the last time, choose, apply, undo. What is new is worked out by the
 * backend (`pull_compare.py`); nothing here changes the tree before "Take over".
 *
 * The hub's live tree is compared in the same way when the app has a key of its user's own. That
 * goes in both directions (`hub_home.py`): take the hub's, keep mine, send mine, and delete here
 * what is gone there, each only where it was chosen.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api'
import { displayPersonName, formatPartialDate, useDateLocale, useSettings, useT } from '../SettingsContext'
import { isPositions, usePositionText } from '../positions'
import { FamilyContextLines, personLifeSummary, useFamilyContext } from '../familyContext'
import { docTypeLabel } from '../docTypes'
import { EVENT_TYPE_OPTIONS } from '../eventTypes'
import { getFieldLabels, MatchedPersonRow, NewPersonRow, SectionHeader } from './MergeModal'
import { errorText, failed, FIELD, follow, leftBehind, PRIMARY, QUIET, refusal, stageText, told } from './hubShared'
import { Button } from '../ui'
import { FOCUS } from '../ui/Button'
import { OpenNetworkQuestion } from './OpenNetworkQuestion'
import type {
  HubBranch, HubJob, HubStatus, MergeAction, PersonFull, PullChange, PullKind, PullPreview, PullRecord, PullResult, Relation, StillThere,
} from '../types'

const RECORDS: PullKind[] = ['relations', 'images', 'documents', 'events', 'person_notes', 'sources']
const KINDS: PullKind[] = ['persons', ...RECORDS]
const SECTIONS = [
  { status: 'changed', color: 'yellow' }, { status: 'new', color: 'green' },
  { status: 'gone', color: 'blue' }, { status: 'left_out', color: 'blue' },
] as const
const HOME_SECTIONS = [
  { status: 'changed', color: 'yellow' }, { status: 'new', color: 'green' }, { status: 'gone', color: 'blue' },
  { status: 'mine', color: 'yellow' }, { status: 'only_here', color: 'green' }, { status: 'kept_home', color: 'blue' }, { status: 'left_out', color: 'blue' },
] as const
const PAGE = 50
const FIELD_LABELS: Record<string, string> = {
  people: 'pull.field.people', doc_type: 'pull.field.type', event_type: 'pull.field.type', source_type: 'pull.field.type',
  date: 'pull.field.date', year: 'pull.field.date', place: 'pull.field.place', location: 'pull.field.place',
  description: 'pull.field.text', body: 'pull.field.text', content: 'pull.field.text', author: 'pull.field.author',
  publisher: 'pull.field.publisher', url: 'pull.field.url',
  marriage_year: 'pull.field.marriageYear', marriage_place: 'pull.field.marriagePlace',
  divorce_year: 'pull.field.divorceYear', divorce_place: 'pull.field.divorcePlace',
  name: 'pull.field.name', exif_date: 'pull.field.date', given_date: 'pull.field.date', photos: 'pull.field.photos', photos_here: 'home.field.photosHere',
  people_here: 'home.field.peopleHere',
}
/** What was added on one side, which leaves the other as it is or joins it. */
const ADDED = ['people', 'photos', 'people_here', 'photos_here']

function Thumbs({ urls }: { urls: string[] }) {
  return urls.length === 0 ? null : (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {urls.map(url => <img key={url} src={url} alt="" loading="lazy" className="w-14 h-14 rounded-lg object-cover bg-zinc-800" />)}
    </div>
  )
}

/** One choice of a few, in a row. */
function Pick<T extends string>({ name, value, options, onChange }: {
  name: string
  value: T
  options: { value: T; label: string; disabled?: boolean }[]
  onChange: (v: T) => void
}) {
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {options.map(o => (
        <label key={o.value} className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] ${o.disabled ? 'border-zinc-800 text-zinc-500 cursor-not-allowed'
          : `cursor-pointer text-zinc-300 ${value === o.value ? 'border-brand-500/60 bg-brand-500/5' : 'border-zinc-800'}`}`}>
          <input type="radio" name={name} checked={value === o.value} disabled={o.disabled} onChange={() => onChange(o.value)} className="accent-brand-500" />
          {o.label}
        </label>
      ))}
    </div>
  )
}

/** Names, years and relatives for ids that are partly not in the project yet. */
function usePeople(seen: Pick<PullPreview, 'names' | 'family'>) {
  const { nameOrder } = useSettings()
  const [people, relations, numbers] = useMemo(() => {
    const numbers = new Map(Object.keys(seen.names).map((sid, i) => [sid, i]))
    return [
      Object.entries(seen.names).map(([sid, p]) => ({ ...p, id: numbers.get(sid)! })) as PersonFull[],
      seen.family.map(([type, a, b]) => ({ type, person_a_id: numbers.get(a) ?? -1, person_b_id: numbers.get(b) ?? -1 })) as Relation[],
      numbers,
    ] as const
  }, [seen])
  const family = useFamilyContext(people, relations, nameOrder)
  return {
    name: (sid: string) => seen.names[sid] ? displayPersonName(seen.names[sid], nameOrder) : '?',
    life: (sid: string) => seen.names[sid] && personLifeSummary(seen.names[sid]),
    relatives: (sid: string) => <FamilyContextLines fam={family.get(numbers.get(sid) ?? -1)} dim />,
    lines: (sid: string) => {
      const life = seen.names[sid] && personLifeSummary(seen.names[sid])
      return (
        <>
          {life && <span className="block text-[11px] text-zinc-500 truncate">{life}</span>}
          <FamilyContextLines fam={family.get(numbers.get(sid) ?? -1)} dim />
        </>
      )
    },
  }
}

/** What was made private here after it was sent. It is deleted on the hub's own page, which asks first. */
function StillOnTheHub({ seen, hub }: { seen: StillThere; hub: string }) {
  const t = useT()
  const locale = useDateLocale()
  const people = usePeople(seen)
  const [limit, setLimit] = useState(PAGE)
  if (seen.records.length === 0) return null
  return (
    <section data-still-there className="flex flex-col gap-3 rounded-xl border border-line bg-raised p-4">
      <div>
        <h4 className="text-base font-semibold text-ink">{t('home.stillThere', { n: seen.records.length })}</h4>
        <p className="mt-1 text-sm text-soft">{t('home.stillThereAbout')}</p>
      </div>
      <ul className="flex flex-col divide-y divide-line">
        {seen.records.slice(0, limit).map(r => {
          const who = r.people.map(people.name).join(r.kind === 'relations' ? ' – ' : ', ')
          const when = r.date == null ? '' : formatPartialDate(String(r.date).slice(0, 10), locale)
          const title = r.kind === 'persons' || r.kind === 'relations' ? who : r.label || who || t('share.untitledRecord')
          return (
            <li key={`${r.kind}/${r.id}`} data-kind={r.kind} className="flex flex-wrap items-center gap-3 py-3">
              {r.kind === 'images' && r.here_id != null && <img src={api.imageViewUrl(r.here_id, 300)} alt="" loading="lazy" className="size-14 shrink-0 rounded-lg object-cover" />}
              <div className="min-w-48 flex-1">
                <p className="break-words text-sm font-medium text-ink">{title}</p>
                <p className="text-sm text-soft">{[t(`home.one.${r.kind}`), when, title === who ? '' : who].filter(Boolean).join(' · ')}</p>
                {/* Whose it is, told apart like anybody one has to choose from. */}
                {r.people.length === 1 && <>{people.life(r.people[0]) && <p className="text-sm text-soft">{people.life(r.people[0])}</p>}{people.relatives(r.people[0])}</>}
              </div>
              {r.there && <a href={`${hub}/${r.there}`} target="_blank" rel="noreferrer"
                className={`inline-flex h-control items-center rounded-lg border border-line bg-sheet px-3 text-sm font-medium text-ink hover:border-edge ${FOCUS}`}>{t('home.openThere')}</a>}
            </li>
          )
        })}
      </ul>
      {seen.records.length > limit && <Button size="md" className="self-start" onClick={() => setLimit(limit + PAGE)}>{t('review.showMore', { n: seen.records.length - limit })}</Button>}
    </section>
  )
}

function Review({ seen, hub, busy, onApply, onBack }: {
  seen: PullPreview
  hub: string
  busy: boolean
  onApply: (choice: Parameters<typeof api.hub.applyPull>[0]) => void
  onBack: () => void
}) {
  const t = useT()
  const locale = useDateLocale()
  const positionText = usePositionText()
  const people = usePeople(seen)
  const labels = getFieldLabels(t)
  const [persons, setPersons] = useState<Record<string, MergeAction>>(() => Object.fromEntries(
    seen.records.persons.filter(r => r.person).map(r => [r.id, r.person!.action])))
  // New records and one-sided changes are on, what was declined before and conflicts are off.
  const [taken, setTaken] = useState(() => new Set(RECORDS.flatMap(kind =>
    seen.records[kind].filter(r => r.status === 'new').map(r => `${kind}/${r.id}`))))
  const [theirs, setTheirs] = useState(() => new Set(KINDS.flatMap(kind =>
    seen.records[kind].flatMap(r => r.changes.filter(c => !c.conflict && c.side !== 'mine').map(c => `${kind}/${r.id}/${c.field}`)))))
  // Of a detail or of a whole record. Nothing is sent or deleted before somebody says so.
  const [sent, setSent] = useState(() => new Set<string>())
  const [removed, setRemoved] = useState(() => new Set<string>())
  const [open, setOpen] = useState<Record<string, boolean>>({ changed: true, new: true, gone: true })
  const [limits, setLimits] = useState<Record<string, number>>({})

  const flip = (set: typeof setTaken, key: string, on: boolean) => set(old => {
    const next = new Set(old)
    if (on) next.add(key); else next.delete(key)
    return next
  })

  function value(c: PullChange, v: PullChange['mine']): string {
    if (v == null || v === '') return t('hubTab.nothing')
    if (isPositions(c.field, v)) return positionText.lines(v, '; ')
    if (Array.isArray(v)) return (v as string[]).map(people.name).join(', ')
    if (c.field === 'doc_type') return docTypeLabel(t, String(v), undefined)
    if (c.field === 'event_type') return t(EVENT_TYPE_OPTIONS.find(o => o.value === v)?.key ?? String(v))
    return c.field.endsWith('date') ? formatPartialDate(String(v).slice(0, 10), locale) : String(v)
  }

  function changes(kind: PullKind, r: PullRecord) {
    if (r.changes.length === 0) return null
    return (
      <div className="mt-1.5 flex flex-col gap-1.5">
        {r.changes.map(c => {
          const key = `${kind}/${r.id}/${c.field}`
          const added = ADDED.includes(c.field), own = c.field.endsWith('_here')
          const now = sent.has(key) ? 'send' : theirs.has(key) ? 'theirs' : 'mine'
          const pick = (which: 'mine' | 'theirs' | 'send') => { flip(setTheirs, key, which === 'theirs'); flip(setSent, key, which === 'send') }
          const side = (which: 'mine' | 'theirs' | 'send', text: string) => (
            <label data-pick={which} className={`flex items-start gap-2 rounded-lg border px-2 py-1 cursor-pointer min-w-0 ${now === which
              ? 'border-brand-500/60 bg-brand-500/5' : 'border-zinc-800'}`}>
              <input type="radio" name={key} checked={now === which} onChange={() => pick(which)}
                className="mt-0.5 accent-brand-500 shrink-0" />
              <span className="min-w-0 text-[11px] text-zinc-300 break-words line-clamp-4">
                {which === 'send' ? text : <><span className="text-zinc-500">{t(which === 'theirs' ? (seen.home ? 'home.theirs' : 'pull.theirs') : (seen.home ? 'home.mine' : 'pull.mine'))}: </span>{text}</>}
              </span>
            </label>
          )
          const persons = c.field === 'people' ? c.theirs as string[] : c.field === 'people_here' ? c.mine as string[] : []
          const photos = c.field === 'photos' ? (c.theirs as string[]).map(id => api.hub.pullPhotoUrl(seen.token, id))
            : (c.here_ids ?? []).map(id => api.imageViewUrl(id, 300))
          return (
            <fieldset key={c.field} data-field={c.field}>
              <legend className="text-[11px] text-zinc-400 mb-0.5">
                {FIELD_LABELS[c.field] ? t(FIELD_LABELS[c.field]) : labels[c.field] ?? c.field}
                {c.conflict && <span className="ml-2 px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 text-[10px]">
                  {t(seen.first || r.person?.suggested_match || c.side && c.side !== 'both' ? 'pull.differs' : 'pull.conflict')}</span>}
              </legend>
              <div className={`grid gap-1.5 ${c.can_send && !own ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
                {side('mine', added ? t('pull.withoutThem') : value(c, c.mine))}
                {!own && side('theirs', c.field === 'photos' ? t('home.addThem') : `${added ? '+ ' : ''}${value(c, c.theirs)}`)}
                {c.can_send && side('send', t(own ? 'home.sendThem' : 'home.sendMine'))}
              </div>
              {c.hides && <p className="mt-1 text-[11px] text-amber-300">{t('home.hides')}</p>}
              {c.names_private && <p className="mt-1 text-[11px] text-amber-300">{t('home.namesPrivate')}</p>}
              <Thumbs urls={photos} />
              {persons.map(sid => (
                <div key={sid} className="mt-1 pl-2"><span className="block text-[11px] text-zinc-300">{people.name(sid)}</span>{people.lines(sid)}</div>
              ))}
            </fieldset>
          )
        })}
      </div>
    )
  }

  function about(kind: PullKind, r: PullRecord) {
    const when = r.date == null ? '' : formatPartialDate(String(r.date).slice(0, 10), locale)
    const who = r.people.map(people.name)
    const title = kind === 'persons' ? people.name(r.people[0])
      : kind === 'relations' ? who.join(' – ') : r.label || (kind === 'images' ? who.join(', ') : '') || t('share.untitledRecord')
    const hint = [t(`pull.kind.${kind}`), when, kind === 'relations' || title === who.join(', ') ? '' : who.join(', ')]
    return (
      <div className="flex gap-3 min-w-0">
        {kind === 'images' && (r.here_id != null || r.status !== 'gone') && (
          <img src={r.here_id != null ? api.imageViewUrl(r.here_id, 300) : api.hub.pullPhotoUrl(seen.token, r.id)} alt="" loading="lazy" className="w-14 h-14 rounded-lg object-cover bg-zinc-800 shrink-0" />
        )}
        <div className="min-w-0">
          <span className="block text-xs text-zinc-200 truncate">{title}</span>
          {kind === 'persons' ? people.lines(r.people[0])
            : <span className="block text-[11px] text-zinc-500 truncate">{hint.filter(Boolean).join(' · ')}</span>}
        </div>
      </div>
    )
  }

  function row(kind: PullKind, r: PullRecord) {
    if (kind === 'persons' && r.person && r.status !== 'changed') {
      const decision = { action: persons[r.id], merge_with_id: r.person.merge_with_id }
      const pick = (action: MergeAction) => setPersons(old => ({ ...old, [r.id]: action }))
      return r.person.suggested_match
        ? <MatchedPersonRow key={r.id} person={r.person} decision={decision} onActionChange={pick}
            detail={<div className="mt-1">{people.lines(r.people[0])}{changes(kind, r)}</div>} />
        : <NewPersonRow key={r.id} person={r.person} decision={decision} name={people.name(r.id)}
            onToggle={() => pick(decision.action === 'skip' ? 'create' : 'skip')} detail={people.relatives(r.people[0])} />
    }
    const key = `${kind}/${r.id}`
    if (seen.home && (r.status === 'gone' || r.status === 'only_here')) {
      const now = sent.has(key) ? 'send' : removed.has(key) ? 'remove' : 'keep'
      return (
        <div key={key} data-record={key} className="px-3 py-2.5 rounded-lg bg-zinc-800/40 border border-zinc-700/50">
          {about(kind, r)}
          {(r.along?.length ?? 0) > 0 && (
            <p className="mt-1 text-[11px] text-zinc-500">{t('home.along')} {r.along!.map(a => a.kind === 'relations'
              ? a.people.map(people.name).join(' – ') : `${t('pull.kind.person_notes')}: ${a.label}`).join('; ')}</p>
          )}
          {!!r.photos_along?.length && (
            <div className="mt-1.5">
              <p className="text-[11px] text-zinc-500">{t('home.photosAlong')}</p>
              <Thumbs urls={r.photos_along.map(id => api.imageViewUrl(id, 300))} />
            </div>
          )}
          <Pick name={key} value={now} onChange={v => { flip(setSent, key, v === 'send'); flip(setRemoved, key, v === 'remove') }}
            options={[{ value: 'keep', label: t('home.keep') },
              ...(r.status === 'gone' ? [{ value: 'remove' as const, label: t('home.remove'), disabled: r.blocked }] : []),
              { value: 'send', label: t(r.status === 'gone' ? 'home.sendBack' : 'home.send') }]} />
          {r.blocked && <p className="mt-1 text-[11px] text-zinc-500">{t('home.blocked')}</p>}
          {r.status === 'gone' && r.changed_here && <p className="mt-1 text-[11px] text-amber-300">{t('home.changedHere')}</p>}
          {r.name_only && <p className="mt-1 text-[11px] text-zinc-500">{t('home.nameOnly')}</p>}
          {r.names_private && <p className="mt-1 text-[11px] text-amber-300">{t('home.namesPrivate')}</p>}
        </div>
      )
    }
    const choosable = r.status === 'new' || r.status === 'left_out'
    return (
      <div key={key} data-record={key} className="px-3 py-2.5 rounded-lg bg-zinc-800/40 border border-zinc-700/50">
        {choosable ? (
          <label className="flex items-start gap-3 cursor-pointer">
            <input type="checkbox" checked={taken.has(key)} onChange={e => flip(setTaken, key, e.target.checked)}
              className="mt-0.5 accent-brand-500 shrink-0" />
            {about(kind, r)}
          </label>
        ) : about(kind, r)}
        {(r.status === 'changed' || r.status === 'mine') && changes(kind, r)}
      </div>
    )
  }

  const sections = (seen.home ? HOME_SECTIONS : SECTIONS).map(s => ({
    ...s, rows: KINDS.flatMap(kind => seen.records[kind].filter(r => (r.kept_home ? 'kept_home' : r.status) === s.status).map(r => ({ kind, r }))),
  })).filter(s => s.rows.length > 0)
  const offers = sections.some(s => seen.home || s.status !== 'gone' && s.status !== 'left_out')
  const takes = theirs.size + taken.size
    + seen.records.persons.filter(r => r.person && r.status !== 'changed' && persons[r.id] !== 'skip').length

  function apply() {
    const fields: Record<string, Record<string, string[]>> = {}
    for (const kind of KINDS) for (const r of seen.records[kind]) {
      const chosen = r.changes.map(c => c.field).filter(f => theirs.has(`${kind}/${r.id}/${f}`))
      if (chosen.length) (fields[kind] ??= {})[r.id] = chosen
    }
    // `kind/id/field` is a detail, `kind/id` a whole record.
    const sendFields: Record<string, Record<string, string[]>> = {}
    for (const [kind, id, field] of [...sent].map(k => k.split('/'))) if (field) ((sendFields[kind] ??= {})[id] ??= []).push(field)
    const whole = (chosen: Set<string>) => Object.fromEntries(KINDS.map(kind =>
      [kind, seen.records[kind].filter(r => chosen.has(`${kind}/${r.id}`)).map(r => r.id)]))
    onApply({
      ...(seen.home && { send: whole(sent), send_fields: sendFields, remove: whole(removed) }),
      token: seen.token, fields,
      persons: Object.fromEntries(seen.records.persons.filter(r => r.person && r.status !== 'changed').map(r => [r.id, persons[r.id]])),
      take: Object.fromEntries(RECORDS.map(kind => [kind, seen.records[kind].filter(r => taken.has(`${kind}/${r.id}`)).map(r => r.id)])),
    })
  }

  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-900 px-5 py-4 flex flex-col gap-3">
      <h3 className="text-sm font-semibold text-zinc-100">{seen.title}</h3>
      <p className="text-[11px] text-zinc-500 leading-snug">{t(seen.home ? (offers ? 'home.intro' : 'home.same') : offers ? 'pull.intro' : 'pull.nothingNew')}</p>
      {seen.still_there && <StillOnTheHub seen={seen.still_there} hub={hub} />}
      {!!seen.kept_names && seen.kept_by && <p className="text-[11px] text-zinc-400 leading-snug">{t('home.keptNames', { n: seen.kept_names, name: seen.kept_by })}</p>}
      {seen.kept_lost && <p className="text-xs text-amber-300 leading-snug">{t('home.keptLost')}</p>}
      {sections.map(({ status, color, rows }) => {
        const limit = limits[status] ?? PAGE
        return (
          <section key={status} className="flex flex-col gap-1.5">
            <SectionHeader title={`${status === 'kept_home' && seen.kept_by ? t('home.keptBy', { name: seen.kept_by }) : t(`${seen.home ? 'home' : 'pull'}.status.${status}`)} (${rows.length})`} color={color} open={open[status]}
              onToggle={() => setOpen(old => ({ ...old, [status]: !old[status] }))} />
            {open[status] && (
              <>
                {status !== 'new' && <p className="text-[11px] text-zinc-500 leading-snug">{t(`${seen.home ? 'home' : 'pull'}.about.${status}`)}</p>}
                {rows.slice(0, limit).map(({ kind, r }) => row(kind, r))}
                {rows.length > limit && (
                  <button onClick={() => setLimits(old => ({ ...old, [status]: limit + PAGE }))}
                    className="self-start text-[11px] text-brand-300 hover:text-brand-200">{t('review.showMore', { n: rows.length - limit })}</button>
                )}
              </>
            )}
          </section>
        )
      })}
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-zinc-800 pt-3">
        {seen.home && offers && <p role="status" className="mr-auto text-xs text-zinc-300">{t('home.sum', { take: takes, send: sent.size, remove: removed.size })}</p>}
        <button onClick={onBack} disabled={busy} className={QUIET}>{t('common.back')}</button>
        {(offers || sections.some(s => s.status === 'left_out')) && (
          <button onClick={apply} disabled={busy} className={PRIMARY}>{t(seen.home ? 'home.apply' : 'pull.apply')}</button>
        )}
      </div>
    </div>
  )
}

/** `home`: the hub's live tree. `branch`: what others publish. One is open at a time, since they share their job. */
export default function HubBranches({ status, what }: { status: HubStatus; what: 'home' | 'branch' }) {
  const t = useT()
  const qc = useQueryClient()
  const locale = useDateLocale()
  const { data: branches = [], error } = useQuery({ queryKey: ['hub-branches'], queryFn: api.hub.branches, enabled: what === 'branch' })
  const { data: home } = useQuery({ queryKey: ['hub-home'], queryFn: api.hub.home, enabled: status.personal })
  const [code, setCode] = useState('')
  const [seen, setSeen] = useState<PullPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [job, setJob] = useState<HubJob<unknown> | null>(null)
  const [asking, setAsking] = useState<string | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [toSettle, setToSettle] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const here = useRef(true)

  async function run(work: () => Promise<string | null>) {
    setBusy(true)
    setToSettle(false)
    setMessage(null)
    try {
      const text = await work()
      if (text) setMessage({ ok: true, text })
    } catch (e) {
      setMessage({ ok: false, text: errorText(e, t) })
    } finally {
      setBusy(false)
      setJob(null)
      qc.invalidateQueries({ queryKey: ['hub-branches'] })
      qc.invalidateQueries({ queryKey: ['hub-home'] })
    }
  }
  async function finish<T>(started: Promise<{ job: string }>): Promise<T> {
    const { job: id } = await started
    const done = await follow<T>(api.hub.pullStatus, id, setJob)
    if (here.current) told(id)
    if (done.error || !done.result) throw failed(done.error)
    return done.result
  }
  // Comparing and taking over go on while another part of the screen is open.
  useEffect(() => {
    here.current = true
    leftBehind(api.hub.pullStatus, ['pull', 'apply']).then(id => {
      if (id && here.current) run(async () => outcome(await finish<PullPreview | PullResult>(Promise.resolve({ job: id }))))
    }).catch(() => {})
    return () => { here.current = false }
  }, [])
  const connect = (agreed = false) => run(async () => {
    setOpen(null)
    let title: string
    try {
      title = (await api.hub.connectBranch(code, agreed)).title
    } catch (e) {
      const { code: why, address } = refusal(e)
      if (why !== 'open_network' || !address) throw e
      setOpen(address)
      return null
    }
    setCode('')
    return t('hubTab.connected', { title })
  })
  const look = (b: HubBranch) => run(async () => outcome(await finish<PullPreview>(api.hub.pull(b.id))))
  const lookHome = () => run(async () => outcome(await finish<PullPreview>(api.hub.compareHome())))
  const apply = (choice: Parameters<typeof api.hub.applyPull>[0]) => run(async () =>
    outcome(await finish<PullResult>(api.hub.applyPull(choice))))
  function outcome(done: PullPreview | PullResult): string | null {
    if ('token' in done) {
      setSeen(done)
      return null
    }
    setSeen(null)
    qc.invalidateQueries()
    const list = (counts: PullResult['created']) =>
      KINDS.filter(k => counts[k]).map(k => `${t(`pull.kind.${k}`)} ${counts[k]}`).join(', ') || t('pull.none')
    setToSettle(!!done.sent)
    return [
      t('pull.done', { created: list(done.created), changed: list(done.changed) }),
      done.not_taken && t('pull.notTaken', { n: done.not_taken }),
      done.removed && t('home.removed', { list: list(done.removed) }),
      done.sent && t(!done.open ? 'hubTab.sentReady' : done.open === 1 ? 'hubTab.sentOne' : 'hubTab.sent', { n: done.open ?? 0 }),
      done.left_out && t('home.leftOut', { n: done.left_out }),
      done.copy && t('home.copy', { path: done.copy }),
    ].filter(Boolean).join('\n')
  }
  const undo = () => run(async () => {
    await api.project.rollbackMerge()
    qc.invalidateQueries()
    return t('pull.undone')
  })
  const disconnect = (id: string) => run(async () => {
    await api.hub.disconnectBranch(id)
    setAsking(null)
    return null
  })

  return (
    <div className="flex flex-col gap-3 max-w-3xl">
      {(message || error) && (
        <p role="status" className={`text-xs leading-relaxed whitespace-pre-line break-words ${message?.ok ? 'text-emerald-400' : 'text-rose-400'}`}>{message?.text ?? errorText(error, t)}
          {message?.ok && toSettle && <> <a href={`${status.url}/#/settle`} target="_blank" rel="noreferrer" className="underline">{t('hubTab.openHub')}</a></>}</p>
      )}
      {busy && job && <p role="status" className="text-xs text-zinc-400">{stageText(t, job)}</p>}
      {seen ? (
        <Review key={seen.token} seen={seen} hub={status.url} busy={busy} onApply={apply} onBack={() => setSeen(null)} />
      ) : (
        <>
          {what === 'home' && (
            <section className="flex flex-col gap-2 p-4 rounded-xl bg-zinc-900/60 border border-zinc-800">
              <h3 className="text-sm font-semibold text-zinc-100">{t('home.title')}</h3>
              <p className="text-sm text-zinc-400 leading-relaxed">{t(status.personal ? 'home.desc' : 'home.needsKey')}</p>
              {status.personal ? (
                <div className="flex flex-wrap items-center gap-2">
                  <p className="min-w-0 flex-1 text-[11px] text-zinc-500">{home?.pulled_at
                    ? t('home.last', { date: new Date(home.pulled_at).toLocaleString(locale, { dateStyle: 'long', timeStyle: 'short' }) }) : t('home.never')}</p>
                  {home?.undoable && <button onClick={undo} disabled={busy} className={QUIET}>{t('pull.undo')}</button>}
                  <button onClick={lookHome} disabled={busy} className={PRIMARY}>{t('home.compare')}</button>
                </div>
              ) : <a href={`${status.url}/#/settle`} target="_blank" rel="noreferrer" className="self-start text-xs text-brand-300 hover:text-brand-200 underline">{t('hubTab.openHub')}</a>}
            </section>
          )}
          {what === 'branch' && <p className="text-sm text-zinc-400 leading-relaxed">{t('pull.desc')}</p>}
          {what === 'branch' && branches.map(b => (
            <div key={b.id} className="flex flex-wrap items-center gap-2 p-3 rounded-xl bg-zinc-900/60 border border-zinc-800">
              <div className="min-w-0 flex-1">
                <p className="text-sm text-zinc-100 truncate">{b.title}</p>
                <p className="text-[11px] text-zinc-500 truncate">
                  {b.pulled_at ? t('pull.last', { date: new Date(b.pulled_at).toLocaleString(locale, { dateStyle: 'long', timeStyle: 'short' }) }) : t('pull.never')}
                  {' · '}{b.address}
                </p>
              </div>
              {asking === b.id ? (
                <>
                  <span className="text-[11px] text-zinc-400">{t('pull.disconnectSure')}</span>
                  <button onClick={() => disconnect(b.id)} disabled={busy} className={QUIET}>{t('hubTab.disconnect')}</button>
                  <button onClick={() => setAsking(null)} className={QUIET}>{t('common.cancel')}</button>
                </>
              ) : (
                <>
                  {b.undoable && <button onClick={undo} disabled={busy} className={QUIET}>{t('pull.undo')}</button>}
                  <button onClick={() => setAsking(b.id)} disabled={busy} className={QUIET}>{t('hubTab.disconnect')}</button>
                  <button onClick={() => look(b)} disabled={busy} className={PRIMARY}>{t('pull.look')}</button>
                </>
              )}
            </div>
          ))}
          {what === 'branch' && open && <OpenNetworkQuestion address={open} onYes={() => connect(true)} onNo={() => setOpen(null)} />}
          {what === 'branch' && <form className="flex flex-wrap gap-2 items-end" onSubmit={e => { e.preventDefault(); connect() }}>
            <label className="flex-1 min-w-48 flex flex-col gap-1">
              <span className="text-[11px] text-zinc-500">{t('pull.code')}</span>
              <input value={code} onChange={e => setCode(e.target.value)} placeholder="https://…/i/…" autoComplete="off" className={FIELD} />
            </label>
            <button type="submit" disabled={busy || !code.trim()} className={PRIMARY}>{t('pull.connect')}</button>
          </form>}
        </>
      )}
    </div>
  )
}
