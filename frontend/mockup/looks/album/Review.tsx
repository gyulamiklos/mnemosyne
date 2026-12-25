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
import { Back, Foot, Head, Part, SECONDARY } from './bits'

const TONE = { submitted: 'accent', accepted: 'success', partly: 'neutral', returned: 'neutral', rejected: 'danger' } as const

function Face({ proposal, className = 'h-16 w-13' }: { proposal: Proposal; className?: string }) {
  const person = useFamily().person.get(Number(proposal.by))
  return person ? <Portrait person={person} className={`medallion shrink-0 ${className}`} /> : <span className={`grid shrink-0 place-items-center rounded-[50%] bg-raised text-soft ${className}`}><Icon name="faces" className="size-6" /></span>
}

/** One proposal in the list. On a computer the list stays beside the open one, which is marked. */
function Line({ proposal: p, here }: { proposal: Proposal; here?: boolean }) {
  const t = useText(), ago = useAgo(), author = useAuthor()
  return (
    <li><a href={href('review', p.id)} data-proposal={p.id} aria-current={here || undefined} className={`group flex items-start gap-4 rounded-lg p-3 ${here ? 'bg-sheet shadow-[var(--mount)]' : 'hover:bg-veil/5'}`}>
      <Face proposal={p} />
      <span className="min-w-0 flex-1">
        <span className="block font-title text-[1.15rem] font-medium leading-snug group-hover:underline">{author(p)}</span>
        <span className="block text-sm text-soft">{t('review.n', { n: p.changes.length })}, {ago(p.hoursAgo)}</span>
        {p.message && <span className="mt-1.5 line-clamp-2 block">{p.message}</span>}
        {p.status !== 'submitted' && <Tag tone={TONE[p.status]} className="mt-2">{t(`status.${p.status}`)}</Tag>}
      </span>
    </a></li>
  )
}

function Lists({ here }: { here?: string }) {
  const t = useText(), { waiting, done } = useProposals()
  const list = (title: string, all: Proposal[]) => <Part title={title}><ul className="-mx-3 space-y-2">{all.map(p => <Line key={p.id} proposal={p} here={p.id === here} />)}</ul></Part>
  return <>{waiting.length ? list(t('review.waiting'), waiting) : !here && <EmptyState icon="check" title={t('review.none')} hint={t('review.noneHint')} />}{done.length > 0 && list(t('review.done'), done)}</>
}

export function ReviewList() {
  const t = useText()
  return <><Head title={t('review.title')} /><div className="px-(--edge) pb-10 wide:w-full wide:max-w-3xl"><Lists /></div></>
}

export function ReviewOne() {
  const t = useText(), ago = useAgo(), author = useAuthor(), wide = useWide()
  const { id } = useRoute()
  const { proposal, groups, left, after, decide, acceptRest, finish } = useReview(id)
  const message = useOverlay('message')
  if (!proposal) return <EmptyState icon="check" title={t('notFound')} hint={t('notFoundHint')} action={<a className={SECONDARY} href={href('review')}>{t('review.title')}</a>} />
  const open = proposal.status === 'submitted'
  const sendBack = <Button size="md" variant="quiet" onClick={() => message.open('back')}>{t('review.sendBack')}</Button>
  const rest = left > 0 && <Button size="md" className="flex-1 wide:flex-none" onClick={acceptRest}>{t('review.acceptRest')}</Button>
  const end = <Button size="md" variant="primary" className="flex-1 wide:flex-none" disabled={left > 0} onClick={() => { finish(); navigate(href('review')) }}>{t('review.finish')}</Button>
  const state = <span className="min-w-0 flex-1 text-soft tabular-nums" aria-live="polite">{left ? t('review.left', { n: left }) : t('review.ready')}</span>
  const body = (
    <div className="px-(--edge) pb-8">
      {(proposal.message || proposal.reply) && <div className="mb-10 flex items-center gap-5">{!wide && <Face proposal={proposal} />}<div className="min-w-0 max-w-[58ch] font-title text-[1.1rem] leading-relaxed">{proposal.message && <blockquote>{proposal.message}</blockquote>}{proposal.reply && <p className="mt-1"><strong>{t('status.returned')}:</strong> {proposal.reply}</p>}</div></div>}
      {groups.map(g => (
        <section key={g.key} data-group={g.key} className="mb-11">
          <Subject group={g} index={after} />
          <ul className="mt-3 divide-y divide-line border-t border-line">{g.items.map(i => <Item key={i.change.id} item={i} index={after} open={open} decide={decide} />)}</ul>
        </section>
      ))}
    </div>
  )
  const head = <Head title={author(proposal)} about={`${t('review.n', { n: proposal.changes.length })}, ${ago(proposal.hoursAgo)}`}>{!open && <Tag tone={TONE[proposal.status]}>{t(`status.${proposal.status}`)}</Tag>}</Head>
  if (wide) return (
    <div className="grid flex-1 grid-cols-[clamp(18rem,27vw,24rem)_minmax(0,1fr)]">
      <div className="px-(--edge) pt-5 pr-8! pb-10"><p className="mb-6 font-title text-[2.35rem] leading-[1.15] tracking-[-0.01em]">{t('review.title')}</p><Lists here={proposal.id} /></div>
      <div className="flex min-w-0 flex-col bg-sheet">{head}{body}{open && <Foot className="flex items-center gap-2 bg-sheet! shadow-[0_-1px_0_var(--color-line)]">{state}{sendBack}{rest}{end}</Foot>}</div>
    </div>
  )
  return <>{head}{body}{open && <Foot className="shadow-[0_-1px_0_var(--color-line)]"><div className="flex items-center gap-3 pb-1"><Back to={href('review')} />{state}{sendBack}</div><div className="flex gap-2">{rest}{end}</div></Foot>}</>
}

