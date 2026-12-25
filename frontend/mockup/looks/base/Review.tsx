import type { ReactNode } from 'react'
import { Button, EmptyState, Icon, Tag } from '../../../src/ui'
import type { Change, Proposal } from '../../model/changes'
import type { Index } from '../../model/family'
import { useAgo, useDraft, useFamily, useProposals, useReview, type ReviewItem } from '../../model/store'
import { useChangeText } from '../../parts/changes'
import { useWide } from '../../../src/hub/frame'
import { Portrait } from '../../parts/pictures'
import { href, navigate, useOverlay, useRoute } from '../../../src/hub/route'
import { Subject, useAuthor } from '../../screens/Review'
import { useText } from '../../texts'
import { Back, Foot, Head, Part, SECONDARY } from '../../../src/hub/bits'

const TONE = { submitted: 'accent', accepted: 'success', partly: 'neutral', returned: 'neutral', rejected: 'danger' } as const

function Face({ proposal, className }: { proposal: Proposal; className: string }) {
  const person = useFamily().person.get(Number(proposal.by))
  return person ? <Portrait person={person} className={`shrink-0 rounded-md ${className}`} /> : <span className={`grid shrink-0 place-items-center rounded-md bg-raised text-soft ${className}`}><Icon name="faces" className="size-6" /></span>
}

export function ReviewList() {
  const t = useText(), ago = useAgo(), author = useAuthor()
  const { waiting, done } = useProposals()
  const row = (p: Proposal) => (
    <li key={p.id}><a href={href('review', p.id)} data-proposal={p.id} className="flex items-start gap-4 bg-sheet p-4 transition-colors hover:bg-raised">
      <Face proposal={p} className="size-16" />
      <span className="min-w-0 flex-1">
        <span className="block text-[1.05rem] font-semibold">{author(p)}</span>
        <span className="block text-sm text-soft">{t('review.n', { n: p.changes.length })}, {ago(p.hoursAgo)}</span>
        {p.message && <span className="mt-1.5 line-clamp-2 block">{p.message}</span>}
        {p.status !== 'submitted' && <Tag tone={TONE[p.status]} className="mt-2">{t(`status.${p.status}`)}</Tag>}
      </span>
      <Icon name="chevron-right" className="mt-1 size-4 text-soft" />
    </a></li>
  )
  const list = (title: string, all: Proposal[]) => <Part title={title}><ul className="space-y-0.5 overflow-hidden rounded-xl">{all.map(row)}</ul></Part>
  return (
    <>
      <Head title={t('review.title')} />
      <div className="px-4 pb-8 wide:w-full wide:max-w-4xl wide:px-6">
        {waiting.length ? list(t('review.waiting'), waiting) : <EmptyState icon="check" title={t('review.none')} hint={t('review.noneHint')} />}
        {done.length > 0 && list(t('review.done'), done)}
      </div>
    </>
  )
}

export function ReviewOne() {
  const t = useText(), ago = useAgo(), author = useAuthor(), wide = useWide()
  const { id } = useRoute()
  const { proposal, groups, left, after, decide, acceptRest, finish } = useReview(id)
  const message = useOverlay('message')
  if (!proposal) return <EmptyState icon="check" title={t('notFound')} hint={t('notFoundHint')} action={<a className={SECONDARY} href={href('review')}>{t('review.title')}</a>} />
  const open = proposal.status === 'submitted'
  const about = `${t('review.n', { n: proposal.changes.length })}, ${ago(proposal.hoursAgo)}`
  const sendBack = <Button size="md" variant="quiet" onClick={() => message.open('back')}>{t('review.sendBack')}</Button>
  const rest = left > 0 && <Button size="md" className="flex-1 wide:flex-none" onClick={acceptRest}>{t('review.acceptRest')}</Button>
  const end = <Button size="md" variant="primary" className="flex-1 wide:flex-none" disabled={left > 0} onClick={() => { finish(); navigate(href('review')) }}>{t('review.finish')}</Button>
  const state = <span className="min-w-0 flex-1 text-soft tabular-nums" aria-live="polite">{left ? t('review.left', { n: left }) : t('review.ready')}</span>
  return (
    <>
      <Head title={author(proposal)} about={about}>{!open && <Tag tone={TONE[proposal.status]}>{t(`status.${proposal.status}`)}</Tag>}</Head>
      <div className="px-4 pb-8 wide:w-full wide:max-w-6xl wide:px-6">
        {(proposal.message || proposal.reply) && <div className="mb-8 flex gap-4"><Face proposal={proposal} className="size-14" /><div className="min-w-0 max-w-[60ch] self-center">{proposal.message && <blockquote>{proposal.message}</blockquote>}{proposal.reply && <p className="mt-1"><strong>{t('status.returned')}:</strong> {proposal.reply}</p>}</div></div>}
        {groups.map(g => (
          <section key={g.key} data-group={g.key} className="mb-9 wide:grid wide:grid-cols-[clamp(13rem,20vw,17rem)_minmax(0,1fr)] wide:gap-6">
            <div className="mb-3 wide:mb-0"><Subject group={g} index={after} /></div>
            <ul className="space-y-0.5 overflow-hidden rounded-xl">{g.items.map(i => <Item key={i.change.id} item={i} index={after} open={open} decide={decide} />)}</ul>
          </section>
        ))}
      </div>
      {open && (wide
        ? <Foot className="flex items-center gap-2"><Back to={href('review')} />{state}{sendBack}{rest}{end}</Foot>
        : <Foot><div className="flex items-center gap-3 pb-1"><Back to={href('review')} />{state}{sendBack}</div><div className="flex gap-2">{rest}{end}</div></Foot>)}
    </>
  )
}

