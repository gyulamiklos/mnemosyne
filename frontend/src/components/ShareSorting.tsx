/**
 * What waits in a share profile, one group after the other: these stay, all of them go, one by one,
 * or later. The groups come from `backend/share_sorting.py`.
 *
 * An answer is stored in the background, so the next group is there at once. The list is asked for
 * again only when an answer reaches further than its own group: a whole event, a folder, a signal.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../api'
import { formatPartialDate, useDateLocale, useT } from '../SettingsContext'
import { plainMentions } from '../markdown'
import { Button, EmptyState, IconButton, PhotoGrid, Segmented, SkeletonList } from '../ui'
import { useEscape } from '../ui/overlay'
import { useNameOf } from './PersonSelect'
import { useStayName } from './ShareMembership'
import { useCount } from './ShareParts'
import type { ShareAnswered, ShareBefore, ShareProfile, ShareRules, ShareSignal, ShareSortGroup, ShareSortItem } from '../types'

/** One step back: what was there before, and what this screen had put aside. */
interface Step { before?: ShareBefore; keys: string[]; later?: string; single?: number; wide?: boolean }

const keyOf = (group: ShareSortGroup, item: ShareSortItem) => `${group.kind}:${item.id}`

export default function ShareSorting({ profile, onClose }: { profile: ShareProfile; onClose: (profile: ShareProfile | null) => void }) {
  const t = useT()
  const count = useCount()
  const nameOf = useNameOf()
  const locale = useDateLocale()
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)

  const [signal, setSignal] = useState<ShareSignal | null>(null)
  const [round, setRound] = useState(0)
  const [done, setDone] = useState<ReadonlySet<string>>(new Set())
  const [later, setLater] = useState<ReadonlySet<string>>(new Set())
  const [single, setSingle] = useState<number | null>(null)      // the photo that is open, of the group on the screen
  const [all, setAll] = useState(false)
  const [steps, setSteps] = useState<Step[]>([])
  const [said, setSaid] = useState('')
  const [saving, setSaving] = useState(0)
  const [failed, setFailed] = useState(false)
  const [sure, setSure] = useState(false)
  const [answered, setAnswered] = useState(false)
  const rules = useRef<ShareRules>(profile.rules)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const batch = useRef({ key: '', id: '' })

  const { data, error, isFetching } = useQuery({
    queryKey: ['share-sorting', profile.id, signal, round], queryFn: () => api.share.sorting(profile.id, signal),
    staleTime: Infinity, gcTime: 0, retry: false,
  })

  const groups = data?.groups ?? []
  const left = (g: ShareSortGroup) => g.items.filter(i => !done.has(keyOf(g, i)))
  const open = groups.filter(g => !later.has(g.key) && left(g).length > 0)
  const group = open[0]
  const items = useMemo(() => group ? left(group) : [], [group, done])
  const one = single === null ? undefined : items.find(i => i.id === single)
  const total = data ? data.waiting.images + data.waiting.documents : 0
  const postponed = groups.filter(g => later.has(g.key) && left(g).length > 0).length

  // ── answering ───────────────────────────────────────────────────────────────

  /** One request after the other. What could not be stored is on the screen again. */
  function send(step: Step, work: () => Promise<{ before: ShareBefore; profile?: ShareProfile }>) {
    setSteps(s => [...s, step])
    setDone(d => new Set([...d, ...step.keys]))
    setSaving(n => n + 1)
    setFailed(false)
    const mine = queue.current.then(async () => {
      try {
        const r = await work()
        step.before = r.before
        if (r.profile) rules.current = r.profile.rules
        if (step.wide) again()
      } catch {
        setSteps(s => s.filter(x => x !== step))
        setDone(d => new Set([...d].filter(k => !step.keys.includes(k))))
        setFailed(true)
      } finally { setSaving(n => n - 1) }
    })
    queue.current = mine
    box.current?.focus({ preventScroll: true })
  }
  const again = () => { setDone(new Set()); setSingle(null); setRound(n => n + 1) }

  function answer(to: 'always' | 'never') {
    if (!group || saving > 0 && steps[steps.length - 1]?.wide) return
    const those = one ? [one] : items
    if (batch.current.key !== group.key) batch.current = { key: group.key, id: crypto.randomUUID() }
    const step: Step = { keys: those.map(i => keyOf(group, i)) }
    const body = { kind: group.kind, ids: those.map(i => i.id), answer: to, batch_label: label(group),
      source: one ? 'hand' as const : 'group' as const, batch: one ? batch.current.id : undefined, numbers: false }
    if (one) {
      step.single = one.id
      const at = items.indexOf(one)
      setSingle((items[at + 1] ?? items[at - 1])?.id ?? null)
    } else setAll(false)
    setSaid(t(to === 'never' ? 'share.done.never' : 'share.done.always', { what: count(group.kind, those.length) }))
    send(step, () => api.share.decide(profile.id, body))
  }
  /** The whole event or folder: a standing answer, or a word on the event. */
  function wholeStays() {
    const whole = group?.whole
    if (!whole) return
    setSaid(t('share.done.never', { what: label(group) }))
    const batch_label = label(group)
    send({ keys: [], wide: true }, () => whole.by === 'event'
      ? api.share.decide(profile.id, { kind: 'events', ids: [whole.id], answer: 'never', batch_label })
      : api.share.decide(profile.id, { kind: 'images', ids: [], answer: 'never',
        stay: [...rules.current.stay ?? [], { by: 'folder', root: whole.root, path: whole.path, batch: crypto.randomUUID() }] }))
  }
  function signalStays() {
    if (!signal) return
    setSaid(t('share.done.never', { what: t(`share.signal.${signal}`) }))
    send({ keys: [], wide: true }, () => api.share.decide(profile.id, { kind: 'images', ids: [], answer: 'never', ask: { ...rules.current.ask, [signal]: 'stay' } }))
    setSignal(null)
  }
  /** Everything a signal speaks against, but only what is there now. */
  function signalGoes() {
    if (!signal) return
    setSure(false)
    const label = t(`share.signal.${signal}`)
    for (const kind of ['images', 'documents'] as const) {
      const those = groups.filter(g => g.kind === kind).flatMap(g => left(g).map(i => ({ id: i.id, key: keyOf(g, i) })))
      if (!those.length) continue
      setSaid(t('share.done.always', { what: count(kind, those.length) }))
      send({ keys: those.map(x => x.key), wide: true }, () =>
        api.share.decide(profile.id, { kind, ids: those.map(x => x.id), answer: 'always', source: 'group', batch_label: label, numbers: false }))
    }
    setSignal(null)
  }
  function putOff() {
    if (!group) return
    if (one) {
      const next = items[items.indexOf(one) + 1]
      if (next) return setSingle(next.id)
    }
    setSteps(s => [...s, { keys: [], later: group.key, single: one?.id }])
    setLater(l => new Set([...l, group.key]))
    setSingle(null); setAll(false); setSaid('')
    box.current?.focus({ preventScroll: true })
  }
  function undo() {
    const step = steps[steps.length - 1]
    if (!step) return
    setSteps(s => s.slice(0, -1))
    setSaid('')
    const back = () => {
      setDone(d => new Set([...d].filter(k => !step.keys.includes(k))))
      if (step.later) setLater(l => new Set([...l].filter(k => k !== step.later)))
      setSingle(step.single ?? null)
    }
    if (step.later) return back()
    setSaving(n => n + 1)
    queue.current = queue.current.then(async () => {
      if (!step.before) return              // it was never stored
      try {
        rules.current = (await api.share.restore(profile.id, step.before)).rules
        if (step.wide) again(); else back()
      } catch { setFailed(true); setSteps(s => [...s, step]) }
    }).finally(() => setSaving(n => n - 1))
    box.current?.focus({ preventScroll: true })
  }
  async function leave() {
    await queue.current
    onClose((await api.share.list().catch(() => [])).find(p => p.id === profile.id) ?? null)
  }
  const back = () => answered ? setAnswered(false) : single !== null ? setSingle(null) : void leave()

  // ── keys ────────────────────────────────────────────────────────────────────

  useEscape(box, back)
  useEffect(() => { box.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => { list.current?.scrollTo({ top: 0 }) }, [group?.key, single, answered])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement
      if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey || answered || sure || at.closest?.('input, textarea, select, [role=radiogroup]')) return
      if (e.key === ' ' && at.closest?.('button, a')) return      // it presses that button
      const act = e.key === 'ArrowLeft' ? () => answer('never') : e.key === 'ArrowRight' ? () => answer('always')
        : e.key === 'ArrowDown' && !one && group ? () => setSingle(items[0].id) : e.key === ' ' ? putOff : e.key.toLowerCase() === 'z' ? undo : null
      if (!act) return
      e.preventDefault()
      act()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // ── words ───────────────────────────────────────────────────────────────────

  const when = (g: { from: string | null; to: string | null }) => !g.from ? t('share.sort.undated')
    : g.from === g.to ? formatPartialDate(g.from, locale) : `${formatPartialDate(g.from, locale)} – ${formatPartialDate(g.to!, locale)}`
  function label(g: ShareSortGroup): string {
    if (g.by === 'person') return (g.person_id != null && nameOf({ person_id: g.person_id })) || t('share.untitledRecord')
    if (g.by !== 'time') return plainMentions(g.title ?? '') || t('share.untitledRecord')
    if (!g.from || !g.to) return t(g.kind === 'documents' ? 'share.content.documents' : 'share.sort.undated')
    const month = g.from.slice(0, 7)
    if (month.length === 7 && month === g.to.slice(0, 7)) return formatPartialDate(month, locale)
    return g.from.slice(0, 4) === g.to.slice(0, 4) ? g.from.slice(0, 4) : `${g.from.slice(0, 4)}–${g.to.slice(0, 4)}`
  }
  const why = (those: ShareSortItem[]) => {
    const n = new Map<ShareSignal, number>()
    for (const i of those) for (const s of i.signals) n.set(s, (n.get(s) ?? 0) + 1)
    return [...n].sort((a, b) => b[1] - a[1]).map(([s, k]) => k === those.length ? t(`share.why.${s}`, { name: people(those) }) : `${t(`share.signal.${s}`)}: ${k.toLocaleString(locale)}`)
  }
  /** Who is on them that is not in the profile, the most frequent first. */
  const people = (those: ShareSortItem[]) => {
    const n = new Map<number, number>()
    for (const i of those) for (const p of i.people) n.set(p, (n.get(p) ?? 0) + 1)
    const names = [...n].sort((a, b) => b[1] - a[1]).map(([p]) => nameOf({ person_id: p }) ?? `#${p}`)
    return names.slice(0, 3).join(', ') + (names.length > 3 ? `, ${t('share.more', { n: names.length - 3 })}` : '')
  }

  // ── drawing ─────────────────────────────────────────────────────────────────

  const covers = group && (all ? items : items.filter(i => group.cover.includes(i.id)).concat(items.filter(i => !group.cover.includes(i.id))).slice(0, 12))
  const shown = group && group.kind === 'images' ? covers!.map(i => ({ ...i, label: when({ from: i.date, to: i.date }) })) : []
  const chips = (data?.signals ?? []).filter(s => s.images + s.documents > 0)
  const asked = chips.find(s => s.signal === signal)
  const wide = 'h-14! min-w-0 flex-1 text-base! px-2!'

  return (
    <div ref={box} tabIndex={-1} className="flex h-full min-h-0 flex-col bg-page outline-none">
      <header className="shrink-0 flex items-center gap-2 border-b border-line bg-sheet px-3 py-2">
        <IconButton size="md" icon="chevron-left" label={t('common.back')} onClick={back} />
        <h2 className={`text-base font-semibold text-ink ${answered ? '' : '@max-2xl:sr-only'}`}>{t(answered ? 'share.sort.answered' : 'share.waiting')}</h2>
        {group && !answered && <span className="shrink-0 text-sm text-soft tabular-nums">
          {one ? `${items.indexOf(one) + 1} / ${items.length}` : `${groups.length - open.length + 1} / ${groups.length}`}
        </span>}
        <span role="status" className="ml-2 min-w-0 flex-1 truncate text-sm text-soft @max-2xl:sr-only">{said}</span>
        {!answered && <>
          <Button size="md" variant="quiet" className="ml-auto" onClick={async () => { await queue.current; setAnswered(true) }}>{t('share.sort.answered')}</Button>
          <Button size="md" variant="quiet" disabled={!steps.length} onClick={undo}>{t('review.undo')}<Key>Z</Key></Button>
        </>}
      </header>
      {failed && <p role="alert" className="shrink-0 border-b border-line px-5 py-3 text-sm text-red-300">{t('share.sort.failed')}</p>}

      {answered ? <Answered profile={profile} rules={rules.current} onAgain={(p) => { rules.current = p.rules; setSteps([]); again() }} />
        : error ? <p role="alert" className="p-5 text-sm text-red-300">{t('share.failed')}</p>
        : !data || isFetching ? <div className="p-5"><SkeletonList label={t('common.loading')} shape="photos" /></div>
        : one && group ? (
          <div className="flex min-h-0 flex-1 flex-col">
            {group.kind === 'images'
              ? <div className="on-photo flex min-h-0 flex-1 items-center justify-center bg-black"><img key={one.id} src={api.imageViewUrl(one.id, 1600)} alt="" className="max-h-full max-w-full object-contain" /></div>
              : <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 p-5">
                  {one.mime?.startsWith('image/') && <img key={one.id} src={api.documents.fileUrl(one.id)} alt="" className="min-h-0 max-w-full flex-1 object-contain" />}
                  <p className="text-center text-lg font-semibold break-words text-ink">{plainMentions(one.label ?? '') || t('share.untitledRecord')}</p>
                  <a href={api.documents.fileUrl(one.id)} target="_blank" rel="noreferrer" className="text-sm text-link underline">{t('share.openFile')}</a>
                </div>}
            <p className="shrink-0 px-5 pt-3 text-center text-sm text-ink">{[when({ from: one.date, to: one.date }), ...why([one])].join(' · ')}</p>
          </div>
        ) : (
          <div ref={list} className="min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-6">
            {chips.length > 1 && (
              <Segmented variant="plain" size="md" label={t('share.sort.reasons')} value={signal ?? 'all'} className="mb-4"
                onChange={v => { void queue.current.then(() => { setSignal(v === 'all' ? null : v); setSure(false); setLater(new Set()); again() }) }}
                options={[{ value: 'all', label: t('share.sort.all'), count: total }, ...chips.map(s => ({ value: s.signal, label: t(`share.signal.${s.signal}`), count: s.images + s.documents }))]} />
            )}
            {asked && (sure ? (
              <div role="alertdialog" aria-label={t('share.sort.sure', { n: asked.images + asked.documents })} className="mb-5 flex flex-wrap items-center gap-2">
                <span className="mr-2 text-sm text-ink">{t('share.sort.sure', { n: asked.images + asked.documents })}</span>
                <Button size="md" autoFocus onClick={() => setSure(false)}>{t('common.cancel')}</Button>
                <Button size="md" variant="primary" onClick={signalGoes}>{t('share.sort.send')}</Button>
              </div>
            ) : (
              <div className="mb-5 flex flex-wrap gap-2">
                {signal !== 'undated' && <Button size="md" onClick={signalStays}>{t('share.sort.signalStays')}</Button>}
                <Button size="md" onClick={() => setSure(true)}>{t('share.sort.signalGoes', { n: asked.images + asked.documents })}</Button>
              </div>
            ))}
            {!group ? (
              <EmptyState icon="check" title={t(postponed ? 'share.sort.laterLeft' : 'share.sort.done', { n: postponed })} className="py-16"
                action={<div className="flex gap-2">
                  {postponed > 0 && <Button size="md" onClick={() => setLater(new Set())}>{t('share.sort.goOn')}</Button>}
                  <Button size="md" variant="primary" onClick={() => signal ? (setSignal(null), setLater(new Set()), again()) : leave()}>{t(signal ? 'share.sort.others' : 'share.sort.back')}</Button>
                </div>} />
            ) : (
              <section aria-label={label(group)}>
                <h3 className="font-title text-2xl leading-tight font-semibold break-words text-ink">{label(group)}</h3>
                <p className="mt-1 text-sm text-soft">
                  {[when(group), count(group.kind, items.length), ...group.offer ? [t('share.sort.offer')] : why(items)].join(' · ')}
                </p>
                {group.names.length > 0 && <p className="mt-0.5 text-sm text-soft">{group.names.map(plainMentions).join(', ')}{group.more > 0 && `, ${t('share.more', { n: group.more })}`}</p>}
                <div className="mt-4">
                  {group.kind === 'images'
                    ? <PhotoGrid key={group.key} label={label(group)} photos={shown} rowHeight={180} onOpen={i => setSingle(shown[i].id)} />
                    : <ul className="divide-y divide-line">{covers!.map(i => (
                        <li key={i.id}><button type="button" onClick={() => setSingle(i.id)} className="flex w-full items-center gap-4 rounded-md py-2.5 text-left hover:bg-veil/8 focus-visible:outline-2 focus-visible:outline-focus">
                          {i.mime?.startsWith('image/') && <img src={api.documents.fileUrl(i.id)} alt="" loading="lazy" className="size-16 shrink-0 rounded object-cover bg-raised" />}
                          <span className="min-w-0"><span className="block text-sm font-medium text-ink">{plainMentions(i.label ?? '') || t('share.untitledRecord')}</span>
                            <span className="block text-sm text-soft">{[i.date && when({ from: i.date, to: i.date }), ...why([i])].filter(Boolean).join(' · ')}</span></span>
                        </button></li>))}</ul>}
                </div>
                <div className="mt-3 -ml-3.5 flex flex-wrap items-center gap-x-1">
                  {items.length > covers!.length && <Button size="md" variant="quiet" onClick={() => setAll(true)}>{t('review.showAll', { n: items.length })}</Button>}
                  {group.whole && <Button size="md" variant="quiet" onClick={wholeStays}>
                    {t(`share.sort.whole.${group.whole.by}`, { what: [count('images', group.whole.images), group.whole.documents > 0 && count('documents', group.whole.documents)].filter(Boolean).join(', ') })}
                  </Button>}
                </div>
              </section>
            )}
          </div>
        )}

      {group && data && !isFetching && !answered && !sure && (
        <footer className="shrink-0 flex flex-wrap gap-2 border-t border-line bg-sheet px-5 py-3">
          <Button size="md" className={wide} onClick={() => answer('never')}><Key>←</Key>{t(one ? 'share.sort.stays' : 'share.theseStay')}</Button>
          {!one && <Button size="md" className={`${wide} @max-2xl:order-2`} onClick={() => setSingle(items[0].id)}><Key>↓</Key>{t('share.sort.oneByOne')}</Button>}
          <Button size="md" className={wide} onClick={() => answer('always')}><Key>→</Key>{t(one ? 'share.sort.goes' : 'share.sort.allGo')}</Button>
          <span className="hidden basis-full @max-2xl:order-1 @max-2xl:block" />
          <Button size="md" variant="quiet" className={`${one ? '' : '@max-2xl:order-3'} ${wide} @2xl:flex-none @2xl:px-5!`} onClick={putOff}><Key>{t('share.sort.space')}</Key>{t('share.sort.later')}</Button>
        </footer>
      )}
    </div>
  )
}

