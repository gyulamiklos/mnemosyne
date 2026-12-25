import { useState, type ReactNode } from 'react'
import { Button, EmptyState, Field, Icon, Tag } from '../../src/ui'
import type { Change, Proposal } from '../model/changes'
import type { Index } from '../model/family'
import { useAgo, useDraft, useFamily, useNameOf, useProposals, useReview, type ReviewGroup, type ReviewItem } from '../model/store'
import { useChangeText } from '../parts/changes'
import { lifeLine, useRelatives } from '../parts/people'
import { Portrait, thumbUrl } from '../parts/pictures'
import { Sheet } from '../../src/hub/Sheet'
import { href, navigate, useOverlay, useRoute } from '../../src/hub/route'
import { useText } from '../texts'
import { ListFace, Page, Section } from './bits'

const TONE = { submitted: 'accent', accepted: 'success', partly: 'warning', returned: 'warning', rejected: 'danger' } as const

export function useAuthor() {
  const { person } = useFamily(), nameOf = useNameOf()
  return (p: Proposal) => typeof p.by === 'string' ? p.by : nameOf(person.get(p.by))
}

export function ReviewList() {
  const t = useText(), ago = useAgo(), author = useAuthor()
  const { waiting, done } = useProposals()
  const row = (p: Proposal) => (
    <li key={p.id} className="border-b border-line"><a href={href('review', p.id)} data-proposal={p.id} className="flex items-center gap-3 py-3 hover:bg-veil/8">
      <span className="min-w-0 flex-1"><span className="block font-medium">{author(p)}</span><span className="block text-sm text-soft">{t(`kind.${p.kind}`)} · {t('review.n', { n: p.changes.length })} · {ago(p.hoursAgo)}</span>{p.message && <span className="block truncate text-sm">{p.message}</span>}</span>
      <Tag tone={TONE[p.status]}>{t(`status.${p.status}`)}</Tag>
    </a></li>
  )
  return (
    <Page title={t('review.title')}>
      {waiting.length ? <Section title={t('review.waiting')}><ul>{waiting.map(row)}</ul></Section> : <EmptyState icon="check" title={t('review.none')} hint={t('review.noneHint')} />}
      {done.length > 0 && <Section title={t('review.done')}><ul>{done.map(row)}</ul></Section>}
    </Page>
  )
}

/** Who or what a group of changes is about, with the photo, the years and the relatives. */
export function Subject({ group, index }: { group: Pick<ReviewGroup, 'kind' | 'id'>; index: Index }) {
  const nameOf = useNameOf(), relatives = useRelatives()
  const person = group.kind === 'person' ? index.person.get(group.id) : undefined, event = group.kind === 'event' ? index.event.get(group.id) : undefined, photo = group.kind === 'photo' ? index.photo.get(group.id) : undefined
  return (
    <div className="flex items-center gap-3">
      {person && <ListFace person={person} className="size-14" size={56} />}
      {photo && <img src={thumbUrl(photo)} alt="" className="h-24 max-w-40 rounded object-cover" />}
      <div className="min-w-0">
        <h2 className="font-semibold">{person ? nameOf(person) : event?.title}</h2>
        {person && <p className="text-sm text-soft">{lifeLine(person)}</p>}
        {person && relatives(person.id).slice(0, 2).map(l => <p key={l} className="truncate text-sm text-soft">{l}</p>)}
      </div>
    </div>
  )
}

export function ReviewOne() {
  const t = useText(), ago = useAgo(), author = useAuthor()
  const { id } = useRoute()
  const { proposal, groups, left, after, decide, acceptRest, finish } = useReview(id)
  const message = useOverlay('message')
  if (!proposal) return <EmptyState icon="check" title={t('notFound')} hint={t('notFoundHint')} action={<a className="text-link underline" href={href('review')}>{t('review.title')}</a>} />
  const open = proposal.status === 'submitted'
  return (
    <Page title={author(proposal)} about={`${t(`kind.${proposal.kind}`)} · ${t('review.n', { n: proposal.changes.length })} · ${ago(proposal.hoursAgo)}`} actions={!open && <Tag tone={TONE[proposal.status]}>{t(`status.${proposal.status}`)}</Tag>}>
      {proposal.message && <blockquote className="mb-5 border-l-2 border-edge pl-3">{proposal.message}</blockquote>}
      {proposal.reply && <p className="mb-5"><strong>{t('status.returned')}:</strong> {proposal.reply}</p>}
      {groups.map(g => (
        <section key={g.key} data-group={g.key} className="mb-5 rounded-xl border border-line bg-sheet p-4">
          <Subject group={g} index={after} />
          <ul className="mt-3">{g.items.map(i => <Item key={i.change.id} item={i} index={after} open={open} decide={decide} />)}</ul>
        </section>
      ))}
      {open && (
        <footer className="sticky bottom-0 -mx-4 flex flex-wrap items-center gap-2 border-t border-line bg-page px-4 py-3 wide:mx-0">
          <span className="flex-1 basis-40 text-sm text-soft" aria-live="polite">{left ? t('review.left', { n: left }) : t('review.ready')}</span>
          <Button size="md" variant="quiet" onClick={() => message.open('back')}>{t('review.sendBack')}</Button>
          {left > 0 && <Button size="md" onClick={acceptRest}>{t('review.acceptRest')}</Button>}
          <Button size="md" variant="primary" disabled={left > 0} onClick={() => { finish(); navigate(href('review')) }}>{t('review.finish')}</Button>
        </footer>
      )}
    </Page>
  )
}

