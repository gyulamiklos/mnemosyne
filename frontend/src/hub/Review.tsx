/** What waits for the administrator, and one proposal with everything there is to decide about it. */
import { useMemo, useState, type ReactNode } from 'react'
import { useT } from '../SettingsContext'
import { Button, EmptyState, Icon, Skeleton, Tag, type Tone } from '../ui'
import { api, ApiError } from './api'
import { Back, Column, Foot, Head, Part, SECONDARY } from './bits'
import { ChangeItem, Decide, Subject, useWords } from './change'
import { useChoices, useDecided, useDoing, useKept, useProposal, useWaiting } from './data'
import { useWide } from './frame'
import { Portrait, useAgo } from './people'
import { href, navigate, stays, useOverlay, useRoute } from './route'
import { SentOne } from './Sent'
import { Sheet } from './Sheet'
import { Problem, say } from './states'
import type { Choice, OneProposal, Proposal, ProposalState, Said, Sent, Waiting } from './types'

export const TONE: Record<ProposalState, Tone> = { submitted: 'accent', accepted: 'success', 'partly accepted': 'neutral', returned: 'neutral', rejected: 'danger' }
export const stateKey = (s: ProposalState) => `hub.state.${s === 'partly accepted' ? 'partly' : s}`
export const secondsOf = (at: string | null) => at ? Date.parse(at) / 1000 : 0
/** `one` for a single one: Hungarian has no plural after a number, English has. */
export const counted = (t: ReturnType<typeof useT>, key: string, n: number) => t(n === 1 ? `${key}One` : key, { n })

/** Everything one person has sent is one row, however many photos that is, and so is what all guests of a
 *  gathering have sent. Decided ones belong together by their decision. */
export const togetherOf = (s: Sent) => { const from = s.gathering ? `gathering/${s.gathering.id}` : `from/${s.author}`; return s.status === 'new' ? from : `${from}/${s.status}/${s.decided_at}` }
export const titleOf = (some: Sent[]) => some[0].gathering?.name ?? some[0].author
export function gather(items: Waiting[]): (Proposal | Sent[])[] {
  const out: (Proposal | Sent[])[] = [], by = new Map<string, Sent[]>()
  for (const i of items) {
    if (i.what === 'proposal') { out.push(i); continue }
    const some = by.get(togetherOf(i))
    if (some) some.push(i); else { const made = [i]; by.set(togetherOf(i), made); out.push(made) }
  }
  return out
}
export function useSentWords() {
  const t = useT()
  return (some: Sent[]) => [
    ...(['photo', 'identify', 'story', 'correction', 'relative'] as const).flatMap(kind => { const n = some.filter(s => s.kind === kind).length; return n ? [counted(t, `hub.sent.${kind}`, n)] : [] }),
    ...some[0].gathering ? [counted(t, 'hub.sent.guests', new Set(some.map(s => s.author)).size)] : [],
  ].join(', ')
}

export const LoadingRows = () => <div role="status" className="space-y-0.5 overflow-hidden rounded-xl"><span className="sr-only">{useT()('hub.loading')}</span>{[0, 1, 2].map(i => <div key={i} className="flex gap-4 bg-sheet p-4"><Skeleton className="size-16" /><div className="flex-1 space-y-2 pt-1"><Skeleton className="h-4 w-2/5" /><Skeleton className="h-3.5 w-1/4" /></div></div>)}</div>
export const LIST = 'space-y-0.5 overflow-hidden rounded-xl'

function Face({ proposal: { author }, className }: { proposal: Proposal; className: string }) {
  const portrait = author.person?.portrait
  return <Portrait project={portrait?.project ?? ''} face={portrait?.number ?? null} name={author.person ?? { name: author.name }} className={className} />
}