/** What there was and what is proposed, side by side; the proposed one in the serif of the album. */
function Values({ values }: { values: { label: string; value: ReactNode; strong?: boolean }[] }) {
  const t = useText()
  return (
    <dl className={`mt-1.5 grid gap-x-6 gap-y-3 ${values.length > 2 ? 'wide:grid-cols-3' : 'grid-cols-2'}`}>
      {values.map(v => <div key={v.label} className="min-w-0"><dt className="text-sm text-soft">{v.label}</dt><dd className={`font-title text-[1.05rem] leading-snug [overflow-wrap:anywhere] ${v.strong ? 'font-semibold' : 'text-soft'}`}>{v.value ?? t('empty')}</dd></div>)}
    </dl>
  )
}

function Item({ item, index, open, decide }: { item: ReviewItem; index: Index; open: boolean; decide: (id: string, d: 'accept' | 'refuse' | null) => void }) {
  const t = useText(), text = useChangeText(index)
  const { change: c, conflict, blockedBy, decision } = item
  const choose = (d: 'accept' | 'refuse') => decide(c.id, decision === d ? null : d)
  return (
    <li data-change={c.id} className="py-4 wide:flex wide:flex-wrap wide:items-center wide:gap-x-6 wide:gap-y-3">
      <div className="min-w-0 flex-1 wide:basis-80">
        <div className="flex items-center gap-2"><span className="font-semibold">{text.label(c)}</span>{c.op === 'delete' && <Tag tone="danger" icon="trash">{t('op.delete')}</Tag>}{c.op === 'new' && <Tag icon="plus">{t('op.new')}</Tag>}</div>
        {conflict && <p className="my-2 flex items-start gap-2 rounded-lg bg-raised px-3 py-2"><Icon name="warning" className="mt-1 size-4 shrink-0" /><span>{t('review.conflict')}. {!decision && t('review.noChoice')}</span></p>}
        {c.op === 'change' && <Values values={[
          ...(conflict ? [{ label: t('review.wasThen'), value: text.show(c.field, c.before) }] : []),
          { label: conflict ? t('review.isLive') : t('review.before'), value: text.show(c.field, conflict ? item.live : c.before), strong: conflict },
          { label: t('review.after'), value: text.show(c.field, c.after), strong: true },
        ]} />}
        {text.text(c) && <p className="mt-1 max-w-[60ch] font-title leading-relaxed">{text.text(c)}</p>}
        {blockedBy && <p className="mt-1 text-soft">{t('review.blocked', { name: text.text(blockedBy) ?? text.label(blockedBy) })}</p>}
        {!open && decision && <p className="mt-1 text-soft">{t(decision === 'accept' ? 'review.accepted' : 'review.refused')}</p>}
      </div>
      {open && !blockedBy && (
        <div className={`mt-3.5 flex gap-2 wide:mt-0 wide:shrink-0 ${conflict ? 'flex-col wide:w-full wide:flex-row *:flex-none' : ''}`}>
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
      <div className="px-(--edge) pb-10 wide:w-full wide:max-w-4xl">
        {returned && <p className="mb-6 rounded-lg bg-raised p-4"><strong>{t('home.returned')}:</strong> {returned.reply}</p>}
        {!changes.length && <EmptyState icon="edit" title={t('draft.none')} hint={t('draft.noneHint')} />}
        <ul className="divide-y divide-line">
          {changes.map(c => (
            <li key={c.id} data-change={c.id} className="py-6 first:pt-0">
              {c.kind !== 'face' && <Subject group={about(c)} index={index} />}
              <div className="mt-2 flex items-center justify-between gap-3"><p className="min-w-0 font-semibold">{text.label(c)}</p><Button size="sm" variant="quiet" icon="trash" className="-mr-2" onClick={() => drop(c.id)}>{t('draft.drop')}</Button></div>
              {c.op === 'change' ? <Values values={[{ label: t('review.before'), value: text.show(c.field, c.before) }, { label: t('review.after'), value: text.show(c.field, c.after), strong: true }]} /> : <p className="max-w-[60ch] font-title leading-relaxed">{text.text(c)}</p>}
            </li>
          ))}
        </ul>
        {waiting.map(p => <p key={p.id} className="mt-6 flex items-center justify-between gap-3"><span>{t('draft.waitingHint', { n: p.changes.length, ago: ago(p.hoursAgo) })}</span><Tag tone={TONE[p.status]}>{t(`status.${p.status}`)}</Tag></p>)}
      </div>
      {!wide && submit && <Foot>{submit}</Foot>}
    </>
  )
}