function Item({ item, index, open, decide }: { item: ReviewItem; index: Index; open: boolean; decide: (id: string, d: 'accept' | 'refuse' | null) => void }) {
  const t = useText(), text = useChangeText(index)
  const { change: c, conflict, blockedBy, decision } = item
  const value = (label: string, v: ReactNode) => <div className="min-w-0"><dt className="text-sm text-soft">{label}</dt><dd>{v ?? <span className="italic text-soft">{t('empty')}</span>}</dd></div>
  return (
    <li data-change={c.id} className="border-t border-line py-3">
      <div className="flex items-center gap-2"><Tag tone={c.op === 'delete' ? 'danger' : c.op === 'new' ? 'success' : 'neutral'}>{t(`op.${c.op}`)}</Tag><span className="font-medium">{text.label(c)}</span></div>
      {conflict && <p className="mt-1 flex items-center gap-1.5 text-sm text-amber-300"><Icon name="warning" />{t('review.conflict')}. {!decision && t('review.noChoice')}</p>}
      {c.op === 'change' && (
        <dl className={`mt-1 grid gap-x-4 gap-y-1 ${conflict ? 'wide:grid-cols-3' : 'grid-cols-2'}`}>
          {conflict && value(t('review.wasThen'), text.show(c.field, c.before))}
          {value(conflict ? t('review.isLive') : t('review.before'), text.show(c.field, conflict ? item.live : c.before))}
          {value(t('review.after'), text.show(c.field, c.after))}
        </dl>
      )}
      {text.text(c) && <p className="mt-1">{text.text(c)}</p>}
      {blockedBy && <p className="mt-1 text-sm text-soft">{t('review.blocked', { name: text.text(blockedBy) ?? text.label(blockedBy) })}</p>}
      {open && !blockedBy && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" icon="check" active={decision === 'accept'} onClick={() => decide(c.id, decision === 'accept' ? null : 'accept')}>{t(conflict ? 'review.takeTheirs' : 'review.accept')}</Button>
          <Button size="sm" icon="close" active={decision === 'refuse'} onClick={() => decide(c.id, decision === 'refuse' ? null : 'refuse')}>{t(conflict ? 'review.keepLive' : 'review.refuse')}</Button>
        </div>
      )}
      {!open && decision && <p className="mt-1 text-sm text-soft">{t(decision === 'accept' ? 'review.accepted' : 'review.refused')}</p>}
    </li>
  )
}

/** One text to go with it: `back` sends a proposal back, `submit` sends in the draft. */
export function MessageSheet({ what, onClose }: { what: string; onClose: () => void }) {
  const t = useText(), author = useAuthor()
  const { id } = useRoute()
  const { proposal, sendBack } = useReview(id), { submit } = useDraft()
  const [text, setText] = useState('')
  const back = what === 'back'
  const send = () => { if (back) sendBack(text.trim()); else submit(text.trim()); navigate(href(back ? 'review' : 'home'), { replace: true }) }
  return (
    <Sheet title={t(back ? 'review.sendBack' : 'draft.submit')} onClose={onClose} footer={<><Button size="md" variant="quiet" onClick={onClose}>{t('cancel')}</Button><Button size="md" variant="primary" disabled={back && !text.trim()} onClick={send}>{t(back ? 'review.sendBackGo' : 'draft.submit')}</Button></>}>
      <div className="px-5 pb-5">
        <Field label={back ? t('review.sendBackText', { name: proposal ? author(proposal) : '' }) : t('draft.message')} optional={back ? undefined : t('optional')}>
          {ids => <textarea {...ids} data-autofocus rows={4} value={text} onChange={e => setText(e.target.value)} className="w-full rounded-lg border border-edge bg-raised px-2.5 py-2" />}
        </Field>
      </div>
    </Sheet>
  )
}

/** An editor's own changes, before they are submitted, and what became of the earlier ones. */
export function Draft() {
  const t = useText(), ago = useAgo()
  const index = useFamily(), { changes, drop, mine } = useDraft(), text = useChangeText(index)
  const message = useOverlay('message')
  const about = (c: Change) => c.kind === 'event' ? { kind: 'event' as const, id: c.on } : { kind: 'person' as const, id: c.on }
  const returned = mine.find(p => p.status === 'returned')
  return (
    <Page title={t('draft.title')} about={changes.length ? t('home.draftHint') : undefined} actions={changes.length > 0 && <Button size="md" variant="primary" onClick={() => message.open('submit')}>{t('draft.submit')}</Button>}>
      {returned && <p className="mb-5 rounded-lg border border-line bg-sheet p-4"><strong>{t('home.returned')}:</strong> {returned.reply}</p>}
      {!changes.length && <EmptyState icon="edit" title={t('draft.none')} hint={t('draft.noneHint')} />}
      <ul>
        {changes.map(c => (
          <li key={c.id} data-change={c.id} className="flex flex-wrap items-start justify-between gap-3 border-b border-line py-4">
            <div className="min-w-0 flex-1 basis-60">
              {c.kind !== 'face' && <Subject group={about(c)} index={index} />}
              <p className="mt-2"><span className="text-soft">{text.label(c)}: </span>{c.op === 'change' ? <>{text.show(c.field, c.before) ?? t('empty')} → {text.show(c.field, c.after) ?? t('empty')}</> : text.text(c)}</p>
            </div>
            <Button size="sm" variant="quiet" icon="trash" onClick={() => drop(c.id)}>{t('draft.drop')}</Button>
          </li>
        ))}
      </ul>
      {mine.filter(p => p.status !== 'returned').map(p => <p key={p.id} className="mt-6 flex items-center justify-between gap-3"><span>{t('draft.waitingHint', { n: p.changes.length, ago: ago(p.hoursAgo) })}</span><Tag tone={TONE[p.status]}>{t(`status.${p.status}`)}</Tag></p>)}
    </Page>
  )
}
