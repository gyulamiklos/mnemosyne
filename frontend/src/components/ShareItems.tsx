/**
 * What goes with a share profile, what waits and what stays: the right side of the editor, and one
 * object large with its reason. Everything shown comes from the server (`/items`).
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api'
import { displayPersonName, formatPartialDate, useDateLocale, useSettings, useT } from '../SettingsContext'
import { FamilyContextLines, personLifeSummary, type useFamilyContext } from '../familyContext'
import { plainMentions } from '../markdown'
import { KIND_LABEL } from '../shareRules'
import { docTypeLabel } from '../docTypes'
import { Button, Checkbox, EmptyState, IconButton, PhotoGrid, SearchField, Segmented, SkeletonList, Tag } from '../ui'
import { useEscape } from '../ui/overlay'
import { DocumentLarge, DocumentThumb, firstLines, useDocumentLook, useDocumentSize } from './DocumentPreview'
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
  const { data: types = [] } = useQuery({ queryKey: ['doc-types'], queryFn: api.documentTypes.list })
  const byId = new Map(persons.map(p => [p.id, p]))
  const nameOf = (id: number) => { const p = byId.get(id); return p ? displayPersonName(p, nameOrder) : `#${id}` }
  const about = (id: number) => {
    const p = byId.get(id), life = p && personLifeSummary(p)
    return <>{life && <span className="block text-xs text-soft truncate">{life}</span>}<FamilyContextLines fam={familyMap.get(id)} /></>
  }
  const title = (kind: ShareKind, item: ShareItem) =>
    kind === 'persons' ? nameOf(item.id) : plainMentions(item.label) || t('share.untitledRecord')
  const when = (item: ShareItem) => item.date ? formatPartialDate(item.date, locale) : ''
  /** The server gives a document its type by key; one named by the user has a label of its own. */
  const hint = (kind: ShareKind, item: ShareItem) =>
    kind === 'documents' ? docTypeLabel(t, item.hint, types.find(d => d.key === item.hint)?.label) : item.hint ?? ''
  return { nameOf, about, title, when, hint }
}

/** The ids of all that match, also of those no page has brought yet. */
const everything = (profile: ShareProfile | null, { kind, answer, because }: ShareView, q: string) => ({
  queryKey: ['share-items', profile?.id, profile?.updated_at, kind, answer, because?.ask, q, 'all'],
  queryFn: () => api.share.itemIds(profile!.id, { kind, answer, because: because?.ask, q }),
  retry: false, staleTime: 0,
})
export const sameList = (a: ShareView, b: ShareView) => a.kind === b.kind && a.answer === b.answer && a.because?.ask === b.because?.ask

/**
 * What is ticked in the list of a kind, a pile and a reason. It lives above the list and the large
 * view, because both of them tick. A search does not clear it; the caller clears it with another list.
 */
export function useTicks(profile: ShareProfile | null, view: ShareView) {
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set())
  const list = [profile?.id, view.kind, view.answer, view.because?.ask].join()
  const { data: pile, isPlaceholderData } = useQuery({
    ...everything(profile, view, ''), enabled: !!profile && ticked.size > 0,
    placeholderData: (old, of) => of && [of.queryKey[1], ...of.queryKey.slice(3, 6)].join() === list ? old : undefined,
  })
  // What has left the list meanwhile, by a word on it or by a rule, is not chosen any more.
  const chosen = useMemo(() => {
    const there = pile && new Set(pile.ids)
    return there ? [...ticked].filter(id => there.has(id)) : [...ticked]
  }, [pile, ticked])
  const change = (what: (ids: Set<number>) => void) => setTicked(old => { const next = new Set(old); what(next); return next })
  return {
    ticked, chosen, said: pile?.said,
    /** False while it is read again whether they are all still there. */
    sure: !isPlaceholderData,
    toggle: (id: number) => change(ids => { if (!ids.delete(id)) ids.add(id) }),
    add: (more: number[]) => change(ids => more.forEach(id => ids.add(id))),
    drop: (those: number[]) => change(ids => those.forEach(id => ids.delete(id))),
    clear: () => setTicked(new Set()),
  }
}
type Ticks = ReturnType<typeof useTicks>

