/** An editor's own changes: what they are, whether they wait or have come back, and what became of the earlier ones. */
import { useState } from 'react'
import { Button, EmptyState, Icon, Tag } from '../ui'
import { api } from './api'
import { Column, Foot, Head, Part, PRIMARY } from './bits'
import { ChangeItem, Decide, Subject, useWords } from './change'
import { useChoices, useDoing, useKept, useMe, useOwnDecided, useOwnT, useTold, useUndecided, useWork } from './data'
import { useWide } from './frame'
import { useAgo } from './people'
import { href, navigate, openOver, stays, useOverlay } from './route'
import { counted, Groups, LIST, REASONS, LoadingRows, secondsOf, settle, stateKey, TONE, useWrong, Words } from './Review'
import { sending } from './sending'
import { Sheet } from './Sheet'
import { Problem, say } from './states'
import type { Decided, Draft, Said, Told } from './types'

export function DraftPage() {
  const t = useOwnT(), ago = useAgo(), wide = useWide(), { role } = useMe(), { own: draft, upload } = useWork(), message = useOverlay('message')
  const told = useTold(!!draft), decided = useOwnDecided(), { busy, run } = useDoing(), wrongWords = useWrong()
  const data = draft ? told.data : undefined, items = data?.items ?? [], editable = !!draft && draft.state !== 'submitted'
  async function undo(said: Said) {
    if (said.undone_with?.length) { openOver('undo', said.id); return }
    const error = await run(() => api.undoChange(said.id))
    say(error ? wrongWords(error) : t('hub.draft.undone'))
    // The button is gone with its row: the keyboard goes on from the page.
    document.querySelector<HTMLElement>('main')?.focus({ preventScroll: true })
  }
  const submit = editable && !upload && items.length > 0 && <Button size="md" variant="primary" className="w-full wide:w-auto" onClick={() => message.open('submit')}>{t(draft.state === 'returned' ? 'hub.draft.again' : 'hub.draft.submit')}</Button>
  return (
    <>
      <Head column="list" title={t('hub.draft.title')} about={items.length ? counted(t, 'hub.review.n', items.length) : undefined}>{wide && submit}</Head>
      <Column width="list" className="pb-8">
        {draft?.state === 'returned' && <div data-state="returned" className="mb-7 rounded-xl bg-sheet p-4 wide:p-5"><p className="flex items-center gap-2 font-semibold"><Icon name="refresh" className="size-5 text-link" />{t('hub.start.returned')}</p>{draft.answer && <blockquote className="mt-2 max-w-[62ch] whitespace-pre-line [overflow-wrap:anywhere]">{draft.answer}</blockquote>}<p className="mt-2 text-soft">{t('hub.draft.returnedHint')}</p></div>}
        {draft?.state === 'submitted' && <div data-state="submitted" className="mb-7 rounded-xl bg-sheet p-4 wide:p-5"><p className="flex items-center gap-2 font-semibold"><Icon name="check" className="size-5 text-link" />{t('hub.start.submitted')}</p><p className="mt-1 text-soft">{t('hub.draft.waits', { ago: ago(secondsOf(draft.submitted_at ?? null)) })}</p>{draft.message && <blockquote className="mt-2 max-w-[62ch] whitespace-pre-line [overflow-wrap:anywhere]">{draft.message}</blockquote>}</div>}
        {upload && editable && <a href={href('settle')} className="mb-6 flex items-center gap-3 rounded-xl bg-sheet p-4 hover:bg-raised"><Icon name="upload" className="size-5 text-link" /><span className="min-w-0 flex-1"><span className="block font-medium">{t('hub.settle.title')}</span><span className="block text-soft">{t('hub.settle.first')}</span></span><Icon name="chevron-right" className="size-4 text-soft" /></a>}
        {draft?.state === 'draft' && items.length > 0 && <p className="mb-6 text-soft">{t('hub.start.draftHint')}</p>}
        {!!draft?.conflicts && <p className="mb-6 flex items-start gap-2 rounded-xl bg-sheet p-4"><Icon name="warning" className="mt-1 size-4 shrink-0" />{counted(t, 'hub.draft.conflicts', draft.conflicts)}</p>}
        {draft && !data ? told.error ? <Problem error={told.error} retry={() => told.refetch()} /> : <LoadingRows /> : !items.length && <EmptyState icon="edit" title={t('hub.draft.none')} hint={t('hub.draft.noneHint')} />}
        {data && <Groups told={data} heading={some => { const { record, action } = some[0] ?? {}, who = some.find(s => s.kind === 'persons')?.record ?? record
          const number = who?.kind === 'persons' ? who.number : null
          // An administrator edits the shared tree, where this number can be somebody else.
          return editable && role === 'editor' && number != null && action !== 'deleted' && <Button size="sm" icon="edit" className="mt-1 scroll-my-28" onClick={() => openOver('edit', number)}>{t('hub.person.edit')}</Button> }}
          item={(said, key) => <ChangeItem key={said.id} said={said} about={key} people={data.people}>{editable && <Button size="md" variant="quiet" icon="trash" data-undo className="mt-2 -ml-3.5 scroll-my-28 wide:mt-0 wide:ml-0" disabled={busy} onClick={() => undo(said)}>{t('hub.draft.undo')}</Button>}</ChangeItem>} />}
        {!!decided.data?.length && <Part title={t('hub.draft.earlier')}><ul className={LIST}>{decided.data.map(d => <Earlier key={d.id} one={d} />)}</ul></Part>}
      </Column>
      {!wide && submit && <Foot>{submit}</Foot>}
    </>
  )
}