export function ReviewList() {
  const t = useT(), ago = useAgo(), sentWords = useSentWords()
  const waiting = useWaiting(), decided = useDecided()
  const row = (one: Proposal | Sent[]) => {
    const isSent = Array.isArray(one), id = isSent ? one[0].id : one.id, name = isSent ? titleOf(one) : one.author.name
    const about = isSent ? sentWords(one) : counted(t, 'hub.review.n', one.count ?? 0), at = isSent ? one[0].decided_at ?? one[0].sent_at : one.decided_at ?? one.submitted_at
    const state: ProposalState | null = isSent ? one[0].status === 'new' ? null : one[0].status : one.state === 'submitted' ? null : one.state
    const words = isSent ? null : one.message, conflicts = !isSent && one.conflicts
    return (
      <li key={id}><a href={href('review', isSent ? SENT + id : id)} data-proposal={id} className="flex items-start gap-4 bg-sheet p-4 transition-colors hover:bg-raised focus-visible:-outline-offset-2!">
        {isSent ? one[0].gathering ? <span aria-hidden="true" className="person-face grid size-12 shrink-0 place-items-center rounded-md bg-raised text-soft"><Icon name="calendar" className="size-6" /></span> : <Portrait project="" face={null} name={{ name }} /> : <Face proposal={one} className="size-16" />}
        <span className="min-w-0 flex-1">
          <span className="block font-semibold [overflow-wrap:anywhere]">{name}</span>
          <span className="block text-sm text-soft">{!isSent && one.state === 'returned' ? ago(secondsOf(at)) : `${about}, ${ago(secondsOf(at))}`}</span>
          {words && <span data-excerpt className="mt-1.5 line-clamp-2 [overflow-wrap:anywhere]">{words}</span>}
          {(state || !!conflicts) && <span className="mt-2 flex gap-2">{state && <Tag tone={TONE[state]}>{t(stateKey(state))}</Tag>}{!!conflicts && <Tag tone="warning" icon="warning">{counted(t, 'hub.review.conflicts', conflicts)}</Tag>}</span>}
        </span>
        <Icon name="chevron-right" className="mt-1 size-4 shrink-0 text-soft" />
      </a></li>
    )
  }
  const open = waiting.data && gather(waiting.data.items), done = decided.data && gather(decided.data.pages.flatMap(p => p.items))
  return (
    <>
      <Head column="list" title={t('hub.nav.review')} />
      <Column width="list" className="pb-8">
        {open ? open.length ? <Part title={t('hub.review.waiting')}><ul className={LIST}>{open.map(row)}</ul></Part> : <EmptyState icon="check" title={t('hub.review.none')} hint={t('hub.review.noneHint')} action={<a href={href('history')} className={SECONDARY}><Icon name="refresh" />{t('hub.history.title')}</a>} />
          : waiting.error ? <Problem error={waiting.error} retry={() => waiting.refetch()} /> : <LoadingRows />}
        {!!open?.length && <a href={href('history')} className="mt-8 flex min-h-16 items-center gap-3.5 rounded-xl bg-sheet px-4 py-3 transition-colors hover:bg-raised"><Icon name="refresh" className="size-5 text-link" /><span className="min-w-0 flex-1"><span className="block font-medium">{t('hub.history.title')}</span><span className="block text-sm text-soft">{t('hub.history.about')}</span></span><Icon name="chevron-right" className="size-4 text-soft" /></a>}
        {!!done?.length && <Part title={t('hub.review.done')}><ul className={LIST}>{done.map(row)}</ul>
          {decided.hasNextPage && <Button size="md" className="mt-3" busy={decided.isFetchingNextPage} onClick={() => decided.fetchNextPage()}>{t('hub.more')}</Button>}</Part>}
      </Column>
    </>
  )
}

/** A proposal of an editor, or with `sent-` before the id what somebody with a link has sent. */
export function ReviewOne() {
  const id = useRoute().id!
  return id.startsWith(SENT) ? <SentPage id={id.slice(SENT.length)} /> : <ProposalPage key={id} id={id} />
}
const SENT = 'sent-'
function SentPage({ id }: { id: string }) {
  const t = useT(), waiting = useWaiting(), decided = useDecided()
  const all = [waiting.data?.items ?? [], decided.data?.pages.flatMap(p => p.items) ?? []].map(some => some.filter((i): i is Sent => i.what === 'contribution'))
  const list = all.find(some => some.some(i => i.id === id)), one = list?.find(i => i.id === id)
  if (one) return <SentOne key={togetherOf(one)} some={list!.filter(i => togetherOf(i) === togetherOf(one))} all={list!} live={waiting.data?.live} />
  const error = waiting.error ?? decided.error
  return <Frame title={t('hub.nav.review')}>{waiting.isFetching || decided.isFetching ? <LoadingRows /> : <NotThere error={error ?? new ApiError(404)} retry={() => { void waiting.refetch(); void decided.refetch() }} />}</Frame>
}