/** A document is known by sight, so its row has a picture, and one that is a text its first lines. */
function DocumentRow({ item, title, about, why }: { item: ShareItem; title: string; about: string[]; why?: string }) {
  const size = useDocumentSize()
  const { data: look } = useDocumentLook(item.id, false)      // the picture asks for it when it is in sight
  return (
    <span className="flex gap-4">
      <DocumentThumb id={item.id} className="h-36 w-28 rounded-md @xl:w-36" />
      <span className="h-36 min-w-0 flex-1 overflow-hidden">
        <span className="text-sm font-medium text-ink line-clamp-2 break-words">{title}</span>
        <span className="text-sm text-soft line-clamp-2">{[...about, ...size(look)].join(' · ')}</span>
        {why && <span className="block text-sm text-soft truncate">{why}</span>}
        {look?.text && <span className="mt-1.5 text-sm text-soft line-clamp-2 break-words">{firstLines(look)}</span>}
      </span>
    </span>
  )
}

export default function ShareItems({ profile, persons, familyMap, view, onView, ticks, open: opened, onOpen, onDecide, busy }: {
  profile: ShareProfile
  persons: PersonFull[]
  familyMap: Family
  view: ShareView
  onView: (view: ShareView) => void
  ticks: Ticks
  /** What lies over the list. The focus goes back to it afterwards. */
  open: OpenItem | null
  onOpen: (open: OpenItem) => void
  /** False: it could not be saved. */
  onDecide: (kind: ShareKind, ids: number[], answer: ShareItem['set']) => Promise<boolean>
  busy: boolean
}) {
  const t = useT()
  const reason = useReason()
  const lines = useLines(persons, familyMap)
  const qc = useQueryClient()
  const locale = useDateLocale()
  const { kind, answer, because } = view
  const { ticked, chosen, toggle } = ticks
  const [typed, setTyped] = useState('')
  const [q, setQ] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [failed, setFailed] = useState(false)
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => { const id = window.setTimeout(() => setQ(typed.trim()), 250); return () => window.clearTimeout(id) }, [typed])
  useEffect(() => { setLimit(PAGE); setFailed(false); list.current?.scrollTo({ top: 0 }) }, [kind, answer, because?.ask, q])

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

  // ── the place in the list ───────────────────────────────────────────────────

  const rows = () => [...list.current?.querySelectorAll<HTMLElement>('[data-photo], [data-row]') ?? []]
  const drawn = useRef<{ of: string; items?: ShareItem[] }>({ of: '' })
  const place = useRef<{ seen: { id: number; top: number }[]; scrolled: boolean; focused: boolean } | null>(null)
  if (items && items !== drawn.current.items) {
    // The old rows still stand here. What is in sight of them stays where it is when others leave.
    const of = `${here} ${q}`, old = drawn.current
    place.current = null
    if (old.of === of && old.items && list.current) {
      const top = list.current.getBoundingClientRect().top
      place.current = {
        seen: rows().map((el, i) => ({ id: old.items![i]?.id, box: el.getBoundingClientRect() })).filter(r => r.box.bottom > top).map(r => ({ id: r.id, top: r.box.top })),
        scrolled: list.current.scrollTop > 0, focused: list.current.contains(document.activeElement),
      }
    }
    drawn.current = { of, items }
  }
  useLayoutEffect(() => {
    const was = place.current
    place.current = null
    if (!was || !items) return
    const at = new Map(items.map((item, i) => [item.id, i]))
    const first = was.seen.find(s => at.has(s.id)), el = first && rows()[at.get(first.id)!]
    if (!el) return
    if (was.scrolled) list.current!.scrollTop += el.getBoundingClientRect().top - first.top
    if (was.focused && document.activeElement === document.body) el.focus({ preventScroll: true })
  }, [items])

  // Back from the large view: to the object that was open, or to the next one if it has left the list.
  const last = useRef<{ open: OpenItem; first: number } | null>(null)
  useEffect(() => {
    if (opened) { last.current = { open: opened, first: last.current?.first ?? opened.item.id }; return }
    if (!last.current || !items) return
    const { open: { item, ids }, first } = last.current, from = ids.indexOf(item.id)
    last.current = null
    const at = new Map(items.map((i, n) => [i.id, n]))
    const to = [...ids.slice(from), ...ids.slice(0, from).reverse()].find(id => at.has(id))
    const el = to === undefined ? list.current : rows()[at.get(to)!]
    el?.focus({ preventScroll: true })
    if (to !== first) el?.scrollIntoView({ block: 'nearest' })
  }, [opened])      // eslint-disable-line react-hooks/exhaustive-deps

  // ── what is ticked ──────────────────────────────────────────────────────────

  const { data: matching } = useQuery({ ...everything(profile, view, q), enabled: chosen.length > 0 })
  const every = !!matching?.ids.length && matching.ids.every(id => ticked.has(id))
  const outside = useMemo(() => {
    const there = q && matching ? new Set(matching.ids) : null
    return there ? chosen.filter(id => !there.has(id)).length : 0
  }, [matching, chosen, q])
  const now = useRef('')
  now.current = `${here} ${q}`
  async function tickAll() {
    if (every) return ticks.drop(matching!.ids)
    const asked = now.current
    setFailed(false)
    try {
      const { ids } = await qc.fetchQuery(everything(profile, view, q))
      if (now.current === asked) ticks.add(ids)
    } catch { setFailed(true) }
  }

  const open = (item: ShareItem) => onOpen({ kind, item, ids: items!.map(i => i.id) })
  const decided = ticks.said?.some(id => ticked.has(id)) ?? !!items?.some(i => ticked.has(i.id) && i.set !== 'rules')
  const say = async (to: ShareItem['set']) => {
    if (!await onDecide(kind, chosen, to)) return
    ticks.drop(chosen)
    list.current?.focus({ preventScroll: true })      // the button that had it is gone
  }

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
        {items && total > 0 && (
          <Checkbox label={t('share.selectAll', { n: total.toLocaleString(locale) })} checked={every} mixed={!every && chosen.length > outside}
            onChange={() => void tickAll()} className="min-h-control self-start text-sm! gap-3!" />
        )}
        {failed && <p role="alert" className="text-sm text-red-300">{t('share.failed')}</p>}
      </div>

      <div ref={list} tabIndex={-1} className="flex-1 min-h-0 overflow-y-auto px-5 pb-5 outline-none">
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
              {items.map((item, i) => (
                <li key={item.id} className="flex items-start gap-3 py-2.5">
                  <Checkbox hideLabel label={`${t('ui.select')}: ${lines.title(kind, item)}`} checked={ticked.has(item.id)} onChange={() => toggle(item.id)} className="mt-1" />
                  <button type="button" data-row={i} onClick={() => open(item)} className="min-w-0 flex-1 text-left rounded-md hover:bg-veil/8 focus-visible:outline-2 focus-visible:outline-focus">
                    {kind === 'documents' ? (
                      <DocumentRow item={item} title={lines.title(kind, item)} about={[lines.when(item), lines.hint(kind, item)].filter(Boolean)}
                        why={answer === 'go' ? undefined : reason(kind, item)} />
                    ) : <>
                    <span className="block text-sm font-medium text-ink truncate">{lines.title(kind, item)}</span>
                    {kind === 'persons' ? lines.about(item.id) : (
                      <span className="block text-xs text-soft truncate">
                        {[lines.when(item), lines.hint(kind, item), ...(kind === 'notes' ? item.person_ids.map(lines.nameOf) : [])].filter(Boolean).join(' · ')}
                      </span>
                    )}
                    {answer !== 'go' && <span className="block text-xs text-soft">{reason(kind, item)}</span>}
                    </>}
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
        <div role="group" aria-label={t('share.chosen', { n: chosen.length.toLocaleString(locale) })} className="shrink-0 flex flex-wrap items-center gap-2 border-t border-line bg-rail px-5 py-3">
          <span role="status" className="mr-auto text-sm font-semibold tabular-nums">
            {t('share.chosen', { n: chosen.length.toLocaleString(locale) })}
            {outside > 0 && <span className="block font-normal text-soft">{t('share.chosenOutside', { n: outside.toLocaleString(locale) })}</span>}
          </span>
          <Button size="md" variant="quiet" onClick={ticks.clear}>{t('common.cancel')}</Button>
          {decided && <Button size="md" disabled={busy || !ticks.sure} onClick={() => say('rules')}>{t('share.set.rules')}</Button>}
          {answer !== 'stay' && <Button size="md" variant={answer === 'go' ? 'primary' : 'secondary'} disabled={busy || !ticks.sure} onClick={() => say('never')}>{t('share.theseStay')}</Button>}
          {answer !== 'go' && kind !== 'notes' && <Button size="md" variant="primary" disabled={busy || !ticks.sure} onClick={() => say('always')}>{t('share.theseGo')}</Button>}
        </div>
      )}
    </div>
  )
}