/** The value there was, soft, and the proposed one, bright, side by side. */
function Values({ values }: { values: { label: string; value: ReactNode; bright?: boolean }[] }) {
  const t = useText()
  return (
    <dl className={`mt-2 grid gap-x-5 gap-y-2 ${values.length > 2 ? 'wide:grid-cols-3' : 'grid-cols-2'}`}>
      {values.map(v => <div key={v.label} className="min-w-0"><dt className="text-sm text-soft">{v.label}</dt><dd className={`[overflow-wrap:anywhere] ${v.bright ? 'font-semibold' : 'text-soft'}`}>{v.value ?? t('empty')}</dd></div>)}
    </dl>
  )
}

function Item({ item, index, open, decide }: { item: ReviewItem; index: Index; open: boolean; decide: (id: string, d: 'accept' | 'refuse' | null) => void }) {
  const t = useText(), text = useChangeText(index)
  const { change: c, conflict, blockedBy, decision } = item
  const choose = (d: 'accept' | 'refuse') => decide(c.id, decision === d ? null : d)
  return (
    <li data-change={c.id} className="bg-sheet p-4 wide:flex wide:flex-wrap wide:items-center wide:gap-x-6 wide:gap-y-3 wide:px-5">
      <div className="min-w-0 flex-1 wide:basis-80">
        <div className="flex items-center gap-2"><span className="font-medium">{text.label(c)}</span>{c.op === 'delete' && <Tag tone="danger" icon="trash">{t('op.delete')}</Tag>}{c.op === 'new' && <Tag icon="plus">{t('op.new')}</Tag>}</div>
        {conflict && <p className="mt-2 flex items-start gap-2 rounded-md bg-raised px-3 py-2"><Icon name="warning" className="mt-1 size-4" /><span>{t('review.conflict')}. {!decision && t('review.noChoice')}</span></p>}
        {c.op === 'change' && <Values values={[
          ...(conflict ? [{ label: t('review.wasThen'), value: text.show(c.field, c.before) }] : []),
          { label: conflict ? t('review.isLive') : t('review.before'), value: text.show(c.field, conflict ? item.live : c.before), bright: conflict },
          { label: t('review.after'), value: text.show(c.field, c.after), bright: true },
        ]} />}
        {text.text(c) && <p className="mt-1 max-w-[62ch]">{text.text(c)}</p>}
        {blockedBy && <p className="mt-1 text-soft">{t('review.blocked', { name: text.text(blockedBy) ?? text.label(blockedBy) })}</p>}
        {!open && decision && <p className="mt-1 text-soft">{t(decision === 'accept' ? 'review.accepted' : 'review.refused')}</p>}
      </div>
      {open && !blockedBy && (
        <div className={`mt-3 flex gap-2 wide:mt-0 wide:shrink-0 ${conflict ? 'flex-col wide:w-52 *:flex-none' : ''}`}>
          <Button size="md" icon="check" className="flex-1" active={decision === 'accept'} onClick={() => choose('accept')}>{t(conflict ? 'review.takeTheirs' : 'review.accept')}</Button>
          <Button size="md" icon="close" className="flex-1" active={decision === 'refuse'} onClick={() => choose('refuse')}>{t(conflict ? 'review.keepLive' : 'review.refuse')}</Button>
        </div>
      )}
    </li>
  )
}

/** An editor's own changes, and what became of the earlier ones. */
export function Draft() {
  const t = useText(), ago = useAgo(), wide = useWide()
  const index = useFamily(), { changes, drop, mine } = useDraft(), text = useChangeText(index)
  const message = useOverlay('message')
  const about = (c: Change) => ({ kind: c.kind === 'event' ? 'event' as const : 'person' as const, id: c.on })
  const returned = mine.find(p => p.status === 'returned'), waiting = mine.filter(p => p.status !== 'returned')
  const submit = changes.length > 0 && <Button size="md" variant="primary" className="w-full wide:w-auto" onClick={() => message.open('submit')}>{t('draft.submit')}</Button>
  return (
    <>
      <Head title={t('draft.title')} about={changes.length ? t('home.draftHint') : undefined}>{wide && submit}</Head>
      <div className="px-4 pb-8 wide:w-full wide:max-w-4xl wide:px-6">
        {returned && <p className="mb-6 rounded-xl bg-raised p-4"><strong>{t('home.returned')}:</strong> {returned.reply}</p>}
        {!changes.length && <EmptyState icon="edit" title={t('draft.none')} hint={t('draft.noneHint')} />}
        <ul className="space-y-0.5 overflow-hidden rounded-xl">
          {changes.map(c => (
            <li key={c.id} data-change={c.id} className="bg-sheet p-4">
              {c.kind !== 'face' && <Subject group={about(c)} index={index} />}
              <div className="mt-2 flex items-center justify-between gap-3"><p className="min-w-0 font-medium">{text.label(c)}</p><Button size="sm" variant="quiet" icon="trash" className="-mr-2" onClick={() => drop(c.id)}>{t('draft.drop')}</Button></div>
              {c.op === 'change' ? <Values values={[{ label: t('review.before'), value: text.show(c.field, c.before) }, { label: t('review.after'), value: text.show(c.field, c.after), bright: true }]} /> : <p className="max-w-[62ch]">{text.text(c)}</p>}
            </li>
          ))}
        </ul>
        {waiting.map(p => <p key={p.id} className="mt-6 flex items-center justify-between gap-3"><span>{t('draft.waitingHint', { n: p.changes.length, ago: ago(p.hoursAgo) })}</span><Tag tone={TONE[p.status]}>{t(`status.${p.status}`)}</Tag></p>)}
      </div>
      {!wide && submit && <Foot>{submit}</Foot>}
    </>
  )
}
