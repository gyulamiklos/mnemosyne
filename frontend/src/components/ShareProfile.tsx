/**
 * One share profile: on the left what it says, in five parts, on the right what goes because of it.
 * The same in the window of the app and on the hub's screen.
 *
 * Everything is saved at once and there is no Save. A new profile is stored when it chooses
 * somebody for the first time. The rules are sent without the decisions about single records
 * (`rulesAlone`), so a change of the rules can never undo a decision that was made meanwhile.
 */
import { useEffect, useRef, useState } from 'react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api'
import { useDateLocale, useT } from '../SettingsContext'
import type { useFamilyContext } from '../familyContext'
import { defaultOptions, emptyRules, rulesAlone } from '../shareRules'
import { Button, EmptyState, IconButton, Input, Toast } from '../ui'
import ShareSorting from './ShareSorting'
import ShareItems, { sameList, ShareItemView, useTicks, type OpenItem, type ShareView } from './ShareItems'
import { choosesSomebody, HomePart, LivingPart, Part, SWITCHES, useCount, useRuleSentence, WhatPart, WhoPart } from './ShareParts'
import type { PersonFull, ShareAnswer, ShareBefore, ShareItem, ShareKind, ShareOptions, ShareProfile as Profile, ShareRules, ShareStay } from '../types'

const SAVE_DELAY = 400
const NEW_KINDS = ['images', 'documents', 'events'] as const
const total = (answers: Record<ShareAnswer, number>) => answers.go + answers.wait + answers.stay

interface Draft { name: string | null; rules: ShareRules; options: ShareOptions }

/** What the server says about an entry of "stays at home" it cannot follow. */
function lostEntry(error: unknown): { at: number; entry: ShareStay } | null {
  try {
    const { detail } = JSON.parse((error as Error).message)
    return typeof detail?.stay === 'number' ? { at: detail.stay, entry: detail.entry } : null
  } catch { return null }
}