/** One object, large, with why it goes or stays and the word on it. */
export function ShareItemView({ profile, persons, familyMap, open, answer, ticks, onOpen, onClose, onSet, busy }: {
  profile: ShareProfile
  persons: PersonFull[]
  familyMap: Family
  open: OpenItem
  /** The pile it was opened from. What has left it cannot be ticked there. */
  answer: ShareAnswer
  ticks: Ticks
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
  const locale = useDateLocale()
  const here = item.answer === answer
  const seen = kind === 'images' || kind === 'documents'      // it is looked at, with the words beside it
  const size = useDocumentSize()
  const { data: look } = useDocumentLook(item.id, kind === 'documents')

  return (
    <div ref={box} tabIndex={-1} className="flex h-full min-h-0 flex-col outline-none"
      onKeyDown={e => {
        // Inside the three choices the arrows move among them.
        if ((e.target as HTMLElement).closest('[role=radiogroup]')) return
        if (e.key === 'ArrowLeft') go(-1)
        if (e.key === 'ArrowRight') go(1)
      }}>
      <header className="shrink-0 flex items-center gap-1 border-b border-line px-3 py-2">
        <Button size="md" variant="quiet" icon="chevron-left" onClick={onClose}>{t('share.backToList')}</Button>
        <span className="ml-auto text-sm text-soft tabular-nums">{at + 1} / {ids.length}</span>
        <IconButton size="md" icon="chevron-left" label={t('share.previous')} disabled={at <= 0} onClick={() => go(-1)} />
        <IconButton size="md" icon="chevron-right" label={t('share.next')} disabled={at >= ids.length - 1} onClick={() => go(1)} />
      </header>
      <div className={`flex-1 min-h-0 overflow-y-auto ${seen ? 'flex flex-col @3xl:flex-row' : ''}`}>
        {kind === 'images' && (
          <div className="on-photo flex min-h-0 flex-1 items-center justify-center bg-black @max-3xl:h-[45vh] @max-3xl:flex-none">
            <img key={item.id} src={api.imageViewUrl(item.id, 1600)} alt={title} className="max-h-full max-w-full object-contain" />
          </div>
        )}
        {kind === 'documents' && (
          <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center bg-rail p-4 @max-3xl:h-[50vh] @max-3xl:flex-none">
            <DocumentLarge key={item.id} id={item.id} title={title} />
          </div>
        )}
        <aside className={`flex flex-col gap-6 p-6 ${seen ? 'w-full shrink-0 @3xl:w-88 @3xl:overflow-y-auto' : 'mx-auto max-w-2xl'}`}>
          {kind !== 'images' && (
            <div>
              <h2 className="text-lg font-semibold text-ink break-words">{title}</h2>
              {kind === 'persons' ? lines.about(item.id) : <p className="text-sm text-soft">{[lines.when(item), lines.hint(kind, item), ...(kind === 'documents' ? size(look) : [])].filter(Boolean).join(' · ')}</p>}
              {kind === 'documents' && <a href={api.documents.fileUrl(item.id)} target="_blank" rel="noreferrer" className="mt-1 inline-flex min-h-11 items-center text-sm text-link underline">{t('share.openFile')}</a>}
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
      <footer className="shrink-0 flex items-center gap-4 border-t border-line bg-rail px-5 py-2">
        <Checkbox label={t('ui.select')} checked={here && ticks.ticked.has(item.id)} disabled={!here} onChange={() => ticks.toggle(item.id)} className="min-h-11 text-sm! gap-3! pr-3" />
        <span role="status" className="ml-auto text-sm font-semibold tabular-nums">
          {ticks.chosen.length > 0 && t('share.chosen', { n: ticks.chosen.length.toLocaleString(locale) })}
        </span>
      </footer>
    </div>
  )
}
