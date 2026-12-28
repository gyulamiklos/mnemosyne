/** What has gone live, the latest first, and the way back to before any of it. */
import { useState } from 'react'
import { useDateLocale, useT } from '../SettingsContext'
import { Button, EmptyState, Icon } from '../ui'
import { api } from './api'
import { Back, Column, Foot, Head } from './bits'
import { useWide } from './frame'
import { useWords } from './change'
import { useDoing, useEntry, useHistory } from './data'
import { useNameOf } from './people'
import { href, openOver } from './route'
import { counted, LIST, LoadingRows, useSentWords, useWrong } from './Review'
import { Sheet } from './Sheet'
import { Problem, say } from './states'
import type { Entry, Said, Sent } from './types'

/** Nobody but themselves has decided about it. */
const isOwn = (e: Entry) => e.what === 'proposal' && e.proposed_by.length === 1 && e.proposed_by[0] === e.done_by

function useEntryWords() {
  const t = useT(), locale = useDateLocale()
  const day = (at: string) => new Date(at).toLocaleString(locale, { year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  return { day, title: (e: Entry) => t(e.direct ? 'hub.history.byHand' : isOwn(e) ? 'hub.history.published' : `hub.history.${e.what}`, { name: e.proposed_by.join(', '), date: e.back_to ? day(e.back_to.at) : '' }) }
}

export function History() {
  const t = useT(), wide = useWide(), all = useHistory(), entries = all.data?.pages.flatMap(p => p.items)
  return (
    <>
      <Head column="list" title={t('hub.history.title')} up={{ to: href('review'), label: t('hub.nav.review') }} />
      <Column width="list" className="pb-8">
        {entries ? entries.length ? <>
          <p className="mb-5 max-w-[62ch] text-soft">{t('hub.history.hint')}</p>
          <ol className={LIST}>{entries.map(e => <Line key={e.id} entry={e} />)}</ol>
          {all.hasNextPage && <Button size="md" className="mt-3" busy={all.isFetchingNextPage} onClick={() => all.fetchNextPage()}>{t('hub.more')}</Button>}
        </> : <EmptyState icon="refresh" title={t('hub.history.none')} hint={t('hub.history.noneHint')} /> : all.error ? <Problem error={all.error} retry={() => all.refetch()} /> : <LoadingRows />}
      </Column>
      {!wide && <Foot className="flex"><Back to={href('review')} /></Foot>}
    </>
  )
}

function Line({ entry: e }: { entry: Entry }) {
  const t = useT(), { day, title } = useEntryWords(), [open, setOpen] = useState(false), entry = useEntry(e.id, e.at, open)
  return (
    <li data-entry={e.id} className="bg-sheet p-4 wide:px-5">
      <div className="wide:flex wide:items-start wide:gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="font-medium [overflow-wrap:anywhere]">{title(e)}</h2>
          <p className="text-sm text-soft">{day(e.at)}</p>
          <p className="text-sm text-soft">{e.what === 'back' ? t('hub.history.doneBy', { name: e.done_by }) : [counted(t, 'hub.review.n', e.count), e.direct ? t('hub.history.oneDay') : isOwn(e) ? null : t('hub.history.acceptedBy', { name: e.done_by })].filter(Boolean).join(', ')}</p>
        </div>
        <div className="mt-2 buttons wide:mt-0">
          {e.count > 0 && <Button size="md" variant="quiet" aria-expanded={open} iconEnd="chevron-down" className="-ml-3.5 scroll-my-28 wide:ml-0" onClick={() => setOpen(!open)}>{t('hub.history.what')}</Button>}
          {e.can_go_back && <Button size="md" data-back className="scroll-my-28" onClick={() => openOver('restore', e.id)}>{t('hub.history.restore')}</Button>}
        </div>
      </div>
      {!e.can_go_back && <p className="mt-1 text-sm text-soft">{t('hub.history.tooOld')}</p>}
      {open && (entry.data ? <ul className="mt-3 space-y-2 border-t border-line pt-3">{entry.data.items.map(i => <li key={i.id} className="[overflow-wrap:anywhere]">{'what' in i || !('action' in i) ? <SentLine sent={i as Sent} /> : <ChangeLine said={i} />}</li>)}</ul>
        : entry.error ? <Problem error={entry.error} retry={() => entry.refetch()} /> : <p role="status" className="mt-3 text-soft">{t('hub.loading')}</p>)}
    </li>
  )
}

/** One line for a change that is over: whom it was about, what, and what has become of it. */
function ChangeLine({ said }: { said: Said }) {
  const t = useT(), { nameOfRecord, kindName, fieldName, value } = useWords()
  const now = typeof said.decision === 'object' ? said.decision.value : said.after
  const what = { new: 'hub.change.isNew', deleted: 'hub.change.isDeleted', restored: 'hub.change.isBack', changed: '' }[said.action]
  return (
    <>
      <span className="font-medium">{said.kind === 'persons' ? nameOfRecord(said.record) : `${kindName(said.record)}: ${nameOfRecord(said.record)}`}</span>
      {said.field ? <span className="block"><span className="text-soft">{fieldName(said.field)}: {value(said.field, said.live ?? said.before) ?? t('hub.change.empty')}</span><Icon name="chevron-right" className="mx-1 inline size-3.5 text-soft" /><span className="sr-only">{t('hub.change.became')} </span>{value(said.field, now) ?? t('hub.change.empty')}</span>
        : <span className="text-soft"> {t(what)}{said.along.length > 0 && `, ${t('hub.change.withMore', { n: said.along.length })}`}</span>}
    </>
  )
}
function SentLine({ sent }: { sent: Sent }) {
  const words = useSentWords(), nameOf = useNameOf(), { fieldName, value } = useWords(), { kind, payload, person } = sent
  const field = typeof payload.field === 'string' ? payload.field : ''
  return <><span className="font-medium">{words([sent])}</span>{person && <span>, {nameOf(person)}</span>}{kind === 'correction' && field !== 'other' && <span className="block text-soft">{fieldName(field)}: {value(field, sent.suggested_value ?? payload.value)}</span>}{typeof (payload.note ?? payload.text) === 'string' && <span className="block text-soft [overflow-wrap:anywhere]">{String(payload.note ?? payload.text)}</span>}</>
}

/** Asked first: everything that has come since goes with it. */
export function RestoreSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useT(), all = useHistory().data, { busy, run } = useDoing(), wrongWords = useWrong(), { day, title } = useEntryWords(), [wrong, setWrong] = useState<string | null>(null)
  const entries = all?.pages.flatMap(p => p.items) ?? [], at = entries.findIndex(e => e.id === id)
  // What is on the screen is what the question is about: with another tree the hub refuses.
  const [live] = useState(all?.pages[0].live)
  if (at < 0 || !live) return <Sheet title={t('hub.history.title')} onClose={onClose}><p className="px-5 pb-8 text-soft">{t(all ? 'hub.review.notThere' : 'hub.loading')}</p></Sheet>
  const undone = entries.slice(0, at + 1)
  async function go() {
    setWrong(null)
    const error = await run(() => api.goBackTo(id, live!))
    if (error) setWrong(wrongWords(error))
    else { onClose(); say(t('hub.history.isBack')) }
  }
  return (
    <Sheet title={t('hub.history.sure')} onClose={onClose} footer={<><Button size="md" data-autofocus onClick={onClose}>{t('hub.cancel')}</Button><Button size="md" variant="danger" busy={busy} onClick={go}>{t('hub.history.go')}</Button></>}>
      <div className="space-y-4 px-5 pb-6">
        {wrong && <p role="alert" className="rounded-lg border border-danger px-3 py-2">{wrong}</p>}
        <p>{t('hub.history.sureText', { date: day(entries[at].at) })}</p>
        <div className="rounded-lg bg-raised p-3"><p className="font-medium">{t('hub.history.undone')}</p><ul className="mt-1 space-y-1">{undone.slice(0, 6).map(e => <li key={e.id} className="[overflow-wrap:anywhere]">{title(e)} <span className="text-sm text-soft">{day(e.at)}</span></li>)}{undone.length > 6 && <li className="text-soft">{t('hub.news.more', { n: undone.length - 6 })}</li>}</ul></div>
        <p className="text-soft">{t('hub.history.drafts')}</p>
        <p className="text-soft">{t('hub.history.undo')}</p>
      </div>
    </Sheet>
  )
}