/** Above every page while something waits in the draft: saving or sending is not yet publishing, and nobody noticed. */
export function DraftBar() {
  const t = useOwnT(), admin = useMe().role === 'administrator', { own } = useWork()
  if (!own?.count || own.state === 'submitted') return null
  const returned = own.state === 'returned'
  return (
    <div role="status" data-draft-bar={own.state} className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-sheet px-4 pt-[calc(0.5rem+var(--safe-top))] pb-2 wide:px-6">
      <a href={href('draft')} className="flex min-h-control min-w-36 flex-1 items-center gap-3 text-sm font-medium hover:underline"><Icon name={returned ? 'refresh' : 'edit'} className="size-5 shrink-0 text-link" />{returned && !admin ? t('hub.start.returned') : counted(t, admin ? 'hub.bar.left' : 'hub.bar.draft', own.count)}</a>
      <Button size="md" variant="primary" onClick={() => openOver('message', 'submit')}>{t(returned ? 'hub.draft.again' : 'hub.draft.submit')}</Button>
    </div>
  )
}

/** What was decided, and change by change what of it was taken. */
function Earlier({ one }: { one: Decided }) {
  const t = useOwnT(), ago = useAgo(), [open, setOpen] = useState(false)
  return (
    <li data-decided={one.id} className="bg-sheet p-4 wide:px-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><Tag tone={TONE[one.state]}>{t(stateKey(one.state))}</Tag><span className="min-w-0 flex-1 text-sm text-soft">{counted(t, 'hub.review.n', one.items.length)}, {ago(secondsOf(one.decided_at))}</span>
        <Button size="md" variant="quiet" iconEnd="chevron-down" aria-expanded={open} className="scroll-my-28" onClick={() => setOpen(!open)}>{t('hub.history.what')}</Button></div>
      {one.message && <p className="mt-1 [overflow-wrap:anywhere]">{one.message}</p>}
      {one.answer && <p className="mt-1 [overflow-wrap:anywhere]"><strong>{t('hub.review.answer')}:</strong> {one.answer}</p>}
      {open && <div className="mt-4 border-t border-line pt-4"><Groups told={one} item={(said, key) => <ChangeItem key={said.id} said={said} about={key} people={one.people} />} /></div>}
    </li>
  )
}