/** One thing out of the list of the review. */
export function Frame({ title, about, children }: { title: string; about?: ReactNode; children: ReactNode }) {
  const top = useT()('hub.nav.review')
  return <><Head column="list" title={title} about={about} up={title === top ? undefined : { to: href('review'), label: top }} /><Column width="list" className="pb-8">{children}</Column></>
}
export function NotThere({ error, retry }: { error: unknown; retry: () => void }) {
  const t = useT()
  return error instanceof ApiError && error.status === 404 ? <EmptyState icon="check" title={t('hub.review.notThere')} hint={t('hub.review.notThereHint')} action={<a className={SECONDARY} href={href('review')}>{t('hub.nav.review')}</a>} /> : <Problem error={error} retry={retry} />
}

// ── One proposal ─────────────────────────────────────────────────────────────────

const isNo = (c: Choice | undefined) => c === 'refuse' || c === 'live'
/** What stands for each change once those are refused that cannot be without a refused one. */
export function settle(items: Said[], choices: Record<string, Choice>) {
  const by = new Map(items.map(i => [i.id, i])), blockers = new Map<string, Said | null>()
  const blocker = (i: Said): Said | null => {
    if (blockers.has(i.id)) return blockers.get(i.id)!
    blockers.set(i.id, null)
    const found = i.needs.map(n => by.get(n)).find(n => n && (isNo(choices[n.id]) || blocker(n))) ?? null
    blockers.set(i.id, found)
    return found
  }
  const all: Record<string, Choice> = {}
  for (const i of items) { const choice = blocker(i) ? i.conflict ? 'live' : 'refuse' : choices[i.id]; if (choice) all[i.id] = choice }
  const taken = items.filter(i => all[i.id] && !isNo(all[i.id]))
  return { all, blocker, left: items.filter(i => !all[i.id]), taken, kept: items.filter(i => isNo(all[i.id])) }
}

/** To the first change that is not decided yet: with a mouse, a finger or the keyboard one goes on there. */
function toOpen() {
  const next = document.querySelector<HTMLElement>('[data-open] button')
  next?.focus({ preventScroll: true })
  next?.closest('[data-change]')?.scrollIntoView({ block: 'center' })
}

/** Closing goes through the browser's history, and then the sheet gives the focus back: this comes after both. */
function onceClosed(then: () => void, tries = 30) {
  setTimeout(() => { if (tries && document.querySelector('[role=dialog]')) onceClosed(then, tries - 1); else then() }, 30)
}