/** Only where there is room for it, which is also where there is a keyboard. */
const Key = ({ children }: { children: React.ReactNode }) =>
  <kbd aria-hidden="true" className="rounded border border-edge px-1.5 py-0.5 font-sans text-xs leading-none font-normal text-soft @max-2xl:hidden">{children}</kbd>

/** What was answered here, to be asked again. */
function Answered({ profile, rules, onAgain }: { profile: ShareProfile; rules: ShareRules; onAgain: (profile: ShareProfile) => void }) {
  const t = useT()
  const count = useCount()
  const stayName = useStayName()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const { data, error, refetch } = useQuery({ queryKey: ['share-answered', profile.id], queryFn: () => api.share.answered(profile.id), staleTime: 0, gcTime: 0, retry: false })

  async function ask(entry: ShareAnswered) {
    setBusy(true)
    setFailed(false)
    try {
      const r = await api.share.decide(profile.id, 'signal' in entry ? { kind: 'images', ids: [], answer: 'rules', ask: { ...rules.ask, [entry.signal]: 'ask' } }
        : 'stay' in entry ? { kind: 'images', ids: [], answer: 'rules', stay: (rules.stay ?? []).filter((_, i) => i !== entry.stay) }
        : { kind: entry.kind, ids: entry.ids, answer: 'rules' })
      onAgain(r.profile)
      await refetch()
    } catch { setFailed(true) } finally { setBusy(false) }
  }
  const row = (entry: ShareAnswered): [string, string] => 'signal' in entry ? [t(`share.signal.${entry.signal}`), t('share.sort.staysLater')]
    : 'stay' in entry ? [stayName(entry.entry), t('share.sort.staysLater')]
    : [entry.label, `${count(entry.kind, entry.ids.length)} · ${t(entry.answer === 'always' ? 'share.item.go' : 'share.item.stay')}`]

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
      {(error || failed) && <p role="alert" className="py-3 text-sm text-red-300">{t('share.sort.failed')}</p>}
      {!data ? !error && <SkeletonList label={t('common.loading')} shape="rows" />
        : data.length === 0 ? <EmptyState title={t('share.sort.nothingAnswered')} />
        : <ul className="mx-auto max-w-3xl divide-y divide-line">{data.map((entry, i) => {
            const [title, about] = row(entry)
            return (
              <li key={i} className="flex items-center gap-4 py-3">
                <span className="min-w-0 flex-1"><span className="block text-base font-medium break-words text-ink">{plainMentions(title)}</span><span className="block text-sm text-soft">{about}</span></span>
                <Button size="md" disabled={busy} onClick={() => ask(entry)}>{t('share.sort.askAgain')}</Button>
              </li>)
          })}</ul>}
    </div>
  )
}
