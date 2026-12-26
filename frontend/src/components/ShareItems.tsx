/**
 * What goes with a share profile, what waits and what stays: the right side of the editor, and one
 * object large with its reason. Everything shown comes from the server (`/items`).
 */
import { useEffect, useRef, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { api } from '../api'
import { displayPersonName, formatPartialDate, useDateLocale, useSettings, useT } from '../SettingsContext'
import { FamilyContextLines, personLifeSummary, type useFamilyContext } from '../familyContext'
import { plainMentions } from '../markdown'
import { KIND_LABEL } from '../shareRules'
import { Button, Checkbox, EmptyState, IconButton, PhotoGrid, SearchField, Segmented, SkeletonList, Tag } from '../ui'
import { useEscape } from '../ui/overlay'
import ShareMembership, { useReason } from './ShareMembership'
import type { PersonFull, ShareAnswer, ShareItem, ShareKind, ShareProfile } from '../types'

export interface ShareView {
  kind: ShareKind
  answer: ShareAnswer
  /** Only what has this reason, with the words for it. */
  because?: { ask: string; name: string }
}
export interface OpenItem { kind: ShareKind; item: ShareItem; ids: number[] }

const PAGE = 120
const KINDS: ShareKind[] = ['images', 'documents', 'events', 'persons', 'notes']

type Family = ReturnType<typeof useFamilyContext>

function useLines(persons: PersonFull[], familyMap: Family) {
  const { nameOrder } = useSettings()
  const locale = useDateLocale()
  const t = useT()
  const byId = new Map(persons.map(p => [p.id, p]))
  const nameOf = (id: number) => { const p = byId.get(id); return p ? displayPersonName(p, nameOrder) : `#${id}` }
  const about = (id: number) => {
    const p = byId.get(id), life = p && personLifeSummary(p)
    return <>{life && <span className="block text-xs text-soft truncate">{life}</span>}<FamilyContextLines fam={familyMap.get(id)} /></>
  }
  const title = (kind: ShareKind, item: ShareItem) =>
    kind === 'persons' ? nameOf(item.id) : plainMentions(item.label) || t('share.untitledRecord')
  const when = (item: ShareItem) => item.date ? formatPartialDate(item.date, locale) : ''
  return { nameOf, about, title, when }
}

export default function ShareItems({ profile, persons, familyMap, view, onView, onOpen, onDecide, busy }: {
  profile: ShareProfile
  persons: PersonFull[]
  familyMap: Family
  view: ShareView
  onView: (view: ShareView) => void
  onOpen: (open: OpenItem) => void
  onDecide: (kind: ShareKind, ids: number[], answer: ShareItem['set']) => void
  busy: boolean
}) {
  const t = useT()
  const reason = useReason()
  const lines = useLines(persons, familyMap)
  const { kind, answer, because } = view
  const [typed, setTyped] = useState('')
  const [q, setQ] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set())
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => { const id = window.setTimeout(() => setQ(typed.trim()), 250); return () => window.clearTimeout(id) }, [typed])
  // Another list: what was ticked in the last one is out of sight, so it is not ticked any more.
  useEffect(() => { setTicked(new Set()); setLimit(PAGE); list.current?.scrollTo({ top: 0 }) }, [kind, answer, because?.ask, q])

  const { data, error, isPlaceholderData } = useQuery({
    queryKey: ['share-items', profile.id, profile.updated_at, kind, answer, because?.ask, q, limit],
    queryFn: () => api.share.items(profile.id, { kind, answer, because: because?.ask, q, limit }),
    placeholderData: keepPreviousData, retry: false, staleTime: 0,
  })
  // The rows of the list before are not shown under the name of this one.
  const shown = useRef('')
  const here = `${kind} ${answer} ${because?.ask}`
  if (data && !isPlaceholderData) shown.current = here
  const items = data && shown.current === here ? data.items : undefined
  const total = data?.answers[answer] ?? 0

  const toggle = (id: number) => setTicked(old => {
    const next = new Set(old)
    if (!next.delete(id)) next.add(id)
    return next
  })
  const open = (item: ShareItem) => onOpen({ kind, item, ids: items!.map(i => i.id) })
  const chosen = items?.filter(i => ticked.has(i.id)) ?? []
  const say = (to: ShareItem['set']) => { onDecide(kind, chosen.map(i => i.id), to); setTicked(new Set()) }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 flex flex-col gap-3 px-5 pt-4 pb-3">
        <Segmented variant="plain" size="md" label={t('share.kindOfThing')} value={kind} onChange={k => onView({ kind: k, answer })}
          options={KINDS.map(k => ({ value: k, label: t(KIND_LABEL[k]) }))} />
        <div className="flex flex-wrap items-center gap-3">
          <Segmented size="md" label={t('share.whatGoes')} value={answer} onChange={a => onView({ ...view, answer: a })}
            options={(['go', 'wait', 'stay'] as const).filter(a => a !== 'wait' || answer === a || !!data?.answers.wait)
              .map(a => ({ value: a, label: t(`share.pile.${a}`), count: data?.answers[a], tone: a === 'wait' ? 'warning' as const : undefined }))} />
          <SearchField size="md" label={t('share.search')} value={typed} onChange={setTyped} className="flex-1 min-w-48" />
        </div>
        {because && (
          <Tag tone="accent" onRemove={() => onView({ kind, answer })} removeLabel={t('share.showEverything')} className="self-start h-7! text-sm!">{because.name}</Tag>
        )}
      </div>

      <div ref={list} className="flex-1 min-h-0 overflow-y-auto px-5 pb-5">
        {error ? <p role="alert" className="py-6 text-sm text-red-300">{t('share.failed')}</p>
          : !items ? <SkeletonList label={t('common.loading')} shape={kind === 'images' ? 'photos' : 'rows'} />
          : items.length === 0 ? <EmptyState title={t(q ? 'docs.noResults' : `share.none.${answer}`)} />
          : kind === 'images' ? (
            <PhotoGrid label={t(`share.pile.${answer}`)} photos={items} selected={ticked} rowHeight={170} onOpen={i => open(items[i])}
              overlay={p => (
                <div className="absolute inset-0 pointer-events-none">
                  <span className={`on-photo absolute top-1.5 left-1.5 flex p-2 rounded-md bg-black/70 pointer-events-auto ${ticked.size ? '' : 'photo-on-hover'}`}>
                    <Checkbox hideLabel label={t('ui.select')} checked={ticked.has(p.id)} onChange={() => toggle(p.id)} />
                  </span>
                </div>
              )} />
          ) : (
            <ul className="divide-y divide-line">
              {items.map(item => (
                <li key={item.id} className="flex items-start gap-3 py-2.5">
                  <Checkbox hideLabel label={`${t('ui.select')}: ${lines.title(kind, item)}`} checked={ticked.has(item.id)} onChange={() => toggle(item.id)} className="mt-1" />
                  <button type="button" onClick={() => open(item)} className="min-w-0 flex-1 text-left rounded-md hover:bg-veil/8 focus-visible:outline-2 focus-visible:outline-focus">
                    <span className="block text-sm font-medium text-ink truncate">{lines.title(kind, item)}</span>
                    {kind === 'persons' ? lines.about(item.id) : (
                      <span className="block text-xs text-soft truncate">
                        {[lines.when(item), item.hint, ...(kind === 'notes' ? item.person_ids.map(lines.nameOf) : [])].filter(Boolean).join(' · ')}
                      </span>
                    )}
                    {answer !== 'go' && <span className="block text-xs text-soft">{reason(kind, item)}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        {items && total > items.length && (
          <Button size="md" className="mt-4 mx-auto flex" busy={isPlaceholderData} onClick={() => setLimit(n => Math.min(500, n + PAGE))} disabled={limit >= 500}>
            {t(limit >= 500 ? 'share.searchForMore' : 'review.showMore', { n: total - items.length })}
          </Button>
        )}
      </div>

      {chosen.length > 0 && (
        <div role="group" aria-label={t('share.chosen', { n: chosen.length })} className="shrink-0 flex flex-wrap items-center gap-2 border-t border-line bg-rail px-5 py-3">
          <span className="mr-auto text-sm font-semibold tabular-nums">{t('share.chosen', { n: chosen.length })}</span>
          <Button size="md" variant="quiet" onClick={() => setTicked(new Set())}>{t('common.cancel')}</Button>
          {chosen.some(i => i.set !== 'rules') && <Button size="md" disabled={busy} onClick={() => say('rules')}>{t('share.set.rules')}</Button>}
          {answer !== 'stay' && <Button size="md" variant={answer === 'go' ? 'primary' : 'secondary'} disabled={busy} onClick={() => say('never')}>{t('share.theseStay')}</Button>}
          {answer !== 'go' && kind !== 'notes' && <Button size="md" variant="primary" disabled={busy} onClick={() => say('always')}>{t('share.theseGo')}</Button>}
        </div>
      )}
    </div>
  )
}

/** One object, large, with why it goes or stays and the word on it. */
export function ShareItemView({ profile, persons, familyMap, open, onOpen, onClose, onSet, busy }: {
  profile: ShareProfile
  persons: PersonFull[]
  familyMap: Family
  open: OpenItem
  onOpen: (open: OpenItem) => void
  onClose: () => void
  onSet: (answer: ShareItem['set']) => void
  busy: boolean
}) {
  const t = useT()
  const lines = useLines(persons, familyMap)
  const box = useRef<HTMLDivElement>(null)
  const { kind, ids } = open
  useEscape(box, onClose)
  useEffect(() => { box.current?.focus({ preventScroll: true }) }, [])
  const at = ids.indexOf(open.item.id)
  const ask = (id: number) => api.share.items(profile.id, { kind, one: id }).then(r => r.items[0])
  const { data: item = open.item } = useQuery({
    queryKey: ['share-item', profile.id, profile.updated_at, kind, open.item.id],
    queryFn: () => ask(open.item.id), placeholderData: old => old?.id === open.item.id ? old : undefined,
  })
  const go = async (step: number) => { if (ids[at + step] !== undefined) onOpen({ ...open, item: await ask(ids[at + step]) }) }
  const title = lines.title(kind, item)

  return (
    <div ref={box} tabIndex={-1} className="flex h-full min-h-0 flex-col outline-none"
      onKeyDown={e => {
        // Inside the three choices the arrows move among them.
        if ((e.target as HTMLElement).closest('[role=radiogroup]')) return
        if (e.key === 'ArrowLeft') go(-1)
        if (e.key === 'ArrowRight') go(1)
      }}>
      <header className="shrink-0 flex items-center gap-1 border-b border-line px-3 py-2">
        <Button size="md" variant="quiet" icon="chevron-left" onClick={onClose}>{t('common.back')}</Button>
        <span className="ml-auto text-sm text-soft tabular-nums">{at + 1} / {ids.length}</span>
        <IconButton size="md" icon="chevron-left" label={t('share.previous')} disabled={at <= 0} onClick={() => go(-1)} />
        <IconButton size="md" icon="chevron-right" label={t('share.next')} disabled={at >= ids.length - 1} onClick={() => go(1)} />
      </header>
      <div className={`flex-1 min-h-0 overflow-y-auto ${kind === 'images' ? 'flex flex-col @3xl:flex-row' : ''}`}>
        {kind === 'images' && (
          <div className="on-photo flex min-h-0 flex-1 items-center justify-center bg-black @max-3xl:h-[45vh] @max-3xl:flex-none">
            <img key={item.id} src={api.imageViewUrl(item.id, 1600)} alt={title} className="max-h-full max-w-full object-contain" />
          </div>
        )}
        <aside className={`flex flex-col gap-6 p-6 ${kind === 'images' ? 'w-full shrink-0 @3xl:w-88 @3xl:overflow-y-auto' : 'mx-auto max-w-2xl'}`}>
          {kind !== 'images' && (
            <div>
              <h2 className="text-lg font-semibold text-ink break-words">{title}</h2>
              {kind === 'persons' ? lines.about(item.id) : <p className="text-sm text-soft">{[lines.when(item), item.hint].filter(Boolean).join(' · ')}</p>}
              {kind === 'documents' && <a href={api.documents.fileUrl(item.id)} target="_blank" rel="noreferrer" className="mt-2 inline-block text-sm text-link underline">{t('share.openFile')}</a>}
            </div>
          )}
          <ShareMembership kind={kind} item={item} busy={busy} onSet={onSet} />
          {item.person_ids.length > 0 && kind !== 'persons' && (
            <section className="flex flex-col gap-2.5 border-t border-line pt-5">
              <h3 className="text-sm font-semibold text-ink">{t(kind === 'images' ? 'share.whoIsOnIt' : 'share.whoItIsAbout')}</h3>
              {item.person_ids.map(id => <div key={id}><span className="block text-sm text-ink truncate">{lines.nameOf(id)}</span>{lines.about(id)}</div>)}
            </section>
          )}
          {kind === 'images' && <p className="border-t border-line pt-5 text-xs text-soft break-words">{[lines.when(item), title].filter(Boolean).join(' · ')}</p>}
        </aside>
      </div>
    </div>
  )
}