function ProposalPage({ id }: { id: string }) {
  const t = useT(), ago = useAgo(), wide = useWide()
  const one = useProposal(id), proposal = one.data, { choices, why, choose } = useChoices(id), message = useOverlay('message')
  const { blocker, left } = useMemo(() => settle(proposal?.items ?? [], choices), [proposal, choices])
  if (!proposal) return <Frame title={t('hub.nav.review')}>{one.error ? <NotThere error={one.error} retry={() => one.refetch()} /> : <LoadingRows />}</Frame>
  const open = proposal.state === 'submitted', by = new Map(proposal.items.map(i => [i.id, i])), name = proposal.author.name
  const rest = left.filter(i => !i.conflict)
  const some = (items: Said[], choice: Choice | null) => choose(Object.fromEntries(items.map(i => [i.id, choice])))
  const acceptRest = () => { if (rest.some(i => i.action === 'deleted')) message.open('rest'); else some(rest, 'accept') }
  const state = <div className="min-w-0 flex-1 text-soft tabular-nums" aria-live="polite">{why.page && <p className="py-1 text-ink">{why.page}</p>}
    {left.length ? <button type="button" onClick={toOpen} title={t('hub.review.toOpen')} className="min-h-control text-left underline decoration-line underline-offset-4 hover:text-ink">{counted(t, 'hub.review.left', left.length)}</button> : <span>{t('hub.review.ready')}</span>}</div>
  const no = <Button size="md" variant="quiet" onClick={() => message.open('back')}>{t('hub.review.sendBack')}</Button>
  const yes = <>
    {rest.length > 0 && <Button size="md" className="flex-1 wide:flex-none" onClick={acceptRest}>{t(rest.length === proposal.items.length ? 'hub.review.acceptAll' : 'hub.review.acceptRest')}</Button>}
    <Button size="md" variant="primary" className="flex-1 wide:flex-none" disabled={left.length > 0} onClick={() => message.open('finish')}>{t('hub.review.finish')}</Button>
  </>
  const about = [proposal.state === 'returned' ? null : counted(t, 'hub.review.n', proposal.items.length), ago(secondsOf(proposal.decided_at && !open ? proposal.decided_at : proposal.submitted_at))].filter(Boolean).join(', ')
  return (
    <>
      <Frame title={name} about={about}>
        {!open && <p className="mb-6"><Tag tone={TONE[proposal.state]}>{t(stateKey(proposal.state))}</Tag></p>}
        {proposal.message && <div className="mb-8 flex gap-4"><Face proposal={proposal} className="size-14" /><blockquote className="min-w-0 max-w-[60ch] self-center whitespace-pre-line [overflow-wrap:anywhere]">{proposal.message}</blockquote></div>}
        {/* Not theirs: what an administrator has told them. */}
        {proposal.answer && <p className="mb-8 max-w-[62ch] whitespace-pre-line [overflow-wrap:anywhere]"><span className="text-soft">{t(open ? 'hub.review.toldBefore' : 'hub.review.toldThem')}</span> {proposal.answer}</p>}
        {proposal.state === 'returned' && <p className="text-soft">{t('hub.review.withThem', { name })}</p>}
        <Groups told={proposal} heading={(items: Said[]) => {
          const mine = items.filter(i => !i.conflict && !blocker(i)), undecided = mine.filter(i => !choices[i.id])
          return open && mine.length > 1 && <div className="buttons mt-1 wide:mt-2">
            <Button size="sm" className="scroll-my-28" disabled={!undecided.length && mine.every(i => choices[i.id] === 'accept')} onClick={() => some(mine, 'accept')}>{t('hub.review.acceptGroup')}</Button>
            <Button size="sm" className="scroll-my-28" disabled={mine.every(i => choices[i.id] === 'refuse')} onClick={() => some(mine, 'refuse')}>{t('hub.review.refuseGroup')}</Button></div>
        }} item={(i, key) => {
          const need = open ? blocker(i) : null
          return <ChangeItem key={i.id} said={i} about={key} people={proposal.people} author={name} blockedBy={need && (by.get(need.id) ?? null)} why={why[i.id]}>
            {open && !need && <Decide said={i} choice={choices[i.id]} choose={c => choose({ [i.id]: c })} />}
          </ChangeItem>
        }} />
      </Frame>
      {open ? wide ? <Foot column="list" className="flex items-center gap-2">{state}{no}{yes}</Foot>
        : <Foot><div className="flex items-center gap-3 pb-1"><Back to={href('review')} />{state}{no}</div><div className="buttons">{yes}</div></Foot>
        : !wide && <Foot className="flex"><Back to={href('review')} /></Foot>}
    </>
  )
}

/** The changes under whom or what they are about: at the side on a computer, above on a phone. */
export function Groups({ told, heading, item }: { told: Pick<OneProposal, 'items' | 'people' | 'groups'>; heading?: (items: Said[]) => ReactNode; item: (said: Said, key: string) => ReactNode }) {
  const by = new Map(told.items.map(i => [i.id, i]))
  return told.groups.map(g => {
    const items = g.items.map(i => by.get(i)).filter((i): i is Said => !!i)
    return (
      <section key={`${g.about.kind}/${g.about.key}`} data-group={g.about.key} className="mb-9 wide:grid wide:items-start wide:grid-cols-[clamp(13rem,20vw,17rem)_minmax(0,1fr)] wide:gap-6">
        <div className="mb-3 wide:mb-0"><Subject about={g.about} card={told.people[g.about.key]} />{heading?.(items)}</div>
        <ul className={LIST}>{items.map(i => item(i, g.about.key))}</ul>
      </section>
    )
  })
}