/** On to the review; or into the tree, where whoever is not reviewed says first what stays of what somebody else has changed too. */
export function SubmitSheet({ onClose }: { onClose: () => void }) {
  const t = useOwnT(), { role, publishes } = useMe(), admin = role === 'administrator', { own: draft, upload } = useWork(), { busy, run } = useDoing(), wrongWords = useWrong(), [text, setText] = useKept(['submit'], ''), [wrong, setWrong] = useState<string | null>(null)
  const asks = !!publishes && !!draft?.conflicts, undecided = useUndecided(asks), told = asks ? undecided.data : undefined, { choices, why, choose, explain, clear } = useChoices('own')
  const items = told?.items ?? [], { all, left } = settle(items, choices)
  if (!busy && (!draft || draft.state === 'submitted')) return <Sheet title={t('hub.draft.submit')} onClose={onClose}><p className="px-5 pb-8">{t(draft ? 'hub.start.submitted' : 'hub.draft.none')}</p></Sheet>
  if (!busy && upload) return <Sheet title={t('hub.draft.submit')} onClose={onClose}><div className="px-5 pb-6"><p>{t('hub.settle.first')}</p><a href={href('settle')} className={`mt-4 ${PRIMARY}`}>{t('hub.settle.title')}</a></div></Sheet>
  async function send() {
    setWrong(null)
    let after: Draft | null = null
    const here = stays(), error = await run(async () => { after = await api.submitDraft(publishes ? '' : text.trim(), publishes ? all : {}) })
    if (error) {
      const open = error.about.open?.filter(o => items.some(i => i.id === o.id)) ?? []
      explain(Object.fromEntries(open.map(o => [o.id, t(REASONS.has(o.reason) ? `hub.reason.${o.reason}` : 'hub.review.changedMeanwhile')])))
      setWrong(publishes && error.about.open && !open.length ? t('hub.draft.decide') : wrongWords(error))
      return
    }
    setText(''); clear(); sending.passedOn()
    // An administrator can have changed meanwhile whether this editor is reviewed.
    const live = !admin && (after as Draft | null)?.state !== 'submitted'
    if (live) onClose()             // on with what they were at
    else if (here()) navigate(href(admin ? 'review' : 'draft'), { replace: true })
    say(t(admin ? 'hub.draft.sentOwn' : live ? 'hub.draft.published' : 'hub.draft.sent'))
  }
  return (
    <Sheet title={t('hub.draft.submit')} onClose={onClose} footer={<><Button size="md" onClick={() => { setText(''); onClose() }}>{t('hub.cancel')}</Button><Button size="md" variant="primary" busy={busy} disabled={asks && (!told || left.length > 0)} onClick={send}>{t('hub.draft.submit')}</Button></>}>
      <div className="space-y-4 px-5 pb-6">
        {wrong && <p role="alert" className="rounded-lg border border-danger px-3 py-2">{wrong}</p>}
        <p>{t(admin ? 'hub.draft.submitOwn' : 'hub.draft.submitHint')}</p>
        {asks && (told ? <Undecided told={told} choices={choices} why={why} choose={choose} /> : undecided.error ? <Problem error={undecided.error} retry={() => undecided.refetch()} /> : <LoadingRows />)}
        {!publishes && <Words autoFocus optional label={t('hub.draft.message')} value={text} onChange={setText} />}
      </div>
    </Sheet>
  )
}

/** Under whom each is about, in one column: a sheet is narrow on a computer too. */
function Undecided({ told, choices, why, choose }: { told: Told } & Pick<ReturnType<typeof useChoices>, 'choices' | 'why' | 'choose'>) {
  const by = new Map(told.items.map(i => [i.id, i]))
  return told.groups.map(g => {
    const items = g.items.map(i => by.get(i)).filter((i): i is Said => !!i)
    return items.length > 0 && <section key={`${g.about.kind}/${g.about.key}`} data-undecided>
      <Subject about={g.about} card={told.people[g.about.key]} />
      <ul className={`mt-2 ${LIST}`}>{items.map(i => <ChangeItem key={i.id} said={i} about={g.about.key} people={told.people} why={why[i.id]}><Decide said={i} choice={choices[i.id]} choose={c => choose({ [i.id]: c })} /></ChangeItem>)}</ul>
    </section>
  })
}

/** Only where something else goes with it. */
export function UndoSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useOwnT(), told = useTold(true).data, { busy, run } = useDoing(), wrongWords = useWrong(), { kindName, nameOfRecord } = useWords(), [wrong, setWrong] = useState<string | null>(null)
  const [opened, setOpened] = useState<Said>(), said = opened ?? told?.items.find(i => i.id === id), along = told?.items.filter(i => said?.undone_with?.includes(i.id)) ?? []
  if (!said) return <Sheet title={t('hub.draft.undoSure')} onClose={onClose}><p className="px-5 pb-8">{t(told ? 'hub.draft.undone' : 'hub.loading')}</p></Sheet>
  async function go() {
    setOpened(said)
    const error = await run(() => api.undoChange(id))
    if (error) setWrong(wrongWords(error))
    else { onClose(); say(t('hub.draft.undone')) }
  }
  return (
    <Sheet title={t('hub.draft.undoSure')} onClose={onClose} footer={<><Button size="md" data-autofocus onClick={onClose}>{t('hub.cancel')}</Button><Button size="md" variant="danger" busy={busy} onClick={go}>{t('hub.draft.undo')}</Button></>}>
      <div className="space-y-4 px-5 pb-6">
        {wrong && <p role="alert" className="rounded-lg border border-danger px-3 py-2">{wrong}</p>}
        <p>{t('hub.draft.undoWith', { name: nameOfRecord(said.record) })}</p>
        <ul className="rounded-lg bg-raised p-3">{along.map(i => <li key={i.id} className="[overflow-wrap:anywhere]">{kindName(i.record)}: {nameOfRecord(i.record)}</li>)}</ul>
      </div>
    </Sheet>
  )
}