export default function ShareProfile({ profile: given, persons, familyMap, newOptions, newName, onBack, onReview, onShowOnTree, sorting: startSorting = false }: {
  /** Nothing yet: a new one. */
  profile: Profile | null
  persons: PersonFull[]
  familyMap: ReturnType<typeof useFamilyContext>
  /** What a new profile starts with where that differs from an archive. */
  newOptions?: Partial<ShareOptions>
  /** What a new one is called until it has a name; otherwise it is named after its first rule. */
  newName?: string
  /** Open on what waits. */
  sorting?: boolean
  onBack: () => void
  onReview: (profile: Profile) => void
  onShowOnTree?: (ids: number[], label: string) => void
}) {
  const t = useT()
  const qc = useQueryClient()
  const locale = useDateLocale()
  const count = useCount()
  const sentence = useRuleSentence(persons)

  const [profile, setProfile] = useState(given)
  const [draft, setDraft] = useState<Draft>(() => given
    ? { name: given.name, rules: rulesAlone(given.rules), options: { ...defaultOptions(), ...given.options } }
    : { name: null, rules: emptyRules(), options: { ...defaultOptions(), ...newOptions } })
  const [part, setPart] = useState<'who' | 'living' | 'what' | 'home' | null>(given ? null : 'who')
  const [view, setView] = useState<ShareView>({ kind: 'images', answer: 'go' })
  const [open, setOpen] = useState<OpenItem | null>(null)
  const ticks = useTicks(profile, view)
  const [sorting, setSorting] = useState(startSorting && !!given)
  const [right, setRight] = useState(false)           // on a narrow window: which of the two sides
  const [state, setState] = useState<'saved' | 'saving' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ text: string; before: ShareBefore; warn: boolean } | null>(null)
  const [deleting, setDeleting] = useState(false)

  // ── saving ──────────────────────────────────────────────────────────────────

  const autoName = () => {
    const first = draft.rules.include?.find(r => choosesSomebody({ include: [r] }))
    return first ? sentence(first) : newName ?? t('share.untitled')
  }
  const latest = useRef({ profile, draft, name: '' })
  latest.current = { profile: latest.current.profile, draft, name: draft.name?.trim() || autoName() }
  const dirty = useRef(false)
  const gone = useRef(false)
  const timer = useRef(0)
  const queue = useRef<Promise<unknown>>(Promise.resolve())

  function took(p: Profile) {
    latest.current.profile = p
    setProfile(p)
    qc.invalidateQueries({ queryKey: ['share-profiles'] })
  }
  /** One request after the other, so that the last word is also the last one stored. */
  function inTurn(work: () => Promise<Profile | void>): Promise<boolean> {
    const mine = queue.current.then(async () => {
      if (gone.current) return false
      setState('saving')
      try {
        const p = await work()
        if (p) took(p)
        setError(null)
        setState(p ? 'saved' : null)        // a new one that chooses nobody yet is not stored
        return true
      } catch (e) {
        setError(String((e as Error).message ?? e))
        setState(null)
        return false
      }
    })
    queue.current = mine
    return mine
  }
  function flush(): Promise<boolean> {
    window.clearTimeout(timer.current)
    if (!dirty.current) return queue.current.then(() => !dirty.current)
    return inTurn(async () => {
      const { profile, draft, name } = latest.current
      if (!dirty.current || !profile && !choosesSomebody(draft.rules)) return
      const body = { name, rules: draft.rules, options: draft.options }
      dirty.current = false
      try {
        return profile ? await api.share.update(profile.id, body) : await api.share.create(body)
      } catch (e) {
        dirty.current = true
        throw e
      }
    })
  }
  function edit(change: (draft: Draft) => Draft) {
    setDraft(change)
    dirty.current = true
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(flush, SAVE_DELAY)
  }
  const flushNow = useRef(flush)
  flushNow.current = flush
  // Closing the window right after a change must not lose it.
  useEffect(() => () => { void flushNow.current() }, [])

  const onRules = (change: (r: ShareRules) => ShareRules) => edit(d => ({ ...d, rules: change(d.rules) }))
  const onOptions = (change: (o: ShareOptions) => ShareOptions) => edit(d => ({ ...d, options: change(d.options) }))

  /** A word on single objects. It is stored apart from the rules, and can be taken back. False: not saved. */
  async function decide(kind: ShareKind, ids: number[], answer: ShareItem['set']) {
    if (!await flush()) return false
    return inTurn(async () => {
      const r = await api.share.decide(latest.current.profile!.id, { kind, ids, answer })
      const home = Object.values(r.still_home).reduce((a, b) => a + b, 0)
      const what = count(kind, ids.length)
      // Nothing that is still at home after "always" is held back by a named event or folder.
      const why = Object.keys(r.still_home).map(reason => t(`share.why.${reason}`)).join('; ')
      const text = answer === 'never' ? t('share.done.never', { what }) : answer === 'rules' ? t('share.done.rules', { what })
        : home ? t(home === ids.length ? 'share.done.none' : 'share.done.some', { what: count(kind, ids.length - home), n: home, why }) : t('share.done.always', { what })
      setDone({ text, before: r.before, warn: answer === 'always' && home > 0 })
      return r.profile
    })
  }
  const undo = (before: ShareBefore) => { setDone(null); void inTurn(() => api.share.restore(latest.current.profile!.id, before)) }

  async function remove() {
    window.clearTimeout(timer.current)
    dirty.current = false
    const ok = await inTurn(async () => { await api.share.delete(latest.current.profile!.id) })
    if (!ok) return
    gone.current = true
    qc.invalidateQueries({ queryKey: ['share-profiles'] })
    onBack()
  }
  async function review() {
    if (await flush() && latest.current.profile) onReview(latest.current.profile)
  }

  // ── what follows from it ────────────────────────────────────────────────────

  const { data: preview, error: failed, isFetching } = useQuery({
    queryKey: ['share-preview', profile?.id, profile?.updated_at],
    queryFn: () => api.share.preview(profile!.rules, profile!.options, profile!.id),
    enabled: !!profile, placeholderData: keepPreviousData, retry: false, staleTime: 0,
  })
  const lost = lostEntry(failed)
  const counts = preview?.counts
  const waiting = preview ? preview.waiting.images + preview.waiting.documents : 0
  const nobody = !!counts && !counts.persons
  const busy = state === 'saving'

  const props = { rules: draft.rules, options: draft.options, onRules, onOptions, persons, familyMap, preview }
  const toggle = (which: NonNullable<typeof part>) => setPart(p => p === which ? null : which)
  // Ticks belong to one kind, one pile and one reason: the buttons under them mean something else in the next.
  const show = (to: ShareView) => { if (!sameList(to, view)) ticks.clear(); setView(to) }
  const look = (to: ShareView) => { show(to); setRight(true) }

  const include = (draft.rules.include ?? []).filter(r => choosesSomebody({ include: [r] }))
  const who = include.length === 0 ? t('share.who.empty') : [
    sentence(include[0]), include.length > 1 && t('share.more', { n: include.length - 1 }), draft.rules.closure?.spouses !== false && t('share.who.spouses'),
  ].filter(Boolean).join(', ')
  const on = SWITCHES.filter(s => draft.options[s.key] !== false).map(s => t(s.label))
  const left = [...preview?.at_home.events.map(e => e.label) ?? [], ...draft.rules.stay ?? []].length
  const newlyHome = draft.options.events_take_photos === 'new' ? preview?.newly_home.length ?? 0 : 0
  const { singles } = preview?.at_home ?? {}
  const something = left > 0 || !!singles && singles.images + singles.documents + singles.notes > 0

  if (sorting && profile) return (
    <Frame note={null}>
      <ShareSorting profile={profile} onClose={p => {
        // The sorting stores standing answers. The draft must have them, or the next change would drop them.
        if (p) { took(p); setDraft(d => ({ ...d, rules: { ...d.rules, stay: p.rules.stay, ask: p.rules.ask } })) }
        setSorting(false)
      }} />
    </Frame>
  )

  return (
    <Frame note={done && <Done text={done.text} warn={done.warn} onUndo={() => undo(done.before)} onDismiss={() => setDone(null)} />}>
      {/* It stays where it is under the large view, with what was typed, loaded, ticked and scrolled. */}
      <div className={`flex h-full min-h-0 ${open ? 'invisible' : ''}`} inert={!!open}>
        <div className={`${right ? 'hidden @4xl:flex' : 'flex'} w-full min-h-0 flex-col @4xl:w-104 @4xl:shrink-0 @4xl:border-r border-line`}>
          <header className="shrink-0 flex flex-col gap-2 border-b border-line px-5 pt-3 pb-4">
            <div className="-ml-3 flex items-center">
              <Button size="md" variant="quiet" icon="chevron-left" onClick={onBack}>{t('share.profiles')}</Button>
              <span role="status" className="ml-auto text-sm text-soft">{state && t(state === 'saving' ? 'common.saving' : 'share.saved')}</span>
              {profile && <IconButton size="md" icon="trash" label={t('share.delete')} className="ml-1" onClick={() => setDeleting(true)} />}
            </div>
            {deleting ? (
              <div role="alertdialog" aria-label={t('share.delete')} className="flex flex-wrap items-center gap-2">
                <span className="flex-1 text-sm text-ink">{t('share.deleteSure')}</span>
                <Button size="md" autoFocus onClick={() => setDeleting(false)}>{t('common.cancel')}</Button>
                <Button size="md" variant="danger" onClick={remove}>{t('common.delete')}</Button>
              </div>
            ) : (
              <Input aria-label={t('share.name')} value={draft.name ?? (profile ? profile.name : '')} placeholder={autoName()} className="h-10! text-base! font-semibold"
                onChange={e => edit(d => ({ ...d, name: e.target.value }))} />
            )}
          </header>
          <div className="flex-1 min-h-0 overflow-y-auto">
            {error && (
              <p role="alert" className="flex items-center gap-3 border-b border-line px-5 py-3 text-sm text-red-300">
                <span className="flex-1">{t('share.notSaved')}</span><Button size="md" onClick={() => { dirty.current = true; void flush() }}>{t('review.retry')}</Button>
              </p>
            )}
            {lost && (
              <p role="alert" className="flex items-center gap-3 border-b border-line px-5 py-3 text-sm text-red-300">
                <span className="flex-1">{t('share.lost', { what: t(`share.kind.${lost.entry?.by ?? 'unknown'}`) })}</span>
                <Button size="md" onClick={() => onRules(r => ({ ...r, stay: r.stay?.filter((_, i) => i !== lost.at) }))}>{t('share.lostRemove')}</Button>
              </p>
            )}
            {failed && !lost && <p role="alert" className="border-b border-line px-5 py-3 text-sm text-red-300">{t('share.failed')}</p>}
            {preview?.new && NEW_KINDS.some(k => total(preview.new![k]) > 0) && (
              <section className="flex flex-col gap-2 border-b border-line px-5 py-4">
                <h3 className="text-sm font-semibold text-ink">{t('share.new')}</h3>
                {NEW_KINDS.filter(k => total(preview.new![k]) > 0).map(k => (
                  <div key={k} role="group" aria-label={count(k, total(preview.new![k]))} className="flex flex-wrap items-center gap-2 text-sm text-ink">
                    <span className="mr-auto tabular-nums">{count(k, total(preview.new![k]))}</span>
                    {(['go', 'wait', 'stay'] as const).filter(a => preview.new![k][a] > 0).map(a => (
                      <Button key={a} size="md" onClick={() => look({ kind: k, answer: a, because: { ask: 'new', name: t('share.new') } })}>
                        {t(`share.pile.${a}`)}: {preview.new![k][a].toLocaleString(locale)}
                      </Button>
                    ))}
                  </div>
                ))}
              </section>
            )}
            <Part title={t('share.who')} count={counts?.persons} summary={nobody ? <span className="text-amber-300">{t('share.selectsNobody')}</span> : who} open={part === 'who'} onToggle={() => toggle('who')}>
              <WhoPart {...props} profile={profile} onDecide={decide}
                onShowOnTree={onShowOnTree && (() => { void flush(); onShowOnTree(preview!.person_ids, latest.current.name) })} />
            </Part>
            <Part title={t('share.livingShort')} count={preview?.living} summary={t(`share.living.${draft.options.living_policy ?? 'redact'}.about`)} open={part === 'living'} onToggle={() => toggle('living')}>
              <LivingPart {...props} />
            </Part>
            <Part title={t('share.what')} count={counts && counts.images + counts.documents + counts.events + counts.notes}
              summary={on.length ? on.join(', ') : t('share.what.nothing')} open={part === 'what'} onToggle={() => toggle('what')}>
              <WhatPart {...props} />
            </Part>
            {profile && (
              <Part title={t('share.home')} count={preview?.at_home.images} open={part === 'home'} onToggle={() => toggle('home')}
                summary={left > 0 ? t('share.home.some', { n: left }) : t(something ? 'share.home.singles' : 'share.home.nothing')}>
                {newlyHome > 0 && (
                  <div className="flex flex-col gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-ink">
                    <p>{t('review.newlyHome', { n: newlyHome })}</p>
                    <div className="flex gap-2">
                      <Button size="md" onClick={() => look({ kind: 'images', answer: 'stay', because: { ask: 'reason:event', name: t('share.withEvents') } })}>{t('share.look')}</Button>
                      <Button size="md" onClick={() => onOptions(({ events_take_photos: _, ...rest }) => rest)}>{t('review.allRight')}</Button>
                    </div>
                  </div>
                )}
                <HomePart {...props} profile={profile} onDecide={decide} onLook={look} />
              </Part>
            )}
            {waiting > 0 && (
              <Part warm title={t('share.waiting')} count={waiting} summary={t('share.waiting.about')}
                onToggle={async () => { if (await flush()) setSorting(true) }} />
            )}
          </div>
          <footer className="shrink-0 flex gap-2 border-t border-line px-5 py-4">
            {profile && <Button size="md" className="h-11! flex-1 @4xl:hidden" onClick={() => setRight(true)}>{t('share.whatGoes')} ({(counts?.images ?? 0).toLocaleString(locale)})</Button>}
            <Button size="md" variant="primary" className="h-11! flex-1" onClick={review} disabled={!profile || !counts?.persons || !!failed || isFetching && !preview}>{t('hubTab.lookThrough')}</Button>
          </footer>
        </div>
        <div className={`${right ? 'flex' : 'hidden @4xl:flex'} min-w-0 flex-1 flex-col bg-page`}>
          <Button size="md" variant="quiet" icon="chevron-left" className="mt-2 ml-2 self-start @4xl:hidden" onClick={() => setRight(false)}>{t('common.back')}</Button>
          <div className="min-h-0 flex-1">
            {profile
              ? <ShareItems profile={profile} persons={persons} familyMap={familyMap} view={view} onView={show} ticks={ticks} open={open} onOpen={o => { setDone(null); setOpen(o) }} onDecide={decide} busy={busy} />
              : <EmptyState icon="people" title={t('share.who.empty')} hint={t('share.who.emptyHint')} className="h-full" />}
          </div>
        </div>
      </div>
      {open && profile && (
        <div className="absolute inset-0">
          <ShareItemView profile={profile} persons={persons} familyMap={familyMap} open={open} answer={view.answer} ticks={ticks} onOpen={setOpen} onClose={() => setOpen(null)}
            busy={busy} onSet={answer => decide(open.kind, [open.item.id], answer)} />
        </div>
      )}
    </Frame>
  )
}

const Frame = ({ note, children }: { note: React.ReactNode; children: React.ReactNode }) => (
  <div className="@container relative h-full min-h-0">
    {children}
    <div className="pointer-events-none absolute inset-x-0 bottom-20 z-20 flex justify-center px-4">{note}</div>
  </div>
)

function Done({ text, warn, onUndo, onDismiss }: { text: string; warn: boolean; onUndo: () => void; onDismiss: () => void }) {
  const t = useT()
  return <Toast key={text} tone={warn ? 'neutral' : 'success'} duration={8000} onDismiss={onDismiss} action={<Button size="md" onClick={onUndo}>{t('review.undo')}</Button>}>{text}</Toast>
}