// ── What is asked before something happens ───────────────────────────────────────

export const AREA = 'w-full rounded-lg border border-edge bg-raised px-3 py-2 focus:outline-2 focus:-outline-offset-1 focus:outline-focus'
export function Words({ label, optional, value, onChange, error, autoFocus }: { label: string; optional?: boolean; value: string; onChange: (v: string) => void; error?: string | null; autoFocus?: boolean }) {
  const t = useT()
  return <label className="block"><span className="mb-1.5 block text-sm text-soft">{label}{optional ? ` (${t('hub.optional')})` : ''}</span><textarea data-autofocus={autoFocus || undefined} name="message" rows={4} maxLength={5000} aria-invalid={error ? true : undefined} value={value} onChange={e => onChange(e.target.value)} className={AREA} />{error && <span role="alert" className="mt-1 block text-red-300">{error}</span>}</label>
}
export function useWrong() {
  const t = useT()
  return (e: ApiError) => t(e.status === 0 ? 'hub.offline' : e.status === 409 ? 'hub.review.changedMeanwhile' : e.status === 404 ? 'hub.review.notThere' : 'hub.error')
}
export const REASONS = new Set(['needs', 'loop', 'with_self', 'twice', 'third_parent', 'placeholder', 'undecided'])

/** `finish` carries the decision out, `back` returns or rejects it, `rest` asks because something would be deleted. */
export function ProposalSheet({ id, what, onClose }: { id: string; what: string; onClose: () => void }) {
  const t = useT(), loaded = useProposal(id, false), [opened] = useState(loaded.data), one = opened ?? loaded.data, { choices, choose, explain, clear } = useChoices(id), { busy, run } = useDoing(), wrongWords = useWrong()
  const [text, setText] = useKept(['answer', id, what], ''), [rejects, setRejects] = useKept(['rejects', id], false), [wrong, setWrong] = useState<string | null>(null), [missing, setMissing] = useState(false)
  const empty = (words: string) => <Sheet title={t('hub.nav.review')} onClose={onClose}><p className="px-5 pb-8">{words}</p></Sheet>
  if (!one?.version || one.state !== 'submitted') return empty(t(one || loaded.error ? 'hub.review.notThere' : 'hub.loading'))
  const { version } = one, name = one.author.name, { all, left, taken, kept } = settle(one.items, choices), message = text.trim()
  const goes = (items: Said[]) => <Deleted items={items.filter(i => i.action === 'deleted')} />
  const forget = () => { setText(''); setRejects(false) }
  async function send(does: () => Promise<unknown>, done: string) {
    setWrong(null)
    const here = stays(), error = await run(does)
    if (!error) { clear(); forget(); say(done); if (here()) navigate(href('review'), { replace: true }); return }
    if (!here()) { say(wrongWords(error)); return }
    const open = error.about.open
    if (error.status === 409 && open?.some(o => REASONS.has(o.reason))) {
      explain(Object.fromEntries(open.map(o => [o.id, t(REASONS.has(o.reason) ? `hub.reason.${o.reason}` : 'hub.review.changedMeanwhile')])))
      say(t('hub.review.notTaken')); onClose()
      onceClosed(() => document.querySelector(`[data-change="${CSS.escape(open[0].id)}"]`)?.scrollIntoView({ block: 'center' }))
    } else if (error.status === 409) {
      // Something is another one now, so there may be more to decide before this can be asked again.
      explain({ page: wrongWords(error) }); onClose(); onceClosed(toOpen)
    } else setWrong(wrongWords(error))
  }
  const problem = wrong && <p role="alert" className="rounded-lg border border-danger px-3 py-2">{wrong}</p>
  const cancel = <Button size="md" onClick={() => { if (what !== 'rest') forget(); onClose() }}>{t('hub.cancel')}</Button>

  if (what === 'rest') {
    const rest = left.filter(i => !i.conflict)
    return (
      <Sheet title={t('hub.review.acceptRest')} onClose={onClose} footer={<>{cancel}<Button size="md" variant="primary" data-autofocus onClick={() => { choose(Object.fromEntries(rest.map(i => [i.id, 'accept' as const]))); onClose() }}>{t('hub.review.accept')}</Button></>}>
        <div className="space-y-4 px-5 pb-6"><p>{counted(t, 'hub.review.restSure', rest.length)}</p>{goes(rest)}</div>
      </Sheet>
    )
  }
  if (what === 'finish') return left.length ? empty(counted(t, 'hub.review.left', left.length)) : (
    <Sheet title={t('hub.review.finish')} onClose={onClose} footer={<>{cancel}<Button size="md" variant="primary" data-autofocus busy={busy} onClick={() => send(() => api.decide(id, version, all, message), taken.length ? counted(t, 'hub.review.applied', taken.length) : t('hub.review.appliedNone'))}>{t(taken.length ? 'hub.review.apply' : 'hub.review.rejectGo')}</Button></>}>
      <div className="space-y-4 px-5 pb-6">
        {problem}
        <div>{taken.length > 0 && <p>{counted(t, 'hub.review.goesIn', taken.length)}</p>}{kept.length > 0 && <p>{counted(t, 'hub.review.staysOut', kept.length)} <span className="text-soft">{t('hub.review.staysOutHint', { name })}</span></p>}</div>
        {goes(taken)}
        <Words label={t('hub.review.message', { name })} optional value={text} onChange={setText} />
      </div>
    </Sheet>
  )
  const go = () => {
    if (!rejects && !message) { setMissing(true); document.querySelector<HTMLElement>('[name="message"]')?.focus(); return }
    void send(() => rejects ? api.reject(id, version, message) : api.giveBack(id, version, message), t(rejects ? 'hub.review.appliedNone' : 'hub.review.returned', { name }))
  }
  const way = (to: boolean, title: string, hint: string) => (
    <label className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${rejects === to ? 'border-brand-500 bg-brand-500/10' : 'border-line'}`}>
      <input type="radio" name="way" data-autofocus={!to && rejects === to || undefined} checked={rejects === to} onChange={() => { setRejects(to); setMissing(false) }} className="mt-1 size-5 shrink-0 accent-brand-500" />
      <span><span className="block font-medium">{title}</span><span className="block text-sm text-soft">{hint}</span></span>
    </label>
  )
  return (
    <Sheet title={t('hub.review.sendBack')} onClose={onClose} footer={<>{cancel}<Button size="md" variant={rejects ? 'danger' : 'primary'} busy={busy} onClick={go}>{t(rejects ? 'hub.review.rejectGo' : 'hub.review.returnGo')}</Button></>}>
      <div className="space-y-4 px-5 pb-6">
        {problem}
        <fieldset className="space-y-2"><legend className="sr-only">{t('hub.review.sendBack')}</legend>{way(false, t('hub.review.return'), t('hub.review.returnHint', { name }))}{way(true, t('hub.review.reject'), t('hub.review.rejectHint'))}</fieldset>
        <Words label={t(rejects ? 'hub.review.message' : 'hub.review.returnText', { name })} optional={rejects} value={text} onChange={v => { setText(v); setMissing(false) }} error={missing ? t('hub.review.returnMissing') : null} />
      </div>
    </Sheet>
  )
}

/** Whoever and whatever is about to go, by name, with how much goes along. */
function Deleted({ items }: { items: Said[] }) {
  const t = useT()
  if (!items.length) return null
  return <div className="rounded-lg bg-raised p-3"><p className="flex items-center gap-2 font-medium"><Icon name="trash" className="size-4" />{t('hub.review.deletes')}</p><ul className="mt-1">{items.map(i => <DeletedLine key={i.id} said={i} />)}</ul></div>
}
function DeletedLine({ said }: { said: Said }) {
  const t = useT(), { nameOfRecord, kindName } = useWords()
  return <li className="[overflow-wrap:anywhere]">{kindName(said.record)}: {nameOfRecord(said.record)}{said.along.length > 0 && <span className="text-soft"> ({t('hub.change.withMore', { n: said.along.length })})</span>}</li>
}
